// Signed aperture: -1 = Clench, 0 = the original Snarl, +1 = Gape.
// The teeth and both skin sections always get the same pair of weights.
export const jawControls = {
  breath: ['Breaths / min', 0, 60, 1, 18],
  twitch: ['Twitches / min', 0, 36, 1, 7],
  rest: ['Rest opening', 0, 100, 1, 42],
  gape: ['Maximum opening', 0, 100, 1, 100],
  response: ['Response speed', 0.5, 2, 0.1, 1],
  variation: ['Crowd variation', 0, 50, 1, 24],
};

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const unit = (x) => clamp(x, 0, 1);
const mix = (a, b, k) => a + (b - a) * k;
function smooth(a, b, t) {
  const k = unit((t - a) / (b - a));
  return k * k * (3 - 2 * k);
}

export function jawSettings(params) {
  const out = { motion: params.get('motion') !== 'off' };
  for (const [key, [, min, max, , initial]] of Object.entries(jawControls)) {
    const value = params.get(key);
    out[key] = value && Number.isFinite(+value) ? clamp(+value, min, max) : initial;
  }
  if (!params.has('rest')) {
    if (params.get('mouth') === 'clench') out.rest = 0;
    if (params.get('mouth') === 'gape') out.rest = 100;
  }
  return out;
}

// Cosmetic variation must never consume randomness from gameplay or the director.
export function jawProfile(settings, seed) {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const spread = settings.variation / 100;
  const offset = () => (random() * 2 - 1) * spread;
  return {
    breath: settings.breath * (1 + offset()),
    twitch: settings.twitch * (1 + offset()),
    rest: clamp(settings.rest + offset() * 50, 0, 100),
    gape: settings.gape * (1 - random() * spread * 0.5),
    response: settings.response * (1 + offset()),
    phase: random(),
    jitter: random(),
  };
}

function resting(p, clock, speed, depth) {
  const cycle = clock * p.breath * speed / 60 + p.phase;
  const breath = p.breath ? Math.sin(cycle * 6.283 + 0.32 * Math.sin(cycle * 2.79)) : 0;
  let value = p.rest / 50 - 1 + depth * breath;
  if (p.twitch > 0) {
    // One irregularly placed twitch per interval, sometimes a double snap.
    const period = 60 / p.twitch;
    const t = clock + p.jitter * period;
    const pulse = Math.sin(Math.floor(t / period) * 43.17 + p.phase * 32);
    const age = t % period - period * (0.45 + 0.24 * pulse);
    if (age >= 0 && age < 0.55) {
      const snap = smooth(0, 0.06, age) * (1 - smooth(0.11, 0.27, age));
      const echo = pulse > 0 ? smooth(0.24, 0.31, age) * (1 - smooth(0.32, 0.51, age)) : 0;
      value = mix(value, -1, 0.86 * snap + 0.5 * echo);
    }
  }
  return value;
}

function target(p, clock, clip, time, duration, state, stagger, hit) {
  if (state === 'dead' || state === 'sinking') return 0;
  if (state === 'dying') return 0.19;
  if (stagger > 0 || state === 'down' || state === 'knockdown' || state === 'stumble') return 0.19;
  const phase = unit(time / duration);
  if (clip === 'death' || clip === 'dying') return 0.28 * (1 - smooth(0.18, 0.7, phase));
  if (clip === 'scream') {
    const idle = resting(p, clock, 1, 0.14);
    const open = mix(idle, 1, smooth(0, 0.15, phase));
    const close = mix(open, -1, smooth(0.57, 0.71, phase));
    return mix(close, idle, smooth(0.75, 0.91, phase));
  }
  if (clip === 'bite' || state === 'feed') {
    const cycle = time * 1.45 % 1;
    return 1 - 2 * smooth(0.28, 0.45, cycle) * (1 - smooth(0.59, 0.98, cycle));
  }
  if (clip === 'attack' || clip === 'attack_2' || clip === 'neck_bite' || clip === 'bite_2') {
    const contact = hit ?? duration * 0.45;
    const lead = time - contact;
    const open = mix(0, 1, smooth(-0.65, -0.2, lead));
    return mix(mix(open, -1, smooth(-0.13, 0, lead)), 0, smooth(0.15, 0.54, lead));
  }
  if (clip === 'run' || clip === 'crawl_run') return 0.29 + resting(p, clock, 2.2, 0.39) * 0.61;
  if (clip === 'walk' || clip === 'crawl') return 0.13 + resting(p, clock, 1.35, 0.23) * 0.85;
  if (clip === 'agonize') return 0.32 + 0.47 * Math.sin(time * 5);
  return resting(p, clock, 1, 0.2);
}

export function writeJaw(meshes, value) {
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i];
    const keys = mesh.morphTargetDictionary;
    if (keys?.Clench === undefined || keys.Gape === undefined) continue;
    mesh.morphTargetInfluences[keys.Clench] = Math.max(0, -value);
    mesh.morphTargetInfluences[keys.Gape] = Math.max(0, value);
  }
}

export function advanceJaw(face, meshes, dt, clock, action, state, stagger, hit, strength = 1) {
  const clip = action?.getClip();
  const p = face.profile;
  const wanted = target(p, clock, clip?.name, action?.time ?? 0, clip?.duration || 1, state, stagger, hit);
  const limit = p.gape / 50 - 1;
  const rate = (wanted < face.value ? 22 : 13) * p.response;
  face.value = Math.min(limit, mix(face.value, clamp(wanted, -1, limit), 1 - Math.exp(-rate * dt)));
  writeJaw(meshes, face.value * strength);
}
