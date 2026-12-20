module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const adc = f.ctx.allies.find(a => a.seatId?.endsWith('4') && a.hp > 0);
  // 有敌人突脸ADC优先变羊
  const diver = f.foes.find(en => adc && f.dist(en.position, adc.position) < 400);
  if (diver && f.ready('W') && f.dist(f.here, diver.position) <= f.reach('W')) {
    f.cast('W', diver);
    return;
  }
  // ADC血量低于40%给大
  if (adc && adc.hp < adc.maxHp * 0.4 && f.ready('R') && f.dist(adc.position, f.here) <= f.reach('R')) {
    f.cast('R', adc);
    return;
  }
  // ADC血量低于70%给E盾
  if (adc && adc.hp < adc.maxHp * 0.7 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  // 对面硬辅开团前提前给ADC盾
  const hardSupport = f.foes.find(en => en.seatId?.endsWith('5') && en.attackRange < 350);
  if (hardSupport && adc && f.dist(hardSupport.position, adc.position) < 800 && f.ready('E') && f.dist(adc.position, f.here) <= f.reach('E')) {
    f.cast('E', adc);
    return;
  }
  return flow(f, ['Q', 'E', 'W']);
};