module.exports = (f, flow) => {
  if (!f || !f.order) return;
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 最高优先级：突脸ADC立刻W撞开+Q击飞反打
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('W') && f.dist(f.here, diver.position) <= f.reach('W')) {
    f.cast('W', diver);
    return;
  }
  // W生效后下一tick补Q击飞
  if (diver && f.ready('Q') && !f.ready('W') && f.dist(f.here, diver.position) <= f.reach('Q') + 100) {
    f.cast('Q');
    return;
  }

  // 自身血量低于40%也开R保命
  if (h.hp < h.maxHp * 0.4 && f.ready('R')) {
    f.cast('R');
    return;
  }
  // 打野在附近且人数占优才主动WQ开团
  const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
  if (junglerNear && e && d <= f.reach('W') + 200 && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0) + 1) {
    if (f.ready('W') && f.ready('Q')) {
      f.cast('W', e);
      return;
    }
    if (f.ready('Q') && !f.ready('W') && d <= f.reach('Q') + 100) {
      f.cast('Q');
      return;
    }
  }
  // 团战对面扎堆且我方人数不劣势才开团控场
  const clump = f.cluster(250, f.reach('W'));
  if (clump && (f.order?.enemiesNear ?? 0) >= 2 && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0) && f.ready('W') && f.ready('Q')) {
    const target = f.foes.find(t => f.dist(t.position, clump) <= 250);
    if (target) {
      f.cast('W', target);
      return;
    }
  }
  // W生效后补Q范围击飞
  if (clump && f.ready('Q') && !f.ready('W') && (f.order?.enemiesNear ?? 0) >= 2 && (f.order?.alliesNear ?? 0) >= (f.order?.enemiesNear ?? 0)) {
    const target = f.foes.find(t => f.dist(t.position, clump) <= 250);
    if (target && f.dist(f.here, target.position) <= f.reach('Q') + 100) {
      f.cast('Q');
      return;
    }
  }
  // 平时跟着ADC叠E层数，不主动往前送
  return flow(f, ['E', 'Q', 'W']);
};