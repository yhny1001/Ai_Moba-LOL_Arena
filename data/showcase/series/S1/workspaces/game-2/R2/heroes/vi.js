// Vi (G5: 28/5/11 但 48 分钟只拆 3 建筑)：Q 是蓄力冲拳（channel），E 是两层普攻重置，
// W 是被动 denting_blows（不主动施放），R 是单向锁定压制。通用模板把 R 当成开场按钮，
// 于是压制经常砸在满血前排身上。这里 R 只锁能被跟进的后排，Q 只做有友军的进场，E 卡在攻击间隔里。
module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, here = f.here;
  const d = e ? f.dist(here, e.position) : Infinity;
  const reach = h.stats.attackRange;
  const near = f.foes.filter(t => f.dist(here, t.position) <= 500);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp * 0.3 &&
    f.dist(a.position, e ? e.position : here) <= 1000).length;
  // 蓄力中：保持引导，按 velocity 提前量释放；够不到就不松手（移动会立刻打断）。
  if (h.skills.Q.charging) {
    const t = e && d <= f.reach('Q') + 120 ? e : near[0];
    if (t) {
      const v = t.velocity || { x: 0, y: 0 };
      const aim = { x: Math.round(t.position.x + v.x * 4), y: Math.round(t.position.y + v.y * 4) };
      if (f.cast('Q', undefined, aim, f.reach('Q'))) return;
    }
    return;
  }
  if (!e) {
    // 清野：E 只在攻击间隔里补一发，绝不空放；Q 留给赶路/进场，不在营地里浪费蓄力。
    const camp = f.ctx.sense.monsters.find(m => m.hp > 0 && f.dist(here, m.position) <= reach + 70);
    if (camp && h.attackCooldownTicks && !h.attackWindupTicks && f.use('E')) return;
    return;
  }
  const wall = (e.armor >= 130 || e.maxHp > h.maxHp * 1.6) && e.hp > e.maxHp * 0.55;
  // 天霸横空烈轰：单向票。只压在能被跟进的后排/残血身上，满血前排不押。
  if (f.ready('R') && d <= f.reach('R') && h.hp > h.maxHp * 0.5 && f.safe(e.position) && !wall &&
      (f.executes('R', e) || friends >= 1 && (e.hp < e.maxHp * 0.65 || f.cluster(300, f.reach('R')))) &&
      f.cast('R', e, e.position, f.reach('R'))) return;
  // 强能冲拳：击飞就是 gank 本体，射程外才起手，且要有人能跟。
  if (f.ready('Q') && d > reach + 50 && d <= f.reach('Q') && h.hp > h.maxHp * 0.4 && f.safe(e.position) &&
      (friends || e.hp < e.maxHp * 0.45) && f.cast('Q', undefined, e.position, f.reach('Q'))) return;
  if (f.aa(e)) return;
  // 透体之劲：两层充能，卡在普攻冷却里重置，不在挥手前空放。
  if (h.attackCooldownTicks && !h.attackWindupTicks && d <= reach + 90 && f.use('E')) return;
  return flow(f, ['Q', 'E']);
};
