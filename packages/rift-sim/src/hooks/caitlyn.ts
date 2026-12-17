import { watchChannel } from './channel.js';
import { procMark, setMark } from '../advanced.js';
import { canReceiveOnHit, slow } from '../combat.js';
import { commandCompanion } from '../companions.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';
export const caitlyn: ChampionHooks = {
  chargeLimit(h, slot) { if (slot === 'W') return [3, 3, 3, 4, 4, 5][h.skills.W.rank]; },
  canCast(_w, h, slot, u) { return slot !== 'R' || u?.type === 'hero' && u.side !== h.side; },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token, target } = c;
    if (p.id === 'P27' && p.command.kind === 'spawn') {
      commandCompanion(c, { ...p, command: { ...p.command, maxActive: h.skills.W.maxCharges!, durationTicks: (25 + 5 * rank) * 20 } },
        distance2(origin, aim) <= p.range ** 2 ? aim : toward(origin, aim, p.range)); return true;
    }
    if (p.id === 'P08') {
      h.dash = { end: w.nav.landing(origin, toward(origin, aim, -p.vaultDistance), true), remaining: p.vaultTicks, through: true, rank, token, hit: new Set() };
      w.skills.launch(h, { ...p, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', projectileSpeed: 80, width: 100, blockedByMinions: true }, aim, rank, token);
      return true;
    }
    if (p.id === 'P11' && target) {
      const field = w.skills.field(h, p.id, origin, { shape: 'line', origin: { ...origin }, direction: { x: aim.x - origin.x, y: aim.y - origin.y }, width: p.width, range: Math.ceil(Math.sqrt(distance2(origin, aim))) }, w.tick + p.maxChargeTicks);
      w.skills.fields.push(field); h.castLockUntil = w.tick + p.maxChargeTicks;
      watchChannel(w, h, token, h.castLockUntil, false, () => { field.expires = w.tick; });
    }
  },
  hit(w, h, u, token) {
    if (token.slot === 'E' && u.hp) { slow(w, u, 5000, 20); setMark(w, h, u, 'headshot', 1, 1, 80); }
  },
  trapHit(w, h, target) { setMark(w, h, target, 'headshot', 1, 1, 80); },
  attackImpact(w, h, u) {
    if (h.lolRules && u.type === 'structure') return;
    h.counter += w.nav.isBrush(h.position) ? 2 : 1;
    const mark = u.marks.headshot;
    if (h.counter < 6 && mark?.sourceSeat !== h.seatId) return;
    if (mark) delete u.marks.headshot; else h.counter = 0;
    if (!canReceiveOnHit(u, w.tick)) return;
    procMark(w, h, u, 'headshot', 1);
    w.damage(h, u, h.stats.attackDamage * (0.6 + (h.items.critChanceBps ?? 0) * 0.8 / 10000) +
      (mark ? 35 + 45 * Math.max(0, h.skills.W.rank - 1) : 0), 'physical', 'effect');
  },
};
