module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const enemySupport = f.foes.find(en => en.seatId?.endsWith('5'));
  const lanePhase = f.tick < 16800;
  const assassinSupport = lanePhase && enemySupport && ['pyke','leblanc','pantheon','talon','zed'].includes(enemySupport.championId);
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 对线刺客辅助：绝不先手勾，留E打反手保ADC
  if (assassinSupport) {
    const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 500);
    if (diver && f.ready('E') && f.dist(f.here, diver.position) <= f.h.stats.attackRange + 100) {
      f.cast('E', diver);
      return;
    }
    if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
      f.shot('Q', diver);
      return;
    }
    if (h.hp < h.maxHp * 0.6 && f.ready('W')) {
      f.cast('W');
      return;
    }
    const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
    if (!junglerNear) return;
  }
  // 正常阵容：优先勾最靠近ADC的敌人
  const target = adc ? f.foes.sort((a,b) => f.dist(a.position, adc.position) - f.dist(b.position, adc.position))[0] : e;
  if (target && f.ready('Q') && f.dist(f.here, target.position) <= f.reach('Q')) {
    f.shot('Q', target);
    return;
  }
  if (f.recast('Q')) {
    const hooked = f.foes.find(t => f.mark(t, /blitzcrank|rocket.*grab|mechanical.*arm/i) >= 1);
    if (hooked && f.ready('E')) f.cast('E', hooked);
    return;
  }
  // R 留着打团对面扎堆的时候放，打AOE+沉默
  const clump = f.cluster(250, f.reach('R'));
  if (clump && f.order.enemiesNear >= 2 && f.ready('R')) {
    f.cast('R', undefined, clump);
    return;
  }
  return flow(f, ['E','W','R']);
};