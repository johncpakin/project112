// Reuse the title drawer. The session owns room membership and the server decides when to start.
export function renderLobby(body, session) {
  const { phase, code, error, id, players, lanUrl } = session.state;
  const find = (selector) => body.querySelector(selector);
  const previousFocus = document.activeElement.id;
  const previousCode = find('#cm-room-code:not([readonly])')?.value ?? '';
  if (phase === 'lobby') {
    const host = id === 1;
    const ready = players.find(p => p.id === id)?.ready;
    const canStart = players.length >= 2 && players.every(p => p.ready);
    body.innerHTML = `
      <h3 class="cm-drawer__title">Expedition lobby</h3>
      <div class="cm-field">
        <label for="cm-room-code">INVITE CODE</label>
        <div class="cm-field__row">
          <input id="cm-room-code" type="text" readonly />
          <button type="button" class="cm-btn-ghost" id="cm-copy-code">Copy code</button>
        </div>
      </div>
      <p class="cm-drawer__desc cm-lobby-address"></p>
      <div class="cm-lobby-slots" aria-label="Squad"></div>
      <p class="cm-drawer__desc" role="status"></p>
      <div class="cm-field__row">
        <button type="button" class="cm-btn-ghost cm-primary" id="${host ? 'cm-start' : 'cm-ready'}"></button>
        <button type="button" class="cm-btn-ghost" id="cm-leave">${host ? 'Close lobby' : 'Leave lobby'}</button>
      </div>`;
    const input = find('#cm-room-code');
    input.value = code;
    input.addEventListener('click', () => input.select());
    find('#cm-copy-code').addEventListener('click', e => copyCode(input, e.currentTarget));
    const address = find('.cm-lobby-address');
    address.textContent = lanUrl
      ? 'Open ' + lanUrl + ' on the same network and enter the code in Multiplayer.'
      : 'Open this game in another window or use the server’s LAN address on another computer. Enter the code in Multiplayer.';

    const slots = find('.cm-lobby-slots');
    for (let slot = 1; slot <= 4; slot++) {
      const p = players.find(player => player.id === slot);
      const row = document.createElement('div');
      row.className = 'cm-slot' + (p ? ' is-filled' : '') + (p?.ready ? ' is-ready' : '');
      row.innerHTML = `<span>0${slot}</span><strong></strong><em></em>`;
      row.querySelector('strong').textContent = p ? p.name + (slot === id ? ' · You' : '') : 'Open slot';
      row.querySelector('em').textContent = !p ? '—' : slot === 1 ? 'Host' : p.ready ? 'Ready' : 'Waiting';
      slots.appendChild(row);
    }
    const action = find('.cm-primary');
    const status = find('[role="status"]');
    if (host) {
      status.textContent = canStart ? 'Everyone is ready.' : players.length === 1 ?
        'Waiting for a teammate. You need at least two players.' : 'Waiting for everyone to ready up.';
      action.textContent = 'Start run';
      action.disabled = !canStart;
      action.addEventListener('click', () => session.start());
    } else {
      status.textContent = ready ? 'You’re ready. Waiting for the host to start.' : 'Ready up when you’re set to enter the forest.';
      action.textContent = ready ? 'Unready' : 'Ready up';
      action.setAttribute('aria-pressed', String(ready));
      action.addEventListener('click', () => session.ready(!ready));
    }
    find('#cm-leave').addEventListener('click', () => session.leave());
    const next = document.getElementById(previousFocus);
    const defaultFocus = action.disabled ? find('#cm-copy-code') : action;
    const preserveFocus = body.contains(next) && !next.disabled && next !== input;
    (preserveFocus ? next : defaultFocus).focus({ preventScroll: true });
  } else {
    body.innerHTML = `
      <h3 class="cm-drawer__title">Local multiplayer</h3>
      <p class="cm-drawer__desc">Explore the forest together. The host leads the campaign. Use two windows on this computer or open the same server on your local network.</p>
      <button type="button" class="cm-btn-ghost cm-primary" id="cm-host">Host lobby</button>
      <div class="cm-lobby-or">or</div>
      <form class="cm-field">
        <label for="cm-room-code">JOIN WITH AN INVITE CODE</label>
        <div class="cm-field__row">
          <input id="cm-room-code" type="text" inputmode="numeric" placeholder="6 digits" autocomplete="off" spellcheck="false" required />
          <button type="submit" class="cm-btn-ghost" id="cm-join">Join lobby</button>
        </div>
      </form>`;
    const input = find('#cm-room-code');
    input.value = previousCode;
    find('#cm-host').addEventListener('click', () => session.host());
    find('form').addEventListener('submit', e => {
      e.preventDefault();
      session.join(input.value);
    });
    if (phase === 'connecting') {
      body.querySelectorAll('button, input').forEach(el => { el.disabled = true; });
      find(previousFocus === 'cm-host' ? '#cm-host' : '#cm-join').textContent = 'Connecting…';
      body.closest('.cm-drawer').querySelector('.cm-drawer__close').focus();
    } else if (error && previousCode) {
      input.select();
    } else {
      find('#cm-host').focus({ preventScroll: true });
    }
  }
  if (error) {
    const notice = document.createElement('div');
    notice.className = 'cm-drawer__note';
    notice.setAttribute('role', 'alert');
    notice.textContent = error;
    body.appendChild(notice);
    notice.scrollIntoView({ block: 'nearest' });
  }
}

async function copyCode(input, button) {
  let copied = false;
  try {
    await navigator.clipboard.writeText(input.value);
    copied = true;
  } catch {
    // Plain HTTP on LANs often lacks the async Clipboard API. Keep it selected for manual copy.
    if (!input.isConnected) return;
    input.focus();
    input.select();
    try { copied = document.execCommand('copy'); } catch {}
  }
  button.textContent = copied ? 'Copied' : 'Copy manually';
  setTimeout(() => { button.textContent = 'Copy code'; }, 1800);
}
