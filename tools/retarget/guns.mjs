// How each campaign gun borrows a performance. Prop frame: metres, -Z to the muzzle, +Y up, origin in the grip.
//   donor     whose movement it is           clips   name -> [donor clip, from, to]
//   fwd, up   the donor gun's barrel and top in its own bone space
//   support, mag, rack   where OUR gun wants the hand's centre in each hold
//   rackHand  which hand works the action    travel  how far our part moves (m)
import { PACKS } from '../weapons_packs.mjs';
const same = (...names) => Object.fromEntries(names.map((n) => [n, [n]]));
const y = [0, 1, 0], z = [0, 0, 1];

const span = ([src, from, to]) => ({ src, from, to });
const bolt = (shut) => [[0, 0], [0.12, 0], [0.22, 1], [shut, 1], [shut + 0.09, 0], [9, 0]];
const overTop = () => ({
  src: 'rig|Reload_Empty', handMag: [0.5, 1.95],
  warp: [[0, 3.5], [0.5, 2.62], [0.95, 2.66], [1.5, 2.66], [1.95, 2.62], [2.1, 2.62], [2.7, 3.5]],
  carry: [[0, [0, 0, 0]], [0.52, [0, 0, 0]], [0.72, [-0.03, 0.05, 0.03]], [1.0, [-0.24, -0.12, 0.12]], [1.2, [-0.3, -0.3, 0.16]], [1.45, [-0.24, -0.12, 0.12]], [1.72, [-0.02, 0.05, 0.02]], [1.92, [0, 0, 0]], [2.7, [0, 0, 0]]],
});

export const GUNS = {
  pistol: { donor: 'pistol', gripL: [0, -0.02, -0.012], fwd: [0, 0.285, 0.958], up: [0, 0.958, -0.285], clips: { ...same('idle', 'walk', 'fire'), reload: ['reload_easy'], reload_full: ['reload_full'] }, mag: [0, -0.05, 0.012], loose: true, rackIs: 'slide', travel: 0.034, donorTravel: 0.033, supportIs: 'none' },
  ember: { donor: 'ember', gripL: [0, -0.02, -0.012], fwd: z, up: y, clips: PACKS.ember.clips, mag: [0, -0.05, 0.012], loose: true, rackIs: 'slide', travel: 0.03, donorTravel: 0.049, supportIs: 'none' },
  uzi: { donor: 'uzi', gripL: [0, 0.042, -0.152], fwd: z, up: y, clips: PACKS.uzi.clips, mag: [0, -0.1, 0.011], rackHand: 'L', rack: [0, 0.118, -0.025], travel: 0.045, donorTravel: 0.047 },
  mp5: { donor: 'mp5', gripL: [0, 0.047, -0.227], fwd: y, up: [-1, 0, 0], clips: PACKS.mp5.clips, mag: [0, -0.075, -0.13], rackHand: 'L', rack: [-0.028, 0.09, -0.16], travel: 0.05, donorTravel: 0.058 },
  p90: { donor: 'uzi', gripL: [0, 0.005, -0.148], fwd: z, up: y, mag: [0, 0.083, 0.044], rackHand: 'L', rack: [0, 0.099, 0.03], travel: 0, donorTravel: 0.047, clips: { ...PACKS.uzi.clips, inspect: PACKS.uzi.clips.inspect,
    // The Uzi's reach over the top is the right hand for a magazine that lies on the roof. It takes the
    // magazine off, brings a full one back and presses it down.
    reload: overTop(1), reload_full: overTop(1) } },
  ak: { donor: 'ak', gripL: [0, 0.065, -0.297], fwd: y, up: [0, 0, -1], clips: same('idle', 'walk', 'run', 'draw', 'fire', 'reload', 'reload_alt', 'reload_full'), mag: [0, -0.075, -0.15], rackHand: 'L', rack: [0.035, 0.074, -0.098], travel: 0.062, donorTravel: 0.075 },
  m4a1: { donor: 'm4a1', gripL: [0, 0.069, -0.307], fwd: z, up: y, clips: PACKS.m4a1.clips, mag: [0, -0.075, -0.13] },
  garand: { donor: 'double', gripL: [0, 0.069, -0.293], fwd: z, up: y, stock: true, rackIs: 'slide', travel: 0.052, upright: true,
    // The hand that feeds the open breech feeds the clip instead, tipped over to push down through the top.
    hinge: [0, 0.066, -0.092], hingeGain: 1.35, seat: [0, 0.066, -0.092], clips: { ...PACKS.double.clips,
      fire: { ...span(PACKS.double.clips.fire), rack: [[0, 0], [0.03, 1], [0.1, 0], [9, 0]] },
      reload_one: { ...span(PACKS.double.clips.reload_one), rack: bolt(2.0) }, reload_full: { ...span(PACKS.double.clips.reload_full), rack: bolt(1.9) } } },
  double: { donor: 'double', gripL: [0, 0.048, -0.29], fwd: z, up: y, clips: PACKS.double.clips, rackIs: 'hinge', hinge: [0, 0.043, -0.115], seat: [0.018, 0.075, -0.148], seat2: [-0.018, 0.075, -0.148], stock: true, supportIs: 'moving', shell: true },
  pump: { donor: 'pump', gripL: [0, 0.042, -0.326], fwd: [0, 0.802, 0.597], up: [0, 0.597, -0.802], clips: { ...PACKS.pump.clips, reload_one: { src: PACKS.pump.clips.reload_one[0], pinch: { from: 0.6, at: 1.34, every: 1.333, until: 5.5 } } }, rackIs: 'forend', travel: 0.071, donorTravel: 0.046, homeAt: ['reload_one', 1.34], seat: [0, 0.052, -0.13], pinched: true, port: [0, 0.004, -0.13], stock: true, supportIs: 'moving', shell: true },
  auto: { donor: 'saiga9', gripL: [0, 0.036, -0.306], fwd: [0, -1, 0], up: z, clips: PACKS.saiga9.clips, mag: [0, -0.05, -0.123], rackHand: 'R', rack: [-0.035, 0.091, -0.118], travel: 0.06, donorTravel: 0.057 },
  sniper: { donor: 'sniper', gripL: [0, 0.064, -0.303], fwd: [0, 0.782, 0.624], up: [0, 0.624, -0.782], clips: same('idle', 'walk', 'fire', 'fire_scoped', 'reload', 'reload_full'), mag: [0, -0.04, -0.113], rackIs: 'turnbolt', rackHand: 'R', rack: [0.055, 0.08, 0.03], travel: 0.07, donorTravel: 0.048, boltAxis: [0.012, 0.084], boltLift: 0.85 },
};
