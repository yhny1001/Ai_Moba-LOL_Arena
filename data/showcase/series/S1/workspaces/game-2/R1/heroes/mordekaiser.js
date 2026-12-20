module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // Indestructible: shield up once a trade starts going badly.
  if (h.hp < h.maxHp*0.62 && d <= 800 && f.cast('W')) return;
  // Death Grip pulls a kiting skirmisher (Riven) back into my aura before she can dash out.
  if (d <= 680 && f.cast('E',undefined,e.position)) return;
  if (f.aa(e)) return;
  // Decay single-target Q: best when we are not smeared across a minion wave.
  if (d <= 600 && f.shot('Q',e)) return;
  // Realm of Death: duel only with a health/level edge, never to coin-flip a fed skirmisher.
  if (d <= 640 && h.hp > h.maxHp*0.42 && h.level >= e.level &&
      (h.hp/h.maxHp >= e.hp/e.maxHp - 0.05 || f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= 900)) &&
      f.cast('R',e)) return;
  if (h.attackCooldownTicks > 3 && d <= 620 && f.shot('Q',e)) return;
};
