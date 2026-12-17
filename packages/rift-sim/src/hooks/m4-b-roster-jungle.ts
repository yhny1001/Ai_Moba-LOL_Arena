import { watchChannel } from './channel.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { advanced, endForm, setMark } from '../advanced.js';
import { applySpellOnHit, heal, rollCrit, slow, shield } from '../combat.js';
import { lolCritMultiplierBps, refresh, setStasis } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import { dash, line } from './m4-b-combat.js';
import { close, nearest, numberAt, open, raw, statDrain, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';
import type { RiftWorld } from '../world.js';

function dropCoral(w: RiftWorld, h: Hero, u: Unit, upgraded: boolean) {
  const coral = w.deploy(h, 'orb', u.position, 1, 20 * numberAt(h, 'R', 'CorpseDuration'), 'void_coral', 500);
  coral.charged = upgraded;
}
function edible(w: RiftWorld, h: Hero) {
  return w.deployables.find(
    (c) =>
      c.owner === h &&
      c.variant === 'void_coral' &&
      c.hp > 0 &&
      c.expires > w.tick &&
      distance2(c.position, h.position) <= 500 ** 2
  );
}
function quadrant(h: Hero, aim: Hero['position']) {
  return (Math.floor(((Math.atan2(aim.y - h.position.y, aim.x - h.position.x) + Math.PI) * 2) / Math.PI) + 4) % 4;
}
export const belveth: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  attackImpact(w, h, u) {
    if ((h.stacks.voidAttacks ?? 0) > 0) {
      h.stacks.voidAttacks = (h.stacks.voidAttacks ?? 1) - 1;
      refresh(h, w.tick);
    }
    if (!h.skills.R.rank || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    if (h.lastMarked !== u || (h.stacks.royalUntil ?? 0) <= w.tick) h.stacks.royalHits = 0;
    h.lastMarked = u;
    const hits = (h.stacks.royalHits ?? 0) + 1;
    h.stacks.royalHits = hits;
    h.stacks.royalUntil = w.tick + ticksAt(h, 'R', 'RPassiveStackDuration');
    if (!(hits % 2)) {
      const stacks = u.type === 'monster' ? Math.min(hits / 2, numberAt(h, 'R', 'MaxEpicMonsterStacks')) : hits / 2;
      w.damage(h, u, stacks * frozenCalculation(h, 'R', 'FinalOnHitDamage'), 'true', 'proc');
    }
  },
  championDeath(w, h, u, killer, assists) {
    if (killer === h || assists.includes(h.seatId)) {
      h.counter += numberAt(h, 'P', 'ChampionStacks');
      dropCoral(w, h, u, false);
      refresh(h, w.tick);
    }
  },
  kill(w, h, u) {
    if (u.type === 'monster' || (u.type === 'minion' && (u.kind === 'siege' || u.kind === 'super'))) {
      h.counter += numberAt(h, 'P', 'MonsterStacks');
      refresh(h, w.tick);
      if (u.type === 'monster' && ['baron', 'herald', 'elemental_dragon', 'elder_dragon', 'voidgrubs'].includes(u.kind))
        dropCoral(w, h, u, ['baron', 'herald', 'voidgrubs'].includes(u.kind));
    }
  },
  canCast(w, h, slot, _u, aim) {
    if (slot === 'Q') return (h.stacks['dash_' + quadrant(h, aim)] ?? 0) <= w.tick;
    return slot !== 'R' || !!edible(w, h);
  },
  cast(w, h, slot, _u, _t, aim) {
    h.stacks.voidAttacks = Math.min(
      2 * numberAt(h, 'P', 'SheenNumberOfAttacks'),
      (h.stacks.voidAttacks ?? 0) + numberAt(h, 'P', 'SheenNumberOfAttacks')
    );
    h.stacks.voidHaste = w.tick + ticksAt(h, 'P', 'SheenDuration');
    refresh(h, w.tick);
    w.later(ticksAt(h, 'P', 'SheenDuration'), () => refresh(h, w.tick));
    if (slot === 'R') {
      const c = edible(w, h)!;
      c.hp = 0;
      w.place(h, c.position);
      h.stacks.voidBrood = c.charged ? w.tick + 20 * numberAt(h, 'R', 'VoidDuration') : (h.stacks.voidBrood ?? 0);
      h.stacks.trueForm = w.tick + 20 * numberAt(h, 'R', c.charged ? 'SteroidDurationUpgrade' : 'SteroidDuration');
      h.counter += numberAt(h, 'R', 'PassiveStacksOnDevour');
    }
    if (slot === 'E') {
      h.stacks.maelstrom = w.tick + 20 * numberAt(h, 'E', 'TotalDuration');
      h.rooted = h.stacks.maelstrom;
    }
    if (slot === 'Q') {
      const direction = quadrant(h, aim);
      h.stacks['dash_' + direction] = w.tick + 20 * numberAt(h, 'Q', 'PerSideCooldown');
      h.skills.Q.cooldownTicks = 1;
    }
  },
  primitive(c) {
    const { w, h, token: t, p } = c;
    if (t.slot === 'R' && p.id === 'P28') {
      advanced({ ...c, p: { ...p, durationTicks: Math.max(1, (h.stacks.trueForm ?? w.tick + 1) - w.tick) } }, c.aim);
      return true;
    }
    if (t.slot === 'E' && 'damage' in p && p.damage) {
      const duration = 20 * numberAt(h, 'E', 'TotalDuration'),
        hits = Math.max(1, Math.floor(frozenCalculation(h, 'E', 'TotalStrikes')));
      for (let i = 0; i < hits; i++)
        w.later(1 + Math.floor((i * duration) / hits), () => {
          if (!h.hp || h.stunned > w.tick) return;
          const u = w.enemiesIn(h, h.position, 500).sort((a, b) => a.hp - b.hp || a.index - b.index)[0];
          if (!u) return;
          const d = w.damage(
            h,
            u,
            frozenCalculation(h, 'E', 'DamagePerStrike') *
              (1 + (1 - u.hp / u.maxHp) * numberAt(h, 'E', 'MissingHealthMult')) *
              (u.type === 'monster' ? numberAt(h, 'E', 'MonsterMod') : 1),
            'physical'
          );
          heal(w, h, h, d * frozenCalculation(h, 'E', 'TotalLifesteal'));
        });
      return true;
    }
  },
  incomingMultiplier(w, h) {
    return (h.stacks.maelstrom ?? 0) > w.tick ? Math.round(10000 * (1 - numberAt(h, 'E', 'DRPercent'))) : 10000;
  },
  stats(h, t) {
    const per = frozenCalculation(h, 'P', 'AttackSpeedPerStack');
    h.stats.attacksPerThousandTicks = Math.round(
      h.stats.attacksPerThousandTicks + (h.spec.baseStats.attacksPerThousandTicks * h.counter * per) / 100
    );
    if ((h.stacks.voidHaste ?? 0) > t && (h.stacks.voidAttacks ?? 0) > 0)
      h.stats.attacksPerThousandTicks += Math.round(
        (h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks) *
          frozenCalculation(h, 'P', 'SheenSpeedPerStack')
      );
    if ((h.stacks.trueForm ?? 0) > t) {
      h.stats.attackRange += numberAt(h, 'R', 'BonusAARange');
      h.stats.health += Math.round(frozenCalculation(h, 'R', 'MaxHealthOnDevour'));
    }
  },
  nearbyDeath(w, h, u) {
    if (
      u.type === 'minion' &&
      (h.stacks.voidBrood ?? 0) > w.tick &&
      distance2(h.position, u.position) <= numberAt(h, 'R', 'MinionRadius') ** 2
    ) {
      const fish = w.deploy(
        h,
        'pet',
        u.position,
        Math.max(1, Math.round(u.maxHp * numberAt(h, 'R', 'VoidlingHPScale'))),
        900,
        'voidling'
      );
      fish.damage = Math.round(u.attackDamage * numberAt(h, 'R', 'VoidlingADScale'));
    }
  },
  tick(w, h) {
    if (h.form && h.stacks.trueForm === w.tick) endForm(w, h);
  },
};

function allure(w: RiftWorld, h: Hero, u: Unit) {
  const key = 'allure_' + h.seatId,
    m = u.marks[key];
  if (!m) return;
  delete u.marks[key];
  if (w.tick < (m.payload ?? 0)) {
    slow(w, u, Math.round(10000 * numberAt(h, 'W', 'SlowAmount')), ticksAt(h, 'W', 'SlowDuration'), h);
    return;
  }
  if (u.type === 'hero') {
    hardControl(w, h, u, 'charm', Math.round(20 * numberAt(h, 'W', 'CharmDuration')));
    statDrain(w, h, u, 'magicResist', u.stats.magicResist * numberAt(h, 'W', 'MRShred'), ticksAt(h, 'W', 'ShredDuration'));
  } else if (u.type === 'monster') w.damage(h, u, frozenCalculation(h, 'W', 'MonsterDamageTotalTOOLTIP'), 'magic');
}
export const evelynn: ChampionHooks = {
  tick(w, h) {
    if (w.tick - Math.max(h.lastCombat, h.lastCast?.tick ?? 0) < ticksAt(h, 'P', 'DemonShadeTimer')) return;
    if (
      h.level >= 6 &&
      !w.teams[h.side === 'blue' ? 'red' : 'blue'].some((u) => u.hp && distance2(h.position, u.position) <= 700 ** 2)
    )
      h.stealth = w.tick + 2;
    if (w.tick % 20 === 0 && h.hp < Math.min(h.maxHp, frozenCalculation(h, 'P', 'HealingThresholdTOOLTIP')))
      heal(w, h, h, frozenCalculation(h, 'P', 'HealPerSecondTOOLTIP'));
    h.stacks.empoweredWhiplash = 1;
  },
  cast(w, h, s, u, t, aim) {
    if (s === 'W' && u) setMark(w, h, u, 'allure_' + h.seatId, 1, 1, ticksAt(h, 'W', 'BuffDuration'), w.tick + 50);
    if (s === 'E' && u && !w.skills.resisted(u, t)) {
      const empowered = !!h.stacks.empoweredWhiplash;
      h.stacks.empoweredWhiplash = 0;
      const percent = frozenCalculation(h, 'E', empowered ? 'PercentHealthEmpoweredTOOLTIP' : 'PercentHealthBaseTOOLTIP');
      const damage = numberAt(h, 'E', empowered ? 'EmpoweredDamage' : 'BaseDamage') + u.maxHp * percent;
      w.damage(
        h,
        u,
        u.type === 'monster' ? Math.min(damage, numberAt(h, 'E', 'MonsterCap')) : damage,
        'magic',
        'spell',
        false,
        t
      );
      w.skills.landed(h, u, t);
      h.fast = w.tick + ticksAt(h, 'E', 'SpeedDuration');
      h.fastBps = Math.round(10000 * numberAt(h, 'E', 'SpeedAmount'));
    }
    if (s === 'R') {
      const start = { ...h.position };
      for (const v of line(w, h, start, toward(start, aim, 450), 125))
        w.damage(
          h,
          v,
          raw(h, 'R', v) * (v.hp / v.maxHp < numberAt(h, 'R', 'CritTreshold') ? numberAt(h, 'R', 'CritMultiplier') : 1),
          'magic'
        );
      w.place(h, w.nav.landing(start, toward(start, aim, -650), true));
      h.invulnerableUntil = w.tick + 5;
    }
    if (s === 'Q' && t.stage) {
      const v = nearest(w, h, h.position, 550);
      if (v) {
        w.damage(
          h,
          v,
          numberAt(h, 'Q', 'HateSpikeBaseDamage') + numberAt(h, 'Q', 'HateSpikeAPRatio') * h.stats.abilityPower,
          'magic'
        );
        allure(w, h, v);
      }
      if (t.stage < numberAt(h, 'Q', 'QStackCount')) open(w, h, 'Q', 60, t.stage + 1);
      else close(h, 'Q');
    }
  },
  hit(w, h, u, t) {
    allure(w, h, u);
    if (t.slot === 'Q' && !t.stage) open(w, h, 'Q', 60);
  },
  attackImpact: allure,
  primitive({ token: t }) {
    return t.slot === 'W' || t.slot === 'E' || t.slot === 'R' || (t.slot === 'Q' && !!t.stage);
  },
};
export const masterYi: ChampionHooks = {
  canCast(w, h, s, u, aim) {
    if (s !== 'Q') return true;
    const target = u ?? nearest(w, h, aim, 200);
    return !!target?.hp && target.side !== h.side && distance2(h.position, target.position) <= 650 ** 2;
  },
  cast(w, h, s, u, t, aim) {
    if (s === 'Q') {
      const primary = u ?? nearest(w, h, aim, 200);
      if (!primary || primary.side === h.side) return;
      const origin = { ...h.position },
        unique: Unit[] = [];
      let last = primary;
      const strike = (v: Unit, repeat: boolean) => {
        if (!h.hp || !v.hp || w.skills.resisted(v, t)) return;
        const efficacy = repeat ? numberAt(h, 'Q', 'SubsequentHitMultiplier') : 1;
        const critical = rollCrit(w, h);
        const modifier = critical
          ? (1 + (lolCritMultiplierBps(h) / 10000 - 1) * numberAt(h, 'Q', 'BonusCritDamageRatio')) *
            (v.type === 'hero' && v.passives.has('crit_guard') ? 0.75 : 1)
          : 1;
        const damage =
          (raw(h, 'Q', v) * modifier + (v.type === 'monster' ? numberAt(h, 'Q', 'BonusMonsterDamage') : 0)) * efficacy;
        const dealt = w.damage(h, v, damage, 'physical', 'spell', false, t);
        w.skills.landed(h, v, t);
        if (v.type !== 'hero' || (v.dodgeAttackUntil ?? 0) <= w.tick)
          applySpellOnHit(w, h, v, dealt, Math.round(10000 * efficacy * numberAt(h, 'Q', 'BaseOnHitMultiplier')));
      };
      const count = numberAt(h, 'Q', 'AlphaStrikeBounces');
      setStasis(w, h, w.tick + count * 4 + 3, ['E', 'R']);
      for (let i = 0; i < count; i++)
        w.later((i + 1) * 4, () => {
          if (!h.hp) return;
          const options = w
            .enemiesIn(h, last.position, 600)
            .filter((v) => v.type !== 'ward' && v.hp && w.fog.visibleTo(h, v))
            .sort(
              (a, b) =>
                Number(unique.includes(a)) - Number(unique.includes(b)) ||
                distance2(last.position, a.position) - distance2(last.position, b.position) ||
                a.index - b.index
            );
          const v = i === 0 && primary.hp ? primary : options[0];
          if (v) {
            if (unique.includes(v)) strike(v, true);
            else unique.push(v);
            last = v;
          }
          if (i !== count - 1) return;
          for (const victim of unique) strike(victim, false);
          if (primary.hp && distance2(primary.position, origin) <= 2000 ** 2) {
            const direction = w.moveIntent(h);
            const to = direction ? { x: primary.position.x + direction.x, y: primary.position.y + direction.y } : origin;
            w.place(h, w.nav.landing(h.position, toward(primary.position, to, 75), true));
          }
        });
    }
    if (s === 'W') {
      const duration = ticksAt(h, 'W', 'HealDuration'),
        interval = ticksAt(h, 'W', 'TickFrequency'),
        count = duration / interval;
      h.stacks.meditate = w.tick + duration;
      watchChannel(w, h, t, w.tick + duration, true, () => { h.stacks.meditate = 0; });
      for (let i = 1; i <= count; i++)
        w.later(i * interval, () => {
          if (h.hp && (h.stacks.meditate ?? 0) >= w.tick)
            heal(
              w,
              h,
              h,
              (frozenCalculation(h, 'W', 'TotalHeal') / count) *
                (1 + (1 - h.hp / h.maxHp) * numberAt(h, 'W', 'MaxMissingHealthPercent'))
            );
        });
    } else h.stacks.meditate = 0;
  },
  attackRelease(_w, h) {
    h.stacks.meditate = 0;
  },
  attackImpact(_w, h) {
    h.skills.Q.cooldownTicks = Math.max(0, h.skills.Q.cooldownTicks - ticksAt(h, 'Q', 'BasicAttackCDR'));
  },
  incomingMultiplier(w, h, src) {
    return (h.stacks.meditate ?? 0) > w.tick
      ? Math.round(
          10000 *
            (1 -
              numberAt(h, 'W', 'DamageReduction') * (src?.type === 'structure' ? numberAt(h, 'W', 'DamageReductionTowerMod') : 1))
        )
      : 10000;
  },
  championDeath(w, h, _v, k, a) {
    if (k !== h && !a.includes(h.seatId)) return;
    for (const s of ['Q', 'W', 'E'] as const)
      h.skills[s].cooldownTicks = Math.round((1 - numberAt(h, 'R', 'RCooldownRefund')) * h.skills[s].cooldownTicks);
    if ((h.stacks.highlander ?? 0) > w.tick) h.stacks.highlander! += ticksAt(h, 'R', 'RKillAssistExtension');
  },
  stats(h, tick) {
    if ((h.stacks.highlander ?? 0) <= tick) return;
    const ratio = h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks;
    h.stats.attacksPerThousandTicks += Math.round((ratio * (h.stacks.highlanderAttackSpeed ?? 0)) / 10000);
    h.stats.moveSpeed += Math.round((h.stats.moveSpeed * (h.stacks.highlanderMoveSpeed ?? 0)) / 10000);
  },
  tick(w, h) {
    if (h.stacks.highlander === w.tick) refresh(h, w.tick);
  },
  primitive({ w, h, p, token: t }) {
    if (t.slot === 'R' && p.id === 'P18') {
      h.stacks.highlander = w.tick + p.durationTicks;
      h.stacks.highlanderAttackSpeed = p.attackSpeedBps;
      h.stacks.highlanderMoveSpeed = p.moveSpeedBps;
      refresh(h, w.tick);
      return true;
    }
    return t.slot === 'Q' || t.slot === 'W';
  },
};
function packmate(w: RiftWorld, h: Hero, temporary = false) {
  const dog = w.deploy(
    h,
    'pet',
    h.position,
    Math.round(70 + 12 * h.level),
    temporary ? ticksAt(h, 'W', 'Duration') : w.maxTicks + 1,
    'packmate'
  );
  dog.range = 100;
  dog.period = Math.round(20 / numberAt(h, 'P', 'PackmateBaseAS'));
  dog.damage = Math.round(frozenCalculation(h, 'P', 'PackmateTotalDamage'));
  return dog;
}
function pack(w: RiftWorld, h: Hero) {
  return w.deployables.filter((d) => d.hp && d.owner === h && d.variant === 'packmate');
}
export const naafiri: ChampionHooks = {
  init(w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < frozenCalculation(h, 'P', 'PackmateCap'); i++) packmate(w, h);
    h.hookReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'PackmateSpawnCooldown'));
  },
  tick(w, h) {
    if (w.tick < h.hookReady) return;
    const cap = frozenCalculation(h, 'P', 'PackmateCap');
    if (pack(w, h).length < cap) packmate(w, h);
    h.hookReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'PackmateSpawnCooldown'));
  },
  kill(w, h) {
    h.hookReady = Math.max(w.tick, h.hookReady - ticksAt(h, 'P', 'CooldownReduceOnKill'));
  },
  death(w, h) {
    for (const d of pack(w, h)) d.hp = 0;
  },
  stats(h, t) {
    if ((h.stacks.packFrenzy ?? 0) > t)
      h.stats.attackDamage += Math.round(h.stats.attackDamage * numberAt(h, 'W', 'NaafiriADPercentBoost'));
  },
  cast(w, h, s, u, t) {
    if (s === 'W') {
      setStasis(w, h, w.tick + ticksAt(h, 'W', 'UntargetableDuration'));
      h.fast = w.tick + ticksAt(h, 'W', 'MoveSpeedDuration');
      h.fastBps = Math.round(10000 * numberAt(h, 'W', 'MoveSpeedAmount'));
      h.stacks.packFrenzy = w.tick + ticksAt(h, 'W', 'Duration');
      for (let i = 0; i < numberAt(h, 'W', 'PackmatesToAdd'); i++) packmate(w, h, true);
      refresh(h, w.tick);
      w.later(ticksAt(h, 'W', 'Duration'), () => refresh(h, w.tick));
    }
    if (s === 'E')
      for (const d of pack(w, h)) {
        d.hp = d.maxHp;
        w.place(d, h.position);
      }
    if (s === 'Q' && !t.stage) open(w, h, 'Q', ticksAt(h, 'Q', 'RecastWindow'));
    if (s === 'R' && u?.type === 'hero') {
      h.lastMarked = u;
      h.stacks.pursuit = w.tick + ticksAt(h, 'R', 'TakedownWindow');
      h.stacks.pursuitRecast = Number(!!t.stage);
      dash(w, h, u.position, 900, 8, t, true);
      if (h.dash) {
        h.dash.track = u;
        h.dash.landing = () => {
          if (!u.hp) return;
          const packmates = pack(w, h);
          w.damage(h, u, raw(h, 'R', u) * (1 + packmates.length * numberAt(h, 'R', 'PackmateModifier')), 'physical');
          for (const dog of packmates) {
            w.place(dog, h.position);
            dog.target = u;
          }
          shield(w, h, h, frozenCalculation(h, 'R', 'ShieldTotal'), ticksAt(h, 'R', 'ShieldDuration'), 'hounds_pursuit');
        };
      }
    }
  },
  championDeath(w, h, v, k, a) {
    if (h.lastMarked === v && (h.stacks.pursuit ?? 0) > w.tick && !h.stacks.pursuitRecast && (k === h || a.includes(h.seatId)))
      open(w, h, 'R', ticksAt(h, 'R', 'RecastWindow'));
  },
  hit(w, h, u, t) {
    h.hookReady = Math.max(w.tick, h.hookReady - ticksAt(h, 'P', 'CooldownReduceOnAbilityHit'));
    for (const d of pack(w, h)) {
      d.target = u;
      w.place(d, w.nav.landing(d.position, u.position, true));
    }
    if (t.slot !== 'Q') return;
    const key = 'pack_bleed_' + h.seatId;
    if (t.stage && u.marks[key]) {
      const remaining = u.marks[key]?.payload ?? 0;
      delete u.marks[key];
      const min = frozenCalculation(h, 'Q', 'TotalMinDamageSecondCast'),
        max = frozenCalculation(h, 'Q', 'TotalMaxDamageSecondCast');
      w.damage(h, u, remaining + min + (max - min) * (1 - u.hp / u.maxHp), 'physical', 'spell', false, t);
      if (u.type === 'hero' || u.type === 'monster') heal(w, h, h, frozenCalculation(h, 'Q', 'TotalHealSecondCast'));
      return;
    }
    const duration = ticksAt(h, 'Q', 'BleedDuration'),
      interval = ticksAt(h, 'Q', 'BleedInterval');
    const total = frozenCalculation(h, 'Q', 'TotalBleedDamage'),
      count = duration / interval;
    const mark = setMark(w, h, u, key, 1, 1, duration + 1, total);
    for (let n = 1; n <= count; n++)
      w.later(interval * n, () => {
        if (!u.hp || u.marks[key] !== mark) return;
        const before = Math.round((total * (n - 1)) / count),
          after = Math.round((total * n) / count);
        mark.payload = Math.max(0, total - after);
        w.damage(h, u, after - before, 'physical', 'effect');
      });
  },
  primitive({ w, h, p, token: t, target, rank, aim, origin }) {
    if (t.slot === 'Q' && t.stage && p.id === 'P01') {
      close(h, 'Q');
      const missile = w.skills.launch(h, p, aim, rank, t, p.range, undefined, origin);
      // The wounded recast substitutes the remaining bleed and execute-scaled hit for the first dagger.
      missile.impactPower = (u) => (u.marks['pack_bleed_' + h.seatId] ? 0 : 1);
      return true;
    }
    return t.slot === 'W' || (t.slot === 'R' && target?.type === 'hero') || (t.slot === 'Q' && p.id !== 'P01');
  },
};
