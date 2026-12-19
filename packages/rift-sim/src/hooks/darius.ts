import { setMark, stackMark } from '../advanced.js';
import { heal, slow, unitSpellCallForHelp } from '../combat.js';
import { forceMove } from '../displacement.js';
import { baseAttackDamage, refresh, skillPower } from '../entities.js';
import { frozenValue } from '../frozen-numbers.js';
import type { Hero, Unit } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function bleed(w: RiftWorld, h: Hero, u: Unit) {
  const e = h.spec.kit.passive.effect;
  if (!u.hp || u.type === 'structure' || e.kind !== 'primitive' || e.primitive.id !== 'P22') return;
  const p = e.primitive, prior = u.marks[p.markId], first = !prior || (h.lolRules && prior.sourceSeat !== h.seatId);
  const might = (h.marks.noxian_might?.expiresTick ?? 0) > w.tick;
  let finalPulse = h.lolRules ? w.hemorrhagePulses.get(u) : undefined;
  if (first) {
    let next = w.tick + 25, remainder = 0;
    const pulse = () => {
      const mark = u.marks[p.markId];
      if (w.tick !== next || !u.hp || !mark || mark.sourceSeat !== h.seatId || (h.lolRules && w.hemorrhagePulses.get(u) !== pulse)) return;
      next += 25;
      const bonus = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
      if (h.lolRules) {
        // Four installments share the fractional damage instead of rounding down four times.
        remainder += mark.stacks * ((12 + h.level) * 10 + 3 * bonus);
        w.damage(h, u, Math.floor(remainder / 40), 'physical', 'effect');
        remainder %= 40;
      } else w.damage(h, u, mark.stacks * (3 + h.level + bonus * 0.075), 'physical', 'effect');
      if (u.hp && mark.expiresTick > (h.lolRules ? w.tick : next)) w.later(25, pulse);
    };
    if (h.lolRules) { finalPulse = pulse; w.hemorrhagePulses.set(u, pulse); }
    w.later(25, pulse);
  }
  if (h.lolRules && u.type !== 'hero') setMark(w, h, u, p.markId, Math.min(p.maxStacks, (first ? 0 : prior.stacks) + 1),
    p.maxStacks, p.durationTicks, undefined, undefined, finalPulse);
  else stackMark(w, h, u, p, 1, null, might && u.type === 'hero' ? p.maxStacks : 1, finalPulse);
}
export const darius: ChampionHooks = {
  attack: bleed,
  canCast(_w, h, slot, target) {
    return !h.lolRules || slot !== 'R' || (target?.type === 'hero' && target.side !== h.side);
  },
  armorPenetrationBps(h) {
    return h.lolRules && h.skills.E.rank ? 100 * frozenValue(h, 'E', 'PassivePercentArmorPen') : 0;
  },
  attackImpact(_w, h, u, released) {
    const token = released?.empower?.token;
    if (!h.lolRules || token?.slot !== 'W' || u.hp) return;
    h.mana = Math.min(h.maxMana, h.mana + (token.manaCost ?? 0));
    h.skills.W.cooldownTicks = Math.round(h.skills.W.cooldownTicks * (1 - frozenValue(h, 'W', 'PercentCDRefund') / 100));
  },
  death(w, h) {
    const deadline = h.marks.guillotine_reset?.payload;
    if (deadline !== undefined) h.skills.R.cooldownTicks = Math.max(0, deadline - w.tick);
  },
  stats(h, t) {
    if ((h.marks.noxian_might?.expiresTick ?? 0) <= t) return;
    h.stats.attackDamage += h.lolRules ? 30 + 5 * Math.min(9, h.level - 1) + 10 * Math.min(3, Math.max(0, h.level - 10)) +
      25 * Math.max(0, h.level - 13) : Math.round(30 + (h.level - 1) * 200 / 17);
  },
  executePower(h, u, d, rank) {
    const stacks = u.marks.hemorrhage?.sourceSeat === h.seatId ? u.marks.hemorrhage.stacks : 0;
    return Math.floor(skillPower(h, d, rank, u) * (5 + stacks) / 5);
  },
  primitive({ w, h, p, origin, aim, rank, token, target }) {
    if (h.lolRules && p.id === 'P15') {
      if (target?.type !== 'hero' || !target.hp || target.side === h.side || distance2(origin, target.position) > (p.range + target.radius) ** 2 ||
          w.skills.resisted(target, token)) return true;
      const ready = w.tick + h.skills.R.cooldownTicks;
      const damageBefore = target.healthDamageTaken;
      w.skills.landed(h, target, token);
      w.damage(h, target, w.skills.executePower(h, target, p, rank), p.damage.type, 'spell');
      if (target.healthDamageTaken > damageBefore) unitSpellCallForHelp(w, h, target);
      if (!target.hp) {
        h.skills.R.cooldownTicks = 0;
        if (rank < 3) setMark(w, h, h, 'guillotine_reset', 1, 1, 400, ready, current => {
          if (current) h.skills.R.cooldownTicks = Math.max(0, ready - w.tick);
        });
        setMark(w, h, h, 'noxian_might', 1, 1, 100, undefined, current => { if (current) refresh(h, w.tick); });
        refresh(h, w.tick);
      }
      return true;
    }
    if (p.id === 'P05') {
      let champions = 0;
      for (const u of w.enemiesIn(h, origin, p.radius)) {
        const outer = distance2(origin, u.position) >= p.innerRadius ** 2;
        if (w.skills.hit(h, u, p.damage, rank, token, outer ? 1 : p.innerDamageBps / 10000) && outer) {
          bleed(w, h, u); if (u.type === 'hero' || (h.lolRules && u.type === 'monster')) champions++;
        }
      }
      heal(w, h, h, (h.maxHp - h.hp) * Math.min(3, champions) * 0.17);
      return true;
    }
    if (p.id === 'P06' && p.control.kind === 'knockback') {
      const dx = aim.x - origin.x, dy = aim.y - origin.y;
      for (const u of w.enemiesIn(h, origin, p.range)) {
        const d = Math.sqrt(distance2(origin, u.position)), dot = (u.position.x - origin.x) * dx + (u.position.y - origin.y) * dy;
        if (dot < d * Math.hypot(dx, dy) * Math.cos(p.angleDeg * Math.PI / 360) || w.skills.resisted(u, token)) continue;
        forceMove(w, h, u, toward(u.position, origin, Math.max(0, d - 65)), p.control.durationTicks);
        slow(w, u, 4000, 20); w.skills.landed(h, u, token);
      }
      return true;
    }
  },
};
