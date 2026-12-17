module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC被突脸立刻R击飞+Q拉走反打
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('R') && f.dist(f.here, diver.position) <= f.reach('R')) {
    f.cast('R', diver);
    if (f.ready('Q')) f.shot('Q', diver);
    return;
  }
  // 自身血量低于30%开W护盾保命
  if (h.hp < h.maxHp * 0.3 && f.ready('W')) {
    f.cast('W');
    return;
  }
  // 对面扎堆开R团控
  const clump = f.cluster(200, f.reach('R'));
  if (clump && f.order?.enemiesNear >= 2 && f.order?.alliesNear >= f.order?.enemiesNear && f.ready('R')) {
    const target = f.foes.find(t => f.dist(t.position, clump) <= 200);
    if (target) f.cast('R', target);
    return;
  }
  // 有Q先出钩开团/留着反打
  if (e && d <= f.reach('Q') && f.ready('Q') && !f.recast('Q')) {
    if (f.shot('Q', e)) { f.mem.qTarget = e.id; return; }
  }
  if (f.recast('Q')) {
    const hooked = f.foes.find(t => f.mark(t,/nautilus_q|dredge_line|anchor/i)) || f.foes.find(t => !t.marks && t.id === f.mem.qTarget);
    if (hooked && f.cast('Q', hooked, hooked.position, 1150)) return;
  }
  // 近距离开E减速AOE
  if (e && d <= f.reach('E') && f.ready('E')) {
    f.cast('E');
    return;
  }
  return flow(f, ['W', 'E', 'Q']);
};