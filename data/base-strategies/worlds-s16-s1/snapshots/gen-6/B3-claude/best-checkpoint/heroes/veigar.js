module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  // Primordial Burst is the closer; spend it only on a kill it actually finishes.
  const kill = f.foes.find(t => t.hp > 0 && f.dist(f.here,t.position) <= f.reach('R') && f.executes('R',t));
  if (kill && f.cast('R',kill)) return;
  const cage = f.primitive('E','P19') || f.primitive('E','P05') || f.primitive('E','P26');
  const matter = f.primitive('W','P04') || f.primitive('W','P18');
  // Event Horizon opens the trade; an already-CCed target does not need a second cage.
  const tangled = f.foes.some(t => t.airborneTicks > 0 || (t.rootedTicks || 0) > 0 || (t.suppressedTicks || 0) > 0 || (t.stunnedTicks || 0) > 0);
  // G3 vs Talon: 6 deaths. The old 70%-HP gate waited for the burst to land before the cage, by
  // which point the cage no longer mattered. A healthy melee body inside 470 is already a cage.
  const diver = f.foes.find(t => t.hp > 0 && (t.attackRange || 450) < 250 && f.dist(f.here,t.position) <= 470);
  if (cage && f.ready('E') && !tangled && d <= f.reach('E') && f.safe(e.position) && h.hp > h.maxHp*0.4 &&
      (e.hp < e.maxHp*0.7 || !!diver || !!f.cluster(cage.radius || 320,f.reach('E')))) {
    if (f.cast('E',e,e.position)) return;
  }
  // Dark Matter is delayed: lead the move — unless Event Horizon already holds them, in which
  // case the blast belongs on their feet instead of ten ticks ahead of a body that cannot walk.
  const held = e.airborneTicks > 0 || (e.rootedTicks || 0) > 0 || (e.stunnedTicks || 0) > 0;
  if (matter && f.ready('W')) {
    const lead = held ? e.position : {x:Math.round(e.position.x+e.velocity.x*10),y:Math.round(e.position.y+e.velocity.y*10)};
    if (f.cast('W',e,lead)) return;
  }
  return flow(f,['Q','E']);
};
