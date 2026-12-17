module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 优先给残血ADC上E盾
  if (adc && adc.hp < adc.maxHp * 0.65 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  // ADC血量低于40%给W攻速+保命
  if (adc && adc.hp < adc.maxHp * 0.4 && f.ready('W') && f.dist(adc.position, f.here) <= f.reach('W')) {
    f.cast('W', adc);
    return;
  }
  // 有敌人突脸ADC优先Q推开
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
    f.shot('Q', diver);
    return;
  }
  // 对面扎堆冲脸开R反打
  const clump = f.cluster(250, f.reach('R'));
  if (clump && f.order.enemiesNear >= 2 && f.order.alliesNear >= f.order.enemiesNear && f.ready('R')) {
    f.cast('R', undefined, clump);
    return;
  }
  return flow(f, ['Q', 'E', 'W']);
};