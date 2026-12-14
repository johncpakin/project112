// No socket is opened until the player hosts or joins a room.
const idle = (error = '') => ({ phase: 'idle', code: '', id: 0, players: [], lanUrl: '', error });
const endpoint = () => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/__lobby';

export function createSession(url = endpoint()) {
  let socket = null;
  let timeout;
  let state = idle();
  const listeners = new Set(), messages = new Set();

  function publish(next) {
    state = next;
    for (const fn of listeners) fn(state);
  }

  function disconnect(error) {
    clearTimeout(timeout);
    const prev = socket;
    socket = null;
    prev?.close();
    publish(idle(error));
  }

  function send(type, data) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 128 * 1024 && (type === 'world' || type === 'pose')) return;
    socket.send(JSON.stringify({ type, data }));
  }

  function connect(action, code) {
    if (socket) return;
    if (action === 'join' && !/^\d{6}$/.test(code)) return publish(idle('Enter a six-digit room code.'));
    const unavailable = 'Could not reach the lobby. Use the same game server as your host.';
    try { socket = new WebSocket(url); }
    catch { return disconnect(unavailable); }
    const current = socket;
    timeout = setTimeout(() => disconnect(unavailable), 8000);
    current.onopen = () => {
      if (socket === current) send(action, code);
    };
    current.onclose = event => {
      if (socket !== current) return;
      const fallback = state.phase === 'connecting' ? unavailable : 'Lost connection to the room.';
      disconnect(event.code === 4000 ? event.reason : fallback);
    };
    current.onmessage = event => {
      if (socket !== current) return;
      const { type, data, from, ...rest } = JSON.parse(event.data);
      if (type === 'state') {
        clearTimeout(timeout);
        publish({ ...rest, error: '' });
      } else if (type === 'error') {
        publish({ ...state, error: rest.error });
      } else if (state.phase === 'playing') {
        for (const fn of messages) fn(type, data, from);
      }
    };
    publish({ ...idle(), phase: 'connecting' });
  }

  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    onMessage(fn) { messages.add(fn); return () => messages.delete(fn); },
    host() { connect('host'); },
    join(code) { connect('join', String(code).replace(/[\s-]/g, '')); },
    leave() { disconnect(); },
    ready(value) { send('ready', value); },
    start() { send('start'); },
    send,
  };
}
