// Local plan of the tower. Rotate the whole plan with the view so the top
// always points ahead, even when the player is looking straight down.
export function createTowerRadar(parent, camp, player, zombies) {
  if (!parent) return null;
  const tower = camp.features.tower;
  const canvas = document.createElement('canvas');
  canvas.width = 368; canvas.height = 424;
  canvas.className = 'tower-radar';
  canvas.hidden = true;
  canvas.setAttribute('aria-label', 'Watchtower threats and support integrity');
  const g = canvas.getContext('2d');
  parent.appendChild(canvas);
  const red = '#ff725b', gold = '#ffce73', white = '#ebf1ec';
  const scale = 7.6, c = camp.position;
  const X = p => (p.x - c.x) * scale, Z = p => (p.z - c.z) * scale;
  let wait = 0;
  function text(str, x, y, color, align = 'left') {
    g.font = 'bold 10px ui-monospace, Menlo, monospace';
    g.textAlign = align; g.fillStyle = color;
    g.fillText(str, x, y);
  }
  function update(dt, integrity) {
    wait -= dt;
    if (!canvas.hidden && wait > 0) return;
    canvas.hidden = false;
    wait = 1 / 20;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, 184, 212);
    const color = integrity <= 35 ? red : integrity <= 65 ? gold : white;
    text('TOWER', 12, 19, white);
    text(integrity + '%', 172, 19, color, 'right');
    g.fillStyle = '#ffffff2a'; g.fillRect(12, 26, 160, 3);
    g.fillStyle = color; g.fillRect(12, 26, 1.6 * integrity, 3);
    g.save();
    g.translate(92, 108);
    g.rotate(player.yaw);
    const r = tower.floor.edge * scale;
    g.fillStyle = '#abcbda14'; g.fillRect(-r, -r, r * 2, r * 2);
    g.strokeStyle = '#aecad26b'; g.lineWidth = 1; g.strokeRect(-r, -r, r * 2, r * 2);
    g.setLineDash([3, 3]); g.strokeRect(-27, -27, 54, 54); g.setLineDash([]);
    for (const p of tower.supports) {
      g.fillStyle = '#b4b3a6'; g.fillRect(X(p) - 2, Z(p) - 2, 4, 4);
    }
    const x = X(player.position), z = Z(player.position);
    g.rotate(-player.yaw);
    let base = 0, climbing = 0;
    const cos = Math.cos(player.yaw), sin = Math.sin(player.yaw);
    for (const b of zombies.list) {
      if (!b.isAlive) continue;
      const breaker = b.huntTarget?.id === 'support';
      if (breaker) base++;
      if (b.climb) climbing++;
      const dx = X(b.position), dz = Z(b.position);
      const k = Math.min(1, 72 / (Math.hypot(dx, dz) || 1));
      const bx = k * (dx * cos - dz * sin), bz = k * (dx * sin + dz * cos);
      g.lineWidth = 2;
      if (b.climb) {
        g.strokeStyle = gold;
        g.beginPath(); g.moveTo(bx - 4, bz + 2); g.lineTo(bx, bz - 2); g.lineTo(bx + 4, bz + 2); g.stroke();
      } else {
        g.fillStyle = breaker ? red : b.floor ? '#fff' : '#a2afb5';
        g.beginPath(); g.arc(bx, bz, breaker ? 3.6 : 2.3, 0, Math.PI * 2); g.fill();
      }
    }
    g.translate(x * cos - z * sin, x * sin + z * cos);
    g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(0, 3); g.lineTo(-5, 5); g.closePath();
    g.strokeStyle = '#0c1618'; g.stroke(); g.fillStyle = '#81f6e7'; g.fill();
    g.restore();
    text('● BASE ' + base, 12, 200, red);
    text('⌃ CLIMB ' + climbing, 172, 200, gold, 'right');
  }
  return { update, hide() { canvas.hidden = true; }, dispose() { canvas.remove(); } };
}
