import { advanced, setMark } from '../advanced.js';
import { heal } from '../combat.js';
import { distance2, toward } from '../navigation.js';
import { skillPower } from '../entities.js';
import type { CastToken } from '../entities.js';
import type { ChampionHooks } from './types.js';

const empowered = new WeakSet<CastToken>();
export const renekton: ChampionHooks = {
  cast(w, h, slot, _u, token) {
    // Only Dice (the second dash) consumes fury.
    if (slot === 'R' || (slot === 'E' && !token.stage) || h.mana < 50) return;
    h.mana -= 50;
    empowered.add(token);
    setMark(w, h, h, 'empowered_fury', 1, 1, 12);
  },
  hit(w, h, u, token) {
    if (token.slot === 'E' && !token.stage && !token.opened && u.hp) {
      token.opened = true;
      const state = h.skills.E,
        until = w.tick + 80;
      state.stage = 1;
      state.recastUntil = until;
      w.later(80, () => {
        if (state.recastUntil === until) {
          state.stage = 0;
          delete state.recastUntil;
        }
      });
    }
  },
  primitive(c) {
    const { w, h, p, rank, token, aim } = c;
    const red = empowered.has(token);
    if (p.id === 'P04') {
      const d = red
        ? { type: p.damage.type, base: 90, perRank: 45, attackDamageBps: 0, abilityPowerBps: 0, bonusAttackDamageBps: 14000 }
        : p.damage;
      const start = h.mana;
      let healing = 0,
        fury = 0;
      for (const u of w.enemiesIn(h, h.position, h.form ? Math.round(p.radius * 1.2) : p.radius)) {
        if (!w.skills.hit(h, u, d, rank, token)) continue;
        const champion = u.type === 'hero';
        healing += champion ? 12 + 8 * (rank - 1) + h.stats.attackDamage * 0.17 : 2 + (rank - 1) + h.stats.attackDamage * 0.02;
        fury += champion ? 10 : 2.5;
      }
      h.mana = red ? start : Math.min(100, start + Math.floor(Math.min(30, fury)));
      heal(w, h, h, Math.min(red ? 200 + (rank - 1) * 100 : 50 + (rank - 1) * 25, healing * (red ? 3 : 1)));
      return true;
    }
    if (p.id === 'P29' && p.onHitDamage) {
      const count = red ? 3 : 2;
      advanced(
        {
          ...c,
          p: {
            ...p,
            onHitDamage: {
              type: p.onHitDamage.type,
              base: 5 * count,
              perRank: 15 * count,
              attackDamageBps: 7500 * count - 10000,
              abilityPowerBps: 0,
            },
            control: { kind: 'stun', durationTicks: red ? 30 : 15 },
          },
        },
        aim
      );
      return true;
    }
    if (p.id === 'P07' && token.stage) {
      h.skills.E.stage = 0;
      if (red) {
        const d = { type: p.damage.type, base: 70, perRank: 45, attackDamageBps: 0, abilityPowerBps: 0, bonusAttackDamageBps: 13500 };
        h.dash = {
          end: w.nav.landing(
            h.position,
            distance2(h.position, aim) > p.dashDistance ** 2 ? toward(h.position, aim, p.dashDistance) : aim,
            true
          ),
          remaining: p.dashTicks,
          through: true,
          damage: d,
          hit: new Set(),
          rank,
          token,
        };
        token.onImpact = (u) => {
          if (u.type === 'hero') {
            u.armorStacks = 5 + Math.floor((rank - 1) / 2);
            u.shredUntil = w.tick + 80;
          }
        };
        return true;
      }
    }
    if (p.id === 'P28') {
      h.mana = Math.min(100, h.mana + 20);
      h.hookReady = w.tick + 20;
    }
  },
  stats(h) {
    if (h.form) h.stats.health += 300 + 200 * (h.skills.R.rank - 1);
  },
  tick(w, h) {
    if (!h.form) return;
    h.lastCombat = w.tick;
    if (w.tick < h.hookReady) return;
    h.hookReady += 20;
    h.mana = Math.min(100, h.mana + 5);
    const rank = h.skills.R.rank,
      d = { type: 'magic' as const, base: 60, perRank: 90, attackDamageBps: 0, abilityPowerBps: 1000, bonusAttackDamageBps: 1000 };
    for (const u of w.enemiesIn(h, h.position, 350)) w.damage(h, u, skillPower(h, d, rank), 'magic', 'effect');
  },
};
