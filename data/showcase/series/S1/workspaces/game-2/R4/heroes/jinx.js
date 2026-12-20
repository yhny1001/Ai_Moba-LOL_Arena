module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const close=f.foes.filter(t => f.dist(f.here,t.position)<=650);
  const diver=e.attackRange<400 || ['samira','tristana','lucian','vayne'].includes(e.championId);
  const longEngage=['zac','zed','malphite','nocturne','hecarim'].includes(e.championId) && d<1050;
  // Chompers belong between the carry and an engage, not under a distant poke target.
  if ((d<430 || diver && d<680 || longEngage || close.length>=2) && f.ready('E')) {
    const point=f.offset(f.here,e.position,Math.min(240,d*0.55));
    if (f.cast('E',undefined,point)) return;
  }
  // The shared form logic selects rockets beyond Pow-Pow range and swaps back
  // for close sustained DPS; it never toggles merely because Q is available.
  if (f.use('Q',e)) return;
  const snipe=f.ready('R') && f.foes.filter(t => f.dist(f.here,t.position)<=f.reach('R') &&
    (f.executes('R',t) || t.hp<t.maxHp*0.18 && f.dist(f.here,t.position)>range+80))
    .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
  if (snipe && f.shot('R',snipe)) return;
  if (f.aa(e)) return;
  // Zap fills an actual AA gap and respects its minion collision check.
  if (h.attackCooldownTicks>1 && f.shot('W',e)) return;
};
