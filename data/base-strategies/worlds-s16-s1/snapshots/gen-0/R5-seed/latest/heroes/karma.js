module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const eRange = f.reach('E') || 800, qRange = f.reach('Q') || 950, wRange = f.reach('W') || 675;
  const mantraReady = f.ready('R') && !(h.transformedUntil > f.tick);
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  const lowAllies = f.ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp * 0.65 && f.dist(a.position, f.here) <= eRange);
  // 最高优先级：敌人突脸ADC或团战多人残血时，先开R梵咒强化群体护盾/技能
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 420);
  if (mantraReady && ((diver && f.ready('E')) || (lowAllies.length >= 2 && f.ready('E')) ||
      (h.hp < h.maxHp * 0.55 && e && d <= wRange && f.ready('W')) ||
      (e && d <= qRange && f.ready('Q') && (f.order.enemiesNear >= 2 || e.hp < e.maxHp * 0.75))) && f.cast('R')) {
    return;
  }
  if (diver && f.ready('E') && f.dist(f.here, adc.position) <= eRange) {
    f.cast('E', adc);
    return;
  }
  if (adc && adc.hp < adc.maxHp * 0.6 && f.ready('E') && f.dist(adc.position, f.here) <= eRange) {
    f.cast('E', adc);
    return;
  }
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= qRange && f.shot('Q', diver)) return;
  if (diver && f.ready('W') && f.dist(f.here, diver.position) <= wRange && f.shot('W', diver)) return;
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (!junglerNear && f.tick < 16800) {
    return flow(f, ['R', 'E', 'Q', 'W']);
  }
  return flow(f, ['R', 'Q', 'E', 'W']);
};
