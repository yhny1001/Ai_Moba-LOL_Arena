module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const form=f.primitive('W','P28');
  const active=h.transformedUntil>f.tick;
  const barrageRange=form?.attackRange || range+130;
  // Bio-Arcane Barrage is the combat opener, not the last spell in a generic rotation.
  if (!active && d<=barrageRange+35 && f.ready('W') &&
      f.cast('W',undefined,f.here,0,f.here,true)) return;
  // Put the slow field down before a diver reaches us, rather than at 320
  // units when the engage has already landed.
  if (e.attackRange<400 && d<720 && f.ready('E') && f.shot('E',e)) return;
  if (f.aa(e)) return;
  // Weave the resistance shred into a real AA cooldown; never replace a ready bolt.
  if (h.attackCooldownTicks>0 && d<=f.reach('Q') && f.shot('Q',e)) return;
  if (d<320 && f.ready('E') && f.shot('E',e)) return;
  // Living Artillery is a finisher. Its ramping mana cost must not tax ordinary poke.
  if (f.ready('R') && h.mana>=h.maxMana*0.55) {
    const snipe=f.foes.filter(t => f.dist(f.here,t.position)<=f.reach('R') &&
      (f.executes('R',t) || t.hp<t.maxHp*0.16)).sort((a,b) => a.hp-b.hp)[0];
    if (snipe && f.cast('R',snipe,snipe.position,f.reach('R'))) return;
  }
  if (h.attackCooldownTicks>5 && d<range && f.shot('E',e)) return;
};
