module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  // 极限剂量：非满血对拼或被压至55%以下且附近有敌时开大回血+加速。
  if (f.ready('R') && d <= 700 && h.hp < h.maxHp * 0.55) { if (f.use('R')) return; }
  // 病毒屠刀：中远距先手消耗/收割，被小兵阻挡所以只在路线较空或敌残血时掷。
  if (f.ready('Q') && d > ar + 60 && d <= 975 &&
      (e.hp < e.maxHp * 0.5 || f.h.hp > f.h.maxHp * 0.6)) {
    if (f.cast('Q', undefined, e.position, 975)) return;
  }
  // 大力行医：强化普攻重置，贴身时优先衔接AA。
  if (f.ready('E') && d <= ar + 45 && f.use('E')) return;
  if (f.aa(e)) return;
  // 电击疗法：贴身范围持续伤害，敌在325内开启。
  if (f.ready('W') && d <= 310 && f.use('W')) return;
  return flow(f, ['Q', 'E', 'W']);
};
