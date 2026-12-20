module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  // micro runs even under order.hold, where the generic template stayed silent.
  if (!e || f.order.hold) return;
  const d = f.dist(f.here,e.position);
  const wounds = f.mark(e,/talon|wound|blade_end/i,f.kit.passive?.effect?.primitive?.markId);
  const crowd = f.foes.filter(t => f.dist(t.position,e.position) <= 800).length;
  const backup = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 900).length;
  const kill = f.executes('Q',e) || f.executes('W',e) || f.executes('R',e);
  if (d <= f.reach('W')-40 && f.shot('W',e)) return;
  if (!kill && crowd > backup+1) return;
  if (!kill && (f.order.avoidTrade || h.hp < h.maxHp*0.5 && h.hp/h.maxHp+0.1 < e.hp/e.maxHp)) return;
  if ((kill || wounds >= 2 || e.hp < e.maxHp*0.5) && f.use('R',e)) return;
  if (d <= f.reach('Q') && (kill || wounds >= 2 || e.hp < e.maxHp*0.6 || backup) && f.use('Q',e)) return;
  return flow(f);
};
