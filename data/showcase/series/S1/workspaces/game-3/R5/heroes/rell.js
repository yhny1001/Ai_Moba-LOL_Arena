module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：突脸ADC立刻W撞开+E眩晕反打
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('W') && f.dist(f.here, diver.position) <= f.reach('W') + 100) {
    f.cast('W', diver);
    if (f.ready('E')) f.cast('E', diver);
    return;
  }
  // ADC血量低于50%优先开E加盾加速
  if (adc && adc.hp < adc.maxHp * 0.5 && f.ready('E') && f.dist(adc.position, f.here) <= 1000) {
    f.cast('E', adc);
    return;
  }
  // 自身血量低于40%开W加盾保命
  if (h.hp < h.maxHp * 0.4 && f.ready('W')) {
    f.cast('W');
    return;
  }
  // R留着打团反手，对面扎堆冲脸才放控场
  const clump = f.cluster(300, f.reach('R'));
  if (clump && f.order.enemiesNear >= 2 && f.order.alliesNear >= f.order.enemiesNear && f.ready('R') && adc && f.dist(adc.position, f.here) < 800 && adc.hp < adc.maxHp * 0.7) {
    f.cast('R', undefined, clump);
    return;
  }
  // 打野在附近且人数占优才主动Q开团
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (junglerNear && e && d <= f.reach('Q') + 100 && f.order.alliesNear >= f.order.enemiesNear + 1) {
    if (f.ready('Q')) {
      f.shot('Q', e);
      return;
    }
  }
  // 平时跟着ADC，不主动往前送
  return flow(f, ['E', 'Q', 'W']);
};