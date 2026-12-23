module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  // Telemetry: G2 shipped six deaths with a ready Hourglass. Panic button first.
  const stasis = h.inventory?.find(i => i && i.itemId === 'zhonya_hourglass' && !i.cooldownTicks);
  if (stasis && !f.action.cast && !f.action.instantCast && h.hp < h.maxHp*0.30 &&
      f.foes.some(t => t.hp > 0 && f.dist(f.here,t.position) <= 600)) {
    f.action.instantCast = {slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'};
    return;
  }
  // A diving assassin eats Crystallize before it eats us; place it on our retreat line.
  if (e && f.ready('W') && d < 640 && h.hp < h.maxHp*0.66) {
    const wall = f.offset(f.here,e.position,Math.max(140,Math.min(300,d-110)));
    if (f.safe(wall) && f.ctx.nav.isWalkable(wall) && f.cast('W',undefined,wall)) return;
  }
  if (!e) return;
  // Flash Frost: detonate while they are still inside the blast, not after.
  if (f.recast('Q') && f.use('Q')) return;
  // Glacial Storm on the clump, or on a target already close enough to be trapped.
  const storm = f.cluster(305,f.reach('R'));
  if (f.ready('R') && h.hp > h.maxHp*0.45 && d <= f.reach('R') && (storm || d <= 620) &&
      f.cast('R',e,storm || e.position)) return;
  // Frostbite only bites something that is chilled, stunned or knocked up.
  const frosted = f.foes.find(t => f.dist(f.here,t.position) <= f.reach('E') &&
    (f.executes('E',t) || t.airborneTicks > 0 || (t.stunnedTicks || 0) > 0 || (t.rootedTicks || 0) > 0));
  if (frosted && f.cast('E',frosted)) return;
  if (f.ready('Q') && d <= f.reach('Q') && f.shot('Q',e)) return;
  if (d <= f.reach('E') && f.cast('E',e)) return;
  return flow(f,['Q','E']);
};
