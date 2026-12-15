// Interaction prompt (DOM): "[E]  HOLD — START GENERATOR" with a progress ring around the key cap.
// Shared by every interactable (generator, gun, belt crates, ammo boxes). Self-contained <style>.
//
//   const p = createPrompt(hudEl)
//   p.set(text | null, { key = 'E', hold = false, progress = 0..1, state: ''|'muted'|'warn' })
//   p.update(dt)    (fades)          p.dispose()
const CSS = `
.ia-prompt { position: absolute; left: 50%; top: 62%; transform: translate(-50%, 4px); display: flex; align-items: center; gap: 12px;
  font: 500 13px/1 var(--p112-font-sans); letter-spacing: .2em; text-transform: uppercase; color: var(--silver);
  padding: 7px 16px 7px 8px; background: rgba(8,10,12,.55); border: 1px solid rgba(214,218,220,.18); border-radius: 3px;
  opacity: 0; transition: opacity .15s, transform .15s; pointer-events: none; white-space: nowrap; text-shadow: 0 0 6px rgba(0,0,0,.9); }
.ia-prompt.is-on { opacity: 1; transform: translate(-50%, 0); }
.ia-prompt__key { position: relative; width: 30px; height: 30px; flex: none; }
.ia-prompt__key svg { position: absolute; inset: 0; transform: rotate(-90deg); }
.ia-prompt__key circle { fill: none; stroke-width: 2.8; }
.ia-prompt__key .bg { stroke: rgba(214,218,220,.16); }
.ia-prompt__key .fg { stroke: var(--amber); stroke-linecap: round; transition: stroke .2s; }
.ia-prompt__key b { position: absolute; inset: 7px; display: grid; place-items: center; font: 500 11px/1 var(--mono); border: 1px solid #d6dadc80; color: var(--silver); letter-spacing: 0; }
.ia-prompt__hold { font-size: 9px; opacity: .55; margin-right: -4px; }
.ia-prompt.is-muted { color: rgba(214,218,220,.6); }
.ia-prompt.is-muted .ia-prompt__key b { color: rgba(214,218,220,.5); }
.ia-prompt.is-muted .ia-prompt__key .fg { stroke: rgba(214,218,220,.3); }
.ia-prompt.is-warn { color: var(--amber); border-color: rgba(232,179,90,.35); }
.ia-prompt.is-warn .ia-prompt__key b { color: var(--amber); }
.ia-prompt.is-warn .ia-prompt__key .fg { stroke: var(--amber); }
.ia-prompt.is-holding .ia-prompt__key b { color: #fff; }
`;

const C = 2 * Math.PI * 12.5;

export function createPrompt(hudEl) {
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc?.createElement || !hudEl) return { set() {}, update() {}, dispose() {}, get text() { return ''; }, get progress() { return 0; } };
  if (!doc.getElementById('ia-prompt-style')) {
    const s = doc.createElement('style'); s.id = 'ia-prompt-style'; s.textContent = CSS; doc.head.appendChild(s);
  }
  const root = doc.createElement('div');
  root.className = 'ia-prompt';
  root.innerHTML = `<span class="ia-prompt__key"><svg viewBox="0 0 30 30"><circle class="bg" cx="15" cy="15" r="12.5"/><circle class="fg" cx="15" cy="15" r="12.5" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/></svg><b>E</b></span><span class="ia-prompt__hold"></span><span class="ia-prompt__text"></span>`;
  hudEl.appendChild(root);
  const fg = root.querySelector?.('.fg');
  const keyEl = root.querySelector?.('b');
  const holdEl = root.querySelector?.('.ia-prompt__hold');
  const textEl = root.querySelector?.('.ia-prompt__text');
  const st = { text: '', key: 'E', hold: null, prog: -1, state: null, on: false, holding: null };

  function set(text, o = {}) {
    const on = !!text;
    if (on !== st.on) { st.on = on; root.classList.toggle('is-on', on); }
    if (!on) return;
    if (text !== st.text) { st.text = text; if (textEl) textEl.textContent = text; }
    const key = o.key ?? 'E';
    if (key !== st.key) { st.key = key; if (keyEl) keyEl.textContent = key; }
    const hold = o.hold ? 'Hold' : '';
    if (hold !== st.hold) { st.hold = hold; if (holdEl) holdEl.textContent = hold; }
    const p = Math.round(Math.max(0, Math.min(1, o.hold ? o.progress ?? 0 : 1)) * 200) / 200;
    if (p !== st.prog) { st.prog = p; fg?.setAttribute('stroke-dashoffset', (C * (1 - p)).toFixed(2)); }
    const state = o.state ?? '';
    if (state !== st.state) { st.state = state; root.classList.toggle('is-muted', state === 'muted'); root.classList.toggle('is-warn', state === 'warn'); }
    const holding = !!(o.hold && o.progress > 0);
    if (holding !== st.holding) { st.holding = holding; root.classList.toggle('is-holding', holding); }
  }
  return {
    set, update() {},
    get text() { return st.on ? st.text : ''; },
    get progress() { return st.prog; },
    get visible() { return st.on; },
    root,
    dispose() { root.remove(); },
  };
}
