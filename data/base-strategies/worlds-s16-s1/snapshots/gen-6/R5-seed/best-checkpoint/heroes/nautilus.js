module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const enemySupport = f.foes.find(en => en.seatId?.endsWith('5'));
  const lanePhase = f.tick < 16800;
  const longHandPoke = lanePhase && enemySupport && enemySupport.attackRange > 500;
  const assassinSupport = lanePhase && enemySupport && ['pyke','leblanc','pantheon','talon'].includes(enemySupport.championId);
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 对线长手poke辅助：优先反打，不主动开，留Q打断突进
  if (longHandPoke) {
    // 有敌人突脸ADC时优先Q拉走
    const diver = f.foes.find(en => en.attackRange < 350 && adc && f.dist(en.position, adc.position) < 400);
    if (diver && f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q')) {
      f.shot('Q', diver);
      return;
    }
    // W留着挡poke，血量低于70%就开
    if (h.hp < h.maxHp * 0.7 && f.ready('W')) {
      f.cast('W');
      return;
    }
    // E用来清线+消耗，不主动往前凑
    const minions = f.ctx.sense.minions.filter(m => m.hp > 0 && m.side !== f.order.side && m.lane === 'bot' && f.dist(f.here, m.position) <= f.reach('E'));
    if (minions.length >= 3 && f.ready('E')) {
      f.cast('E', undefined, minions[0].position);
      return;
    }
    // 打野在附近才主动开
    const junglerNear = f.ctx.allies.some(a => a.seatId?.endsWith('2') && a.hp > 0 && f.dist(a.position, f.here) <= 2000);
    if (junglerNear && e && d <= f.reach('Q') && f.ready('Q')) {
      f.shot('Q', e);
      return;
    }
    return;
  }
  // 对线刺客辅助：绝不主动先手，留Q反打保ADC
  if (assassinSupport) {
    const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 500);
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
  // 正常对线/团战：Q勾最靠近AD的敌人，接E+R控场
  const target = adc ? f.foes.sort((a,b) => f.dist(a.position, adc.position) - f.dist(b.position, adc.position))[0] : e;
  if (target && f.ready('Q') && f.dist(f.here, target.position) <= f.reach('Q')) {
    f.shot('Q', target);
    return;
  }
  if (f.recast('Q')) {
    const hooked = f.foes.find(t => f.mark(t, /nautilus|anchor|depth.*charge/i) >= 1);
    if (hooked) {
      f.cast('Q', hooked, hooked.position, 1200);
      // 落地接E
      if (f.ready('E')) f.cast('E', hooked);
      return;
    }
  }
  // R开团优先打后排脆皮
  const rTarget = f.foes.filter(t => t.maxHp < 2000).sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
  if (rTarget && f.ready('R') && f.dist(f.here, rTarget.position) <= f.reach('R') && f.cluster(200, f.reach('R'))) {
    f.cast('R', rTarget);
    return;
  }
  return flow(f, ['E','W','R']);
};