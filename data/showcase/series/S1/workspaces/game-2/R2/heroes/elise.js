// Elise: human form pokes at 550+, spider form (125) only walks in to convert a rooted/dying body.
module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, here = f.here;
  const spider = h.transformedUntil > f.tick;
  const back = () => f.cast('R', undefined, here, 20, here);
  if (!e) { if (spider && !f.order?.obj) back(); return; }
  const d = f.dist(here, e.position);
  const near = f.foes.filter(t => f.dist(here, t.position) <= 600);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp * 0.3 && f.dist(a.position, e.position) <= 1000).length;
  const lead = (t, ticks) => {
    const v = t.velocity || { x: 0, y: 0 }, r = f.reach('W');
    const p = { x: Math.round(t.position.x + v.x * ticks), y: Math.round(t.position.y + v.y * ticks) };
    return f.dist(here, p) > r ? f.offset(here, p, r - 1) : p;
  };
  if (spider) {
    // Melee 125: leave the form when the bite is out of reach or the crowd is winning.
    if ((d > 420 || h.hp < h.maxHp * 0.35 && near.length >= 2) && back()) return;
    if (f.aa(e)) return;
    if (f.ready('Q') && d <= 210 && f.cast('Q', e)) return;
    if (f.ready('W') && d <= 350 && f.cast('W', undefined, here, f.reach('W'), here)) return;
    // Rappel down only onto a finishable body with company, never into a healthy duo.
    if (f.ready('E') && d > 200 && d <= 750 && e.hp < e.maxHp * 0.4 && friends &&
        f.safe(e.position) && f.cast('E', e, e.position, 750)) return;
    return flow(f, ['Q', 'W', 'E']);
  }
  // Cocoon is the gank: 32t root on the first body only, so the line must be clean.
  if (f.ready('E') && d <= f.reach('E') &&
      (friends || near.length === 1 && e.hp < e.maxHp * 0.6 || d <= 320) && f.shot('E', e)) return;
  // Neurotoxin scales with CURRENT hp: spend it early in the trade, not on a 20% body.
  if (f.ready('Q') && d <= f.reach('Q') && e.hp > e.maxHp * 0.4 && f.shot('Q', e)) return;
  // Volatile spiderling detonates 12 ticks late (r=200): aim where they will be, clipped to 950.
  if (f.ready('W') && d <= f.reach('W') && f.cast('W', undefined, lead(e, 12), f.reach('W'))) return;
  if (f.aa(e)) return;
  if (f.ready('R') && d <= 400 && f.safe(e.position) && (friends || near.length === 1) &&
      (e.hp < e.maxHp * 0.5 || e.rootedTicks > 0 || e.stunnedTicks > 0) && back()) return;
  return flow(f, ['Q', 'W', 'E']);
};
