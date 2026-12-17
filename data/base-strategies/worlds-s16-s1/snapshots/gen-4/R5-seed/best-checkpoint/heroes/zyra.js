module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 有敌人突脸ADC优先E捆住
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 450);
  if (diver && f.ready('E') && f.dist(f.here, diver.position) <= f.reach('E')) {
    f.shot('E', diver);
    return;
  }
  // 面对硬勾辅助，脚边放种子防开
  const hookSupport = f.foes.find(en => en.seatId?.endsWith('5') && ['pyke','thresh','nautilus','blitzcrank'].includes(en.championId));
  if (hookSupport && f.ready('W') && f.dist(hookSupport.position, f.here) < 1000 &&
      !f.sense.companions?.some(c => c.owner === h.seatId && c.kind === 'turret' && f.dist(c.position, f.here) < 200)) {
    f.cast('W', undefined, f.here);
    return;
  }
  // R留着打团反开
  if (f.ready('R') && f.cluster(300, f.reach('R')) && f.order.enemiesNear >= 2) {
    const clump = f.cluster(300, f.reach('R'));
    f.cast('R', undefined, clump);
    return;
  }
  return flow(f, ['Q', 'E', 'W']);
};