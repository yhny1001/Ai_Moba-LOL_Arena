module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const r = f.primitive('R','P20'), range = h.stats.attackRange;
  const alliesAt = p => 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, p) <= 1050).length;
  const foesAt = p => f.foes.filter(t => f.dist(t.position, p) <= 1050).length;
  if (h.hp < h.maxHp * 0.32 && foesAt(f.here) > alliesAt(f.here) && !f.executes('R', e)) {
    f.order.laneDisengage = f.order.hold = true;
    const back = f.order.retreat || f.order.fountain;
    if (back) f.action.move = { mode: 'path_to', target: back };
    if (f.ready('Q') && d <= 625 && f.shot('Q', e)) return;
    return;
  }
  const clump = f.cluster(r?.radius || 310, f.reach('R'));
  if (clump && h.hp >= h.maxHp * 0.30 && alliesAt(clump) >= Math.min(2, foesAt(clump)) && (alliesAt(clump) >= foesAt(clump) || f.ctx.allies.some(a => a.hp > 0 && a.seatId[1] === '5' && f.dist(a.position, clump) <= 1050)) && f.cast('R', undefined, clump)) return;
  const allyFollow = f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position, e.position) <= 950);
  if (f.ready('R') && (f.executes('R', e) || (h.hp >= h.maxHp * 0.30 && alliesAt(e.position) >= foesAt(e.position) && (allyFollow || (foesAt(e.position) === 1 && e.hp < e.maxHp*0.62))))) {
    const vel = e.velocity || {x:0,y:0};
    const lead = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+vel.x*4))),y:Math.round(Math.max(0,Math.min(16000,e.position.y+vel.y*4)))};
    const aim = f.dist(f.here,lead) <= f.reach('R') && f.safe(lead) ? lead : e.position;
    if (f.cast('R', e, aim)) return;
  }
  if (f.ready('E')) {
    const vel = e.velocity || {x:0,y:0};
    const pred = {x:e.position.x+vel.x*4,y:e.position.y+vel.y*4};
    if (f.dist(f.here, pred) <= 380 && f.cast('E')) return;
  }
  if (f.aa(e)) return;
  if (f.ready('W') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('W', e, e.position, range + 80, f.here, true)) return;
  if (f.ready('Q') && d <= 625 && (h.mana >= h.maxMana*(h.level < 6 ? 0.42 : 0.24) || e.hp < e.maxHp*0.45 || (h.keystone === 'arcane_comet' && !h.keystoneCooldownTicks)) && f.shot('Q', e)) return;
  return flow(f, ['Q','E','W']);
};