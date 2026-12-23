module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：ADC被突脸E推开+Q禁锢反打
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400 && en.attackRange < 400);
  if (diver && f.ready('E') && f.dist(f.here, diver.position) <= f.reach('E')) {
    f.cast('E', diver);
    return;
  }
  if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
    f.shot('Q', diver);
    return;
  }
  // 自身血量低于40%开W加盾
  if (h.hp < h.maxHp * 0.4 && f.ready('W')) {
    f.cast('W');
    return;
  }
  // 打野在附近且人数占优才主动Q开团
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (junglerNear && e && d <= f.reach('Q') + 100 && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0) + 1) {
    if (f.ready('Q')) {
      f.shot('Q', e);
      return;
    }
  }
  // 团战对面扎堆才开R控场（R是单体锁定技能，取集群中心最近的敌方英雄）
  const clump = f.cluster(300, f.reach('R'));
  if (clump && (f.order?.enemiesNear ?? 0) >= 2 && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0) && f.ready('R')) {
    const rTarget = f.foes.find(t => f.dist(t.position, clump) <= 300 && f.gapTo(t) <= f.reach('R'));
    if (rTarget) {
      f.cast('R', rTarget);
      return;
    }
  }
  // 平时跟着ADC叠被动，不主动往前送
  return flow(f, ['R', 'E', 'Q', 'W']);
};