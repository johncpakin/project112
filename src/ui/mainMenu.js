// Live 3D "Canopy & Monolith" Main Menu + Preloader + Pause UI for PROJECT 112.
//
// Runs directly inside the real Three.js engine:
//   - Positions the camera on an unobstructed clearing angle framing the real 6-story steel
//     fire-lookout watchtower on the right third of the viewport, framed by moonlit pines.
//   - Spawns real game zombies wandering organically around the watchtower footings below.
//   - Renders the sculpted lunar-silver Didone "PROJECT 112" lockup with restrained arterial
//     blood splatter masked cleanly onto the "112" numerals, floating menu items, and sleek
//     Settings / Multiplayer / Codex drawers.
//   - On Single Player, cleanly despawns menu zombies, restores the watchtower build state,
//     unholsters the weapon, restores the HUD, and hands control to the player.
import * as THREE from 'three';
import { routeGear } from '../game/routeGear.js';
import { BLACKWOOD } from '../weapons/defs/blackwood.js';
import { routes } from '../world/routes.js';
import { renderLobby } from './lobby.js';

export const VERSION = 'v0.1.4';

// Inline SVG title lockup: razor-sharp Didone "112" with restrained arterial blood splatter
// masked cleanly to the silver numerals plus a few fine escaping spray droplets.
export function buildTitleSVG(uid) {
  return `
  <svg class="cm-title-svg" viewBox="0 0 430 258" role="img" aria-label="PROJECT 112">
    <defs>
      <linearGradient id="cm-silver-${uid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f5f8fb" />
        <stop offset="56%" stop-color="#dce4ec" />
        <stop offset="88%" stop-color="#b4c2ce" />
        <stop offset="100%" stop-color="#8b9ba9" />
      </linearGradient>

      <radialGradient id="cm-blood-core-${uid}" cx="50%" cy="46%" r="55%">
        <stop offset="0%" stop-color="#4e0609" />
        <stop offset="52%" stop-color="#8b0e14" />
        <stop offset="86%" stop-color="#a8151c" />
        <stop offset="100%" stop-color="#69080c" />
      </radialGradient>

      <linearGradient id="cm-blood-drip-${uid}" x1="0" y1="0" x2="0.2" y2="1">
        <stop offset="0%" stop-color="#6e090d" />
        <stop offset="65%" stop-color="#9e1319" />
        <stop offset="100%" stop-color="#420406" />
      </linearGradient>

      <filter id="cm-title-glow-${uid}" x="-18%" y="-18%" width="136%" height="136%">
        <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#020508" flood-opacity="0.88" />
      </filter>

      <clipPath id="cm-clip-112-${uid}">
        <text x="176" y="226" text-anchor="middle" class="cm-svg-112">112</text>
      </clipPath>
    </defs>

    <!-- Wide-tracked prestige serif "PROJECT" optically centered over "112" -->
    <text x="176" y="42" text-anchor="middle" class="cm-svg-project" fill="#e6ecf1">PROJECT</text>

    <!-- Sculpted lunar-silver "112" -->
    <g filter="url(#cm-title-glow-${uid})">
      <text x="176" y="226" text-anchor="middle" class="cm-svg-112" fill="url(#cm-silver-${uid})">112</text>

      <!-- Clipped arterial blood splatter hugging the 112 letterforms -->
      <g clip-path="url(#cm-clip-112-${uid})" opacity="0.95">
        <!-- Upper-right arterial splash across the second '1' -->
        <path fill="url(#cm-blood-core-${uid})" d="
          M154,106 C164,95 182,99 188,113 C193,125 184,139 178,150
          C173,159 177,178 174,199 C173,207 167,206 167,194
          C167,176 163,160 154,148 C144,134 146,115 154,106 Z
        " />
        <!-- Dramatic diagonal arterial impact across the sweeping curve & stem of the '2' -->
        <path fill="url(#cm-blood-core-${uid})" d="
          M248,128 C264,111 294,109 316,122 C336,134 344,158 331,176
          C321,190 302,195 289,208 C279,218 273,230 256,230
          C241,230 233,215 242,201 C250,187 271,182 283,169
          C294,156 283,144 267,145 C254,146 239,139 248,128 Z
        " />
        <!-- Directional smear across lower foot of the '2' -->
        <path fill="url(#cm-blood-drip-${uid})" d="
          M286,192 C304,196 327,203 348,214 C355,218 352,228 340,227
          C322,225 304,218 284,216 C275,215 276,190 286,192 Z
        " />
        <!-- Subtle splash + slender crimson streak on the lower left stem of first '1' -->
        <path fill="url(#cm-blood-drip-${uid})" d="
          M58,166 C68,160 82,168 81,183 C80,198 85,214 81,226
          C77,232 69,229 69,218 C69,204 63,193 56,184 C50,176 52,170 58,166 Z
        " />
        <!-- High-velocity micro-splatter locked cleanly onto the silver glyphs -->
        <ellipse cx="144" cy="90" rx="6.2" ry="3.4" transform="rotate(-26 144 90)" fill="#961117" />
        <ellipse cx="155" cy="166" rx="4.4" ry="8.4" transform="rotate(11 155 166)" fill="#7d0b10" />
        <circle cx="183" cy="82" r="3.8" fill="#a8161d" />
        <ellipse cx="268" cy="92" rx="9.5" ry="4.8" transform="rotate(-18 268 92)" fill="#8c0e14" />
        <circle cx="297" cy="105" r="5.2" fill="#ad171e" />
        <circle cx="321" cy="114" r="3.4" fill="#820c11" />
        <ellipse cx="242" cy="184" rx="6.8" ry="3.6" transform="rotate(-32 242 184)" fill="#941116" />
        <circle cx="222" cy="216" r="5.0" fill="#7c0b0f" />
        <circle cx="334" cy="199" r="4.2" fill="#a6161d" />
        <circle cx="67" cy="150" r="3.2" fill="#8e0f15" />
        <circle cx="77" cy="161" r="2.4" fill="#b01820" />
        <circle cx="176" cy="211" r="3.8" fill="#6f090d" />
        <ellipse cx="306" cy="146" rx="3.4" ry="7.2" transform="rotate(18 306 146)" fill="#480407" opacity="0.72" />
      </g>

      <!-- Escaping arterial mist droplets + one delicate fine drip off the base of the '2' -->
      <g opacity="0.88">
        <path fill="url(#cm-blood-drip-${uid})" d="
          M264,225 C266,232 267,242 265,248 C264,251 261,251 260,248
          C259,242 261,233 261,225 Z
        " />
        <ellipse cx="337" cy="132" rx="4.6" ry="2.3" transform="rotate(-26 337 132)" fill="#9e1319" />
        <circle cx="350" cy="123" r="2.4" fill="#b21920" />
        <circle cx="361" cy="117" r="1.4" fill="#921016" />
        <ellipse cx="345" cy="161" rx="3.4" ry="1.9" transform="rotate(14 345 161)" fill="#840c11" />
        <circle cx="357" cy="169" r="1.7" fill="#9c1319" />
        <ellipse cx="358" cy="213" rx="4.0" ry="2.0" transform="rotate(20 358 213)" fill="#921016" />
        <circle cx="371" cy="221" r="1.8" fill="#7d0b10" />
        <circle cx="196" cy="114" r="2.4" fill="#9a1218" />
        <circle cx="206" cy="107" r="1.4" fill="#850d12" />
        <ellipse cx="143" cy="143" rx="2.7" ry="1.5" transform="rotate(-18 143 143)" fill="#800b10" />
        <circle cx="88" cy="195" r="2.1" fill="#921016" />
        <circle cx="97" cy="204" r="1.3" fill="#780a0f" />
      </g>
    </g>
  </svg>`;
}

const FIELD_NOTES = {
  survivor: 'Five waves in the timber clearing. The Apex appears during the last wave.',
  generator: 'Hold E at the relay to start it. Anyone in the squad can restore power during a blackout.',
  military: 'Four waves of runners cross the field. Share the emplacement and collect spare belts from the crates.',
  lakeside: 'Watch the water beyond the dock. Three waves emerge from the shallows.',
  bridge: 'Runners cross the span in three lanes. Watch for broken barricades.',
  lodge: 'Step inside to board up. Hold E to repair. Escape a crowd by jumping off the loft.',
  watchtower: 'Build at the timber stacks. Take the stairs or press E at a ladder. The squad can repair the supports once per wave from the deck.',
};

const gunName = id => BLACKWOOD.find(def => def.id === id).name;
const CODEX_ENTRIES = [
  {
    tag: 'FIELD GUIDE // BLACKWOOD',
    name: 'Seven trails',
    body: 'Press J to open the map. Hold E at the first radio to unlock a weapon and defeat the patrol leader at the second stop. Cross between A1 and B2 or C2 and D2. After each defense, open the bunker and click the white light to return the squad to the clearing.',
  },
  {
    tag: 'FIELD GUIDE // MOVEMENT & GEAR',
    name: 'On the move',
    body: 'Sprint with Shift and tap C to slide. Jump onto higher rocks with Space. Start with a pistol in slot 2. Tap E to take a gun, then use 1, 2 or the wheel to switch on the run. Press I and drag a gun to either slot.',
  },
  ...routes.map(route => ({
    tag: 'ROUTE ' + route.letter + ' // ' + route.stops.map(stop => stop.name).join(' · '),
    name: route.name,
    body: `${route.stops[0].id} · ${gunName(routeGear[route.id].radio)}  /  Camp · ${gunName(routeGear[route.id].camp)}. ${FIELD_NOTES[route.id]}`,
  })),
  {
    tag: 'THREAT // CLASS I–III',
    name: 'The Hollow',
    body: 'Shamblers drift silently through low fog until provoked; Runners sprint the moment a scream chains through the canopy; Crawlers flank low in the grass.',
  },
];

export function createMainMenu(ctx) {
  const { overlay, overlayMsg, world, player, zombies, weapons, camera } = ctx;
  const params = new URLSearchParams(location.search);
  const bypassMenu = params.get('demo') === 'zombies';

  // State
  let mode = bypassMenu ? 'game' : 'boot'; // 'boot' | 'title' | 'pause' | 'game'
  let hasStartedRun = false;
  let inSquad = false;
  let enteringForest = false;
  let enteringRange = false;
  let rangeLoading = false;
  let activeIndex = 0;
  let activeDrawer = null; // null | 'multiplayer' | 'codex' | 'settings'
  let menuZombies = [];
  let savedFlashlight = null;
  let savedPauseWhenUnlocked = null;
  let savedVoicesEnabled = null;
  let savedLook = null;
  let savedTowerBuilt = false;
  let titleElapsed = 0;
  let mouseNX = 0;
  let mouseNY = 0;
  let smoothNX = 0;
  let smoothNY = 0;

  // Dedicated moonlit prestige atmosphere for the live title scene (so dark gameplay
  // flashlight tuning in localStorage never blacks out the forest/trees/fog on the menu).
  const TITLE_LOOK = {
    exposure: 1.68,
    moon: 1.95,
    ambient: 0.92,
    fogBase: 0.021,
    fogEdge: 0.048,
    bloom: 1.02,
    vignette: 0.48,
    saturation: 0.86,
    contrast: 1.05,
  };

  function captureGameplayLook() {
    if (savedLook) return;
    const gu = (n) => ctx.postfx?.grade?.uniforms?.get(n);
    savedLook = {
      exposure: ctx.renderer?.toneMappingExposure,
      moon: world.moon?.intensity,
      ambient: world.hemi?.intensity,
      fogBase: world.fogControl?.baseDensity,
      fogEdge: world.fogControl?.edgeDensity,
      bloom: ctx.postfx?.bloom?.intensity,
      vignette: ctx.postfx?.vignette?.darkness,
      saturation: gu('uSaturation')?.value,
      contrast: gu('uContrast')?.value,
    };
  }

  function applyTitleLook() {
    captureGameplayLook();
    const gu = (n) => ctx.postfx?.grade?.uniforms?.get(n);
    if (ctx.renderer) ctx.renderer.toneMappingExposure = TITLE_LOOK.exposure;
    if (world.moon) world.moon.intensity = TITLE_LOOK.moon;
    if (world.hemi) world.hemi.intensity = TITLE_LOOK.ambient;
    if (world.fogControl) {
      world.fogControl.baseDensity = TITLE_LOOK.fogBase;
      world.fogControl.edgeDensity = TITLE_LOOK.fogEdge;
    }
    if (ctx.postfx?.bloom) ctx.postfx.bloom.intensity = TITLE_LOOK.bloom;
    if (ctx.postfx?.vignette) ctx.postfx.vignette.darkness = TITLE_LOOK.vignette;
    if (gu('uSaturation')) gu('uSaturation').value = TITLE_LOOK.saturation;
    if (gu('uContrast')) gu('uContrast').value = TITLE_LOOK.contrast;
  }

  function restoreGameplayLook() {
    if (!savedLook) return;
    const L = savedLook;
    savedLook = null;
    const gu = (n) => ctx.postfx?.grade?.uniforms?.get(n);
    if (ctx.renderer && Number.isFinite(L.exposure)) ctx.renderer.toneMappingExposure = L.exposure;
    if (world.moon && Number.isFinite(L.moon)) world.moon.intensity = L.moon;
    if (world.hemi && Number.isFinite(L.ambient)) world.hemi.intensity = L.ambient;
    if (world.fogControl && Number.isFinite(L.fogBase)) {
      world.fogControl.baseDensity = L.fogBase;
      world.fogControl.edgeDensity = Number.isFinite(L.fogEdge) ? L.fogEdge : L.fogBase * 2.3;
    }
    if (ctx.postfx?.bloom && Number.isFinite(L.bloom)) ctx.postfx.bloom.intensity = L.bloom;
    if (ctx.postfx?.vignette && Number.isFinite(L.vignette)) ctx.postfx.vignette.darkness = L.vignette;
    if (gu('uSaturation') && Number.isFinite(L.saturation)) gu('uSaturation').value = L.saturation;
    if (gu('uContrast') && Number.isFinite(L.contrast)) gu('uContrast').value = L.contrast;
  }

  // Watchtower camera anchors (resolved once from world.campById('watchtower'))
  const wtCamp = world.campById?.('watchtower') ?? null;
  const wtTower = wtCamp?.features?.tower ?? null;
  const camBase = new THREE.Vector3();
  const camLookBase = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const camTarget = new THREE.Vector3();
  let wtCenter = null;
  let camDist = 30.5;

  function computeWatchtowerFraming() {
    if (!wtCamp) return false;
    wtCenter = wtCamp.position.clone();
    wtCenter.y = world.getHeightAt(wtCenter.x, wtCenter.z);

    // Pick the clearest unobstructed approach angle using the camp's main trail entrance
    // (or fall back to the -Z worklight side of the tower).
    let dirX = -0.35;
    let dirZ = -0.94;
    if (wtCamp.entrances && wtCamp.entrances.length > 0) {
      const e = wtCamp.entrances[0];
      const dx = e.x - wtCenter.x;
      const dz = e.z - wtCenter.z;
      const len = Math.hypot(dx, dz) || 1;
      dirX = dx / len;
      dirZ = dz / len;
    }

    // Distance ~30.5m out along the open trail gap, elevated to ~6.8m so we see
    // foreground pines, foggy forest treeline, full 6-story steel watchtower + cabin +
    // pulsing red aviation beacon, AND shambling zombies below.
    let dist = 30.5;
    for (const candidate of [30.5, 29.0, 32.0, 27.5]) {
      const tx = wtCenter.x + dirX * candidate;
      const tz = wtCenter.z + dirZ * candidate;
      const hit = world.colliders?.some((c) => Math.hypot(c.x - tx, c.z - tz) < (c.radius ?? 0.6) + 2.2);
      if (!hit) { dist = candidate; break; }
    }
    camDist = dist;
    const cx = wtCenter.x + dirX * dist;
    const cz = wtCenter.z + dirZ * dist;
    const groundY = world.getHeightAt(cx, cz);
    camBase.set(cx, Math.max(groundY + 5.8, wtCenter.y + 6.8), cz);

    // Compute camera right vector (from camera looking toward tower)
    const fwdX = -dirX;
    const fwdZ = -dirZ;
    // Right in Three.js Y-up: fwd x up = (-fwdZ, 0, fwdX)
    camRight.set(-fwdZ, 0, fwdX).normalize();

    updateAspectLookTarget();
    return true;
  }

  function updateAspectLookTarget() {
    if (!wtCenter) return;
    // Keep the watchtower consistently positioned at the right-third (~64% across)
    // on both 16:9 and 21:9 ultrawide monitors.
    const halfH = camDist * Math.tan(THREE.MathUtils.degToRad((camera.fov || 70) * 0.5));
    const halfW = halfH * Math.max(1.2, Math.min(camera.aspect || 1.77, 2.6));
    const lateralShift = THREE.MathUtils.clamp(halfW * 0.19, 5.4, 9.2);
    camLookBase.set(
      wtCenter.x - camRight.x * lateralShift,
      wtCenter.y + 9.6,
      wtCenter.z - camRight.z * lateralShift
    );
  }

  const hasWatchtower = computeWatchtowerFraming();

  // ---- Adopt pre-rendered Canopy & Monolith boot splash from index.html (no flash on load!) ----
  overlay.classList.add('cm-overlay');
  overlay.dataset.mode = bypassMenu ? 'game' : 'boot';

  let bootShell = overlay.querySelector('.cm-boot');
  if (!bootShell) {
    bootShell = document.createElement('div');
    bootShell.className = 'cm-boot';
    bootShell.innerHTML = `
      <div class="cm-boot__mist"></div>
      <div class="cm-boot__center">
        ${buildTitleSVG('boot')}
        <div class="cm-boot__bar"><div class="cm-boot__bar-fill"></div></div>
        <div class="cm-boot__status"></div>
      </div>
    `;
    overlay.appendChild(bootShell);
  }

  // Ensure #overlay-msg sits inside the boot status slot so warmup.js updates it live
  const bootStatusSlot = bootShell.querySelector('.cm-boot__status');
  const existingPanel = overlay.querySelector('.panel');
  if (overlayMsg && bootStatusSlot && !bootStatusSlot.contains(overlayMsg)) {
    overlayMsg.classList.add('cm-boot__msg');
    bootStatusSlot.appendChild(overlayMsg);
  }
  if (existingPanel) existingPanel.classList.add('cm-legacy-panel');

  // Main Menu / Pause Shell
  const menuShell = document.createElement('div');
  menuShell.className = 'cm-menu';
  menuShell.innerHTML = `
    <div class="cm-vignette"></div>
    <div class="cm-left">
      <div class="cm-brand">${buildTitleSVG('menu')}</div>
      <div class="cm-pause-tag">PAUSED // BLACKWOOD SECTOR</div>
      <nav class="cm-nav" role="menu" aria-label="Main Menu"></nav>
    </div>
    <aside class="cm-drawer" aria-hidden="true" inert>
      <div class="cm-drawer__head">
        <span class="cm-drawer__kicker"></span>
        <button type="button" class="cm-drawer__close" aria-label="Close panel">Esc ✕</button>
      </div>
      <div class="cm-drawer__body"></div>
    </aside>
    <div class="cm-footer">
      <span class="cm-footer__ver">${VERSION}</span>
      <span class="cm-footer__hint">Press Enter to Select</span>
    </div>
  `;

  // Transition blackout veil for smooth intro -> title and title -> gameplay fades
  const fadeVeil = document.createElement('div');
  fadeVeil.className = 'cm-fade-veil';

  overlay.append(menuShell, fadeVeil);

  if (bypassMenu) {
    ctx.hud?.classList.remove('cm-hud-hidden');
    document.body.classList.remove('cm-menu-open');
    overlay.classList.remove('is-booting');
  }

  const navEl = menuShell.querySelector('.cm-nav');
  const drawerEl = menuShell.querySelector('.cm-drawer');
  const drawerKicker = menuShell.querySelector('.cm-drawer__kicker');
  const drawerBody = menuShell.querySelector('.cm-drawer__body');
  const drawerClose = menuShell.querySelector('.cm-drawer__close');
  const pauseTag = menuShell.querySelector('.cm-pause-tag');

  // ---- Menu items builder ----
  function getMenuItems() {
    if (mode === 'pause') {
      if (ctx.range?.active) {
        return [
          { id: 'resume', label: enteringRange ? 'Enter Range' : 'Resume Shooting', action: () => resumeGameplay() },
          { id: 'reset', label: 'Reset Range', action: () => { ctx.range.reset(); resumeGameplay(); } },
          { id: 'settings', label: 'Settings', action: () => openDrawer('settings') },
          { id: 'title', label: 'Return to Title', action: () => returnToTitle() },
        ];
      }
      if (inSquad) {
        return [
          { id: 'resume', label: enteringForest ? 'Enter Forest' : 'Resume Run', action: () => player.requestLock() },
          { id: 'leave', label: ctx.session.state.id === 1 ? 'End Run for All' : 'Leave Run', action: () => ctx.session.leave() },
        ];
      }
      return [
        { id: 'resume', label: 'Resume Run', action: () => resumeGameplay() },
        { id: 'restart', label: 'Restart Run', action: () => restartRun() },
        { id: 'codex', label: 'Codex', action: () => openDrawer('codex') },
        { id: 'settings', label: 'Settings', action: () => openDrawer('settings') },
        { id: 'title', label: 'Return to Title', action: () => returnToTitle() },
      ];
    }
    return [
      { id: 'single', label: 'Single Player', action: () => startSinglePlayer() },
      { id: 'multi', label: 'Multiplayer', action: () => openDrawer('multiplayer') },
      { id: 'range', label: 'Shooting Range', action: () => startRange() },
      { id: 'codex', label: 'Codex', action: () => openDrawer('codex') },
      { id: 'settings', label: 'Settings', action: () => openDrawer('settings') },
      { id: 'quit', label: 'Quit', action: () => replayIntroStandby() },
    ];
  }

  let currentButtons = [];

  function renderNav() {
    const items = getMenuItems();
    activeIndex = Math.min(activeIndex, items.length - 1);
    navEl.innerHTML = '';
    currentButtons = items.map((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-nav__item' + (idx === activeIndex ? ' is-active' : '');
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `<span class="cm-nav__pip" aria-hidden="true"></span><span class="cm-nav__label">${item.label}</span>`;
      btn.addEventListener('mouseenter', () => setActiveIndex(idx));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setActiveIndex(idx);
        item.action();
      });
      navEl.appendChild(btn);
      return { btn, item };
    });
    pauseTag.classList.toggle('is-visible', mode === 'pause');
    pauseTag.textContent = ctx.range?.active ? 'PAUSED // SHOOTING RANGE' : inSquad ? 'SQUAD LIVE // GAME CONTINUES' : 'PAUSED // BLACKWOOD SECTOR';
  }

  function setActiveIndex(idx) {
    if (!currentButtons.length) return;
    activeIndex = (idx + currentButtons.length) % currentButtons.length;
    currentButtons.forEach(({ btn }, i) => btn.classList.toggle('is-active', i === activeIndex));
  }

  // ---- Drawers (Multiplayer, Codex, Live Settings) ----
  function closeDrawer() {
    const wasLobby = activeDrawer === 'multiplayer';
    activeDrawer = null;
    drawerEl.inert = true;
    drawerEl.classList.remove('is-open', 'is-lobby');
    drawerEl.setAttribute('aria-hidden', 'true');
    navEl.inert = false;
    if (wasLobby && ctx.session.state.phase !== 'playing') {
      ctx.session.leave();
      drawerBody.replaceChildren();
    }
  }

  function openDrawer(kind) {
    if (activeDrawer === kind) { closeDrawer(); return; }
    if (activeDrawer) closeDrawer();
    activeDrawer = kind;
    drawerEl.inert = false;
    drawerEl.classList.add('is-open');
    drawerEl.setAttribute('aria-hidden', 'false');

    if (kind === 'multiplayer') {
      setActiveIndex(currentButtons.findIndex(({ item }) => item.id === 'multi'));
      drawerKicker.textContent = 'LOCAL CO-OP // 2–4 SURVIVORS';
      drawerEl.classList.add('is-lobby');
      navEl.inert = true;
      renderLobby(drawerBody, ctx.session);
    } else if (kind === 'codex') {
      drawerKicker.textContent = 'FIELD ARCHIVE // PROJECT 112';
      drawerBody.innerHTML = `
        <h3 class="cm-drawer__title">Blackwood Codex</h3>
        <div class="cm-codex-list">
          ${CODEX_ENTRIES.map((e) => `
            <article class="cm-codex-item">
              <div class="cm-codex-item__tag">${e.tag}</div>
              <h4>${e.name}</h4>
              <p>${e.body}</p>
            </article>
          `).join('')}
        </div>
      `;
    } else if (kind === 'settings') {
      drawerKicker.textContent = 'ENGINE SETTINGS // LIVE PREVIEW';
      drawerBody.innerHTML = `
        <h3 class="cm-drawer__title">Display &amp; Atmosphere</h3>
        <p class="cm-drawer__desc">Adjustments apply live to the 3D forest behind this menu and save automatically.</p>
        <div class="cm-settings-list" id="cm-settings-list"></div>
        <div class="cm-settings-actions">
          <button type="button" class="cm-btn-ghost" id="cm-open-adv">Advanced Tuning (Tab)</button>
          <button type="button" class="cm-btn-ghost" id="cm-reset-settings">Reset Defaults</button>
        </div>
      `;
      const listEl = drawerBody.querySelector('#cm-settings-list');
      const tuning = ctx.tuning;
      const sliders = [
        ['exposure', 'Exposure', 0.4, 2.5, 0.02],
        ['moon', 'Moonlight', 0, 4, 0.05],
        ['fog', 'Fog Density', 0.002, 0.07, 0.0005],
        ['bloom', 'Bloom Glow', 0, 2.5, 0.02],
        ['vignette', 'Vignette', 0, 1, 0.02],
        ['grain', 'Film Grain', 0, 0.06, 0.001],
      ];
      if (tuning) {
        for (const [id, label, min, max, step] of sliders) {
          if (typeof tuning.values[id] !== 'number') continue;
          const row = document.createElement('div');
          row.className = 'cm-slider';
          const val = tuning.values[id];
          const fmt = id === 'fog' ? (v) => v.toFixed(4) : id === 'grain' ? (v) => v.toFixed(3) : (v) => v.toFixed(2);
          row.innerHTML = `
            <div class="cm-slider__head">
              <label>${label}</label>
              <output>${fmt(val)}</output>
            </div>
            <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" />
          `;
          const inp = row.querySelector('input');
          const out = row.querySelector('output');
          inp.addEventListener('input', () => {
            const v = +inp.value;
            tuning.set(id, v);
            out.textContent = fmt(v);
            // Keep saved gameplay look synced if user intentionally tunes settings from the menu
            if (savedLook) {
              if (id === 'exposure') savedLook.exposure = v;
              else if (id === 'moon') savedLook.moon = v;
              else if (id === 'fog') { savedLook.fogBase = v; savedLook.fogEdge = Math.max(v * 2.3, v); }
              else if (id === 'bloom') savedLook.bloom = v;
              else if (id === 'vignette') savedLook.vignette = v;
            }
          });
          listEl.appendChild(row);
        }
      }
      if (ctx.pacer) {
        const pRow = document.createElement('div');
        pRow.className = 'cm-slider';
        pRow.innerHTML = `
          <div class="cm-slider__head"><label>Frame Pacing</label><output>${ctx.pacer.mode.toUpperCase()}</output></div>
          <select class="cm-select">
            <option value="auto">Auto (steady pacing)</option>
            <option value="fast">High FPS (80% render scale)</option>
            <option value="full">Every Refresh (uncapped)</option>
            <option value="half">Half Refresh Rate</option>
          </select>
        `;
        const sel = pRow.querySelector('select');
        const out = pRow.querySelector('output');
        sel.value = ctx.pacer.mode;
        sel.addEventListener('change', () => {
          ctx.pacer.setMode(sel.value);
          out.textContent = sel.value.toUpperCase();
        });
        listEl.appendChild(pRow);
      }
      drawerBody.querySelector('#cm-open-adv')?.addEventListener('click', () => {
        closeDrawer();
        ctx.tuning?.open?.();
      });
      drawerBody.querySelector('#cm-reset-settings')?.addEventListener('click', () => {
        ctx.tuning?.reset?.();
        openDrawer('settings'); // re-render synced values
        openDrawer('settings');
      });
    }
  }

  drawerClose.addEventListener('click', (e) => { e.stopPropagation(); closeDrawer(); });
  drawerEl.addEventListener('click', (e) => e.stopPropagation());

  // ---- Live 3D Watchtower & Shambling Zombies Scene ----
  function pickClearingPoint(minR = 4.6, maxR = 11.5) {
    if (!wtCenter) return { x: 0, z: 0 };
    for (let attempt = 0; attempt < 16; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const r = minR + Math.random() * (maxR - minR);
      const x = wtCenter.x + Math.cos(a) * r;
      const z = wtCenter.z + Math.sin(a) * r;
      if (!zombies.isBlocked?.(x, z, 0.85)) return { x, z };
    }
    return { x: wtCenter.x + 7.5, z: wtCenter.z - 6.5 };
  }

  function spawnTitleZombies() {
    clearTitleZombies();
    // Clear any gameplay/trail zombies that booted near player spawn so nothing can attack
    // the player while viewing the live Main Menu.
    zombies.despawnAll?.();
    if (!wtCenter) return;

    // Place 10 real game zombies around & directly beneath the watchtower's steel trusses
    // and clearing so they shamble organically through the moonlight and amber work lights.
    const slots = [
      { angle: -2.35, r: 6.4, type: 'shambler' },
      { angle: -1.85, r: 9.2, type: 'shambler' },
      { angle: -1.35, r: 3.0, type: 'shambler' },
      { angle: -0.95, r: 6.8, type: 'shambler' },
      { angle: -0.35, r: 9.6, type: 'shambler' },
      { angle:  0.40, r: 3.4, type: 'shambler' },
      { angle:  1.15, r: 7.4, type: 'shambler' },
      { angle:  2.25, r: 8.6, type: 'shambler' },
      { angle: -1.55, r: 5.2, type: 'crawler'  },
      { angle: -0.75, r: 10.8, type: 'crawler' },
    ];

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      let x = wtCenter.x + Math.cos(s.angle) * s.r;
      let z = wtCenter.z + Math.sin(s.angle) * s.r;
      if (zombies.isBlocked?.(x, z, 0.7)) {
        const pt = pickClearingPoint(5.2, 11.2);
        x = pt.x; z = pt.z;
      }
      const zb = zombies.spawn(x, z, {
        type: s.type,
        rise: false,
        aggro: false,
        force: true,
        menuZombie: true,
        speedScale: 0.78 + (i % 3) * 0.11,
        heading: Math.atan2(wtCenter.x - x, wtCenter.z - z) + (i % 2 ? 1.1 : -1.1),
      });
      if (!zb) continue;

      // Immediately start them gently shambling across the watchtower clearing
      const target = pickClearingPoint(4.8, 11.4);
      zb.isMenuZombie = true;
      zb.wanderTarget = { x: target.x, z: target.z };
      zb.aggro = false;
      zb.setState('wander');
      zb.playLocomotion?.(true, 0);
      menuZombies.push(zb);
    }
  }

  function clearTitleZombies() {
    if (!menuZombies.length) return;
    for (const zb of menuZombies) {
      try { zombies.despawn(zb); } catch {}
    }
    menuZombies = [];
  }

  function applyTitleCamera(cam, dt) {
    if (!hasWatchtower) return;
    updateAspectLookTarget();
    titleElapsed += dt;
    // Smooth cursor parallax
    const k = Math.min(1, dt * 3.5);
    smoothNX += (mouseNX - smoothNX) * k;
    smoothNY += (mouseNY - smoothNY) * k;

    // Gentle A24-style slow breathing drift
    const swayX = Math.sin(titleElapsed * 0.24) * 0.45 + smoothNX * 0.65;
    const swayY = Math.sin(titleElapsed * 0.18 + 0.8) * 0.14 - smoothNY * 0.28;

    camPos.copy(camBase)
      .addScaledVector(camRight, swayX);
    camPos.y += swayY;

    camTarget.copy(camLookBase)
      .addScaledVector(camRight, smoothNX * 0.35);
    camTarget.y += swayY * 0.35;

    cam.position.copy(camPos);
    cam.lookAt(camTarget);
    cam.updateMatrixWorld();
  }

  function enterTitleScene() {
    mode = 'title';
    overlay.dataset.mode = 'title';
    overlay.classList.remove('hidden', 'is-booting', 'is-dead');
    document.body.classList.add('cm-menu-open');
    closeDrawer();

    // Protect player from taking any damage while on the title screen
    player.setInvulnerable?.(true);

    // Silence zombie groans & footsteps while browsing the Main Menu
    if (ctx.zombieVoices?.settings) {
      if (savedVoicesEnabled === null) savedVoicesEnabled = ctx.zombieVoices.settings.enabled;
      ctx.zombieVoices.settings.enabled = false;
      ctx.zombieVoices.debug?.engine?.stopAll?.(0.05);
    }

    // Apply moonlit Canopy & Monolith atmosphere regardless of dark gameplay flashlight tuning
    applyTitleLook();

    // Hide gameplay HUD + weapon viewmodel + flashlight while on the live title scene
    ctx.hud?.classList.add('cm-hud-hidden');
    weapons?.setHolstered?.(true);
    if (player.flashlight && savedFlashlight === null) {
      savedFlashlight = player.flashlight.on;
      if (player.flashlight.on) player.flashlight.set(false);
    }

    // Build the full 6-story steel watchtower for the live backdrop (remember prior state)
    if (wtTower) {
      savedTowerBuilt = false;
      wtTower.build(1);
    }

    // Let menu zombies animate & shamble while pointer is unlocked
    if (savedPauseWhenUnlocked === null) {
      savedPauseWhenUnlocked = zombies.settings.pauseWhenUnlocked;
    }
    zombies.settings.pauseWhenUnlocked = false;

    // Snap camera immediately so world.update streams trees, grass & watchtower lights on frame 1
    titleElapsed = 0;
    applyTitleCamera(camera, 0);
    player.setViewOverride((cam, dt) => applyTitleCamera(cam, dt));

    // Prime world once at the watchtower camera so lights & trees are live immediately
    world.update(0, 0);
    spawnTitleZombies();

    activeIndex = 0;
    renderNav();
  }

  function exitTitleScene() {
    clearTitleZombies();
    zombies.despawnAll?.();

    // Restore watchtower build state unless the player explicitly launched into ?camp=watchtower or ?skip=watchtower
    const keepTower = params.get('camp') === 'watchtower' || params.get('skip') === 'watchtower';
    if (wtTower && !keepTower && !savedTowerBuilt) {
      wtTower.build(0);
    }

    if (savedPauseWhenUnlocked !== null) {
      zombies.settings.pauseWhenUnlocked = savedPauseWhenUnlocked;
      savedPauseWhenUnlocked = null;
    }

    if (ctx.zombieVoices?.settings && savedVoicesEnabled !== null) {
      ctx.zombieVoices.settings.enabled = savedVoicesEnabled;
      savedVoicesEnabled = null;
    }

    restoreGameplayLook();
    player.setInvulnerable?.(false);
    player.setViewOverride(null);
    weapons?.setHolstered?.(false);
    if (player.flashlight && savedFlashlight !== null) {
      player.flashlight.set(savedFlashlight);
      savedFlashlight = null;
    }
    ctx.hud?.classList.remove('cm-hud-hidden');
    document.body.classList.remove('cm-menu-open');
    // Return #overlay-msg to .panel so the YOU DIED / GAME OVER screen displays its retry prompt
    if (existingPanel && overlayMsg && !existingPanel.contains(overlayMsg)) {
      overlayMsg.classList.remove('cm-boot__msg');
      existingPanel.appendChild(overlayMsg);
    }
  }

  function startSinglePlayer() {
    if (player.startHeld) return;
    closeDrawer();
    fadeVeil.classList.add('is-flash');
    exitTitleScene();
    // Start a clean fresh campaign run when launching from the Title Screen
    if (!hasStartedRun) {
      ctx.game?.restart?.();
      if (params.get('skip') === 'lodge') ctx.game?.debug.goto('lodge');
    }
    hasStartedRun = true;
    mode = 'game';
    overlay.dataset.mode = 'game';
    overlay.classList.add('hidden');
    player.requestLock?.();
    setTimeout(() => fadeVeil.classList.remove('is-flash'), 420);
  }

  /** Every gun, no campaign. From the URL there is no click yet, so the pause menu asks for one. */
  async function startRange({ fromURL = false } = {}) {
    // At boot this runs in the same tick that ends the warm-up hold, before the hold clears itself.
    if ((player.startHeld && !fromURL) || rangeLoading) return;
    rangeLoading = true;
    closeDrawer();
    fadeVeil.classList.add('is-flash');
    try {
      await ctx.range.prepare();
      exitTitleScene();
      ctx.game.restart();
      ctx.range.enter();
      hasStartedRun = true;
      if (fromURL) {
        enteringRange = true;
        showPauseMenu();
      } else resumeGameplay();
    } catch (e) {
      console.error('[menu] range failed to load', e);
    } finally {
      rangeLoading = false;
      setTimeout(() => fadeVeil.classList.remove('is-flash'), 420);
    }
  }

  function resumeGameplay() {
    if (player.startHeld) return;
    closeDrawer();
    mode = 'game';
    overlay.dataset.mode = 'game';
    overlay.classList.add('hidden');
    document.body.classList.remove('cm-menu-open');
    player.requestLock?.();
  }

  function restartRun() {
    closeDrawer();
    ctx.game?.restart?.();
    mode = 'game';
    overlay.dataset.mode = 'game';
    overlay.classList.add('hidden');
    document.body.classList.remove('cm-menu-open');
    player.requestLock?.();
  }

  function returnToTitle() {
    closeDrawer();
    ctx.range?.exit();
    enteringRange = false;
    ctx.game?.restart?.();
    hasStartedRun = false;
    enterTitleScene();
  }

  function replayIntroStandby() {
    closeDrawer();
    if (bootStatusSlot && overlayMsg && !bootStatusSlot.contains(overlayMsg)) {
      overlayMsg.classList.add('cm-boot__msg');
      bootStatusSlot.appendChild(overlayMsg);
    }
    overlay.classList.add('is-booting');
    overlay.dataset.mode = 'boot';
    if (overlayMsg) overlayMsg.textContent = 'Press any key or click to wake';
    const wake = (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener('keydown', wake, true);
      overlay.removeEventListener('click', wake, true);
      overlay.classList.remove('is-booting');
      overlay.dataset.mode = 'title';
    };
    setTimeout(() => {
      window.addEventListener('keydown', wake, true);
      overlay.addEventListener('click', wake, true);
    }, 250);
  }

  function showPauseMenu() {
    mode = 'pause';
    overlay.dataset.mode = 'pause';
    overlay.classList.remove('hidden', 'is-booting');
    document.body.classList.add('cm-menu-open');
    activeIndex = 0;
    renderNav();
  }

  ctx.session?.subscribe(state => {
    if (state.phase === 'playing') {
      if (inSquad) return; // roster update during a run
      inSquad = true;
      enteringForest = true;
      closeDrawer();
      ctx.range.exit();
      exitTitleScene();
      ctx.game.restart();
      ctx.multiplayer.begin();
      hasStartedRun = true;
      // Network events can't acquire pointer lock. Keep the menu visible until a click succeeds.
      showPauseMenu();
    } else if (inSquad) {
      inSquad = false;
      enteringForest = false;
      if (document.pointerLockElement === ctx.canvas) document.exitPointerLock();
      ctx.multiplayer.end();
      returnToTitle();
      if (state.error) openDrawer('multiplayer');
    } else if (activeDrawer === 'multiplayer') {
      renderLobby(drawerBody, ctx.session);
    }
  });

  // ---- React to pointer lock changes (Esc during gameplay -> clean Canopy Pause Menu) ----
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === ctx.canvas;
    if (locked) {
      // A pending request can resolve just after the server disconnected us.
      if (mode === 'title') {
        document.exitPointerLock();
        overlay.classList.remove('hidden');
        return;
      }
      enteringForest = enteringRange = false;
      mode = 'game';
      overlay.dataset.mode = 'game';
      overlay.classList.add('hidden');
      document.body.classList.remove('cm-menu-open');
      closeDrawer();
      return;
    }
    // The pack deliberately frees the mouse for dragging.
    if (ctx.inventory?.open) return;
    if (bypassMenu || (player.isDead && !inSquad) || mode === 'boot' || mode === 'title') return;
    if (hasStartedRun) showPauseMenu();
  });

  // ---- Keyboard + mouse parallax handlers ----
  window.addEventListener('mousemove', (e) => {
    if (mode !== 'title') return;
    mouseNX = (e.clientX / window.innerWidth) * 2 - 1;
    mouseNY = (e.clientY / window.innerHeight) * 2 - 1;
  });

  // Keep Tab inside the lobby instead of opening the tuning panel, and don't trigger debug keys.
  window.addEventListener('keydown', (e) => {
    if (activeDrawer !== 'multiplayer') return;
    e.stopPropagation();
    if (e.code === 'Escape') {
      e.preventDefault();
      closeDrawer();
    } else if (e.code === 'Tab') {
      e.preventDefault();
      const fields = [...drawerEl.querySelectorAll('button:enabled, input:enabled')];
      const i = fields.indexOf(document.activeElement);
      fields[(i + (e.shiftKey ? -1 : 1) + fields.length) % fields.length].focus();
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    if (mode !== 'title' && mode !== 'pause') return;
    if (document.body.classList.contains('tune-open')) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;

    if (e.code === 'Escape' && activeDrawer) {
      e.preventDefault();
      closeDrawer();
      return;
    }
    if (activeDrawer) return;

    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      setActiveIndex(activeIndex + 1);
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      setActiveIndex(activeIndex - 1);
    } else if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      currentButtons[activeIndex]?.item.action();
    }
  });

  // ---- Boot progression -> smoothly reveal the Live 3D Watchtower Title Scene ----
  if (!bypassMenu) {
    player.setInvulnerable?.(true);
    if (ctx.zombieVoices?.settings) {
      savedVoicesEnabled = ctx.zombieVoices.settings.enabled;
      ctx.zombieVoices.settings.enabled = false;
    }
    ctx.hud?.classList.add('cm-hud-hidden');
    document.body.classList.add('cm-menu-open');
    // Immediately place camera at watchtower behind the boot veil so shaders/trees compile on-location
    if (hasWatchtower) {
      wtTower?.build(1);
      applyTitleCamera(camera, 0);
      player.setViewOverride((cam, dt) => applyTitleCamera(cam, dt));
    }
    const readyP = ctx.ready ?? Promise.resolve();
    readyP.then(() => {
      if (mode !== 'boot') return;
      enterTitleScene();
      if (params.get('range') === '1') startRange({ fromURL: true });
      else setTimeout(() => ctx.range.prepare().catch(() => {}), 1500); // ready before the click
    });
  }

  // ---- Per-frame update: keep menu zombies shambling peacefully inside the watchtower clearing ----
  function update(/* dt, elapsed */) {
    if (mode !== 'title' || !wtCenter || !menuZombies.length) return;
    const maxR = 13.5;
    for (const zb of menuZombies) {
      if (!zb.isAlive) continue;
      // Prevent aggro or loud chase beats while on the title screen
      if (zb.aggro || zb.state === 'chase' || zb.state === 'scream' || zb.state === 'attack') {
        zb.aggro = false;
        const pt = pickClearingPoint(4.8, 11.2);
        zb.wanderTarget = { x: pt.x, z: pt.z };
        zb.setState('wander');
        zb.playLocomotion?.(true, 0.35);
        continue;
      }
      // Keep wandering zombies tethered around the watchtower footings & lights
      const dx = zb.position.x - wtCenter.x;
      const dz = zb.position.z - wtCenter.z;
      if (dx * dx + dz * dz > maxR * maxR) {
        const pt = pickClearingPoint(4.6, 9.8);
        zb.wanderTarget = { x: pt.x, z: pt.z };
        if (zb.state !== 'wander') {
          zb.setState('wander');
          zb.playLocomotion?.(true, 0.4);
        }
      }
    }
  }

  return {
    get active() { return mode === 'title' || mode === 'pause' || mode === 'boot'; },
    get mode() { return mode; },
    pause: showPauseMenu,
    enterTitle: enterTitleScene,
    startSinglePlayer,
    startRange,
    openDrawer,
    closeDrawer,
    update,
  };
}
