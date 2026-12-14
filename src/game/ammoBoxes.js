// Ammo boxes at the camps. Walk up, press E: every gun's reserve is filled to its max.
// A box is used up when taken and restocks each time a wave is cleared (and on game reset).
// Camp 1 gets AMMO_BOX.count boxes around its fire (unchanged); camps 2/3 get the count their encounter config
// asks for (game.settings.generator.ammoBoxes / military.ammoBoxes), placed once those camps exist.
// The prompt is the shared interaction prompt (game.interact, src/ui/prompt.js) when the game provides it.
//
//   createAmmoBoxes(ctx) -> { boxes, restock(), update(dt, elapsed), settings }
//
// Needs ctx.world.camp, ctx.player, ctx.weapons (addAmmo / list) and optionally ctx.game events.
import * as THREE from 'three';

export const AMMO_BOX = {
  count: 2,
  ringRadius: [3.6, 5.4],   // distance from the campfire where boxes may sit
  clearance: 0.85,          // min gap to any world collider
  useRange: 2.3,            // metres: how close the player must be
  key: 'KeyE',
  size: [0.78, 0.4, 0.44],  // w, h, d of the crate
  glow: 0x9fe870,           // stocked indicator colour
};

function stencilTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#3d4a2b'; g.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 900; i++) { // paint wear
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '150,160,120'},${Math.random() * 0.08})`;
    g.fillRect(Math.random() * 256, Math.random() * 128, 1 + Math.random() * 5, 1 + Math.random() * 2);
  }
  g.fillStyle = '#d8c25a'; g.fillRect(0, 100, 256, 10);
  g.font = 'bold 54px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('AMMO', 128, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function buildBox(S, tex) {
  const [w, h, d] = S.size;
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, metalness: 0.25 });
  const plain = new THREE.MeshStandardMaterial({ color: 0x35402a, roughness: 0.8, metalness: 0.25 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [plain, plain, plain, plain, paint, paint]);
  body.position.y = h / 2;
  const lidPivot = new THREE.Group(); lidPivot.position.set(0, h, -d / 2);
  const lid = new THREE.Mesh(new THREE.BoxGeometry(w * 1.03, 0.05, d * 1.05), plain);
  lid.position.set(0, 0.025, d / 2);
  lidPivot.add(lid);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 6, 12, Math.PI), new THREE.MeshStandardMaterial({ color: 0x1c1f1a, roughness: 0.5, metalness: 0.7 }));
  handle.position.set(0, 0.05, d / 2); lid.add(handle);
  // glowing strip = "stocked" indicator; bright enough to bloom a little in the dark
  const glowMat = new THREE.MeshBasicMaterial({ color: S.glow, toneMapped: false });
  const strip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.025, 0.012), glowMat);
  strip.position.set(0, h * 0.86, d / 2 + 0.008);
  const strip2 = strip.clone(); strip2.position.z = -d / 2 - 0.008;
  // brass rounds visible when the lid is open
  const brass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.04, d * 0.8), new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: 0.35, metalness: 0.9 }));
  brass.position.y = h - 0.05;
  g.add(body, lidPivot, strip, strip2, brass);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  strip.castShadow = strip2.castShadow = false;
  return { group: g, lidPivot, glowMat, brass };
}

/** Free spots on a ring around the fire, as far apart from each other as possible. */
function findSpots(world, S, camp = world.camp, count = S.count) {
  const fire = camp.fire ?? camp.position;
  const cols = world.colliders ?? [];
  const cands = [];
  for (const r of [S.ringRadius[0], (S.ringRadius[0] + S.ringRadius[1]) / 2, S.ringRadius[1]]) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 18) {
      const x = fire.x + Math.cos(a) * r, z = fire.z + Math.sin(a) * r;
      let ok = true;
      for (const c of cols) {
        const dx = c.x - x, dz = c.z - z, m = c.radius + S.clearance;
        if (dx * dx + dz * dz < m * m) { ok = false; break; }
      }
      if (ok) cands.push({ x, z, a, r });
    }
  }
  const picked = [];
  while (picked.length < count && cands.length) {
    let best = null, bestScore = -1;
    for (const c of cands) {
      // farthest-point pick; prefer the inner ring for the first one
      const score = picked.length ? Math.min(...picked.map((p) => Math.hypot(p.x - c.x, p.z - c.z))) : 10 - c.r;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    picked.push(best);
    cands.splice(cands.indexOf(best), 1);
  }
  return { picked, fire };
}

export function createAmmoBoxes(ctx, opts = {}) {
  const S = { ...AMMO_BOX, ...(opts.settings || {}) };
  const { world, scene, player } = ctx;
  if (!world?.camp) return { boxes: [], restock() {}, update() {}, settings: S };

  const tex = stencilTexture();
  const boxes = [];
  const ia = ctx.game?.interact ?? null; // shared prompt + E handling (falls back to the old own prompt)
  const iaOffs = [];
  const needsAmmo = () => (ctx.weapons?.list ?? []).some((w) => w.reserve < (w.def.reserveMax ?? Infinity));
  function place(camp, count, campId) {
    const supplies = camp.features?.tower?.supplies;
    const { picked, fire } = supplies ? { picked: [supplies.position], fire: camp.position } : findSpots(world, S, camp, count);
    picked.forEach((p, i) => {
      const b = buildBox(S, tex);
      if (supplies) b.group.position.copy(p).sub(camp.position);
      else b.group.position.set(p.x, world.getHeightAt(p.x, p.z), p.z);
      b.group.rotation.y = Math.atan2(fire.x - p.x, fire.z - p.z) + (i ? 0.35 : -0.25); // roughly face the fire
      (supplies?.parent ?? scene).add(b.group);
      const box = { ...b, x: p.x, z: p.z, stocked: true, lid: 0, camp: campId };
      boxes.push(box);
      if (ia) {
        iaOffs.push(ia.add({
          id: 'ammo', priority: 0, range: S.useRange, hold: 0, position: box,
          visible: () => !supplies || (supplies.parent.visible && Math.abs(p.y - player.position.y) < 1.2),
          label: () => (player.isDead ? null : !box.stocked ? 'Empty — restocks after the wave' : !needsAmmo() ? 'Ammo full' : 'Take ammo'),
          enabled: () => box.stocked && needsAmmo(),
          onUse: () => take(box),
        }));
      }
    });
  }
  place(world.camp, S.count, 'survivor');
  // camps 2/3 (real world or the game's dev fallback): once they exist
  const extraCount = (c) => {
    const gs = ctx.game?.settings;
    if (c.kind === 'generator' || c.id === 'generator') return gs?.generator?.ammoBoxes ?? 2;
    if (c.kind === 'military' || c.id === 'military') return gs?.military?.ammoBoxes ?? 1;
    if (c.features?.tower?.supplies) return 1;
    return c.ammoBoxes ?? 0;
  };
  ctx.game?.campaign?.onReady?.((graph) => {
    for (const c of graph.camps) if (c.id !== 'survivor' && c !== world.camp) { const n = extraCount(c); if (n > 0) place(c, n, c.id); }
  });

  // prompt (own DOM so it never fights the wave/objective messages) — only without the game's shared prompt
  const prompt = document.createElement('div');
  prompt.style.cssText = 'position:absolute;left:50%;top:62%;transform:translateX(-50%);font:600 12px/1 ui-monospace,Menlo,monospace;letter-spacing:.2em;text-transform:uppercase;color:#d6dadc;padding:8px 14px;background:rgba(8,10,12,.55);border:1px solid rgba(214,218,220,.18);border-radius:3px;opacity:0;transition:opacity .15s;pointer-events:none;white-space:nowrap';
  if (!ia) ctx.hud?.appendChild(prompt);
  let promptText = '';
  const setPrompt = (t) => { if (ia || t === promptText) return; promptText = t; if (t) prompt.innerHTML = t; prompt.style.opacity = t ? '1' : '0'; };

  let near = null;

  function take(box) {
    let total = 0;
    for (const w of ctx.weapons?.list ?? []) total += ctx.weapons.addAmmo(1e9, w.id);
    if (total <= 0) { ctx.hud_api?.toast?.('Ammo already full'); return; }
    box.stocked = false;
    ctx.hud_api?.toast?.(`+${total} reserve ammo`);
    ctx.weapons?.debug?.audio?.play?.('reload_mag_in', { volume: 0.9, rate: 0.85 });
  }

  function onKey(e) {
    if (ia) return; // the game's interaction system handles E
    if (e.code !== S.key || e.repeat || !player.enabled || player.isDead) return;
    if (near?.stocked) take(near);
  }
  document.addEventListener('keydown', onKey);

  function restock() { for (const b of boxes) b.stocked = true; }
  const g = ctx.game;
  g?.on?.('waveCleared', restock);
  g?.on?.('campReached', restock);
  player.on?.('respawn', restock);

  function update(dt, t) {
    near = null; let nd = S.useRange;
    const p = player.position;
    for (const b of boxes) {
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < nd) { nd = d; near = b; }
      // lid eases open when empty; strip pulses when stocked, goes dark when empty
      b.lid += ((b.stocked ? 0 : 1) - b.lid) * Math.min(1, dt * 6);
      b.lidPivot.rotation.x = -b.lid * 1.9;
      b.brass.visible = b.stocked || b.lid < 0.5;
      const k = b.stocked ? 0.75 + 0.25 * Math.sin(t * 3 + b.x) : 0.04;
      b.glowMat.color.setHex(S.glow).multiplyScalar(k * 1.6);
    }
    if (!near || player.isDead) setPrompt('');
    else if (!near.stocked) setPrompt('Empty &mdash; restocks after the wave');
    else if (!needsAmmo()) setPrompt('Ammo full');
    else setPrompt('<b style="color:#9fe870">E</b> &nbsp;Take ammo');
  }

  return { boxes, restock, take, update, settings: S, dispose() { document.removeEventListener('keydown', onKey); prompt.remove(); for (const o of iaOffs) o(); for (const b of boxes) b.group.removeFromParent(); } };
}
