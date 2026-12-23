module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 优先给ADC加E强化普攻
  if (adc && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E') &&
      f.foes.some(en => f.dist(adc.position, en.position) <= adc.stats.attackRange + 100)) {
    f.cast('E', adc);
    return;
  }
  // 有敌人突脸ADC时优先Q控住
  const diver = f.foes.find(en => en.attackRange < 350 && adc && f.dist(en.position, adc.position) < 450);
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
    f.cast('Q', diver, diver.position);
    return;
  }
  // ADC血量低于70%优先奶
  if (adc && adc.hp < adc.maxHp * 0.7 && f.ready('W') && f.dist(adc.position, f.here) <= f.reach('W')) {
    f.cast('W', adc);
    return;
  }
  // R留着反开团，对面冲脸的时候放
  if (f.ready('R') && f.cluster(250, f.reach('R')) && f.order.enemiesNear >= 2 && adc && f.dist(adc.position, f.here) < 600) {
    const clump = f.cluster(250, f.reach('R'));
    f.cast('R', undefined, clump);
    return;
  }
  return flow(f, ['Q', 'E', 'W']);
};