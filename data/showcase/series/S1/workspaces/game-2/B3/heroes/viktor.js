let kiteUntil = 0;
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, tick = f.ctx.tick, gap = t => f.dist(f.here,t.position);
  if (kiteUntil - tick > 40) kiteUntil = 0;
  const held = t => (t.stunnedTicks || 0) > 0 || (t.rootedTicks || 0) > 0 || (t.charmedTicks || 0) > 0 || t.airborneTicks > 0 ||
    (t.buffs || []).some(b => /slow|gravity/.test(b.kind || ''));
  const pin = p => ({x:Math.max(0,Math.min(16000,Math.round(p.x))),y:Math.max(0,Math.min(16000,Math.round(p.y)))});
  // G4 2/15/2 vs Pantheon: the melee body reached us before anything slowed it.
  const diver = f.foes.filter(t => t.hp > 0 && (t.attackRange || 450) < 350 && gap(t) <= (tick < kiteUntil ? 700 : 520))
    .sort((a,b) => gap(a)-gap(b))[0];
  if (diver && !f.executes('E',diver) && !f.executes('R',diver) && h.hp/h.maxHp < diver.hp/diver.maxHp+0.25) {
    if (gap(diver) <= 520) kiteUntil = tick+12;
    const away = pin(f.offset(f.here,diver.position,-320));
    if (f.ctx.nav.isWalkable(away) && f.safe(away)) f.action.move = {mode:'path_to',target:away};
  }
  const wr = f.primitive('W','P19')?.radius || 300;
  if (diver && f.ready('W') && gap(diver) <= f.reach('W')+wr*0.5) {
    const spot = pin(f.offset(f.here,diver.position,Math.max(0,Math.min(f.reach('W'),gap(diver)-wr*0.35))));
    if (f.ctx.nav.isWalkable(spot) && f.cast('W',undefined,spot)) return;
  }
  if (!e) return;
  const rr = (f.primitive('R','P04') || f.primitive('R','P19'))?.radius || 300;
  if (f.ready('R') && h.hp > h.maxHp*0.3) {
    const storm = f.cluster(rr-40,f.reach('R'));
    const prey = f.foes.find(t => gap(t) <= f.reach('R') && (f.executes('R',t) || held(t) && t.hp < t.maxHp*0.6 ||
      t === diver && h.hp < h.maxHp*0.5));
    if ((storm || prey) && f.cast('R',prey || e,storm || prey.position)) return;
  }
  if (diver && f.ready('Q') && gap(diver) <= f.reach('Q') && f.use('Q',diver)) return;
  const d = gap(e);
  if (f.ready('E') && d <= f.reach('E')-40 && f.shot('E',e)) return;
  if (f.ready('Q') && d <= f.reach('Q') && f.use('Q',e)) return;
  return flow(f,['Q','E']);
};
