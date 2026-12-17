module.exports = f => {
  const ball = f.companion('orb')?.position || f.here;
  const nearby = radius => f.foes.filter(enemy => f.dist(ball, enemy.position) <= radius);
  const caught = nearby(f.primitive('R', 'P21')?.radius || 410);
  if (caught.length >= 2 || caught.some(enemy => enemy.hp < enemy.maxHp * 0.6)) {
    if (f.cast('R', undefined, ball, 0, ball)) return;
  }
  if (nearby(f.reach('W') || 250).length && f.cast('W', undefined, ball, 0, ball)) return;
  if (f.enemy && f.cast('Q', f.enemy, f.cluster(320, f.reach('Q')) || f.enemy.position)) return;
  if (f.ally) f.cast('E', f.ally);
};
