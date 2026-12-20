module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 有敌人突脸ADC优先Q推开
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
    f.shot('Q', diver);
    return;
  }
  // ADC血量低于60%优先给E盾，两层充能都给ADC
  if (adc && adc.hp < adc.maxHp * 0.6 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  // ADC血量低于40%开W加血加攻击距离
  if (adc && adc.hp < adc.maxHp * 0.4 && f.ready('W') && f.dist(adc.position, f.here) <= f.reach('W')) {
    f.cast('W', adc, adc.position);
    return;
  }
  // R留着被开团的时候群体解控+抬血，对面扎堆冲脸才放
  if (f.ready('R') && f.cluster(300, f.reach('R')) && f.order.enemiesNear >= 2 && adc && f.dist(adc.position, f.here) < 600 && adc.hp < adc.maxHp * 0.5) {
    const clump = f.cluster(300, f.reach('R'));
    f.cast('R', undefined, clump);
    return;
  }
  // 对线期不主动Q消耗，避免被硬辅开，只在打野来的时候才打反手
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (junglerNear && e && d <= f.reach('Q') && f.ready('Q')) {
    f.shot('Q', e);
    return;
  }
  // 平时跟在ADC后面，用E挡poke
  return flow(f, ['E', 'W', 'Q']);
};