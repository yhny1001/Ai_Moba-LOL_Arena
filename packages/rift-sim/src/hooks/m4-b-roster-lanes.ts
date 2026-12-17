import { frozenCalculation } from '../frozen-numbers.js';
import { experience, refresh, totalCritChanceBps } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { endForm, setMark } from '../advanced.js';
import { heal, shield, slow, useQuicksilver } from '../combat.js';
import { forceMove } from '../displacement.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { dash, line } from './m4-b-combat.js';
import { close, nearest, numberAt, open, raw, statDrain, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';

export const irelia: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  cast(w, h, s, u, t, aim) {
    if (s === 'Q' && u) {
      const mark = 'unsteady_' + h.seatId;
      const tagged = !!u.marks[mark];
      delete u.marks[mark];
      dash(w, h, u.position, 700, 4, t, true);
      if (h.dash)
        h.dash.landing = () => {
          if (!u.hp) return;
          const p = h.spec.kit.Q.primitives[0];
          if (!p || !('damage' in p) || !p.damage) return;
          w.skills.hit(h, u, p.damage, h.skills.Q.rank, t);
          heal(w, h, h, numberAt(h, 'Q', 'HealTADCoefficient') * h.stats.attackDamage);
          if (tagged || !u.hp) h.skills.Q.cooldownTicks = 0;
        };
    }
    if (s === 'E') {
      if (!t.stage) {
        h.stacks.bladeX = aim.x;
        h.stacks.bladeY = aim.y;
        open(w, h, 'E', ticksAt(h, 'E', 'BuffDuration'));
        return;
      }
      const start = { x: h.stacks.bladeX!, y: h.stacks.bladeY! };
      close(h, 'E');
      const p = h.spec.kit.E.primitives[0];
      if (p && 'damage' in p && p.damage)
        for (const v of line(w, h, start, aim, 45)) {
          w.skills.hit(h, v, p.damage, h.skills.E.rank, t);
          hardControl(w, h, v, 'stun', ticksAt(h, 'E', 'StunDuration'));
        }
    }
  },
  hit(w, h, u, t) {
    if ((t.slot === 'E' || t.slot === 'R') && (u.type === 'hero' || u.type === 'monster'))
      setMark(w, h, u, 'unsteady_' + h.seatId, 1, 1, ticksAt(h, t.slot, 'MarkDuration'));
    if (t.opened && u.type !== 'hero') return;
    t.opened = true;
    h.counter = Math.min(numberAt(h, 'P', 'MaxStacks'), h.counter + 1);
    h.hookReady = w.tick + ticksAt(h, 'P', 'BuffDuration');
    refresh(h, w.tick);
  },
  attackImpact(w, h, u) {
    if (h.counter === numberAt(h, 'P', 'MaxStacks')) w.damage(h, u, frozenCalculation(h, 'P', 'OnHitBonus', u), 'magic');
    if (u.type === 'hero') h.hookReady = w.tick + ticksAt(h, 'P', 'BuffDuration');
  },
  stats(h) {
    h.stats.attacksPerThousandTicks = Math.round(
      h.stats.attacksPerThousandTicks * (1 + h.counter * frozenCalculation(h, 'P', 'SingleStackAS'))
    );
  },
  tick(w, h) {
    if (h.counter && w.tick >= h.hookReady) {
      h.counter = 0;
      refresh(h, w.tick);
    }
  },
  incomingMultiplier(_w, h, _source, _hit, type) {
    return h.charge?.slot === 'W' && type !== 'true'
      ? Math.round(10000 - 100 * frozenCalculation(h, 'W', type === 'magic' ? 'FinalMagicDR' : 'FinalPhysicalDR'))
      : 10000;
  },
  primitive({ token: t }) {
    return t.slot === 'E' || t.slot === 'Q';
  },
};

export const nilah: ChampionHooks = {
  cast(w, h, s) {
    if (s === 'W') {
      h.dodgeAttackUntil = w.tick + ticksAt(h, 'W', 'BaseDuration');
      h.fast = h.dodgeAttackUntil;
      h.fastBps = Math.round(10000 * numberAt(h, 'W', 'MoveSpeedPercent'));
    }
  },
  tick(w, h) {
    if ((h.dodgeAttackUntil ?? 0) <= w.tick) return;
    for (const ally of w.teams[h.side])
      if (ally !== h && ally.hp && distance2(h.position, ally.position) <= numberAt(h, 'W', 'AreaTriggerSize') ** 2)
        ally.dodgeAttackUntil = Math.max(ally.dodgeAttackUntil ?? 0, w.tick + ticksAt(h, 'W', 'ShareBaseDuration'));
  },
  sharedMinionXp(w, h, recipients, solo, shared) {
    if (recipients.length < 2) return;
    const refund = Math.round((solo - shared) * numberAt(h, 'P', 'ExperiencePercentage'));
    if (refund <= 0) return;
    for (const a of recipients) experience(a, refund, w.tick);
  },
  allyAid(w, h, source, target, amount, kind, duration) {
    if (
      !h.hp ||
      h.side !== source.side ||
      h.side !== target.side ||
      distance2(h.position, target.position) > numberAt(h, 'P', 'HealDistance') ** 2
    )
      return;
    const recipients = target === h ? (source === h ? [] : [source, h]) : [h];
    for (const ally of recipients)
      if (ally.hp) {
        if (kind === 'heal') heal(w, h, ally, amount * numberAt(h, 'P', 'HealingIncrease'), true);
        else
          shield(
            w,
            h,
            ally,
            amount * numberAt(h, 'P', 'ShieldIncrease'),
            Math.min(ticksAt(h, 'P', 'ShieldMaxDuration'), duration),
            'joy_unending',
            false,
            true
          );
      }
  },
  hit(w, h, u, t) {
    if (t.slot === 'Q') {
      h.stacks.whip = w.tick + ticksAt(h, 'Q', 'BuffDuration');
      refresh(h, w.tick);
      w.later(ticksAt(h, 'Q', 'BuffDuration'), () => refresh(h, w.tick));
    }
    if (t.slot === 'R' && u.type === 'hero')
      for (const a of w.teams[h.side])
        if (a.hp && distance2(h.position, a.position) <= 450 ** 2)
          heal(w, h, a, raw(h, 'R', u) * numberAt(h, 'R', 'OtherHealingPercent'));
  },
  attackImpact(w, h, u) {
    if ((h.stacks.whip ?? 0) <= w.tick) return;
    for (const v of line(w, h, h.position, toward(h.position, u.position, h.stats.attackRange), 65))
      if (v !== u) w.damage(h, v, h.stats.attackDamage * (v.type === 'minion' ? numberAt(h, 'Q', 'MinionMod') : 1), 'physical');
    if (u.type === 'hero')
      heal(w, h, h, ((h.stats.attackDamage * totalCritChanceBps(h)) / 10000) * numberAt(h, 'Q', 'CritHealScalar'));
  },
  stats(h, t) {
    if ((h.stacks.whip ?? 0) > t) h.stats.attackRange += numberAt(h, 'Q', 'RangeIncrease');
  },
  primitive({ token: t, p }) {
    return t.slot === 'Q' && p.id === 'P28';
  },
};

export const olaf: ChampionHooks = {
  breaksControl(_h, s) {
    return s === 'R';
  },
  controlImmune(w, h) {
    return (h.stacks.ragnarok ?? 0) > w.tick;
  },
  stats(h, t) {
    const missing = Math.min(1, (1 - h.hp / Math.max(1, h.maxHp)) / (1 - numberAt(h, 'P', 'MaxStatsThreshold')));
    h.stats.attacksPerThousandTicks = Math.round(
      h.stats.attacksPerThousandTicks * (1 + missing * frozenCalculation(h, 'P', 'MaxAttackSpeed'))
    );
    if (h.skills.R.rank) {
      const resist = numberAt(h, 'R', 'Resists');
      h.stats.armor += resist;
      h.stats.magicResist += resist;
    }
    if ((h.stacks.ragnarok ?? 0) > t) h.stats.attackDamage += Math.round(frozenCalculation(h, 'R', 'AD'));
  },
  lifeStealBps(h) {
    return Math.round(
      10000 *
        frozenCalculation(h, 'P', 'MaxLifeSteal') *
        Math.min(1, (1 - h.hp / h.maxHp) / (1 - numberAt(h, 'P', 'MaxStatsThreshold')))
    );
  },
  cast(w, h, s, _u, _t, aim) {
    if (s === 'Q') {
      const d = Math.max(numberAt(h, 'Q', 'MinimumRange'), Math.min(1000, Math.sqrt(distance2(h.position, aim))));
      const axe = toward(h.position, aim, d);
      h.stacks.axeX = axe.x;
      h.stacks.axeY = axe.y;
      h.stacks.axeUntil = w.tick + 160;
    }
    if (s === 'R') {
      useQuicksilver(w, h);
      h.stacks.ragnarok = w.tick + ticksAt(h, 'R', 'Duration');
      refresh(h, w.tick);
    }
  },
  primitive({ w, h, p, token }) {
    if (token.slot === 'W' && p.id === 'P17') {
      shield(
        w,
        h,
        h,
        Math.min(frozenCalculation(h, 'W', 'ShieldCalc'), frozenCalculation(h, 'W', 'MaxShieldCalc')),
        ticksAt(h, 'W', 'ShieldDuration'),
        'tough_it_out'
      );
      return true;
    }
  },
  tick(w, h) {
    if ((h.stacks.axeUntil ?? 0) > w.tick && distance2(h.position, { x: h.stacks.axeX!, y: h.stacks.axeY! }) <= 160 ** 2) {
      h.skills.Q.cooldownTicks = 0;
      h.stacks.axeUntil = 0;
    }
    if (h.stacks.ragnarok === w.tick || w.tick % 10 === 0) refresh(h, w.tick);
  },
  attackImpact(w, h, u) {
    h.skills.E.cooldownTicks = Math.max(
      0,
      h.skills.E.cooldownTicks - ticksAt(h, 'E', u.type === 'monster' ? 'MonsterRefresh' : 'ChampionRefresh')
    );
    if (u.type === 'hero' && (h.stacks.ragnarok ?? 0) > w.tick)
      h.stacks.ragnarok = Math.max(h.stacks.ragnarok!, w.tick + ticksAt(h, 'R', 'DurationExtension'));
  },
  hit(w, h, u, t) {
    if (t.slot === 'Q') {
      const min = numberAt(h, 'Q', 'MinSlowDistance'),
        max = numberAt(h, 'Q', 'MaxSlowDistance');
      const fraction = Math.min(1, Math.max(0, (Math.sqrt(distance2(h.position, u.position)) - min) / (max - min)));
      slow(
        w,
        u,
        10000 * numberAt(h, 'Q', 'SlowAmount'),
        Math.round(
          ticksAt(h, 'Q', 'MinSlowDuration') +
            fraction * (ticksAt(h, 'Q', 'MaxSlowDuration') - ticksAt(h, 'Q', 'MinSlowDuration'))
        ),
        h
      );
      if (u.type === 'hero')
        statDrain(w, h, u, 'armor', u.stats.armor * numberAt(h, 'Q', 'ShredAmount'), ticksAt(h, 'Q', 'DebuffDuration'));
    }
    if (t.slot === 'E' && u.hp) {
      h.hp = Math.max(1, h.hp - Math.round(raw(h, 'E', u) * numberAt(h, 'E', 'HealthCostPercent')));
      if (u.type === 'hero' && (h.stacks.ragnarok ?? 0) > w.tick)
        h.stacks.ragnarok = w.tick + ticksAt(h, 'R', 'DurationExtension');
    }
  },
};

function harrier(w: RiftWorld, h: Hero, u: Unit) {
  setMark(w, h, u, 'harrier_' + h.seatId, 1, 1, ticksAt(h, 'P', 'RevealDuration'));
  h.lastMarked = u;
}
function skystrike(w: RiftWorld, h: Hero) {
  if (h.form?.p.formId !== 'behind_enemy_lines') return;
  endForm(w, h);
  for (const u of w.enemiesIn(h, h.position, 700)) {
    w.damage(h, u, frozenCalculation(h, 'R', 'Damage', u), 'physical');
    if (u.type === 'hero') harrier(w, h, u);
  }
}
export const quinn: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  tick(w, h) {
    if (w.tick < h.hookReady) return;
    const u = nearest(w, h, h.position, 525, true) ?? nearest(w, h, h.position, 525);
    if (u) {
      harrier(w, h, u);
      h.hookReady = w.tick + 160;
    }
  },
  cast(w, h, s) {
    if (s !== 'R') skystrike(w, h);
  },
  attackRelease: skystrike,
  hit(w, h, u, t) {
    if (t.slot === 'Q' || t.slot === 'E') harrier(w, h, u);
    if (t.slot === 'Q' && u.type === 'hero') {
      u.nearsightUntil = w.tick + ticksAt(h, 'Q', 'VisionReductionDuration');
      u.nearsightRadius = 300;
    }
  },
  attackImpact(w, h, u) {
    const key = 'harrier_' + h.seatId;
    if (!u.marks[key]) return;
    delete u.marks[key];
    w.damage(h, u, frozenCalculation(h, 'P', 'BonusDamage', u), 'physical');
    h.fastBps = 10000 * numberAt(h, 'W', 'MovespeedAmount');
    h.fast = h.stacks.harrierSpeed = w.tick + ticksAt(h, 'W', 'BuffDuration');
    refresh(h, w.tick);
    w.later(ticksAt(h, 'W', 'BuffDuration'), () => refresh(h, w.tick));
  },
  stats(h, t) {
    if ((h.stacks.harrierSpeed ?? 0) > t)
      h.stats.attacksPerThousandTicks = Math.round(h.stats.attacksPerThousandTicks * (1 + numberAt(h, 'W', 'AttackSpeedBonus')));
  },
};

function shotgun(w: RiftWorld, h: Hero, u: Unit) {
  const dx = u.position.x - h.position.x,
    dy = u.position.y - h.position.y,
    key = 'leg_' + ((Math.round((Math.atan2(dy, dx) * 3) / Math.PI) + 6) % 6);
  if ((h.stacks[key] ?? 0) > w.tick) return;
  h.stacks[key] = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'PerLegCD'));
  for (const v of line(w, h, h.position, toward(h.position, u.position, frozenCalculation(h, 'P', 'CastRange')), 90))
    w.damage(
      h,
      v,
      frozenCalculation(h, 'P', 'ADDamage', v) + v.maxHp * frozenCalculation(h, 'P', 'PercentHPRatio', v),
      'physical'
    );
}
function reel(w: RiftWorld, h: Hero, u: Hero) {
  if (!u.hp || u.hp / u.maxHp > numberAt(h, 'R', 'RHealthThreshold') / 100 || u.suppressed > w.tick) return;
  const ticks = 20 * numberAt(h, 'R', 'RChannelTimeReel');
  hardControl(w, h, u, 'suppress', ticks);
  if (u.suppressed <= w.tick) return;
  close(h, 'R');
  forceMove(w, h, u, h.position, ticks);
  w.later(ticks, () => {
    if (!h.hp || !u.hp || u.suppressed < w.tick) return;
    w.damage(h, u, u.hp + u.shield + u.maxHp, 'true', 'execute');
    if (!u.hp)
      for (const v of w.enemiesIn(h, h.position, numberAt(h, 'R', 'RFearRadius')))
        if (v.type === 'hero') {
          hardControl(w, h, v, 'fear', ticksAt(h, 'R', 'RFearDuration'));
        }
  });
}
export const urgot: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  hit(w, h, u, t) {
    if ((t.slot === 'Q' || t.slot === 'E') && u.type === 'hero') {
      h.stacks.purgeFocus = u.index;
      h.stacks.purgeFocusUntil = w.tick + 100;
    }
    if (t.slot === 'E' && u.type === 'hero') {
      const behind = toward(h.position, u.position, -numberAt(h, 'E', 'ThrowDistance'));
      forceMove(w, h, u, w.nav.landing(u.position, behind, true), 8);
      hardControl(w, h, u, 'stun', ticksAt(h, 'E', 'StunDuration'));
    }
    if (t.slot === 'R' && u.type === 'hero') {
      h.lastMarked = u;
      open(w, h, 'R', ticksAt(h, 'R', 'RSlowDuration'));
      slow(w, u, Math.round(100 * numberAt(h, 'R', 'RMoveSpeedMod') * (1 - u.hp / u.maxHp)), ticksAt(h, 'R', 'RSlowDuration'), h);
      if (u.hp / u.maxHp <= numberAt(h, 'R', 'RHealthThreshold') / 100) reel(w, h, u);
    }
    if (t.slot === 'Q') slow(w, u, 10000 * numberAt(h, 'Q', 'SlowAmount'), ticksAt(h, 'Q', 'SlowDuration'), h);
    if (t.slot === 'W') shotgun(w, h, u);
  },
  cast(w, h, s, _u, t) {
    if (s === 'R' && t.stage && h.lastMarked?.type === 'hero') reel(w, h, h.lastMarked);
    if (s === 'W') {
      const active = (h.stacks.purge ?? 0) > w.tick;
      h.stacks.purge = active ? 0 : w.tick + ticksAt(h, 'W', 'Duration');
      h.stacks.purgeShot = w.tick;
      refresh(h, w.tick);
      if (!active && h.skills.W.rank < 5) w.later(ticksAt(h, 'W', 'Duration'), () => refresh(h, w.tick));
    }
  },
  tick(w, h) {
    if ((h.stacks.purge ?? 0) <= w.tick || w.tick < (h.stacks.purgeShot ?? 0)) return;
    h.stacks.purgeShot = w.tick + ((h.stacks.purgeCycle ?? 0) === 2 ? 6 : 7);
    h.stacks.purgeCycle = ((h.stacks.purgeCycle ?? 0) + 1) % 3;
    const foes = w.enemiesIn(h, h.position, 490),
      focus = (h.stacks.purgeFocusUntil ?? 0) > w.tick ? foes.find((v) => v.index === h.stacks.purgeFocus) : undefined;
    const u = focus ?? nearest(w, h, h.position, 490);
    if (!u) return;
    w.damage(h, u, raw(h, 'W', u), 'physical', 'attack');
    shotgun(w, h, u);
  },
  stats(h, t) {
    if ((h.stacks.purge ?? 0) > t) h.stats.moveSpeed = Math.max(125, h.stats.moveSpeed - numberAt(h, 'W', 'MoveSpeedMod'));
  },
  attackImpact: shotgun,
  primitive({ w, h, token: t, p }) {
    if (t.slot === 'E' && p.id === 'P17') {
      shield(w, h, h, frozenCalculation(h, 'E', 'ETotalShieldHealth'), ticksAt(h, 'E', 'EShieldDuration'), 'disdain');
      return true;
    }
    return t.slot === 'W' || (t.slot === 'R' && !!t.stage);
  },
};
