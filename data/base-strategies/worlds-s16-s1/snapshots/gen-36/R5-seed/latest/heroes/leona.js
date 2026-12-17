module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC被突脸立刻E上去+Q晕反打
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('E') && f.dist(f.here, diver.position) <= f.reach('E')) {
    f.cast('E', diver, diver.position);
    if (f.ready('Q')) f.cast('Q');
    return;
  }
  // 自身血量低于40%开W双抗保命
  if (h.hp < h.maxHp * 0.4 && f.ready('W')) {
    f.cast('W');
    return;
  }
  // 对面扎堆开R团控
  const clump = f.cluster(250, f.reach('R'));
  if (clump && f.order?.enemiesNear >= 2 && f.order?.alliesNear >= f.order?.enemiesNear && f.ready('R')) {
    f.cast('R', undefined, clump, f.reach('R'));
    return;
  }
  // 远距离E开团
  if (e && d <= f.reach('E') && f.ready('E') && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0)) {
    if (f.shot('E', e)) return;
  }
  // 近距离Q晕换血
  if (e && d <= 200 && f.ready('Q')) {
    f.cast('Q');
    return;
  }
  return flow(f, ['W', 'Q', 'E']);
};