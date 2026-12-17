module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const ball = f.companion('orb')?.position || f.here;
    const around = radius => f.foes.filter(t => f.dist(ball,t.position) <= radius);
    const caught = around(f.primitive('R','P21')?.radius || 410);
    const held = caught.some(t => (t.airborneTicks || 0) > 0 || (t.polymorphedTicks || 0) > 0 ||
      (t.suppressedTicks || 0) > 0 || (t.tauntedTicks || 0) > 0);
    const safeR = caught.length >= 2 ? h.hp > h.maxHp*0.32 : h.hp > h.maxHp*0.42;
    if ((caught.length >= 2 || held || caught.some(t => t.hp < t.maxHp*0.6)) && safeR &&
        f.cast('R',undefined,ball,0,ball)) return;
    if (around(f.reach('W') || 250).length && f.cast('W',undefined,ball,0,ball)) return;
    const center = e && f.cluster(320,f.reach('Q'));
    if (e && f.cast('Q',e,center || e.position)) return;
    if (f.ready('Q') && (!e || d > h.stats.attackRange + 140 || h.mana > h.maxMana*0.72)) {
      const side = h.seatId[0] === 'B' ? 'blue' : 'red';
      const wave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('Q'));
      const pocket = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 220).length >= 2);
      if (pocket && h.mana > h.maxMana*0.5 && f.cast('Q',undefined,pocket.position)) return;
    }
    // 球回到自己身上换护盾, 而不是被刺客贴脸时还在找队友。
    if (f.ready('E') && h.hp < h.maxHp*0.68 && around(820).length && f.cast('E',h)) return;
    if (f.ally) f.cast('E',f.ally);
};