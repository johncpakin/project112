// Crosshair hit marker (DOM, owned by the weapons module; injected into ctx.hud with its own <style>).
// hit: white X; headshot: larger orange X; kill: red X that pops bigger and lingers.
const CSS = `
.wpn-hitmarker { position: absolute; left: 50%; top: 50%; width: 0; height: 0; pointer-events: none; z-index: 6; opacity: 0; }
.wpn-hitmarker i { position: absolute; left: -1px; top: 0; width: 2px; height: 9px; background: #fff;
  box-shadow: 0 0 2px rgba(0,0,0,0.9); border-radius: 1px; transform-origin: 1px 0; }
.wpn-hitmarker i:nth-child(1) { transform: rotate(45deg) translateY(6px); }
.wpn-hitmarker i:nth-child(2) { transform: rotate(135deg) translateY(6px); }
.wpn-hitmarker i:nth-child(3) { transform: rotate(225deg) translateY(6px); }
.wpn-hitmarker i:nth-child(4) { transform: rotate(315deg) translateY(6px); }
.wpn-hitmarker.is-head i { background: #ffb347; height: 11px; }
.wpn-hitmarker.is-kill i { background: #ff3b30; height: 13px; width: 3px; }
.wpn-hitmarker.anim { animation: wpn-hm 0.28s ease-out forwards; }
.wpn-hitmarker.anim.is-kill { animation: wpn-hm-kill 0.5s ease-out forwards; }
@keyframes wpn-hm { 0% { opacity: 1; transform: scale(1.35); } 30% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(1); } }
@keyframes wpn-hm-kill { 0% { opacity: 1; transform: scale(1.8) rotate(0deg); } 25% { opacity: 1; transform: scale(1.15); } 70% { opacity: 1; } 100% { opacity: 0; transform: scale(1.1); } }
.wpn-dry { position: absolute; left: 50%; top: calc(50% + 34px); transform: translateX(-50%); font: 600 11px/1 system-ui, sans-serif;
  letter-spacing: 0.18em; color: #ff6a5a; text-shadow: 0 0 4px #000; pointer-events: none; opacity: 0; transition: opacity 0.25s; }
.wpn-dry.visible { opacity: 0.9; }
`;

export function createHitMarker(hudEl) {
  const host = hudEl ?? document.body;
  if (!document.getElementById('wpn-style')) {
    const style = document.createElement('style');
    style.id = 'wpn-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  const el = document.createElement('div');
  el.className = 'wpn-hitmarker';
  for (let i = 0; i < 4; i++) el.appendChild(document.createElement('i'));
  host.appendChild(el);

  // small "EMPTY" / "RELOAD" tag under the crosshair
  const tag = document.createElement('div');
  tag.className = 'wpn-dry';
  host.appendChild(tag);
  let tagTimer = 0;

  // Pop animation via the Web Animations API — same keyframes / per-segment ease-out / fill as the CSS
  // `wpn-hm` / `wpn-hm-kill` (restarting those needed a forced synchronous layout on every hit).
  const E = 'ease-out';
  const KF = {
    hit: [{ opacity: 1, transform: 'scale(1.35)', offset: 0, easing: E }, { opacity: 1, transform: 'scale(1)', offset: 0.3, easing: E }, { opacity: 0, transform: 'scale(1)', offset: 1 }],
    kill: [{ opacity: 1, transform: 'scale(1.8) rotate(0deg)', offset: 0, easing: E }, { opacity: 1, transform: 'scale(1.15)', offset: 0.25, easing: E }, { opacity: 1, offset: 0.7, easing: E }, { opacity: 0, transform: 'scale(1.1)', offset: 1 }],
  };
  const anims = {};
  let running = null;
  function show(kind /* 'hit' | 'head' | 'kill' */) {
    el.classList.toggle('is-head', kind === 'head');
    el.classList.toggle('is-kill', kind === 'kill');
    if (!el.animate) return;
    const k = kind === 'kill' ? 'kill' : 'hit';
    if (running && running !== anims[k]) running.cancel();
    const a = anims[k];
    if (a) { a.cancel(); a.play(); } else anims[k] = el.animate(KF[k], { duration: k === 'kill' ? 500 : 280, fill: 'forwards' });
    running = anims[k];
  }

  function flashTag(text, seconds = 0.9) {
    tag.textContent = text;
    tag.classList.add('visible');
    tagTimer = seconds;
  }

  function update(dt) {
    if (tagTimer > 0) { tagTimer -= dt; if (tagTimer <= 0) tag.classList.remove('visible'); }
  }

  return { show, flashTag, update, dispose() { el.remove(); tag.remove(); } };
}
