(async () => { await sleep(500); b.health = 20; b.takeDamage(34, { part: "head", direction: { x: Math.sin(P.yaw) * -1, y: 0, z: -Math.cos(P.yaw) } }); await sleep(1700); })()
