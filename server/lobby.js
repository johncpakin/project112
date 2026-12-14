// One in-memory relay per Vite server. Clients authenticate their slot by keeping
// the original socket open. The host runs the simulation and owns the room.
import { randomInt } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

const MAX_PLAYERS = 4;
const MAX_PAYLOAD = 128 * 1024;
const SNAPSHOTS = new Set(['pose', 'world']);

function send(ws, packet, encoded = null) {
  if (ws.readyState !== WebSocket.OPEN) return;
  // A slow client can skip snapshots, but never silently lose a hit or roster change.
  if (ws.bufferedAmount > 4 * MAX_PAYLOAD) return ws.terminate();
  if (ws.bufferedAmount > MAX_PAYLOAD && SNAPSHOTS.has(packet.type)) return;
  ws.send(encoded ?? JSON.stringify(packet));
}

function connect(server) {
  const { httpServer } = server;
  if (!httpServer) return;
  const rooms = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });

  httpServer.on('upgrade', (req, socket, head) => {
    if (req.url !== '/__lobby') return; // leave Vite's HMR socket alone
    const origin = (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host;
    if (req.headers.origin && req.headers.origin !== origin) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, addPlayer);
  });

  function announce(room) {
    const players = [...room.members.values()].map(p => ({ id: p.id, name: p.name, ready: p.ready }));
    players.sort((a, b) => a.id - b.id);
    const lanUrl = server.resolvedUrls?.network.find(url =>
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(new URL(url).hostname)) ?? '';
    for (const { ws, id } of room.members.values()) {
      send(ws, { type: 'state', phase: room.phase, id, code: room.code, players, lanUrl });
    }
  }

  function addPlayer(ws) {
    let room;
    let id;
    let budget = 250, last = performance.now();
    const handshake = setTimeout(() => ws.close(4000, 'Lobby request timed out.'), 10000);
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(handshake);
      if (!room || rooms.get(room.code) !== room) return;
      room.members.delete(id);
      if (id === 1) {
        rooms.delete(room.code);
        for (const p of room.members.values()) p.ws.close(4000, 'The host left the room.');
      } else announce(room);
    });

    ws.on('message', (bytes, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      budget = Math.min(250, budget + (now - last) * 0.15) - 1;
      last = now;
      if (budget < 0) return ws.close(4000, 'Too many messages. Please reconnect.');
      let packet;
      try { if (!binary) packet = JSON.parse(bytes); } catch { /* invalid packet */ }
      if (typeof packet?.type !== 'string') return ws.close(4000, 'Invalid lobby message.');
      const { type, data } = packet;
      if (type !== 'world' && bytes.length > 4096) return ws.close(4000, 'Message too large.');

      if (!room) {
        clearTimeout(handshake);
        if (type === 'host') {
          let code;
          do { code = String(randomInt(100000, 1000000)); } while (rooms.has(code));
          room = { code, phase: 'lobby', members: new Map() };
          rooms.set(code, room);
        } else if (type === 'join') {
          const target = rooms.get(data);
          if (!target) return ws.close(4000, 'Room not found. Check the code and server address.');
          if (target.phase !== 'lobby') return ws.close(4000, 'This expedition has already started.');
          if (target.members.size >= MAX_PLAYERS) return ws.close(4000, 'This room is full.');
          room = target;
        } else return ws.close(4000, 'Create or join a room first.');
        id = 1;
        while (room.members.has(id)) id++;
        room.members.set(id, { ws, id, name: 'Survivor 0' + id, ready: id === 1 });
        return announce(room);
      }

      if (room.phase === 'lobby') {
        if (type === 'ready' && id !== 1 && typeof data === 'boolean') {
          room.members.get(id).ready = data;
        } else if (type === 'start' && id === 1) {
          if (room.members.size < 2 || [...room.members.values()].some(p => !p.ready)) {
            return send(ws, { type: 'error', error: 'At least one guest must join and all guests must be ready.' });
          }
          room.phase = 'playing';
        } else return;
        return announce(room);
      }

      // Only relay whitelisted game traffic. Never trust sender IDs from the wire.
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const host = id === 1;
      const toHost = type === 'hit' || type === 'camp';
      if (type !== 'pose' && type !== 'shot' && !(host ? type === 'world' || type === 'damage' : toHost)) return;
      const relay = { type, data, from: id };
      let encoded;
      try { encoded = JSON.stringify(relay); }
      catch { return ws.close(4000, 'Invalid game message.'); }
      for (const p of room.members.values()) {
        if (p.id !== id && (!toHost || p.id === 1)) send(p.ws, relay, encoded);
      }
    });
  }

  // Release slots after a machine sleeps or leaves the network without closing.
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, 15000);
  heartbeat.unref();
  httpServer.once('close', () => {
    clearInterval(heartbeat);
    sockets.close();
  });
}

export const lobby = { name: 'zf-lobby', configureServer: connect, configurePreviewServer: connect };
