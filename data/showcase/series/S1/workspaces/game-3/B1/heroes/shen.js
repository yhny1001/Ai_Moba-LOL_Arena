module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const ar = h.stats.attackRange;
  if (f.ready('R') && !f.order.defense && h.hp >= h.maxHp * 0.35) {
    const pb = f.ctx.playbook || {};
    const save = f.ctx.allies
      .filter(a => a.hp > 0 && !(a.stasisTicks > 0) && a.hp < a.maxHp * 0.58 &&
        f.sense.visibleEnemies.some(foe => foe.hp > 0 && f.dist(a.position, foe.position) <= 750) &&
        (f.dist(f.here, a.position) > 950 || a.hp < a.maxHp * 0.30))
      .sort((a, b) => {
        const pa = a.seatId === pb.protectedCarrySeat ? 0 : a.seatId === pb.primaryEngageSeat ? 1 : 2;
        const pb2 = b.seatId === pb.protectedCarrySeat ? 0 : b.seatId === pb.primaryEngageSeat ? 1 : 2;
        return pa - pb2 || (a.hp / a.maxHp) - (b.hp / b.maxHp);
      })[0];
    if (save && (!e || d > 550 || save.hp < save.maxHp * 0.32) && f.cast('R', save)) return;
  }
  if (!e) return;
  const vel = e.velocity || { x: 0, y: 0 };
  const clamp = v => Math.round(Math.max(0, Math.min(16000, v)));
  const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1050).length;
  const foesNear = f.foes.filter(t => f.dist(t.position, e.position) <= 1050).length;
  const eDash = f.primitive('E', 'P07')?.dashDistance || 600;
  if (f.ready('E') && h.hp < h.maxHp * 0.28 && foesNear > alliesNear && d <= 520) {
    const back = f.order.retreat || f.order.fountain;
    if (back) {
      const esc = f.offset(f.here, back, Math.min(eDash, f.dist(f.here, back)));
      if (f.safe(esc) && f.ctx.nav.isWalkable(esc) && f.cast('E', undefined, esc, eDash + 10)) return;
    }
  }
  if (f.ready('W')) {
    const foeAttacking = d <= (e.attackRange || 175) + 55 &&
      (h.hp < h.maxHp * 0.82 || f.foes.length >= 2 || e.observedCasts?.some(c => f.tick - c.tick <= 18));
    const allyCover = f.ally && f.dist(f.here, f.ally.position) <= 175 &&
      (f.ally.hp < f.ally.maxHp * 0.60 || f.threatenedAt(f.ally.position));
    if ((f.incoming() || foeAttacking || allyCover) && f.cast('W')) return;
  }
  if (f.ready('Q') && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= ar + 80 &&
      f.cast('Q', undefined, undefined, Infinity, f.here, true)) return;
  if (f.ready('E') && !f.order.hold && d <= eDash - 25 && (h.hp >= h.maxHp * 0.34 || alliesNear > foesNear)) {
    const aim = { x: clamp(e.position.x + vel.x * 3), y: clamp(e.position.y + vel.y * 3) };
    const landing = f.offset(f.here, aim, eDash);
    const dir = { x: aim.x - f.here.x, y: aim.y - f.here.y };
    const lineHits = f.foes.filter(t => f.hitsLine(f.here, dir, t.position, eDash, 95)).length;
    const peel = f.ally && f.dist(e.position, f.ally.position) <= 500;
    const wantTaunt = lineHits >= 2 || peel || d > ar + 55 || e.hp < e.maxHp * 0.55 || alliesNear >= foesNear;
    if (wantTaunt && f.safe(landing) && f.ctx.nav.isWalkable(landing) && f.cast('E', e, aim, eDash)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('Q') && !h.attackWindupTicks && d <= ar + 135 && (!f.ready('E') || (h.resource ?? 400) >= 260) &&
      f.cast('Q', undefined, undefined, Infinity, f.here, true)) return;
  return flow(f, ['W', 'Q']);
};
