module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC被突脸给黑盾免疫控制
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400 && en.attackRange < 400);
  if (diver && f.ready('E') && f.dist(f.here, adc.position) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  // 自身有可解除控制时给自己套盾
  if (h.cleanseable && f.ready('E')) {
    f.cast('E', f.h);
    return;
  }
  // Q留着反打突脸敌人，不主动乱Q消耗
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
    f.shot('Q', diver);
    return;
  }
  // R打团对面扎堆冲脸才放，打反手控场
  const clump = f.cluster(300, f.reach('R'));
  if (clump && f.order.enemiesNear >= 2 && f.order.alliesNear >= f.order.enemiesNear && f.ready('R') && adc && f.dist(adc.position, f.here) < 800) {
    f.cast('R', undefined, clump);
    return;
  }
  // 对线期打野不在附近就不主动换血，用W清兵就行
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (!junglerNear && f.tick < 16800) {
    const minions = f.ctx.sense.minions.filter(m => m.hp > 0 && m.side !== f.order.side && m.lane === 'bot' && f.dist(f.here, m.position) <= f.reach('W'));
    if (minions.length >= 3 && f.ready('W')) {
      f.cast('W', undefined, minions[0].position);
      return;
    }
    return flow(f, ['E', 'W', 'Q']);
  }
  return flow(f, ['Q', 'W', 'E']);
};