// Shared by the game and Codex. Coordinates are metres east and south of the clearing.
// Each leg has an optional field task followed by a stronger patrol at the second stop.
const legs = [
  ['A', 'survivor', 'Survivor Camp', 9, -170, [14, -60, 'Ranger Post'], [-13, -111, 'Ash Hollow']],
  ['B', 'generator', 'Blackwood Generator Camp', 153, -68, [56, -15, 'Relay Shack'], [106, -64, 'Fuse Yard']],
  ['C', 'military', 'Checkpoint Echo', 100, 86, [43, 32, 'Roadblock'], [82, 46, 'Motor Pool']],
  ['D', 'lakeside', 'Lakeside Camp', -9, 168, [-9, 58, 'Creel Station'], [14, 118, 'Reed Blind']],
  ['E', 'bridge', 'Bridge Camp', -145, 105, [-60, 27, 'Survey Camp'], [-99, 83, 'Toll Gate']],
  ['F', 'lodge', 'Hunting Lodge', -169, -14, [-59, -9, 'Trap Line'], [-119, -30, 'Hide Rack']],
  ['G', 'watchtower', 'Fire Watchtower', -108, -146, [-37, -52, 'Signal Post'], [-87, -94, 'Firebreak']],
];

export const routes = legs.map(([letter, id, name, x, z, ...stops]) => ({
  letter, id, name, x, z,
  stops: stops.map(([x, z, name], i) => ({ id: letter + (i + 1), name, x, z, route: id })),
}));
export const links = [{ from: 'A1', to: 'B2' }, { from: 'C2', to: 'D2' }];
