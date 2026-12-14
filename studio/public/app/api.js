// Browser client for the Creature Lab server (studio/server.js). Relative URLs; every call is async
// and throws Error(message) with the server's message on failure.

async function call(method, url, body, type) {
  let res;
  try {
    res = await fetch(url, { method, body, headers: type ? { 'Content-Type': type } : undefined, cache: 'no-store' });
  } catch (e) {
    throw new Error(`Studio server unreachable (${e.message}). Is "npm run studio" running?`);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error((data && data.error) || text || `${method} ${url} failed (${res.status})`);
  return data;
}
const enc = encodeURIComponent;

export const api = {
  info: () => call('GET', '/api/info'),
  creatures: () => call('GET', '/api/creatures'),
  saveCreature: (doc) => call('PUT', `/api/creatures/${enc(doc.id)}`, JSON.stringify(doc), 'application/json'),
  deleteCreature: (id) => call('DELETE', `/api/creatures/${enc(id)}`),
  duplicateCreature: (id, to, name) => {
    const qs = new URLSearchParams();
    if (to) qs.set('to', to);
    if (name) qs.set('name', name);
    return call('POST', `/api/creatures/${enc(id)}/duplicate?${qs}`);
  },
  uploadTake: (creatureId, name, arrayBuffer) =>
    call('POST', `/api/takes/${enc(creatureId)}?name=${enc(name || 'take')}`, arrayBuffer, 'audio/wav'),
  takeUrl: (creatureId, file) => `/takes/${enc(creatureId)}/${enc(file)}`,
  deleteTake: (creatureId, file) => call('DELETE', `/api/takes/${enc(creatureId)}/${enc(file)}`),
  game: () => call('GET', '/api/game'),
  addCharacter: (id) => call('POST', `/api/game/${enc(id)}`),
  exports: (creatureId) => call('GET', `/api/exports/${enc(creatureId)}`),
  exportSound: (creatureId, name, format, arrayBuffer) =>
    call('POST', `/api/exports/${enc(creatureId)}?name=${enc(name)}&format=${enc(format || 'wav')}`, arrayBuffer, 'audio/wav'),
  deleteExport: (creatureId, file) => call('DELETE', `/api/exports/${enc(creatureId)}/${enc(file)}`),
  exportUrl: (creatureId, file) => `/exports/${enc(creatureId)}/${enc(file)}`,
};

export default api;
