// Graves: two shells (self.mana), 425 range. E reloads/repositions — never a 0-distance dive.
module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, here = f.here, ar = h.stats.attackRange;
  if (!e) return;
  const d = f.dist(here, e.position);
  const shells = h.mana || h.resource || 0;
  const melee = f.foes.filter(t => (t.attackRange || 500) < 400 && f.dist(here, t.position) <= 520);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp * 0.3 && f.dist(a.position, e.position) <= 1000).length;
  const lead = (t, ticks, slot) => {
    const v = t.velocity || { x: 0, y: 0 }, r = f.reach(slot);
    const p = { x: Math.round(t.position.x + v.x * ticks), y: Math.round(t.position.y + v.y * ticks) };
    return f.dist(here, p) > r ? f.offset(here, p, r - 1) : p;
  };
  // Quickdraw: keep ~365 attack spacing, refuse any landing inside a crowd (isolated execute excepted).
  const dash = () => {
    if (!f.ready('E')) return false;
    const step = f.primitive('E', 'P07')?.dashDistance || 425;
    let best, score = -Infinity;
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      const p = { x: Math.round(here.x + step * Math.cos(a)), y: Math.round(here.y + step * Math.sin(a)) };
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p)) continue;
      const crowd = f.foes.filter(t => f.dist(p, t.position) <= 300);
      if (crowd.length && !(crowd.length === 1 && crowd[0].hp < crowd[0].maxHp * 0.3)) continue;
      const gap = f.dist(p, e.position);
      const value = -Math.abs(gap - (ar - 60)) + (gap < d ? 120 : 0) +
        (melee.length ? Math.min(...melee.map(t => f.dist(p, t.position))) * 0.4 : 0);
      if (value > score) { score = value; best = p; }
    }
    return best && f.cast('E', undefined, best, step);
  };
  // Smoke screen as peel first: nearsight the diver already standing on me.
  if (f.ready('W') && melee.length && (h.hp < h.maxHp * 0.75 || melee.length >= 2) &&
      f.cast('W', undefined, lead(melee[0], 4, 'W'), f.reach('W'))) return;
  // Collateral Damage: execute or a fight we have company in; the 300 vault buys the spacing back.
  if (f.ready('R') && d <= f.reach('R') && (f.executes('R', e) || friends || melee.length) && f.shot('R', e)) return;
  // End of the Line: instant detonation on terrain, otherwise lead the 20-tick blast (r=200).
  if (f.ready('Q') && d <= f.reach('Q')) {
    const wall = !f.ctx.nav.isWalkable(f.offset(here, e.position, d + 150));
    if ((wall || d <= 600) && f.shot('Q', e)) return;
    if (f.cast('Q', undefined, lead(e, 14, 'Q'), f.reach('Q'))) return;
  }
  if (f.aa(e)) return;
  // Empty magazine, out of spacing, or a melee body on top of me: E is the reload, not the engage.
  if ((!shells || d > ar + 30 && d <= ar + 425 || melee.length && d < 300) && dash()) return;
  if (f.ready('W') && d <= f.reach('W') && (friends || e.hp < e.maxHp * 0.6) &&
      f.cast('W', undefined, f.cluster(200, f.reach('W')) || lead(e, 6, 'W'), f.reach('W'))) return;
  return flow(f, ['Q', 'W', 'E']);
};
