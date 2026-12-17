import { numberAt, ticksAt, open, close } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { shield, heal } from '../combat.js';
import { distance2, toward } from '../navigation.js';
import { dash, intentAim } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const ambessa: ChampionHooks = {
  armorPenetrationBps(h) {
    return h.skills.R.rank ? Math.round(10000 * numberAt(h, 'R', 'Armor_Penetration')) : 0;
  },
  cast(w, h, slot, _u, t) {
    if (slot === 'W') {
      shield(w, h, h, frozenCalculation(h, 'W', 'Calc_Shield'), ticksAt(h, 'W', 'Shield_Duration'), 'repudiation');
      h.stacks.guard = w.tick + ticksAt(h, 'W', 'Buff_Duration');
      h.stacks.guardedHit = 0;
    }
    h.stacks.drakehound = Math.min(numberAt(h, 'P', 'Attack_Buff_Max_Stacks'), (h.stacks.drakehound ?? 0) + 1);
    h.stacks.dashWindow = w.tick + ticksAt(h, 'P', 'Buffer_Dash_Time');
    h.stacks.drakehoundUntil = w.tick + ticksAt(h, 'P', 'Attack_Buff_Duration');
    w.later(1, () => {
      const aim = intentAim(w, h);
      if (aim && h.hp && h.rooted <= w.tick && h.stunned <= w.tick) {
        dash(
          w,
          h,
          toward(h.position, aim, numberAt(h, 'P', 'Buffer_Dash_Distance')),
          numberAt(h, 'P', 'Buffer_Dash_Distance'),
          4,
          t,
          true
        );
        h.stacks.dashWindow = 0;
      }
    });
  },
  attackReach(w, h) {
    if ((h.stacks.drakehound ?? 0) > 0 && (h.stacks.drakehoundUntil ?? 0) > w.tick)
      return h.stats.attackRange + numberAt(h, 'P', 'Attack_Range_Amount');
  },
  beforeDamage(w, h, source) {
    if ((h.stacks.guard ?? 0) > w.tick && (source?.type === 'hero' || source?.type === 'monster')) h.stacks.guardedHit = 1;
  },
  outgoingDamage(w, h, target, amount, hit) {
    if (!h.skills.R.rank || hit !== 'spell') return;
    const mult =
      target.type === 'hero'
        ? 1
        : target.type === 'monster'
          ? numberAt(h, 'R', 'Omnivamp_MonsterMod')
          : numberAt(h, 'R', 'Omnivamp_MinionMod');
    heal(w, h, h, amount * numberAt(h, 'R', 'Omnivamp') * mult);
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
    if (token.slot !== 'Q' || p.id !== 'P06') return;
    const second = !!token.stage,
      dx = aim.x - h.position.x,
      dy = aim.y - h.position.y;
    const length = Math.hypot(dx, dy) || 1;
    let hit = false;
    const targets = w.enemiesIn(h, h.position, p.range);
    for (const u of targets) {
      const x = u.position.x - h.position.x,
        y = u.position.y - h.position.y,
        along = (x * dx + y * dy) / length;
      const radius = Math.sqrt(distance2(h.position, u.position));
      if (
        along < 0 ||
        (second ? Math.abs(x * dy - y * dx) / length > u.radius + 60 : along < radius * Math.cos((p.angleDeg * Math.PI) / 360))
      )
        continue;
      if (w.skills.resisted(u, token)) continue;
      const stage = second ? '2' : '1',
        flat = frozenCalculation(h, 'Q', 'Calc_Damage_' + stage + '_Max');
      const percent = frozenCalculation(h, 'Q', 'Calc_Damage_' + stage + '_Percent_Max') * u.maxHp;
      const sweet = second ? !hit : radius >= p.range / 2;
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
    if (second) close(h, 'Q');
    else if (hit) open(w, h, 'Q', ticksAt(h, 'Q', 'Swap_Duration'));
    return true;
  },
  tick(w, h) {
    if ((h.stacks.dashWindow ?? 0) <= w.tick || h.dash || h.rooted > w.tick || h.stunned > w.tick) return;
    const aim = intentAim(w, h);
    if (aim) {
      dash(
        w,
        h,
        toward(h.position, aim, numberAt(h, 'P', 'Buffer_Dash_Distance')),
        numberAt(h, 'P', 'Buffer_Dash_Distance'),
        4,
        { slot: null, hit: false, opening: null },
        true
      );
      h.stacks.dashWindow = 0;
    }
  },
  attackImpact(w, h, u) {
    if ((h.stacks.drakehound ?? 0) > 0 && (h.stacks.drakehoundUntil ?? 0) >= w.tick) {
      h.stacks.drakehound = (h.stacks.drakehound ?? 1) - 1;
      w.damage(h, u, frozenCalculation(h, 'P', 'Calc_OnHit_Damage_Flat', u), 'physical');
      h.mana = Math.min(h.maxMana, h.mana + frozenCalculation(h, 'P', 'Calc_OnHit_Energy_Refund'));
    }
  },
};
