// Local +Z is the approach side. Reserve yards before the terrain and
// forest are generated so clients agree on every wall, tree and path.
function yard(id, x, z, yaw, w, d) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return {
    id, x, z, yaw, w, d,
    point(u, v) { return { x: x + c * u + s * v, z: z - s * u + c * v }; },
    distance(px, pz) {
      const dx = px - x, dz = pz - z;
      return Math.max(Math.abs(c * dx - s * dz) - w, Math.abs(s * dx + c * dz) - d);
    },
  };
}

export function planLandmarks(camps) {
  const plans = [
    yard('ash-house', -24, -110, -0.38, 5, 6.5),
    yard('relay-station', 65.5, -4.9, 2.31, 7.7, 7.4),
    yard('motor-pool', 80, 32.6, -0.13, 10.6, 6.7),
  ];
  // Off the wave lanes and clear of the approach on each of the seven spokes.
  const outward = { survivor: 0, generator: 0, military: -20, lakeside: 0, bridge: 90, lodge: -90, watchtower: 180 };
  for (const camp of camps) {
    const a = outward[camp.id] * Math.PI / 180;
    const dx = Math.cos(a), dz = Math.sin(a);
    const offset = camp.id === 'generator' ? 34 : 36;
    const pad = yard(camp.id, camp.x + dx * offset, camp.z + dz * offset, Math.atan2(-dx, -dz), 12.7, 9);
    pad.exit = true;
    // A short path from the perimeter to the threshold.
    const rectangle = pad.distance;
    pad.distance = (x, z) => {
      const u = (x - pad.x) * dz - (z - pad.z) * dx;
      const v = (pad.x - x) * dx + (pad.z - z) * dz;
      return Math.min(rectangle(x, z), Math.max(Math.abs(u) - 2.9, 5 - v, v - (offset - camp.radius + 3)));
    };
    plans.push(pad);
  }
  return plans;
}
