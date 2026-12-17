import { shield } from '../combat.js';
import { nextImpact, opposite } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenDamage, frozenValue } from '../frozen-numbers.js';
import { distance2 } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { first, packet, placement, slow } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const rebuttals = new WeakMap<Hero, { token: CastToken; count: number; targets: Set<Unit> }>();

export const mel: ChampionHooks = {
  cast(w, h) {
    const stored = (h.stacks.bonusMissilesUntil ?? 0) > w.tick ? (h.stacks.overwhelm ?? 0) : 0;
    h.stacks.overwhelm = Math.min(frozenValue(h, 'P', 'MaxPassiveBonusMissiles'), stored + frozenValue(h, 'P', 'PassiveBonusMissiles'));
    h.stacks.bonusMissilesUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'BonusAttackDuration'));
  },
  attack(w, h, u) {
    const count = h.stacks.overwhelm ?? 0;
    if (!count || (h.stacks.bonusMissilesUntil ?? 0) <= w.tick) return;
    h.stacks.overwhelm = 0;
    for (let i = 0; i < count && u.hp; i++) w.damage(h, u, frozenCalculation(h, 'P', 'PassiveBonusMissileDamage'), 'magic', 'effect');
  },
  outgoingDamage(w, h, u) {
    if (u.type === 'structure' || !u.hp || h.passiveBusy) return;
    const key = 'overwhelm_' + h.seatId,
      old = u.marks[key];
    const prior = old && old.expiresTick > w.tick ? old.stacks : 0;
    const stacks = prior + 1;
    u.marks[key] = {
      stacks,
      maxStacks: Math.max(100, stacks),
      expiresTick: w.tick + Math.round(20 * frozenValue(h, 'P', 'OverwhelmDuration')),
      sourceSeat: h.seatId,
    };
    const rank = h.skills.R.rank;
    const flat = frozenCalculation(h, 'R', 'PassiveFlatDamage', u, rank) * (u.type === 'minion' ? frozenValue(h, 'R', 'FlatMinionMod') : 1);
    if (prior && u.hp <= flat + prior * frozenCalculation(h, 'R', 'PassiveStackDamage', u, rank)) {
      h.passiveBusy = true;
      w.damage(h, u, u.hp + 1, 'true', 'effect');
      h.passiveBusy = false;
    }
  },
  projectileBlock(w, h, attacker) {
    const rebuttal = rebuttals.get(h);
    if (!rebuttal || (h.stacks.rebuttalUntil ?? 0) <= w.tick) return false;
    if (rebuttal.count >= frozenValue(h, 'W', 'MaxRetaliation')) return true;
    const repeated = rebuttal.targets.has(attacker);
    rebuttal.targets.add(attacker);
    rebuttal.count++;
    const bolt = {
      ...h.spec.kit.W.primitives[0]!,
      id: 'P01' as const,
      kind: 'LINEAR_BLOCKABLE_SHOT' as const,
      width: 45,
      range: 2000,
      projectileSpeed: 105,
      blockedByMinions: true as const,
      canPierceTerrain: true,
      damage: frozenDamage(h, 'W', repeated ? 'subsequentdamage' : 'InitialDamage', 1, 'magic'),
    };
    w.later(1, () => {
      if (attacker.hp) w.skills.launch(h, bolt, attacker.position, h.skills.W.rank, nextImpact(rebuttal.token)).homing = attacker;
    });
    return true;
  },
  primitive(c) {
    const { w, h, token, p, aim, rank } = c;
    if (!first(c)) return true;
    if (token.slot === 'Q' && p.id === 'P04') {
      const center = placement(h.position, aim, p.range),
        hits = new Set<Unit>();
      const count = frozenValue(h, 'Q', 'Count'),
        duration = Math.round(20 * frozenValue(h, 'Q', 'PostCastTime'));
      for (let i = 0; i < count; i++)
        w.later(Math.round((duration * i) / (count - 1)), () => {
          for (const u of w.enemiesIn(h, center, frozenValue(h, 'Q', 'Radius'))) {
            const amount = frozenCalculation(h, 'Q', hits.has(u) ? 'subsequentdamage' : 'InitialDamage');
            if (w.skills.hit(h, u, packet(amount), rank, nextImpact(token))) hits.add(u);
          }
        });
    } else if (token.slot === 'E' && (p.id === 'P01' || p.id === 'P02')) {
      delete token.tether;
      const origin = { ...h.position };
      token.onImpact = (u) => {
        const fraction = Math.min(1, Math.sqrt(distance2(origin, u.position)) / p.range);
        const min = frozenValue(h, 'E', 'RootDurationMin'),
          max = frozenValue(h, 'E', 'RootDurationMax');
        hardControl(w, h, u, 'root', Math.round(20 * (min + (max - min) * fraction)));
      };
      const missile = w.skills.launch(h, p, aim, rank, token);
      const start = w.tick,
        rate = frozenValue(h, 'E', 'AreaTicksPerSecond');
      const maxTicks = Math.ceil(p.range / missile.speed);
      const contacts = new Map<Unit, number>();
      const zone = (pulse: number) => {
        const age = w.tick - start;
        if (age <= maxTicks) {
          const radius = frozenValue(h, 'E', 'MaxAreaRadius') * Math.min(1, age / (20 * frozenValue(h, 'E', 'TimeToMaxRadius')));
          for (const u of w.enemiesIn(h, missile.position, radius))
            contacts.set(u, w.tick + Math.round(20 * frozenValue(h, 'E', 'DoTDuration')));
        }
        for (const [u, until] of contacts) {
          if (!u.hp || w.tick >= until) {
            contacts.delete(u);
            continue;
          }
          w.skills.hit(h, u, packet(frozenCalculation(h, 'E', 'AreaDamagePerSecond') / rate), rank, nextImpact(token));
          slow(w, u, Math.round(20 * frozenValue(h, 'E', 'AreaSlowDuration')), Math.round(10000 * frozenValue(h, 'E', 'AreaSlowAmount')));
        }
        if (age <= maxTicks || contacts.size) w.later(Math.round(((pulse + 1) * 20) / rate) - age, () => zone(pulse + 1));
      };
      w.later(Math.round(20 / rate), () => zone(1));
    } else if (token.slot === 'W') {
      rebuttals.set(h, { token, count: 0, targets: new Set() });
      h.stacks.rebuttalUntil = w.tick + Math.round(20 * frozenValue(h, 'W', 'Duration'));
      const duration = Math.round(20 * frozenValue(h, 'W', 'BuffDuration'));
      for (const a of w.teams[h.side])
        if (a.hp && distance2(a.position, h.position) <= frozenValue(h, 'W', 'Radius') ** 2) {
          shield(w, h, a, frozenCalculation(h, 'W', 'TotalShield'), duration, 'W');
          a.fast = w.tick + duration;
          a.fastBps = Math.round(10000 * frozenCalculation(h, 'W', 'TotalMS'));
        }
    } else if (token.slot === 'R') {
      for (const u of w.teams[opposite(h.side)]) {
        const m = u.marks['overwhelm_' + h.seatId];
        if (!m || m.expiresTick <= w.tick || !u.hp) continue;
        w.emit({
          kind: 'mark_proc',
          tick: w.tick,
          position: u.position,
          sourceSeat: h.seatId,
          targetId: u.id,
          markId: 'mel_golden_eclipse',
          stacks: m.stacks,
        });
        const amount = frozenCalculation(h, 'R', 'UltFlatDamage') + m.stacks * frozenCalculation(h, 'R', 'UltStackDamage');
        w.skills.hit(h, u, packet(amount), rank, token);
      }
    }
    return true;
  },
};
