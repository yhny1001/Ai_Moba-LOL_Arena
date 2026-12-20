import { numberAt, ticksAt, open, close } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import type { CastToken, Hero } from '../entities.js';
import { nextImpact, refresh } from '../entities.js';
import type { RiftWorld } from '../world.js';
import { onRuneMobility } from '../rune-effects.js';
import { hardControl } from '../s16-mechanics.js';
import { shield, heal, slow } from '../combat.js';
import { distance2, toward } from '../navigation.js';
import { dash, intentAim, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function lacerate(w: RiftWorld, h: Hero, token: CastToken) {
  const p = h.spec.kit.E.primitives[0];
  if (p?.id !== 'P05') return;
  const life = ticksAt(h, 'E', 'Slow_Duration');
  for (const u of w.enemiesIn(h, h.position, p.radius)) {
    if (!w.skills.hit(h, u, p.damage, token.rank ?? h.skills.E.rank, token) || !u.hp) continue;
    const amount = 10000 * numberAt(h, 'E', 'Slow_Amount');
    slow(w, u, Math.round(amount), 4, h);
    for (let t = 4; t < life; t += 4) w.later(t, () => {
      if (u.hp) slow(w, u, Math.round(amount * (life - t) / life), 4, h);
    });
  }
}

// A move issued by the seat can consume one dash window. No intent means no dash.
function drakehound(w: RiftWorld, h: Hero, token: CastToken) {
  const delay = token.slot === 'Q' ? 5 : 0;
  const buffered = intentAim(w, h);
  const until = w.tick + delay + ticksAt(h, 'P', 'Buffer_Dash_Time');
  h.stacks.dashWindow = until;
  h.stacks.drakehound = Math.min(numberAt(h, 'P', 'Attack_Buff_Max_Stacks'), (h.stacks.drakehound ?? 0) + 1);
  h.stacks.drakehoundUntil = w.tick + ticksAt(h, 'P', 'Attack_Buff_Duration');
  refresh(h, w.tick);
  const tryDash = () => {
    if (!h.hp || h.stacks.dashWindow !== until || w.tick > until) return;
    const aim = intentAim(w, h) ?? buffered ?? (h.lastAttack === w.tick ? h.attackTarget?.position : undefined);
    if (!aim || h.rooted > w.tick || h.dash || h.forcedMove || h.airborneUntil > w.tick || h.stunned > w.tick ||
      h.suppressed > w.tick || h.stasis > w.tick || w.skills.grounded(h)) {
      if (w.tick < until) w.later(1, tryDash);
      return;
    }
    const range = numberAt(h, 'P', 'Buffer_Dash_Distance');
    dash(w, h, toward(h.position, aim, range), range, 4, token, true);
    h.stacks.dashWindow = 0;
    onRuneMobility(h, w.tick);
    if (token.slot === 'E') h.dash!.landing = () => lacerate(w, h, nextImpact(token));
  };
  w.later(delay + 1, tryDash);
}

export const ambessa: ChampionHooks = {
  armorPenetrationBps(h) {
    return h.skills.R.rank ? Math.round(10000 * numberAt(h, 'R', 'Armor_Penetration')) : 0;
  },
  recastCost(slot, h) { return slot === 'Q' ? h.spec.kit.Q.manaCostByRank[h.skills.Q.rank - 1]! : 0; },
  cast(w, h, slot, _u, t) {
    if (slot === 'Q') h.castLockUntil = w.tick + 5;
    if (slot === 'W') {
      shield(w, h, h, frozenCalculation(h, 'W', 'Calc_Shield'), ticksAt(h, 'W', 'Shield_Duration'), 'repudiation');
      h.stacks.guard = w.tick + ticksAt(h, 'W', 'Buff_Duration');
      h.stacks.guardedHit = 0;
    }
    if (slot === 'R') {
      h.stacks.dashWindow = 0;
      h.stacks.unstoppable = w.tick + h.spec.kit.R.primitives[0]!.castDelayTicks;
    } else drakehound(w, h, t);
  },
  controlImmune(w, h) { return (h.stacks.unstoppable ?? 0) > w.tick; },
  bonusAttackSpeedBps(h) {
    return h.stacks.drakehound ? Math.round(10000 * numberAt(h, 'P', 'Attack_Speed')) : 0;
  },
  attackReach(w, h) {
    if ((h.stacks.drakehound ?? 0) > 0 && (h.stacks.drakehoundUntil ?? 0) > w.tick)
      return h.stats.attackRange + numberAt(h, 'P', 'Attack_Range_Amount');
  },
  beforeDamage(w, h, source) {
    if ((h.stacks.guard ?? 0) > w.tick && (source?.type === 'hero' || source?.type === 'monster' || source?.type === 'structure')) h.stacks.guardedHit = 1;
  },
  outgoingDamage(w, h, target, amount, hit) {
    if (!h.skills.R.rank || hit !== 'spell') return;
    const mult =
      target.type === 'hero'
        ? 1
        : target.type === 'monster'
          ? numberAt(h, 'R', 'Omnivamp_MonsterMod')
          : numberAt(h, 'R', 'Omnivamp_MinionMod');
    heal(w, h, h, amount * (numberAt(h, 'R', 'Omnivamp') + (h.items.lifeStealBps ?? 0) / 10000 * numberAt(h, 'R', 'Omnivamp_LifeStealScaling')) * mult);
  },
  primitive({ w, h, p, token, aim }) {
    if (token.slot === 'W' && p.id === 'P04') {
      w.later(ticksAt(h, 'W', 'Buff_Duration'), () => {
        if (!h.hp) return;
        for (const u of w.enemiesIn(h, h.position, p.radius)) {
          if (w.skills.resisted(u, token)) continue;
          w.damage(
            h,
            u,
            frozenCalculation(h, 'W', h.stacks.guardedHit ? 'Calc_Damage_High' : 'Calc_Damage_Low'),
            'physical',
            'spell',
            false,
            token
          );
          w.skills.landed(h, u, token);
        }
      });
      return true;
    }
    if (token.slot === 'E' && p.id === 'P05') {
      lacerate(w, h, token);
      return true;
    }
    if (token.slot === 'R' && p.id === 'P20') {
      const end = toward(h.position, aim, p.range);
      const victim = line(w, h, h.position, end, p.radius).filter(u => u.type === 'hero' && u.hp).at(-1);
      if (victim?.type !== 'hero' || w.skills.resisted(victim, token)) {
        drakehound(w, h, token);
        return true;
      }
      const behind = toward(h.position, victim.position, Math.sqrt(distance2(h.position, victim.position)) + h.radius + victim.radius);
      w.place(h, w.nav.landing(h.position, behind, true));
      onRuneMobility(h, w.tick);
      const hold = ticksAt(h, 'R', 'Suppress_Duration');
      hardControl(w, h, victim, 'suppress', hold);
      h.stacks.unstoppable = h.castLockUntil = w.tick + hold;
      w.later(hold, () => {
        if (!h.hp) return;
        if (victim.hp && w.skills.hit(h, victim, p.damage, token.rank ?? h.skills.R.rank, token))
          hardControl(w, h, victim, 'stun', ticksAt(h, 'R', 'Stun_Duration'));
        drakehound(w, h, token);
      });
      return true;
    }
    if (token.slot !== 'Q' || p.id !== 'P06') return;
    const second = !!token.stage;
    if (second) close(h, 'Q');
    const dx = aim.x - h.position.x, dy = aim.y - h.position.y;
    w.later(5, () => {
      if (!h.hp) return;
      const length = Math.hypot(dx, dy) || 1;
      let hit = false;
      const reach = second ? h.spec.kit.Q.castRangeByRank?.[h.skills.Q.rank - 1] ?? 650 : p.range;
      const targets = w.enemiesIn(h, h.position, reach).filter(u => u.type !== 'ward');
      if (second) targets.sort((a, b) => (a.position.x - b.position.x) * dx + (a.position.y - b.position.y) * dy || a.index - b.index);
      for (const u of targets) {
        const x = u.position.x - h.position.x,
          y = u.position.y - h.position.y,
          along = (x * dx + y * dy) / length;
        const radius = Math.sqrt(distance2(h.position, u.position));
        if (
          along < 0 ||
          (second && Math.abs(x * dy - y * dx) / length > u.radius + 40)
        )
          continue;
        if (w.skills.resisted(u, token)) continue;
        const stage = second ? '2' : '1',
          flat = frozenCalculation(h, 'Q', 'Calc_Damage_' + stage + '_Max');
        const percent = frozenCalculation(h, 'Q', 'Calc_Damage_' + stage + '_Percent_Max') * u.maxHp;
        const sweet = second ? !hit : radius >= 275;
        const mod = sweet ? 1 : numberAt(h, 'Q', 'Damage_' + stage + '_Min_Ratio');
        const amount =
          u.type === 'monster'
            ? flat +
            Math.min(percent, frozenCalculation(h, 'Q', 'Calc_Damage_Monster_Percent_Cap')) +
            frozenCalculation(h, 'Q', 'Calc_Damage_Monster_Flat_Bonus')
            : flat + percent;
        w.damage(h, u, amount * mod, 'physical', 'spell', false, token);
        w.skills.landed(h, u, token);
        hit = true;
      }
      if (!second && hit) {
        open(w, h, 'Q', ticksAt(h, 'Q', 'Swap_Duration'));
        h.skills.Q.recastReadyAt = w.tick + ticksAt(h, 'Q', 'Swap_Static_Cooldown');
      }
    });
    return true;
  },
  tick(w, h) {
    if (h.stacks.drakehound && (h.stacks.drakehoundUntil ?? 0) <= w.tick) {
      h.stacks.drakehound = 0;
      refresh(h, w.tick);
    }
  },
  attackImpact(w, h, u) {
    if ((h.stacks.drakehound ?? 0) > 0 && (h.stacks.drakehoundUntil ?? 0) >= w.tick) {
      h.stacks.drakehound = (h.stacks.drakehound ?? 1) - 1;
      if (!h.stacks.drakehound) refresh(h, w.tick);
      w.damage(h, u, frozenCalculation(h, 'P', 'Calc_OnHit_Damage_Flat', u), 'physical');
      h.mana = Math.min(h.maxMana, h.mana + frozenCalculation(h, 'P', 'Calc_OnHit_Energy_Refund'));
    }
  },
};
