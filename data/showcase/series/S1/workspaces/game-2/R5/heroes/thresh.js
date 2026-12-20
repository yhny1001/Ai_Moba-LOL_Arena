module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const rescue = f.ally || (e && f.ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 &&
      f.dist(f.here,a.position) > 150 && f.dist(a.position,e.position) < 550));
    if (rescue && !f.companion('lantern') && f.cast('W',rescue)) return;
    if (!e) return;
    if (f.recast('Q')) {
      const hooked = f.foes.find(t => f.mark(t,/thresh_q|hook|deathsentence/i)) || f.foes.find(t => !t.marks && t.id === f.mem.qTarget);
      if (hooked && f.cast('Q',hooked,hooked.position,1500)) return;
    } else if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    return flow(f,['E','R']);
};