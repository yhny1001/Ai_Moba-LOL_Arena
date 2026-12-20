module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC残血立刻R吞噬救援
  if (adc && adc.hp < adc.maxHp * 0.25 && f.ready('R') && f.dist(f.here, adc.position) <= f.reach('R')) {
    f.cast('R', adc);
    return;
  }
  // ADC血量低立刻W跳过去承伤加盾
  if (adc && adc.hp < adc.maxHp * 0.5 && f.ready('W') && f.dist(f.here, adc.position) <= f.reach('W')) {
    f.cast('W', adc);
    return;
  }
  // 自身血量低于40%开E减伤
  if (h.hp < h.maxHp * 0.4 && f.ready('E')) {
    f.cast('E');
    return;
  }
  // 对面扎堆冲脸用W突进击飞控场
  const clump = f.cluster(250, f.reach('W'));
  if (clump && f.order?.enemiesNear >= 2 && f.order?.alliesNear >= f.order?.enemiesNear && f.ready('W')) {
    f.cast('W', undefined, clump, f.reach('W'));
    return;
  }
  // Q消耗叠被动
  if (e && d <= f.reach('Q') && f.ready('Q')) {
    if (f.shot('Q', e)) return;
  }
  return flow(f, ['E', 'Q', 'W']);
};
