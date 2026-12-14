// Scope overlay (DOM, owned by the weapons module; injected into ctx.hud below the other HUD widgets):
// black mask with a round lens, a soft dark vignette ring inside the lens edge, a faint lens tint and
// a thin duplex reticle (fine centre cross + thick outer posts + small mil dots). Opacity follows the
// scope-in amount; the weapon controller hides the view-model once it is opaque.
const CSS = `
.wpn-scope { position: absolute; inset: 0; pointer-events: none; opacity: 0; z-index: 0; --r: 41vmin; }
.wpn-scope.on { visibility: visible; }
.wpn-scope__mask { position: absolute; inset: 0;
  background: radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 0, rgba(0,0,0,0) calc(var(--r) * .80),
    rgba(0,0,0,.35) calc(var(--r) * .90), rgba(0,0,0,.82) calc(var(--r) * .975), #000 var(--r), #000 100%); }
.wpn-scope__glass { position: absolute; left: 50%; top: 50%; width: calc(var(--r) * 2); height: calc(var(--r) * 2);
  transform: translate(-50%, -50%); border-radius: 50%;
  background: radial-gradient(circle at 38% 32%, rgba(190,220,255,.06), rgba(120,160,140,.03) 45%, rgba(0,0,0,0) 70%); }
.wpn-scope svg { position: absolute; left: 50%; top: 50%; width: calc(var(--r) * 2); height: calc(var(--r) * 2); transform: translate(-50%, -50%); overflow: visible; }
.wpn-scope svg .fine { stroke: #0b0b0b; stroke-width: 1.1; vector-effect: non-scaling-stroke; }
.wpn-scope svg .post { fill: #0b0b0b; }
.wpn-scope svg .dot { fill: #0b0b0b; }
.wpn-scope svg .ctr { fill: #c8281e; }
`;

const RETICLE = (() => {
  // viewBox -100..100; lens radius = 100
  const posts = [
    '<rect class="post" x="-100" y="-1.6" width="62" height="3.2"/>',
    '<rect class="post" x="38" y="-1.6" width="62" height="3.2"/>',
    '<rect class="post" x="-1.6" y="38" width="3.2" height="62"/>',
    '<rect class="post" x="-1.6" y="-100" width="3.2" height="62"/>',
  ].join('');
  const fine = '<line class="fine" x1="-38" y1="0" x2="-1.2" y2="0"/><line class="fine" x1="1.2" y1="0" x2="38" y2="0"/>'
    + '<line class="fine" x1="0" y1="-38" x2="0" y2="-1.2"/><line class="fine" x1="0" y1="1.2" x2="0" y2="38"/>';
  let dots = '';
  for (let i = 1; i <= 4; i++) {
    const k = i * 7.5;
    dots += `<circle class="dot" cx="${k}" cy="0" r="0.75"/><circle class="dot" cx="${-k}" cy="0" r="0.75"/>`;
    dots += `<circle class="dot" cx="0" cy="${k}" r="0.75"/><circle class="dot" cx="0" cy="${-k}" r="0.75"/>`;
  }
  return posts + fine + dots + '<circle class="ctr" cx="0" cy="0" r="0.55"/>';
})();

export function createScopeOverlay(hudEl) {
  const host = hudEl ?? document.body;
  if (!document.getElementById('wpn-scope-style')) {
    const style = document.createElement('style');
    style.id = 'wpn-scope-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  const el = document.createElement('div');
  el.className = 'wpn-scope';
  el.innerHTML = `<div class="wpn-scope__glass"></div><svg viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid meet">${RETICLE}</svg><div class="wpn-scope__mask"></div>`;
  host.insertBefore(el, host.firstChild); // below the rest of the HUD
  let shown = -1;

  /** k: 0..1 scope-in amount; spec: def.scope (radius in vmin via spec.lensVmin). */
  function set(k, spec) {
    const v = Math.round(k * 100) / 100;
    if (v === shown) return;
    shown = v;
    el.style.opacity = String(v);
    el.style.display = v > 0 ? '' : 'none';
    if (spec?.lensVmin) el.style.setProperty('--r', spec.lensVmin + 'vmin');
    // the lens "opens" slightly as it comes up to the eye
    el.style.setProperty('transform', `scale(${(1.08 - 0.08 * v).toFixed(3)})`);
  }
  set(0);
  return { set, el, dispose() { el.remove(); } };
}
