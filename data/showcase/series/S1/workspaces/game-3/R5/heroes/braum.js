module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC被飞弹/技能打立刻E举盾挡
  if (adc && f.incoming() && f.ready('E') && f.dist(f.here, adc.position) <= 200) {
    const missile = f.incoming();
    f.cast('E', undefined, f.offset(f.here, missile.position, 80), Infinity);
    return;
  }
  // ADC血量低立刻W跳过去加双抗
  if (adc && adc.hp < adc.maxHp * 0.5 && f.ready('W') && f.dist(f.here, adc.position) <= f.reach('W')) {
    f.cast('W', adc);
    return;
  }
  // 自身有危险也W跳队友
  if (h.hp < h.maxHp * 0.35 && f.ready('W')) {
    const safeAlly = f.ctx.allies.find(a => a.hp > a.maxHp * 0.5 && f.dist(f.here, a.position) <= f.reach('W'));
    if (safeAlly) { f.cast('W', safeAlly); return; }
  }
  // 对面扎堆冲脸开R击飞控场
  const clump = f.cluster(250, f.reach('R'));
  if (clump && f.order?.enemiesNear >= 2 && f.order?.alliesNear >= f.order?.enemiesNear && f.ready('R')) {
    f.cast('R', undefined, clump, f.reach('R'));
    return;
  }
  // Q消耗叠被动
  if (e && d <= f.reach('Q') && f.ready('Q')) {
    if (f.shot('Q', e)) return;
  }
  return flow(f, ['Q', 'E', 'W']);
};