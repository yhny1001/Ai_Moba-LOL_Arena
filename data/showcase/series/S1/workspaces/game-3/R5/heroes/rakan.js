module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  const enemySupport = f.foes.find(en => en.seatId?.endsWith('5'));
  const lanePhase = f.tick < 16800;
  const pokeSupport = lanePhase && enemySupport && ['nami','lulu','soraka','janna','sona','karma'].includes(enemySupport.championId);
  // 对线软辅：优先E给ADC挡poke，留W反打，不主动乱开送血量
  if (pokeSupport) {
    if (adc && adc.hp < adc.maxHp * 0.6 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
      f.cast('E', adc);
      return;
    }
    if (h.hp < h.maxHp * 0.5 && f.ready('E') && adc && f.dist(adc.position, f.here) <= f.reach('E')) {
      f.cast('E', adc);
      return;
    }
    const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
    if (diver && f.ready('W') && f.dist(f.here, diver.position) <= f.reach('W') + 100) {
      f.cast('W', diver);
      return;
    }
    const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
    if (junglerNear && e && d <= f.reach('Q') && f.ready('Q')) {
      f.shot('Q', e);
      return;
    }
    const clump = f.cluster(250, f.reach('R'));
    if (clump && f.order.enemiesNear >= 2 && adc && f.dist(adc.position, f.here) < 600 && f.ready('R')) {
      f.cast('R', undefined, clump);
      return;
    }
    return;
  }
  // 正常阵容：W开团接R，E保队友
  if (e && f.ready('W') && d <= f.reach('W') + 200 && f.order.alliesNear >= f.order.enemiesNear) {
    f.cast('W', e);
    return;
  }
  if (f.ready('R') && f.cluster(250, f.reach('R')) && f.order.enemiesNear >= 2) {
    const clump = f.cluster(250, f.reach('R'));
    f.cast('R', undefined, clump);
    return;
  }
  if (adc && adc.hp < adc.maxHp * 0.5 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  return flow(f, ['Q','E','W']);
};