import { absorbShield, mitigated, shield } from '../combat.js';
import { nextImpact, opposite } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenDamage, frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { first, packet, placement, slow } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const rebuttals = new WeakMap<Hero, { token: CastToken; targets: Map<Unit,number> }>();

function applyOverwhelm(w: import('../world.js').RiftWorld,h: Hero,u: Unit) {
  if (u.type === 'structure' || !u.hp || u.type === 'ward') return;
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
  if (!prior) return;
  const amount = flat + prior * frozenCalculation(h, 'R', 'PassiveStackDamage', u, rank);
  // Stored damage is magic. A nonlethal packet must not spend the stacks or bypass resists.
  const protectedHp = u.hp + (u.type === 'hero' ? u.shield + (u.itemState?.kaenicShield ?? 0) : 0);
  if (mitigated(h,u,amount,'magic',w.tick) >= protectedHp) {
    delete u.marks[key];
    w.damage(h,u,amount,'magic','effect');
  }
}

export const mel: ChampionHooks = {
  canCast(w,h,slot) {
    return slot !== 'R' || w.teams[opposite(h.side)].some(u=>u.hp && (u.marks['overwhelm_'+h.seatId]?.expiresTick ?? 0) > w.tick);
  },
  cast(w, h) {
    const stored = (h.stacks.bonusMissilesUntil ?? 0) > w.tick ? (h.stacks.overwhelm ?? 0) : 0;
    h.stacks.overwhelm = Math.min(frozenValue(h, 'P', 'MaxPassiveBonusMissiles'), stored + frozenValue(h, 'P', 'PassiveBonusMissiles'));
    h.stacks.bonusMissilesUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'BonusAttackDuration'));
  },
  attack(w, h, u) {
    const count = h.stacks.overwhelm ?? 0;
    if (!count || (h.stacks.bonusMissilesUntil ?? 0) <= w.tick) return;
    h.stacks.overwhelm = 0;
    for (let i = 0; i < count && u.hp; i++) {
      if (w.damage(h, u, frozenCalculation(h, 'P', 'PassiveBonusMissileDamage'), 'magic', 'effect')) applyOverwhelm(w,h,u);
    }
  },
  outgoingDamage(w, h, u, _amount, hit) {
    if (hit === 'attack' || hit === 'spell') applyOverwhelm(w,h,u);
  },
  projectileBlock(w, h, attacker) {
    const rebuttal = rebuttals.get(h);
    if (!rebuttal || (h.stacks.rebuttalUntil ?? 0) <= w.tick) return false;
    const count = rebuttal.targets.get(attacker) ?? 0;
    if (count >= frozenValue(h,'W','MaxRetaliation')) return true;
    rebuttal.targets.set(attacker,count+1);
    const repeated = count > 0;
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
    // Fire from the expanding nova's rim, in interception order, once the nova finishes.
    const center = {...h.position};
    w.later(Math.max(1,h.stacks.rebuttalUntil! - w.tick) + count, () => {
      if (!attacker.hp || !h.hp) return;
      const start = toward(center,attacker.position,Math.min(frozenValue(h,'W','Radius'),Math.sqrt(distance2(center,attacker.position))));
      w.skills.launch(h,bolt,attacker.position,h.skills.W.rank,nextImpact(rebuttal.token),undefined,undefined,start).homing = attacker;
    });
    return true;
  },
  primitive(c) {
    const { w, h, token, p, aim, rank } = c;
    if (!first(c)) return true;
    if (token.slot === 'Q' && p.id === 'P04') {
      const center = placement(h.position, aim, p.range),
        hits = new Set<Unit>();
      let refunded = false;
      const count = frozenValue(h, 'Q', 'Count'),
        duration = Math.round(20 * frozenValue(h, 'Q', 'PostCastTime'));
      for (let i = 0; i < count; i++)
        w.later(Math.round((duration * i) / (count - 1)), () => {
          for (const u of w.enemiesIn(h, center, frozenValue(h, 'Q', 'Radius'))) {
            const amount = frozenCalculation(h, 'Q', hits.has(u) ? 'subsequentdamage' : 'InitialDamage');
            if (!w.skills.hit(h,u,packet(amount),rank,nextImpact(token))) continue;
            hits.add(u);
            if (!refunded && u.type === 'hero') {
              // 26.22 Radiant Volley. The BIN omits CDRefundChampHit (0.5–1s by champion level).
              h.skills.Q.cooldownTicks = Math.max(0,h.skills.Q.cooldownTicks-10-Math.round(10*(h.level-1)/17));
              refunded = true;
            }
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
      rebuttals.set(h,{token,targets:new Map()});
      const start = w.tick, life = Math.round(20*frozenValue(h,'W','Duration')), until = start+life;
      h.stacks.rebuttalUntil = until;
      const duration = Math.round(20*frozenValue(h,'W','BuffDuration'));
      const seen = new Set<Unit>(), center = {...h.position};
      const field = w.skills.field(h,'P09',center,{shape:'circle',center,radius:0},until);
      const nova = {...field,a:center,b:center,width:0};
      w.skills.barriers.push(nova);
      const expand = () => {
        if (!h.hp || h.stacks.rebuttalUntil !== until) { nova.expires = w.tick; return; }
        const radius = Math.round(frozenValue(h,'W','Radius') * (w.tick-start+1) / life);
        nova.width = 2*radius;
        nova.geometry = {shape:'circle',center,radius};
        for (const a of w.heroList) {
          if (!a.hp || seen.has(a) || distance2(a.position,center) > (radius+a.radius)**2) continue;
          seen.add(a);
          if (a.side !== h.side) {
            if (!w.untargetableFrom(a,h) && a.stasis <= w.tick && a.shield) absorbShield(w,a,a.shield);
            continue;
          }
          shield(w,h,a,frozenCalculation(h,'W','TotalShield'),duration,'W');
          a.fast = w.tick + duration;
          a.fastBps = Math.round(10000 * frozenCalculation(h,'W','TotalMS'));
        }
        if (w.tick+1 < until) w.later(1,expand);
      };
      expand();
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
