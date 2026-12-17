module.exports = (f, flow) => {
  const h = f.h;
  const e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const foeSide = side === 'blue' ? 'red' : 'blue';
  const rescue = f.ally || (e && f.ctx.allies.find((a) => {
    return a.hp > 0 && a.hp < a.maxHp * 0.8 &&
      f.dist(f.here, a.position) > 150 &&
      f.dist(a.position, e.position) < 550;
  }));
  if (rescue && !f.companion('lantern') && f.cast('W', rescue)) {
    return;
  }
  if (!e) {
    return;
  }
  if (f.recast('Q')) {
    const hooked = f.foes.find((t) => f.mark(t, /thresh_q|hook|deathsentence/i)) ||
      f.foes.find((t) => !t.marks && t.id === f.mem.qTarget);
    if (hooked) {
      const land = hooked.position;
      const underTower = f.ctx.sense.structures.some((s) => {
        return s.kind === 'turret' && s.hp > 0 && s.side === foeSide &&
          f.dist(s.position, land) <= 850;
      });
      const effHp = h.hp + (h.shield || 0);
      const lowHp = effHp < h.maxHp * 0.35;
      const alliesNearLand = 1 + f.ctx.allies.filter((a) => {
        return a.hp > 0 && f.dist(a.position, land) <= 900;
      }).length;
      const foesNearLand = f.foes.filter((t) => {
        return t.hp > 0 && f.dist(t.position, land) <= 900;
      }).length;
      const outnumbered = foesNearLand > alliesNearLand;
      const helpNear = f.ctx.allies.some((a) => {
        return a.hp > 0 && f.dist(a.position, land) <= 900;
      });
      if (underTower && (lowHp || outnumbered || !helpNear)) {
        return;
      }
      if (lowHp && outnumbered) {
        return;
      }
      if (f.safe(land) && f.cast('Q', hooked, land, 1500)) {
        return;
      }
    }
    return;
  }
  if (f.shot('Q', e)) {
    f.mem.qTarget = e.id;
    return;
  }
  return flow(f, ['E', 'R']);
};
