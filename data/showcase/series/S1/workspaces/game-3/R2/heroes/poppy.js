// Poppy: the wall IS the combo. E only when the ram finds stone, W the tick a diver commits.
module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const near = f.foes.filter(t => f.dist(f.here, t.position) <= 420);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp * 0.3 && f.dist(f.here, a.position) <= 1000).length;
  const speed = t => Math.hypot(t.velocity?.x || 0, t.velocity?.y || 0);
  // velocity 是 u/tick，常规走位就有 30~38：旧的 >22 把 W 当常驻换血技能烧掉，真突进来时反而在 CD。
  const dashSlot = (t, slot) => ['Q','W','E','R'].includes(slot) &&
    (f.ctx.tactics?.heroSpec?.(t.championId)?.kit?.[slot]?.primitives || [])
      .some(p => p.dashDistance || p.vaultDistance || p.id === 'P20');
  const dashing = t => t.dashing || (t.dashTicks || 0) > 0 ||
    speed(t) > (t.stats?.moveSpeed || 380) / 10 * 1.7 ||
    (t.observedCasts || []).some(c => f.tick - c.tick <= 5 && dashSlot(t, c.slot));
  // Steadfast Presence: 400-radius grounding field. Ground the dash, or brace when two bodies close in.
  if (f.ready('W') && (near.some(dashing) || near.length >= 2 ||
      near.length && h.hp < h.maxHp * 0.45) && f.cast('W', undefined, f.here, 0, f.here)) return;
  if (!e) return;
  const d = f.dist(f.here, e.position);
  const ram = f.primitive('E', 'P25');
  // Heroic Charge pushes 300 and only stuns on terrain: no wall, no charge into a healthy crowd.
  if (f.ready('E') && d <= f.reach('E') && h.hp > h.maxHp * 0.35 && f.safe(e.position) &&
      ((ram && f.wallBehind(e, ram)) || e.hp < e.maxHp * 0.4 && friends) &&
      f.cast('E', e, e.position)) return;
  // Hammer Shock: both detonations share one zone, so aim where they will stand, clipped to 430.
  if (f.ready('Q') && d <= f.reach('Q') + 120) {
    const v = e.velocity || { x: 0, y: 0 }, k = Math.min(8, d / 40);
    const aim = { x: Math.round(e.position.x + v.x * k), y: Math.round(e.position.y + v.y * k) };
    const gap = f.dist(f.here, aim), lim = f.reach('Q');
    const point = gap > lim ? { x: Math.round(f.here.x + (aim.x - f.here.x) * lim / gap),
      y: Math.round(f.here.y + (aim.y - f.here.y) * lim / gap) } : aim;
    if (f.cast('Q', undefined, point, lim, f.here)) return;
  }
  // Keeper's Verdict evicts 1200 units: peel a collapse off me, or execute a sliver that cannot walk back.
  if (f.ready('R') && d <= f.reach('R') &&
      (e.hp + (e.shield || 0) <= f.ctx.math.estimateDamage('R', e.id) ||
        near.length >= 2 && h.hp < h.maxHp * 0.5) && f.cast('R', e, e.position)) return;
  if (f.aa(e)) return;
  return flow(f, ['E', 'Q', 'W']);
};
