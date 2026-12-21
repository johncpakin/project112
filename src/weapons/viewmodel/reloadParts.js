// Moving parts added to the static prop art. Metres in the prop's frame.
// `box` lifts existing geometry out of the body, `part` adds a new piece.
export const handles = {
  ak: { part: 'handle', at: [0.021, 0.074, -0.098] },
  mp5: { box: [[-0.045, 0.076, -0.18], [-0.006, 0.105, -0.139]] },
  uzi: { box: [[-0.03, 0.1, -0.045], [0.03, 0.13, -0.005]] },
  auto: { part: 'handle', at: [-0.03, 0.091, -0.118], flip: true },
  sniper: { part: 'turnbolt', at: [0.012, 0.084, 0.02] },
};
// Props whose ammunition is a separate piece rather than the Motion node.
// `seat` is where its centre rests when loaded and `lean` its tilt about X.
export const loose = {
  pistol: { part: 'pistolMag', seat: [0, -0.02, 0.006], lean: -0.27 },
  ember: { part: 'emberCell', seat: [0, -0.02, 0.006], lean: -0.27 },
  garand: { part: 'enbloc', seat: [0, 0.066, -0.092], lean: 0 },
};
