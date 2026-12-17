import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { heal, shield } from '../combat.js';
import type { Hero } from '../entities.js';
import { distance2, point, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { ally, first, hit, line } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const partners = new WeakMap<Hero, Hero>();
export const taric: ChampionHooks = {
  tick(w, h) {
    if (h.skills.Q.rank && h.stacks.starlightChargeAt && h.stacks.starlightChargeAt <= w.tick) {
      h.stacks.starlightCharges = Math.min(frozenValue(h, 'Q', 'MaxCharges'), (h.stacks.starlightCharges ?? 0) + 1);
      h.stacks.starlightChargeAt = w.tick + Math.round(20 * frozenCalculation(h, 'Q', 'StackCooldown'));
    }
  },
  canCast(_w, h, slot, target) {
    if (slot === 'Q' && h.stacks.starlightCharges === 0) return false;
    return slot !== 'W' || target?.side === h.side;
  },
  cast(w, h) {
    h.stacks.bravado = 2;
    h.stacks.bravadoUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'Duration'));
    h.nextAttack = 0;
  },
  attack(w, h, u) {
    if (!h.stacks.bravado || (h.stacks.bravadoUntil ?? 0) <= w.tick) return;
    h.stacks.bravado--;
    if (h.skills.Q.rank && h.stacks.starlightCharges !== undefined)
      h.stacks.starlightCharges = Math.min(frozenValue(h, 'Q', 'MaxCharges'), h.stacks.starlightCharges + 1);
    w.damage(h, u, Math.round(frozenCalculation(h, 'P', 'TotalDamage')), 'magic', 'effect');
    for (const slot of ['Q', 'W', 'E'] as const)
      h.skills[slot].cooldownTicks = Math.max(0, h.skills[slot].cooldownTicks - Math.round(20 * frozenCalculation(h, 'P', 'CDR')));
    if (h.stacks.bravado) h.nextAttack = Math.min(h.nextAttack, w.tick + Math.max(1, Math.round(500 / h.stats.attacksPerThousandTicks)));
  },
  primitive(c) {
    if (!first(c)) return true;
    const { w, h, token, target, aim } = c;
    const partner = partners.get(h);
    const sources = () =>
      partner?.hp && distance2(partner.position, h.position) <= frozenValue(h, 'W', 'LeashBreakActualRange') ** 2 ? [h, partner] : [h];
    switch (token.slot) {
      case 'W': {
        const a = ally(h, target);
        if (a !== h) partners.set(h, a);
        for (const u of new Set([h, a]))
          shield(
            w,
            h,
            u,
            (u.maxHp * frozenValue(h, 'W', 'ShieldHPRatio')) / 100,
            Math.round(20 * frozenValue(h, 'W', 'ShieldDuration')),
            'W',
          );
        break;
      }
      case 'Q': {
        const charges = h.stacks.starlightCharges ?? frozenValue(h, 'Q', 'MaxCharges');
        h.stacks.starlightCharges = 0;
        h.stacks.starlightChargeAt = w.tick + Math.round(20 * frozenCalculation(h, 'Q', 'StackCooldown'));
        for (const a of w.teams[h.side])
          if (a.hp && sources().some((s) => distance2(s.position, a.position) <= 325 ** 2))
            heal(w, h, a, charges * frozenCalculation(h, 'Q', 'HealingPerStack'));
        break;
      }
      case 'E': {
        const dx = aim.x - h.position.x,
          dy = aim.y - h.position.y;
        w.later(Math.round(20 * frozenValue(h, 'E', 'ChargeDuration')), () => {
          if (!h.hp) return;
          const seen = new Set<number>();
          for (const s of sources())
            for (const u of line(w, h, s.position, toward(s.position, point(s.position.x + dx, s.position.y + dy), 575), 70)) {
              if (seen.has(u.index)) continue;
              seen.add(u.index);
              if (hit(w, h, u, token, 'TotalDamage')) hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'E', 'StunDuration')));
            }
        });
        break;
      }
      case 'R':
        w.later(Math.round(20 * frozenValue(h, 'R', 'InitialDelay')), () => {
          if (!h.hp) return;
          for (const a of w.teams[h.side])
            if (a.hp && sources().some((s) => distance2(s.position, a.position) <= 400 ** 2))
              a.invulnerableUntil = Math.max(a.invulnerableUntil ?? 0, w.tick + Math.round(20 * frozenValue(h, 'R', 'InvulnDuration')));
        });
    }
    return true;
  },
};
