import { commandCompanion, companions } from '../companions.js';
import { open, close, ticksAt } from './m4-b-roster-common.js';
import { onRuneAttackReset } from '../keystones.js';
import { onRuneMobility } from '../rune-effects.js';
import { RANGED_ATTACK_MIN_RANGE } from '@arena/protocol';
import type { Vec2 } from '@arena/protocol';
import { closeRecast, openRecast, procMark, setMark } from '../advanced.js';
import { vulnerable } from '../battlefield.js';
import { applySpellOnHit, hastedCooldownTicks, heal, owner, rollCrit, shield, slow } from '../combat.js';
import type { Hit } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import {
  activeKit,
  baseAttackDamage,
  baseHealthAtLevel,
  baseStat,
  isGroveCamp,
  lolCritMultiplierBps,
  nextImpact,
  opposite,
  refresh,
  setStasis,
  skillPower,
} from '../entities.js';
import type { CastToken, DamageSpec, Deployable, Hero, Recast, Structure, Unit } from '../entities.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import type { Field } from '../skills.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

const NO_DAMAGE: DamageSpec = Object.freeze({
  type: 'physical',
  base: 0,
  perRank: 0,
  attackDamageBps: 0,
  abilityPowerBps: 0,
});

const NO_MAGIC_DAMAGE: DamageSpec = Object.freeze({
  type: 'magic',
  base: 0,
  perRank: 0,
  attackDamageBps: 0,
  abilityPowerBps: 0,
});

// ---------------------------------------------------------------------------
// 1. Graves — New Destiny (2-Shell 4-Pellet Cone + Knockback) & E True Grit
// ---------------------------------------------------------------------------
const GRAVES_PELLET_SPEC: Part<'P01'> = Object.freeze({
  id: 'P01',
  kind: 'LINEAR_BLOCKABLE_SHOT',
  range: 460,
  radius: 0,
  width: 32,
  angleDeg: 0,
  projectileSpeed: 120,
  castDelayTicks: 0,
  blockedByMinions: true,
  canPierceTerrain: false,
  damage: NO_DAMAGE,
});

function smokeScreen({ w, h, origin, aim, token }: CastEffect, p: Part<'P19'>) {
  const center = distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : { ...aim };
  const expires = w.tick + p.durationTicks;
  const field = w.skills.field(h, 'P19', center, { shape: 'circle', center, radius: p.radius }, expires);
  field.token = token;
  w.skills.fields.push(field);
  // Only the canister impact slows. Lingering smoke must not consume spell shields each pulse.
  function obscure() {
    if (w.tick >= expires) return;
    for (const foe of w.teams[opposite(h.side)]) {
      if (!foe.hp || foe.stasis > w.tick || w.untargetableFrom(foe, h) ||
        distance2(foe.position, center) > (p.radius + foe.radius) ** 2) continue;
      foe.nearsightRadius = 250;
      foe.nearsightUntil = Math.max(foe.nearsightUntil ?? 0, Math.min(expires, w.tick + 2));
    }
    w.later(1, obscure);
  }
  w.later(1, obscure);
}

function isKnockbackableMonster(u: Unit): boolean {
  return (
    u.type === 'monster' &&
    u.side === null &&
    !['baron', 'herald', 'voidgrubs'].includes(u.kind) &&
    !u.kind.endsWith('dragon')
  );
}

function refreshGrit(w: RiftWorld, h: Hero, extra: number) {
  const old = (h.stacks.true_grit_until ?? 0) > w.tick ? h.stacks.true_grit ?? 0 : 0;
  if (!old && !extra) return;
  const max = frozenValue(h, 'E', 'MaxStacks'), duration = ticksAt(h, 'E', 'BuffDuration');
  const count = Math.min(max, old + extra);
  if (!extra && h.stacks.true_grit_until === w.tick + duration) return;
  h.stacks.true_grit = count;
  h.stacks.true_grit_until = w.tick + duration;
  setMark(w, h, h, 'true_grit', count, max, duration);
  if (extra) refresh(h, w.tick);
}

function powderTrail({ w, h, origin, aim, rank, token }: CastEffect, p: Part<'P02'>) {
  const blast = h.spec.kit.Q.primitives.find(v => v.id === 'P04');
  if (!blast) return;
  const shot = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin);
  const ignite = (end: Vec2, delay: number) => {
    const length = Math.ceil(Math.sqrt(distance2(origin, end)));
    const field = w.skills.field(h, 'P04', end, { shape: 'circle', center: end, radius: blast.radius }, w.tick + delay);
    field.slot = 'Q';
    field.token = token;
    w.skills.fields.push(field);
    w.later(delay, () => {
      const second = nextImpact(token);
      // The end blast and the powder trail form one damage packet per unit.
      // Ignition starts inside the collision cell and retraces only the unobstructed segment.
      const wave = length ? w.skills.launch(h, { ...p, canPierceTerrain: true, damage: blast.damage }, origin, rank, second, length, undefined, end) : null;
      for (const u of w.enemiesIn(h, end, blast.radius)) {
        wave?.seen.add(u.index);
        w.skills.hit(h, u, blast.damage, rank, second);
      }
    });
  };
  shot.onTerrain = pos => ignite(pos, ticksAt(h, 'Q', 'TerrainCollisionDelay'));
  shot.onRangeEnd = pos => ignite(pos, blast.detonationTicks);
}

function collateralDamage({ w, h, origin, aim, rank, token }: CastEffect, p: Part<'P02'>) {
  const burst = h.spec.kit.R.primitives.find(v => v.id === 'P08');
  if (!burst) return;
  const shot = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin);
  if (h.rooted <= w.tick && !w.skills.grounded(h)) {
    const end = toward(origin, aim, -frozenValue(h, 'R', 'RKnockbackDistance', rank));
    h.dash = { end: w.nav.landing(origin, end), remaining: burst.vaultTicks, through: false, hit: new Set(), rank, token };
    onRuneMobility(h, w.tick);
  }
  const explode = (at: Vec2) => {
    // The shell bursts in a 60-degree cone. Targets struck by the shell cannot be hit again.
    const apex = point(at.x - 150 * shot.dx, at.y - 150 * shot.dy);
    for (const u of w.enemiesIn(h, apex, 740)) {
      if (u.type === 'ward' || shot.seen.has(u.index)) continue;
      const dx = u.position.x - apex.x, dy = u.position.y - apex.y;
      if (dx * shot.dx + dy * shot.dy < Math.hypot(dx, dy) * Math.cos(Math.PI / 6)) continue;
      w.skills.hit(h, u, burst.damage, rank, token);
    }
  };
  shot.onContact = (u, pos) => {
    if (u.type === 'ward') return 'pierce';
    w.skills.hit(h, u, p.damage, rank, token);
    if (u.type !== 'hero') return 'pierce';
    explode(pos);
    return 'stop';
  };
  shot.onRangeEnd = explode;
}

export const graves: ChampionHooks = {
  replaceAttack(w, h, target) {
    if (!h.lolRules || target.type === 'ward') return false;
    const origin = { ...h.position };
    const theta = Math.atan2(target.position.y - origin.y, target.position.x - origin.x);
    const crit = rollCrit(w, h);
    const critFactor = crit ? 1 + ((lolCritMultiplierBps(h) - 10000) / 10000) * frozenValue(h, 'P', 'CritDamageRatio') : 1;
    const primaryRaw = frozenCalculation(h, 'P', 'SingleBulletDamage') * critFactor;
    const extraRaw = frozenCalculation(h, 'P', 'MultiBulletDamage') * critFactor;

    const hitsPerUnit = new Map<number, number>();
    let firstNonStructHit = false;

    const resolvePelletHit = (u: Unit, dx: number, dy: number) => {
      if (!u.hp || u.side === h.side) return;
      const prev = hitsPerUnit.get(u.index) ?? 0;
      hitsPerUnit.set(u.index, prev + 1);

      if (u.type !== 'structure' && h.skills.E.cooldownTicks)
        h.skills.E.cooldownTicks = Math.max(0, h.skills.E.cooldownTicks - ticksAt(h, 'E', 'CooldownPerHit'));
      const raw = (prev === 0 ? primaryRaw : extraRaw) *
        (u.type === 'structure' ? 1 - frozenValue(h, 'P', 'StructureDamageReduction') : 1);
      const hitKind: Hit = prev === 0 ? 'attack' : 'effect';
      const applyPrimaryOnHit = !firstNonStructHit && u.type !== 'structure';
      if (applyPrimaryOnHit) {
        firstNonStructHit = true;
        if (h.nextHit) w.skills.armedStrike(h, u);
      }

      const dealt = w.damage(h, u, raw, 'physical', hitKind);
      if (dealt > 0 && u.type !== 'structure') {
        const steroid = h.steroid && w.tick < h.steroid.expires ? h.steroid : null;
        const ls = (h.items.lifeStealBps ?? 0) + (steroid?.spec.lifestealBps ?? 0);
        if (ls > 0) heal(w, h, h, (dealt * ls) / 10000);
      }
      if (applyPrimaryOnHit && u.hp > 0) {
        applySpellOnHit(w, h, u, dealt, 10000);
      }

      if (prev === 1 && u.hp > 0 && (u.type === 'minion' || isKnockbackableMonster(u))) {
        const away =
          distance2(u.position, origin) > 0
            ? toward(u.position, origin, -90)
            : point(u.position.x + Math.round(dx * 90), u.position.y + Math.round(dy * 90));
        const landed = w.nav.landing(u.position, away);
        if (u.type === 'minion') forceMove(w, h, u, landed, 3);
        else w.place(u, w.nav.isWalkable(landed) ? landed : w.nav.outsideWall(landed));
      }
    };

    for (let i = 0; i < 4; i++) {
      const offsetDeg = -8 + (16 * i) / 3;
      const angle = theta + (offsetDeg * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const aim = {
        x: origin.x + Math.round(cos * 4600),
        y: origin.y + Math.round(sin * 4600),
      };
      const token: CastToken = { slot: null, hit: false, opening: null, caster: h };
      const m = w.skills.launch(h, GRAVES_PELLET_SPEC, aim, 1, token, 460, undefined, origin);
      let stopped = false;

      const findBlockingStructure = (from: Vec2, to: Vec2): Structure | undefined => {
        let best: Structure | undefined;
        let bestD2 = Infinity;
        for (const s of w.structures) {
          if (s.side === h.side || s.hp <= 0 || !vulnerable(s)) continue;
          if (segmentDistance2(s.position, from, to) <= (s.radius + 16) ** 2) {
            const d2 = distance2(from, s.position);
            if (d2 < bestD2) {
              bestD2 = d2;
              best = s;
            }
          }
        }
        return best;
      };

      m.onContact = (u, contactPos) => {
        if (stopped) return 'stop';
        if (u.type === 'ward') return 'pierce';
        if (u.type === 'summon' && u.kind !== 'pet' && u.kind !== 'turret' && !u.receiveHit) return 'pierce';
        const structureFirst = findBlockingStructure(m.position, contactPos);
        if (structureFirst) {
          stopped = true;
          resolvePelletHit(structureFirst, m.dx, m.dy);
          return 'stop';
        }
        if (u.type === 'hero' && ((u.dodgeAttackUntil ?? 0) > w.tick || w.untargetableFrom(u, h))) {
          if ((u.dodgeAttackUntil ?? 0) > w.tick) u.hooks?.incomingMultiplier?.(w, u, h, 'attack', 'physical');
          stopped = true;
          return 'stop';
        }
        stopped = true;
        resolvePelletHit(u, m.dx, m.dy);
        return 'stop';
      };

      m.onTravel = (from, to) => {
        if (stopped) return;
        const s = findBlockingStructure(from, to);
        if (s) {
          stopped = true;
          m.distance = m.range;
          m.expires = w.tick;
          resolvePelletHit(s, m.dx, m.dy);
        }
      };
    }
    return true;
  },

  hit(w, h, u, token) {
    if (token.slot === 'W' && u.hp)
      slow(w, u, Math.round(100 * frozenValue(h, 'W', 'SlowAmount')), ticksAt(h, 'W', 'SlowDuration'), h);
  },

  outgoingDamage(w, h, u, amount) {
    if (amount > 0 && u.type !== 'minion' && h.hp && h.stacks.true_grit) refreshGrit(w, h, 0);
  },

  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (!h.lolRules) return;
    if (token.slot === 'Q') {
      if (p.id === 'P02') powderTrail(c, p);
      return true;
    }
    if (token.slot === 'W' && p.id === 'P19') {
      smokeScreen(c, p);
      return true;
    }
    if (token.slot === 'R') {
      if (p.id === 'P02') collateralDamage(c, p);
      return true;
    }
    if (token.slot === 'E' && p.id === 'P07') {
      const dist = Math.sqrt(distance2(origin, aim));
      const length = Math.min(frozenValue(h, 'E', 'DashMaxDistance'), Math.max(dist, frozenValue(h, 'E', 'DashMinDistance')));
      const end = dist > 0 ? toward(origin, aim, length) : origin;
      const cos = Math.cos(frozenValue(h, 'E', 'DashAngle') * Math.PI / 180);
      const towardChampion = () => dist > 0 && w.teams[opposite(h.side)].some(u => {
        if (!u.hp || distance2(u.position, h.position) > 1300 ** 2 || !w.fog.visibleTo(h, u)) return false;
        const dx = u.position.x - h.position.x, dy = u.position.y - h.position.y;
        return dx * (aim.x - origin.x) + dy * (aim.y - origin.y) >= dist * Math.hypot(dx, dy) * cos;
      });
      let bonus = towardChampion();
      refreshGrit(w, h, bonus ? 2 : 1);
      const landing = w.nav.landing(origin, end, p.canPierceTerrain);
      h.dash = {
        end: landing,
        remaining: Math.max(1, Math.ceil(20 * Math.sqrt(distance2(origin, landing)) / frozenValue(h, 'E', 'DashSpeed'))),
        through: p.canPierceTerrain,
        hit: new Set(),
        rank,
        token,
        onStep: () => {
          if (!bonus && towardChampion()) { bonus = true; refreshGrit(w, h, 1); }
        },
      };
      onRuneMobility(h,w.tick);
      onRuneAttackReset(h, w.tick);
      h.mana = Math.min(h.maxMana, h.mana + 1);
      h.reloadUntil = 0;
      h.nextAttack = 0;
      return true;
    }
  },

  stats(h, tick) {
    if (!h.lolRules) return;
    if ((h.stacks.true_grit_until ?? 0) > tick && (h.stacks.true_grit ?? 0) > 0) {
      const count = h.stacks.true_grit!;
      h.stats.armor += Math.round(frozenValue(h, 'E', 'ArmorPerStack') * count);
      h.stats.magicResist += Math.round(frozenCalculation(h, 'E', 'MRGrant') * count);
    }
  },

  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.true_grit ?? 0) > 0 && (h.stacks.true_grit_until ?? 0) <= w.tick) {
      h.stacks.true_grit = 0;
      refresh(h, w.tick);
    }
  },
  death(w, h) {
    if (!h.stacks.true_grit) return;
    delete h.stacks.true_grit;
    delete h.stacks.true_grit_until;
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 2. Jarvan IV — Martial Cadence + E Demacian Standard Aura + E+Q Flag-and-Drag
// ---------------------------------------------------------------------------
function jarvanFlags(w: RiftWorld, h: Hero): Deployable[] {
  return w.deployables.filter(
    (d) =>
      d.hp > 0 &&
      d.expires > w.tick &&
      d.owner === h &&
      d.kind === 'beacon' &&
      d.castSlot === 'E'
  );
}

function updateJarvanAura(w: RiftWorld, h: Hero) {
  const flags = h.skills.E.rank > 0 ? jarvanFlags(w, h) : [];
  const bonusBps = h.skills.E.rank ? Math.round(10000 * frozenValue(h, 'E', 'BaseAuraAS')) : 0;
  const stackKey = 'j4_standard_as_' + h.seatId;
  for (const ally of w.teams[h.side]) {
    const inRange =
      ally.hp > 0 &&
      bonusBps > 0 &&
      flags.some((f) => distance2(ally.position, f.position) <= 1000 ** 2);
    const next = inRange ? bonusBps : 0;
    const prev = ally.stacks[stackKey] ?? 0;
    if (next !== prev) {
      if (next > 0) {
        ally.stacks[stackKey] = next;
        setMark(w, h, ally, 'demacian_standard_aura', 1, 1, 160, next);
      } else {
        delete ally.stacks[stackKey];
        delete ally.marks.demacian_standard_aura;
      }
      refresh(ally, w.tick);
    }
  }
}

export const jarvanIv: ChampionHooks = {
  init(w, h) {
    if (!h.lolRules) return;
    const stackKey = 'j4_standard_as_' + h.seatId;
    for (const ally of w.teams[h.side]) {
      if (ally === h) continue;
      const origBonusAs = ally.hooks?.bonusAttackSpeedBps;
      ally.hooks = {
        ...ally.hooks,
        bonusAttackSpeedBps(hero) {
          return (origBonusAs?.(hero) ?? 0) + (hero.stacks[stackKey] ?? 0);
        },
      };
    }
  },

  bonusAttackSpeedBps(h) {
    if (!h.lolRules) return 0;
    return (h.skills.E.rank ? Math.round(10000 * frozenValue(h, 'E', 'PermanentAttackSpeed')) : 0) +
      (h.stacks['j4_standard_as_' + h.seatId] ?? 0);
  },

  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    if ((u.marks.martial_cadence_cd?.expiresTick ?? 0) > w.tick) return;
    const cdTicks = Math.round(frozenCalculation(h, 'P', 'TooltipCooldown') * 20);
    setMark(w, h, u, 'martial_cadence_cd', 1, 1, cdTicks);
    let raw = Math.max(frozenValue(h, 'P', 'MinimumCadenceDamage'), Math.round(u.hp * frozenValue(h, 'P', 'TooltipCurrentHealthDamage')));
    if (u.type !== 'hero') raw = Math.min(frozenValue(h, 'P', 'MaximumCadenceDamage'), raw);
    w.damage(h, u, raw, 'physical', 'effect');
  },

  canCast(_w, h, slot, target) {
    return slot !== 'R' || !!h.recasts.R || (target?.type === 'hero' && target.side !== h.side);
  },
  cast(w, h, slot, _target, token) {
    if (slot !== 'R' || !token.stage) return;
    closeRecast(h, 'R');
    const walls = w.skills.barriers;
    for (let i = walls.length - 1; i >= 0; i--) {
      const wall = walls[i]!;
      if (wall.owner !== h || wall.slot !== 'R' || !wall.cells) continue;
      w.nav.removeWall(wall.cells);
      walls.splice(i, 1);
    }
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q' && u.hp) setMark(w, h, u, 'dragon_strike', 1, 1, ticksAt(h, 'Q', 'e3'),
      Math.round(10000 * frozenValue(h, 'Q', 'BaseARShred')));
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'W') {
      if (p.id === 'P06') {
        let champions = 0;
        for (const u of w.enemiesIn(h, h.position, p.range)) {
          if (u.type === 'ward' || w.skills.resisted(u, token)) continue;
          if (u.type === 'hero') champions++;
          slow(w, u, Math.round(10000 * frozenValue(h, 'W', 'BaseSlowAmount')), ticksAt(h, 'W', 'e5'), h);
          w.skills.landed(h, u, token);
        }
        const amount = frozenCalculation(h, 'W', 'TotalShield') + champions * frozenCalculation(h, 'W', 'BonusShield');
        shield(w, h, h, Math.round(amount), ticksAt(h, 'W', 'e4'), 'golden_aegis');
      }
      return true;
    }
    if (token.slot === 'E' && p.id === 'P10') {
      const dist = Math.sqrt(distance2(origin, aim));
      const placement = p.range && dist > p.range ? toward(origin, aim, p.range) : aim;
      const pos = w.nav.landing(origin, placement, true);
      const flag = w.deploy(h, 'beacon', pos, 3, 160, 'sun_disc', 200);
      flag.castSlot = 'E';
      flag.visionRadius = 600;
      w.space.remove(flag);
      w.space.update(flag);
      updateJarvanAura(w, h);
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P02') {
      const aimTarget =
        aim.x === origin.x && aim.y === origin.y
          ? {
              x: origin.x + Math.round(1000 * Math.sin((h.heading * Math.PI) / 180)),
              y: origin.y - Math.round(1000 * Math.cos((h.heading * Math.PI) / 180)),
            }
          : aim;
      w.skills.launch(h, p, aimTarget, rank, token, 785, undefined, origin);

      const lineEnd = toward(origin, aimTarget, 785);
      const flag = jarvanFlags(w, h)
        .filter((f) => (f.position.x-origin.x)*(lineEnd.x-origin.x) + (f.position.y-origin.y)*(lineEnd.y-origin.y) > 0 &&
          segmentDistance2(f.position, origin, lineEnd) <= 160 ** 2)
        .sort((a, b) => distance2(a.position, origin) - distance2(b.position, origin) || a.index - b.index)[0];

      // A flag can intersect the spear in mid-leap. Keep Cataclysm's landing callback.
      if (flag && !h.dash?.unstoppable && h.rooted <= w.tick && !w.skills.grounded(h)) {
        const dest = w.nav.landing(origin, flag.position, true);
        const knocked = new Set<number>();
        const sweepPath = (from: Vec2, to: Vec2, radius: number) => {
          const span = Math.sqrt(distance2(from, to)) + radius + 100;
          for (const u of w.enemiesIn(h, from, span)) {
            if (u.type !== 'hero' && u.type !== 'minion') continue;
            if (knocked.has(u.index) || segmentDistance2(u.position, from, to) > (radius + u.radius) ** 2) continue;
            if (w.skills.resisted(u, token)) continue;
            knocked.add(u.index);
            airborne(w, u, 15, h);
            w.skills.landed(h, u, token);
          }
        };
        onRuneMobility(h, w.tick);
        h.dash = {
          end: dest, through: true, hit: new Set(), rank, token,
          remaining: Math.max(1, Math.ceil(20 * Math.sqrt(distance2(origin, dest)) / frozenValue(h, 'E', 'EDashSpeed'))),
          onStep: (from, to) => sweepPath(from, to, 125),
          landing: () => sweepPath(h.position, h.position, frozenValue(h, 'E', 'EKnockUpAoE')),
        };
      }
      return true;
    }
  },

  tick(w, h) {
    if (!h.lolRules) return;
    updateJarvanAura(w, h);
  },

  death(w, h) {
    if (!h.lolRules) return;
    updateJarvanAura(w, h);
  },
};

// ---------------------------------------------------------------------------
// 3. Amumu — Cursed Touch + Q Auto-Pull & 3s Static CD + E Tantrum CDR
// ---------------------------------------------------------------------------
function applyCursedTouch(w: RiftWorld, h: Hero, u: Unit) {
  if (h.lolRules && u.hp && u.side !== h.side && u.type !== 'structure' && u.type !== 'ward')
    setMark(w, h, u, 'cursed_touch', 1, 1, 60);
}

export const amumu: ChampionHooks = {
  attackImpact(w, h, u) {
    applyCursedTouch(w, h, u);
  },

  cast(_w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'Q') {
      delete token.recast;
      h.skills.Q.cooldownTicks = Math.max(h.skills.Q.cooldownTicks, 60);
    }
  },

  primitive({ h, p, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P23') {
      delete token.recast;
      return true;
    }
  },

  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp || u.side === h.side) return;
    if (token.slot === 'R' || (token.slot === 'W' && (u.marks.cursed_touch?.expiresTick ?? 0) > w.tick)) {
      applyCursedTouch(w, h, u);
    }
    if (token.slot === 'Q') {
      closeRecast(h, 'Q');
      h.skills.Q.cooldownTicks = Math.max(h.skills.Q.cooldownTicks, 60);
      hardControl(w, h, u, 'stun', 20);
      if (h.hp > 0 && h.rooted <= w.tick && !w.skills.grounded(h)) {
        h.dash = {
          end: w.nav.landing(h.position, u.position, true),
          track: u,
          remaining: 6,
          through: true,
          hit: new Set(),
          rank: token.rank ?? h.skills.Q.rank,
          token,
        };
      }
    }
  },

  beforeDamage(_w, h, _source, amount, hit, type) {
    if (!h.lolRules || !h.skills.E.rank) return;
    if (hit === 'attack' && h.skills.E.cooldownTicks)
      h.skills.E.cooldownTicks = Math.max(0, h.skills.E.cooldownTicks - Math.round(20 * frozenValue(h, 'E', 'CDROnHit')));
    if (type === 'physical') {
      const block = Math.min(amount * frozenValue(h, 'E', 'FlatDamageReductionMax'), frozenCalculation(h, 'E', 'DamageReduction'));
      return Math.round(amount - Math.max(0, block));
    }
  },
};

// ---------------------------------------------------------------------------
// 4. Kha'Zix — Unseen Threat + Q Taste Their Fear (+110% Isolated Damage)
// ---------------------------------------------------------------------------
function isTargetIsolated(w: RiftWorld, target: Unit): boolean {
  const r2 = 425 ** 2;
  if (target.type === 'monster' && target.side === null) {
    for (const m of w.monsters) {
      if (m !== target && m.hp > 0 && distance2(m.position, target.position) <= r2) return false;
    }
    return true;
  }
  const allySide = target.side;
  if (!allySide) return true;
  for (const hero of w.teams[allySide]) {
    if (hero !== target && hero.hp > 0 && distance2(hero.position, target.position) <= r2) return false;
  }
  for (const minion of w.minions) {
    if (minion !== target && minion.hp > 0 && minion.side === allySide && distance2(minion.position, target.position) <= r2) {
      return false;
    }
  }
  for (const turret of w.turrets) {
    if (turret !== target && turret.hp > 0 && turret.side === allySide && distance2(turret.position, target.position) <= r2) {
      return false;
    }
  }
  return true;
}

export const khaZix: ChampionHooks = {
  init(_w, h) {
    if (!h.lolRules) return;
    h.stacks.unseen_threat = 1;
  },

  fountainArrival(_w, h) {
    if (!h.lolRules) return;
    h.stacks.unseen_threat = 1;
  },

  cast(_w, h, slot) {
    if (!h.lolRules) return;
    if (slot === 'R') {
      h.stacks.unseen_threat = 1;
    }
  },

  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    const inBrush = w.nav.isBrush(h.position);
    const enteredBrush = inBrush && !(h.stacks.khazix_in_brush ?? 0);
    h.stacks.khazix_in_brush = Number(inBrush);
    if (enteredBrush || h.stealth > w.tick || !w.fog.seesHero(opposite(h.side), h)) {
      h.stacks.unseen_threat = 1;
    }
  },

  attackImpact(w, h, u) {
    if (!h.lolRules || !(h.stacks.unseen_threat ?? 0) || u.type !== 'hero' || u.side === h.side || !u.hp) return;
    h.stacks.unseen_threat = 0;
    const bonusAD = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
    const raw = 14 + 8 * h.level + Math.round(0.4 * bonusAD);
    w.damage(h, u, raw, 'magic', 'effect');
    if (u.hp > 0) slow(w, u, 2500, 40, h);
  },

  primitive({ w, h, p, target, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P06') {
      const u = target ?? token.unitTarget;
      if (!u || !u.hp || u.side === h.side) return true;
      const isolated = isTargetIsolated(w, u);
      w.skills.hit(h, u, p.damage, rank, token, isolated ? 2.1 : 1);
      return true;
    }
  },
};

// ---------------------------------------------------------------------------
// 5. Wukong — Stone Skin (Stacking Armor & Max HP Regeneration)
// ---------------------------------------------------------------------------
function monkeyHit(w: RiftWorld, h: Hero, u: Unit, crushed = false) {
  if (u.type === 'structure' || u.type === 'ward' || u.side === h.side) return;
  h.skills.Q.cooldownTicks = Math.max(0, h.skills.Q.cooldownTicks - ticksAt(h, 'Q', 'CooldownDecrease'));
  if (crushed && u.hp) setMark(w, h, u, 'crushing_blow', 1, 1, ticksAt(h, 'Q', 'ShredDuration'),
    Math.round(10000 * frozenValue(h, 'Q', 'ArmorShredPercent')));
  if (u.hp) setMark(w, h, u, 'monkey_target', 1, 1, ticksAt(h, 'P', 'CombatDuration'));
  if (u.type !== 'hero' && u.type !== 'monster') return;
  const max = frozenValue(h, 'P', 'MaxStacks');
  const stacks = Math.min(max, (h.marks.stone_skin?.stacks ?? 0) + 1);
  setMark(w, h, h, 'stone_skin', stacks, max, ticksAt(h, 'P', 'StackDuration'), undefined, current => {
    if (current) refresh(h, w.tick);
  });
  refresh(h, w.tick);
}

const mirrorSpin = new WeakMap<Hero, { shadow: Deployable; field: Field; fromW: boolean }>();
function endMirror(w: RiftWorld, h: Hero) {
  const active = mirrorSpin.get(h);
  if (!active) return;
  active.field.expires = w.tick;
  mirrorSpin.delete(h);
}

function cyclone(w: RiftWorld, h: Hero, p: Part<'P19'>, rank: number, token: CastToken, shadow?: Deployable, fromW = false) {
  const center = { ...(shadow ?? h).position }, end = Math.min(h.skills.R.activeUntil!, shadow?.expires ?? Infinity);
  const f = w.skills.field(h, 'P19', center, { shape: 'circle', center, radius: p.radius }, end);
  f.slot = 'R';
  f.impact = w.tick;
  const interval = ticksAt(h, 'R', 'SecondsPerTick');
  const ratio = interval / 20 * (shadow ? frozenValue(h, 'W', 'CloneDamageMod') : 1);
  f.zone = {
    token, rank, spec: { ...p, pulseIntervalTicks: interval, followCaster: !shadow },
    factor: u => u.type === 'monster' ? ratio * Math.min(1, frozenCalculation(h, 'R', 'MonsterCap', u) /
      Math.max(1, skillPower(h, p.damage, rank, u))) : ratio
  };
  if (shadow) {
    // A new spin replaces the clone's previous damage field, even if the owner stopped early.
    endMirror(w, h);
    mirrorSpin.set(h, { shadow, field: f, fromW });
  }
  w.skills.addZone(f);
}

// Stage 1 cancels the first spin, stage 2 starts the second, stage 3 cancels it.
// Only an explicit cast in stage 2 starts another damaging spin.
function endCyclone(w: RiftWorld, h: Hero) {
  const state = h.skills.R;
  if (!state.activeUntil) return;
  w.skills.endFollowingZones(h, 'R');
  delete state.activeUntil;
  const next = w.tick + ticksAt(h, 'R', 'LockoutTimeBetweenCasts');
  const recastEndTick = (h.stacks.cycloneUntil ?? 0) - ticksAt(h, 'R', 'SpinDuration') + ticksAt(h, 'R', 'RecastWindow');
  if (state.stage === 1 && next < recastEndTick) {
    state.recastUntil = recastEndTick;
    state.stage = 2;
    state.recastReadyAt = next;
  } else close(h, 'R');
  refresh(h, w.tick);
}

export const wukong: ChampionHooks = {
  canCast(_w, h, slot, target) {
    return slot !== 'E' || (!!target && target.side !== h.side && target.type !== 'ward');
  },
  forcedTarget(w, h) {
    if ((h.skills.R.activeUntil ?? 0) > w.tick) return null;
  },
  attackReach(w, h) {
    if (h.empower?.token.slot === 'Q' && h.empower.until > w.tick)
      return h.stats.attackRange + frozenValue(h, 'Q', 'AttackRangeBonus');
  },
  attackImpact(w, h, u, attack) { monkeyHit(w, h, u, attack?.empower?.token.slot === 'Q'); },
  hit(w, h, u, token) {
    monkeyHit(w, h, u);
    const until = h.stacks.cycloneUntil ?? 0;
    if (token.slot !== 'R' || !u.hp || until <= w.tick || u.marks.cyclone?.expiresTick === until) return;
    setMark(w, h, u, 'cyclone', 1, 1, until - w.tick);
    airborne(w, u, ticksAt(h, 'R', 'KnockupDuration'), h);
  },
  cast(w, h, slot, _u, token) {
    const state = h.skills.R;
    if (slot === 'Q') {
      h.stacks.shadow_q = w.tick + ticksAt(h, 'Q', 'BuffDuration');
      if (mirrorSpin.get(h)?.fromW) endMirror(w, h);
    }
    if (slot !== 'R') {
      if (slot !== 'W') endCyclone(w, h);
      return;
    }
    if (token.stage === 1 || token.stage === 3) {
      token.cancelled = true;
      state.cooldownTicks = Math.max(0, (h.stacks.cycloneCdEnd ?? 0) - w.tick);
      endCyclone(w, h);
      return;
    }
    const duration = ticksAt(h, 'R', 'SpinDuration'), second = token.stage === 2;
    open(w, h, 'R', second ? duration : ticksAt(h, 'R', 'RecastWindow'), second ? 3 : 1);
    state.recastReadyAt = w.tick + 10;
    h.stacks.cycloneCdEnd = w.tick + state.cooldownTicks;
    const until = h.stacks.cycloneUntil = state.activeUntil = w.tick + duration;
    h.attackAt = 0;
    refresh(h, w.tick);
    w.later(duration, () => { if (state.activeUntil === until) endCyclone(w, h); });
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, target, token } = c;
    if (p.id === 'P27') {
      commandCompanion(c, p, origin);
      const spin = w.skills.zones.find(f => f.owner === h && f.slot === 'R' && f.zone?.spec.followCaster)?.zone;
      if (spin && token.anchor) {
        cyclone(w, h, spin.spec, spin.rank, nextImpact(spin.token), token.anchor, true);
        endCyclone(w, h);
      }
      return true;
    }
    if (p.id === 'P07' && token.slot === 'E' && target) {
      const ticks = Math.max(1, Math.ceil(20 * Math.sqrt(distance2(origin, target.position)) / frozenValue(h, 'E', 'DashSpeed')));
      onRuneMobility(h, w.tick);
      h.dash = {
        end: { ...target.position }, track: target, remaining: ticks, through: true, hit: new Set(), rank, token, landing() {
          if (!h.hp || !target.hp) return;
          const others = w.enemiesIn(h, target.position, frozenValue(h, 'E', 'ExtraTargetRange'))
            .filter(u => u !== target && u.type !== 'structure' && u.type !== 'ward' && u.hp && w.fog.visible(h.side, u))
            .sort((a, b) => distance2(target.position, a.position) - distance2(target.position, b.position) || a.index - b.index);
          for (const u of [target, ...others.slice(0, frozenValue(h, 'E', 'ExtraTargets'))]) w.skills.hit(h, u, p.damage, rank, token);
          const boost = h.spec.kit.E.primitives.find(part => part.id === 'P18');
          if (boost) w.skills.apply(h, { ...boost, attackSpeedBps: Math.round(10000 * frozenValue(h, 'E', 'AttackSpeed')) }, aim, null, rank, token);
        }
      };
      return true;
    }
    if (p.id === 'P18' && target) return true;
    if (p.id === 'P04') return true;
    if (p.id === 'P19') {
      cyclone(w, h, p, rank, token);
      for (const d of companions(w, h, 'shadow')) cyclone(w, h, p, rank, nextImpact(token), d);
      return true;
    }
  },
  companion(w, d) {
    const h = d.owner;
    if (!h.hp || d.kind !== 'shadow' || w.tick < d.nextAttack || mirrorSpin.get(h)?.shadow === d) return;
    const q = (h.stacks.shadow_q ?? 0) > w.tick;
    const range = h.stats.attackRange + (q ? frozenValue(h, 'Q', 'AttackRangeBonus') : 0);
    const foe = w.enemiesIn(h, d.position, range)
      .filter(u => u.hp && u.marks.monkey_target?.sourceSeat === h.seatId && w.fog.visible(h.side, u))
      .sort((a, b) => Number(a.type !== 'hero') - Number(b.type !== 'hero') ||
        distance2(a.position, d.position) - distance2(b.position, d.position) || a.index - b.index)[0];
    if (!foe) return;
    const p = h.spec.kit.Q.primitives[0];
    const bonus = q && p?.id === 'P29' && p.onHitDamage ? skillPower(h, p.onHitDamage, h.skills.Q.rank, foe) : 0;
    if (q) h.stacks.shadow_q = 0;
    d.nextAttack = w.tick + Math.max(10, Math.round(1000 / Math.max(1, h.stats.attacksPerThousandTicks)));
    if (w.damage(d, foe, (h.stats.attackDamage + bonus) * frozenValue(h, 'W', 'CloneDamageMod'), 'physical', 'attack'))
      monkeyHit(w, h, foe, q);
  },
  death(w, h) { endMirror(w, h); w.skills.endFields(h, 'R'); delete h.stacks.cycloneUntil; delete h.stacks.shadow_q; },
  stats(h, tick) {
    const stacks = h.marks.stone_skin?.stacks ?? 0;
    h.stats.armor += Math.round(frozenCalculation(h, 'P', 'BonusArmor') * (1 + stacks * frozenValue(h, 'P', 'StackMultiplier')));
    if ((h.skills.R.activeUntil ?? 0) > tick) h.stats.moveSpeed = Math.round(h.stats.moveSpeed * (1 + frozenValue(h, 'R', 'MoveSpeed')));
  },
  tick(w, h) {
    const active = mirrorSpin.get(h);
    if (active && (!active.shadow.hp || active.field.expires <= w.tick)) endMirror(w, h);
    if (h.steroid?.token.slot === 'E' && (h.skills.R.activeUntil ?? 0) > w.tick)
      h.steroid.expires = w.tick + ticksAt(h, 'E', 'AttackSpeedDuration');
    if (h.hp && h.hp < h.maxHp && w.tick % 10 === 0)
      heal(w, h, h, h.maxHp * frozenValue(h, 'P', 'HealthPercentPer5') * (1 + (h.marks.stone_skin?.stacks ?? 0)) / 10);
  },
};

// ---------------------------------------------------------------------------
// 6. Sejuani — Fury of the North (Frost Armor + Frost Stacks + E + Icebreaker)
// ---------------------------------------------------------------------------
function applySejuaniFrost(w: RiftWorld, sej: Hero, u: Unit) {
  if (!sej.lolRules || !sej.skills.E.rank || !u.hp || u.side === sej.side) return;
  if (u.type !== 'hero' && u.type !== 'monster' && !(u.type === 'minion' && (u.kind === 'siege' || u.kind === 'super'))) return;
  if ((u.marks.permafrost_immunity?.expiresTick ?? 0) > w.tick) return;
  if ((u.marks.icebreaker?.expiresTick ?? 0) > w.tick) return;
  const prior = u.marks.sejuani_frost;
  const count = prior?.sourceSeat === sej.seatId && prior.expiresTick > w.tick ? prior.stacks : 0;
  const cap = frozenValue(sej,'E','MaxStacks');
  setMark(w, sej, u, 'sejuani_frost', Math.min(cap, count + 1), cap, ticksAt(sej,'E','StackDuration'));
}

function freezeTarget(w: RiftWorld,h: Hero,u: Unit,ticks: number) {
  hardControl(w,h,u,'stun',ticks);
  if (!u.hp || u.stunned <= w.tick) return;
  delete u.marks.sejuani_frost;
  setMark(w,h,u,'icebreaker',1,1,Math.min(ticks, u.stunned - w.tick));
  if (u.type === 'hero') setMark(w,h,u,'permafrost_immunity',1,1,ticksAt(h,'E','PerChampionCD'));
}

function consumeIcebreaker(w: RiftWorld, sej: Hero, u: Unit): boolean {
  const mark = u.marks.icebreaker;
  if (!mark || mark.sourceSeat !== sej.seatId || mark.expiresTick <= w.tick || u.stunned <= w.tick || !u.hp) return false;
  delete u.marks.icebreaker;
  procMark(w, sej, u, 'icebreaker', 1);
  const raw = Math.round(u.maxHp * frozenValue(sej,'P','PercentHPDamageBase'));
  const epic = u.type === 'monster' && !isGroveCamp(u);
  w.damage(sej, u, epic ? Math.min(frozenValue(sej,'P','EpicMonsterCap'),raw) : raw, 'magic', 'proc');
  return true;
}

function clearSejuaniSlows(w: RiftWorld, h: Hero) {
  if (h.slow > w.tick || h.slowBps > 0) {
    h.slow = 0;
    h.slowBps = 0;
    w.overlappingSlows.delete(h);
  }
}

export const sejuani: ChampionHooks = {
  init(w, h) {
    if (!h.lolRules) return;
    h.stacks.frost_armor = 1;
    h.stacks.frost_armor_linger = 0;
    h.stacks.sejuani_champ_tower_hit = -10000;
    setMark(w, h, h, 'frost_armor', 1, 1, 999999);
  },
  allyOnHit(w, h, attacker, target) {
    if (h.hp && attacker.stats.attackRange < RANGED_ATTACK_MIN_RANGE &&
        distance2(attacker.position, h.position) <= frozenValue(h,'E','AuraRange') ** 2)
      applySejuaniFrost(w, h, target);
  },

  fountainArrival(w, h) {
    if (!h.lolRules) return;
    h.stacks.frost_armor = 1;
    h.stacks.frost_armor_linger = 0;
    setMark(w, h, h, 'frost_armor', 1, 1, 999999);
    clearSejuaniSlows(w, h);
    refresh(h, w.tick);
  },

  beforeDamage(w, h, source) {
    if (!h.lolRules) return;
    const attackerHero = owner(source);
    // The simulation represents each jungle camp by its main monster.
    if (source?.type !== 'monster' && !(attackerHero && attackerHero.side !== h.side) &&
        !(source?.type === 'structure' && source.side !== h.side)) return;
    h.stacks.sejuani_champ_tower_hit = w.tick;
    if ((h.stacks.frost_armor ?? 0) > 0 && !(h.stacks.frost_armor_linger ?? 0)) {
      h.stacks.frost_armor_linger = w.tick + ticksAt(h,'P','FrostArmorDuration');
    }
  },

  stats(h) {
    if (!h.lolRules || !(h.stacks.frost_armor ?? 0)) return;
    const bonusArmor = Math.max(0, h.stats.armor - baseStat(h, 'armor'));
    const bonusMR = Math.max(0, h.stats.magicResist - baseStat(h, 'magicResist'));
    h.stats.armor += frozenValue(h,'P','BonusArmorBase') + Math.round(bonusArmor * frozenValue(h,'P','BonusArmorRatio'));
    h.stats.magicResist += frozenValue(h,'P','BonusMRBase') + Math.round(bonusMR * frozenValue(h,'P','BonusMRRatio'));
  },

  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    if ((h.stacks.frost_armor ?? 0) > 0) {
      if ((h.stacks.frost_armor_linger ?? 0) > 0 && w.tick >= h.stacks.frost_armor_linger!) {
        h.stacks.frost_armor = 0;
        h.stacks.frost_armor_linger = 0;
        delete h.marks.frost_armor;
        refresh(h, w.tick);
      } else {
        clearSejuaniSlows(w, h);
      }
    } else {
      const oocTicks = Math.round(20*frozenCalculation(h,'P','FrostArmorOOC'));
      if (w.tick - (h.stacks.sejuani_champ_tower_hit ?? -10000) >= oocTicks) {
        h.stacks.frost_armor = 1;
        h.stacks.frost_armor_linger = 0;
        setMark(w, h, h, 'frost_armor', 1, 1, 999999);
        clearSejuaniSlows(w, h);
        refresh(h, w.tick);
      }
    }
  },

  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    if (consumeIcebreaker(w, h, u)) return;
    applySejuaniFrost(w, h, u);
  },

  canCast(w, h, slot, target) {
    if (!h.lolRules || slot !== 'E') return true;
    if (!target || !target.hp || target.side === h.side) return false;
    const frost = target.marks.sejuani_frost;
    return frost?.sourceSeat === h.seatId && frost.expiresTick > w.tick && frost.stacks >= 4;
  },

  primitive({ w, h, p, target, rank, token, aim, origin }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P20') {
      const distance = Math.min(frozenValue(h,'Q','MaxTravelDistance'),Math.sqrt(distance2(origin,aim)));
      const ticks = Math.max(1,Math.ceil(distance*20/frozenValue(h,'Q','DashSpeed')));
      h.dash = { end:w.nav.landing(origin,toward(origin,aim,distance),true), remaining:ticks, through:true, rank, token,
        hit:new Set(), damage:p.damage, unstoppable:false, collideHeroes:true };
      onRuneMobility(h,w.tick);
      return true;
    }
    if (token.slot === 'W') {
      if (p.id === 'P06') {
        token.onImpact = u => {
          if (!u.hp) return;
          const end = toward(u.position,origin,-150);
          if (u.type === 'minion') forceMove(w,h,u,end,4);
          if (isKnockbackableMonster(u)) w.place(u,w.nav.landing(u.position,end));
        };
      } else if (p.id === 'P02') {
        const second = nextImpact(token);
        second.onImpact = u => slow(w,u,Math.round(frozenValue(h,'W','SlowAmount')*10000),ticksAt(h,'W','SlowDuration'),h);
        w.later(6,() => {
          if (h.hp && h.stasis <= w.tick) w.skills.launch(h,p,aim,rank,second);
        });
        return true;
      }
    }
    if (token.slot === 'R') {
      if (p.id !== 'P01') return true;
      const zone = activeKit(h).R.primitives.find(x=>x.id==='P19');
      const m = w.skills.launch(h,p,aim,rank,token);
      m.interceptHeroes = true;
      const detonate = (pos: Vec2) => {
        if (!zone?.damage) return;
        const damage = zone.damage, end = w.tick + ticksAt(h,'R','ZoneDuration');
        w.skills.fields.push(w.skills.field(h,'P19',pos,{shape:'circle',center:pos,radius:zone.radius},end));
        const storm = () => {
          const blast = w.tick >= end;
          for (const enemy of w.enemiesIn(h,pos,zone.radius)) {
            if (blast && !w.skills.hit(h,enemy,damage,rank,nextImpact(token))) continue;
            if (blast && enemy.type === 'hero') enemy.revealedUntil = Math.max(enemy.revealedUntil,w.tick + 10);
            slow(w,enemy,100*frozenValue(h,'R',blast?'ExplosionSlowAmount':'ZoneSlowAmount'),
              blast ? ticksAt(h,'R','ExplosionSlowDuration') : 5,h);
          }
          if (!blast) w.later(5,storm);
        };
        storm();
      };
      m.onRangeEnd = pos => { if (m.distance >= m.range) detonate(pos); };
      m.onContact = (u,pos) => {
        if (u.type !== 'hero') return 'pierce';
        const long = distance2(origin,pos) >= 425 ** 2;
        if (!w.skills.hit(h,u,long && zone?.damage ? zone.damage : p.damage,rank,token)) return 'stop';
        const stun = ticksAt(h,'R',long?'EmpoweredStunDuration':'BaseStunDuration');
        freezeTarget(w,h,u,stun);
        u.revealedUntil = Math.max(u.revealedUntil,w.tick + stun);
        if (long) detonate(pos);
        return 'stop';
      };
      return true;
    }
    if (token.slot !== 'E') return;
    if (p.id === 'P22') return true;
    if (p.id === 'P01') {
      const u = target ?? token.unitTarget;
      if (!u || !u.hp || u.side === h.side) return true;
      const frost = u.marks.sejuani_frost;
      if (!frost || frost.expiresTick <= w.tick || frost.stacks < 4) return true;
      delete u.marks.sejuani_frost;
      procMark(w, h, u, 'sejuani_frost', 4);
      if (w.skills.hit(h, u, p.damage, rank, token) && u.hp > 0) {
        freezeTarget(w,h,u,ticksAt(h,'E','CCDuration'));
      }
      return true;
    }
  },

  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp || u.side === h.side) return;
    if (token.slot === 'Q') airborne(w,u,ticksAt(h,'Q','KnockupDurationTOOLTIPONLY'),h);
    if (token.slot !== 'E') consumeIcebreaker(w,h,u);
    if (token.slot === 'W') {
      applySejuaniFrost(w, h, u);
    }
  },
};

// ---------------------------------------------------------------------------
// 7. Hecarim — Warpath (Bonus Move Speed -> Bonus AD)
// ---------------------------------------------------------------------------
export const hecarim: ChampionHooks = {
  stats(h) {
    if (!h.lolRules) return;
    const bonusMoveSpeed = Math.max(0, (h.stats.moveSpeed - h.spec.baseStats.moveSpeed) * 2);
    const factor = 0.12 + (0.18 * (h.level - 1)) / 17;
    h.stats.attackDamage += Math.round(bonusMoveSpeed * factor);
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules || token.slot !== 'R' || p.id !== 'P20') return;
    const reqDist = Math.min(1000, Math.sqrt(distance2(origin, aim)));
    const end = w.nav.landing(origin, reqDist > 0 ? toward(origin, aim, reqDist) : origin, true);
    const actualDist = Math.sqrt(distance2(origin, end));
    const fearTicks = 15 + Math.round(25 * Math.min(1, actualDist / 1000));
    const dashTicks = Math.max(1, Math.round(actualDist / 55));
    const hitSet = new Set<number>();
    h.dash = {
      end,
      remaining: dashTicks,
      through: true,
      unstoppable: true,
      damage: p.damage,
      hit: hitSet,
      rank,
      token,
      landing: () => {
        for (const u of w.enemiesIn(h, h.position, 315)) {
          if (!hitSet.has(u.index)) {
            hitSet.add(u.index);
            w.skills.hit(h, u, p.damage, rank, nextImpact(token));
          }
          if (u.hp > 0) {
            hardControl(w, h, u, u.type === 'hero' ? 'fear' : 'stun', fearTicks);
          }
        }
      },
    };
    return true;
  },
};

// ---------------------------------------------------------------------------
// 8. Kayn — The Darkin Scythe (Orb Collection -> Rhaast 1 / Shadow Assassin 2)
// ---------------------------------------------------------------------------
let kaynSaProccing = false;

export const kayn: ChampionHooks = {
  beforeDamage(w, h, source) {
    if (!h.lolRules) return;
    const attacker = owner(source);
    if (!attacker || attacker.side === h.side) return;
    const lastChamp = h.stacks.kayn_last_champ_combat ?? -1000;
    if (h.stacks.kayn_form === 2 && (h.stacks.sa_window_until ?? 0) <= w.tick && w.tick - lastChamp >= 160) {
      h.stacks.sa_window_until = w.tick + 60;
    }
    h.stacks.kayn_last_champ_combat = w.tick;
  },

  outgoingDamage(w, h, target, amount, hitKind) {
    if (!h.lolRules || amount <= 0 || kaynSaProccing || hitKind === 'proc' || hitKind === 'deferred') return;
    if (target.type !== 'hero' || target.side === h.side) return;

    const form = h.stacks.kayn_form ?? 0;
    if (!form) {
      const minutes = w.tick / 1200;
      const gain = Math.round(8 * (1 + Math.min(2, minutes / 7.5)));
      if (target.stats.attackRange < 300) {
        h.stacks.meleeOrbs = (h.stacks.meleeOrbs ?? 0) + gain;
      } else {
        h.stacks.rangedOrbs = (h.stacks.rangedOrbs ?? 0) + gain;
      }
      const melee = h.stacks.meleeOrbs ?? 0;
      const ranged = h.stacks.rangedOrbs ?? 0;
      if (melee >= 120 || ranged >= 120) {
        const unlocked = melee >= ranged ? 1 : 2;
        h.stacks.kayn_form = unlocked;
        if (unlocked === 2) {
          h.stacks.sa_window_until = w.tick + 60;
          h.stacks.kayn_last_champ_combat = w.tick;
        }
        w.emit({
          kind: 'transform',
          tick: w.tick,
          position: h.position,
          seatId: h.seatId,
          formId: unlocked === 1 ? 'rhaast' : 'shadow_assassin',
          active: true,
        });
      }
      return;
    }

    if (form === 1) {
      h.stacks.kayn_last_champ_combat = w.tick;
      if (hitKind === 'spell') {
        const bonusHP = Math.max(0, h.maxHp - baseHealthAtLevel(h));
        const healRatio = 0.25 + (0.005 * bonusHP) / 100;
        heal(w, h, h, amount * healRatio);
      }
      return;
    }

    if (form === 2) {
      const lastChamp = h.stacks.kayn_last_champ_combat ?? -1000;
      if ((h.stacks.sa_window_until ?? 0) <= w.tick && w.tick - lastChamp >= 160) {
        h.stacks.sa_window_until = w.tick + 60;
      }
      h.stacks.kayn_last_champ_combat = w.tick;
      if ((h.stacks.sa_window_until ?? 0) > w.tick && target.hp > 0) {
        const bonusRatio = 0.15 + (0.3 * (h.level - 1)) / 17;
        const bonusMagic = Math.round(amount * bonusRatio);
        if (bonusMagic > 0) {
          kaynSaProccing = true;
          try {
            w.damage(h, target, bonusMagic, 'magic', 'proc');
          } finally {
            kaynSaProccing = false;
          }
        }
      }
    }
  },

  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp || u.side === h.side) return;
    if (token.slot === 'W' && h.stacks.kayn_form === 1) {
      airborne(w, u, 20, h);
    }
  },

  tick(w, h) {
    if (!h.lolRules || h.stacks.kayn_form !== 2) return;
    const lastChamp = h.stacks.kayn_last_champ_combat ?? -1000;
    const ready = (h.stacks.sa_window_until ?? 0) > w.tick || w.tick - lastChamp >= 160;
    h.stacks.shadow_assassin_ready = Number(ready);
  },
};

// ---------------------------------------------------------------------------
// 9. Rek'Sai — Fury of the Xer'Sai (+25 Fury & 3s Fury-Consuming Regen)
// ---------------------------------------------------------------------------
interface RekSaiRegenState {
  cancelled: boolean;
}

const rekSaiFuryTokens = new WeakSet<CastToken>();
const rekSaiActiveRegen = new WeakMap<Hero, RekSaiRegenState>();

function readRekSaiFury(h: Hero): number {
  const last = h.stacks._reksai_synced_fury;
  const mana = Math.max(0, Math.min(100, h.mana));
  const stackFury = Math.max(0, Math.min(100, h.stacks.rek_sai_fury ?? 0));
  if (last === undefined) {
    const val = Math.max(mana, stackFury);
    h.mana = val;
    h.stacks.rek_sai_fury = val;
    h.stacks._reksai_synced_fury = val;
    return val;
  }
  if (mana !== last) {
    h.stacks.rek_sai_fury = mana;
    h.stacks._reksai_synced_fury = mana;
    return mana;
  }
  if (stackFury !== last) {
    h.mana = stackFury;
    h.stacks._reksai_synced_fury = stackFury;
    return stackFury;
  }
  return mana;
}

function writeRekSaiFury(h: Hero, value: number) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  h.mana = clamped;
  h.stacks.rek_sai_fury = clamped;
  h.stacks._reksai_synced_fury = clamped;
}

function gainRekSaiFury(w: RiftWorld, h: Hero, amount: number) {
  const active = rekSaiActiveRegen.get(h);
  if (active) {
    active.cancelled = true;
    rekSaiActiveRegen.delete(h);
  }
  h.stacks.reksai_last_action = w.tick;
  writeRekSaiFury(h, readRekSaiFury(h) + amount);
}

function startRekSaiFuryHeal(w: RiftWorld, h: Hero) {
  const fury = readRekSaiFury(h);
  if (fury <= 0 || rekSaiActiveRegen.has(h)) return;
  const maxFullHeal =
    15 + 10 * h.level + Math.round((0.02 + (0.08 * (h.level - 1)) / 17) * h.maxHp);
  const totalHeal = Math.round(maxFullHeal * (fury / 100));
  const state: RekSaiRegenState = { cancelled: false };
  rekSaiActiveRegen.set(h, state);
  const steps = 6;
  for (let step = 1; step <= steps; step++) {
    w.later(step * 10, () => {
      if (state.cancelled || rekSaiActiveRegen.get(h) !== state) return;
      if (!h.hp) {
        rekSaiActiveRegen.delete(h);
        return;
      }
      writeRekSaiFury(h, Math.round((fury * (steps - step)) / steps));
      const portion =
        Math.round((totalHeal * step) / steps) - Math.round((totalHeal * (step - 1)) / steps);
      if (portion > 0) heal(w, h, h, portion);
      if (step === steps) rekSaiActiveRegen.delete(h);
    });
  }
}

export const rekSai: ChampionHooks = {
  managesFury: true,

  init(_w, h) {
    if (!h.lolRules) return;
    writeRekSaiFury(h, h.mana);
  },

  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    gainRekSaiFury(w, h, 25);
  },

  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    const root = token.credit ?? token;
    if (rekSaiFuryTokens.has(root)) return;
    rekSaiFuryTokens.add(root);
    gainRekSaiFury(w, h, 25);
  },

  cast(w, h, slot) {
    if (!h.lolRules) return;
    if (slot === 'W') {
      startRekSaiFuryHeal(w, h);
    }
  },

  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    const fury = readRekSaiFury(h);
    if (fury <= 0 || rekSaiActiveRegen.has(h)) return;
    const lastCombat = Math.max(h.lastCombat, h.lastDamage, h.stacks.reksai_last_action ?? -1000);
    if (w.tick - lastCombat >= 40) {
      startRekSaiFuryHeal(w, h);
    }
  },

  death(_w, h) {
    const active = rekSaiActiveRegen.get(h);
    if (active) active.cancelled = true;
    rekSaiActiveRegen.delete(h);
    writeRekSaiFury(h, 0);
  },
};

// ---------------------------------------------------------------------------
// 10. Zac — Cell Division (Goo Chunks + 300s 4-Bloblet Rebirth)
// ---------------------------------------------------------------------------
interface ZacRebirthState {
  readonly blobs: Deployable[];
  killerSource: Unit | null;
  resolved: boolean;
}

const zacChunkTokens = new WeakSet<CastToken>();
const zacRebirths = new WeakMap<Hero, ZacRebirthState>();

function spawnZacChunk(w: RiftWorld, h: Hero) {
  const dist = 180 + w.rng.int('mist', 81);
  const baseDeg = w.rng.int('mist', 360);
  let chosen = h.position;
  for (let attempt = 0; attempt < 4; attempt++) {
    const rad = (((baseDeg + attempt * 90) % 360) * Math.PI) / 180;
    const candidate = point(
      h.position.x + Math.round(Math.cos(rad) * dist),
      h.position.y + Math.round(Math.sin(rad) * dist)
    );
    if (w.nav.isWalkable(candidate)) {
      chosen = candidate;
      break;
    }
    const landed = w.nav.landing(h.position, candidate, true);
    if (distance2(landed, h.position) >= 130 ** 2) {
      chosen = landed;
      break;
    }
    if (attempt === 3) chosen = landed;
  }
  w.deploy(h, 'orb', chosen, 1, 120, 'spell_shard', 115);
}

function resolveZacRebirth(w: RiftWorld, h: Hero, rebirth: ZacRebirthState) {
  if (rebirth.resolved) return;
  rebirth.resolved = true;
  zacRebirths.delete(h);

  const surviving = rebirth.blobs.filter((b) => b.hp > 0);
  const hpFractionSum = surviving.reduce((sum, b) => sum + b.hp / Math.max(1, b.maxHp), 0);
  for (const b of rebirth.blobs) {
    b.hp = 0;
    w.space.remove(b);
    w.units.delete(b.id);
  }
  if (!h.hp) return;

  setStasis(w, h, 0);
  w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'zac_rebirth', active: false });
  if (surviving.length >= 1) {
    const ratio = Math.min(0.5, Math.max(0.1, 0.1 + 0.1 * hpFractionSum));
    h.hp = Math.min(h.maxHp, Math.max(1, Math.round(h.maxHp * ratio)));
  } else {
    w.damage(rebirth.killerSource, h, h.hp + h.shield + 1, 'true', 'execute');
  }
}

export const zac: ChampionHooks = {
  init(_w, h) {
    h.preventDeath = (w, self, source) => {
      if (!self.lolRules || w.tick < self.reviveReady || zacRebirths.has(self)) return false;
      self.reviveReady = w.tick + 6000;
      self.hp = 1;
      self.charge = null;
      self.dash = null;
      self.attackAt = 0;
      self.attackTarget = null;
      setStasis(w, self, w.tick + 120);
      w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'zac_rebirth', active: true });
      for (const u of w.units.values()) {
        if (u.target === self) u.target = null;
      }

      const blobHp = Math.max(1, Math.round(self.maxHp * 0.12));
      const resists = {
        armor: Math.round(self.stats.armor * 0.5),
        magicResist: Math.round(self.stats.magicResist * 0.5),
      };
      const offsets: readonly [number, number][] = [
        [240, 0],
        [0, 240],
        [-240, 0],
        [0, -240],
      ];
      const blobs: Deployable[] = [];
      const rebirth: ZacRebirthState = { blobs, killerSource: source, resolved: false };
      for (const [ox, oy] of offsets) {
        const rawPos = point(self.position.x + ox, self.position.y + oy);
        const pos = w.nav.isWalkable(rawPos) ? rawPos : w.nav.landing(self.position, rawPos, true);
        const blob = w.deploy(self, 'turret', pos, blobHp, 122, 'spirit', 36);
        blob.damage = 0;
        blob.range = 0;
        blob.period = 999999;
        blob.nextAttack = Number.MAX_SAFE_INTEGER;
        blob.resists = resists;
        blob.afterHit = (_world, src) => {
          if (src) rebirth.killerSource = src;
        };
        blobs.push(blob);
      }
      zacRebirths.set(self, rebirth);
      w.later(120, () => resolveZacRebirth(w, self, rebirth));
      return true;
    };
  },

  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    const root = token.credit ?? token;
    if (zacChunkTokens.has(root)) return;
    zacChunkTokens.add(root);
    spawnZacChunk(w, h);
  },

  companion(w, d) {
    if (!d.owner.lolRules) return;
    if (d.kind === 'turret' && d.variant === 'spirit') {
      const dist = Math.sqrt(distance2(d.position, d.owner.position));
      if (dist > 2) {
        w.place(d, toward(d.position, d.owner.position, Math.min(2, dist)));
      }
      return true;
    }
  },

  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    const rebirth = zacRebirths.get(h);
    if (rebirth) {
      if (rebirth.blobs.every((b) => b.hp <= 0)) {
        resolveZacRebirth(w, h, rebirth);
      }
      return;
    }

    const enemies = w.teams[opposite(h.side)];
    const healRatio = 0.05 + 0.01 * Math.min(3, h.skills.R.rank);
    for (const d of w.deployables) {
      if (d.hp <= 0 || d.expires <= w.tick || d.owner !== h || d.kind !== 'orb' || d.variant !== 'spell_shard') {
        continue;
      }
      if (distance2(h.position, d.position) <= 115 ** 2) {
        d.hp = 0;
        w.space.remove(d);
        w.units.delete(d.id);
        heal(w, h, h, Math.round(h.maxHp * healRatio));
        h.skills.W.cooldownTicks = Math.max(0, h.skills.W.cooldownTicks - 20);
        continue;
      }
      const crushed = enemies.some(
        (e) => e.hp > 0 && e.stasis <= w.tick && distance2(e.position, d.position) <= 100 ** 2
      );
      if (crushed) {
        d.hp = 0;
        w.space.remove(d);
        w.units.delete(d.id);
      }
    }
  },

  death(w, h) {
    const rebirth = zacRebirths.get(h);
    if (rebirth) {
      rebirth.resolved = true;
      zacRebirths.delete(h);
      for (const b of rebirth.blobs) {
        b.hp = 0;
        w.space.remove(b);
        w.units.delete(b.id);
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 11. Lillia — Dream-Laden Bough (Dream Dust 6-Pulse DoT & Multi-Target Heal)
// ---------------------------------------------------------------------------
interface DreamDustEntry {
  readonly unit: Unit;
  readonly mark: object;
}

const lilliaAfflicted = new WeakMap<Hero, Set<DreamDustEntry>>();

function isPrimaryDreamHealTarget(w: RiftWorld, h: Hero, entry: DreamDustEntry): boolean {
  const active = lilliaAfflicted.get(h);
  if (!active) return true;
  let primary: DreamDustEntry | undefined;
  for (const item of active) {
    if (!item.unit.hp || item.unit.marks.dream_dust !== item.mark || item.unit.marks.dream_dust.expiresTick < w.tick) {
      active.delete(item);
      continue;
    }
    if (item.unit.type !== 'hero' && item.unit.type !== 'monster') continue;
    if (!primary) {
      primary = item;
    } else if (item.unit.type === 'hero' && primary.unit.type !== 'hero') {
      primary = item;
    }
  }
  return !primary || primary === entry;
}

export const lillia: ChampionHooks = {
  hit(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    const ap = h.stats.abilityPower;
    let totalDamage = (0.05 + (0.0125 * ap) / 100) * u.maxHp;
    if (u.type === 'monster') {
      const monsterCap = 40 + ((120 - 40) * (h.level - 1)) / 17;
      totalDamage = Math.min(totalDamage, monsterCap);
    }
    const totalDmgInt = Math.max(1, Math.round(totalDamage));
    const baseTotalHeal =
      u.type === 'hero'
        ? 24 + 3 * h.level + 0.3 * ap
        : u.type === 'monster'
          ? 39 + h.level + 0.15 * ap
          : 0;

    let set = lilliaAfflicted.get(h);
    if (!set) {
      set = new Set();
      lilliaAfflicted.set(h, set);
    }
    for (const old of set) {
      if (old.unit === u) set.delete(old);
    }

    const holder: { entry?: DreamDustEntry } = {};
    const runPulse = (pulseIndex: number) => {
      const entryRef = holder.entry;
      if (!u.hp || !entryRef || u.marks.dream_dust !== entryRef.mark) return;
      const dmg = Math.round((totalDmgInt * pulseIndex) / 6) - Math.round((totalDmgInt * (pulseIndex - 1)) / 6);
      if (dmg > 0) w.damage(h, u, dmg, 'magic', 'effect');
      if (baseTotalHeal > 0 && h.hp > 0) {
        const eff = isPrimaryDreamHealTarget(w, h, entryRef) ? 1 : 0.33;
        const scaledTotalHeal = baseTotalHeal * eff;
        const healPart =
          Math.round((scaledTotalHeal * pulseIndex) / 6) -
          Math.round((scaledTotalHeal * (pulseIndex - 1)) / 6);
        if (healPart > 0) heal(w, h, h, healPart);
      }
      if (pulseIndex === 6) set!.delete(entryRef);
    };

    const mark = setMark(
      w,
      h,
      u,
      'dream_dust',
      1,
      1,
      60,
      undefined,
      (current) => {
        if (current && holder.entry) set!.delete(holder.entry);
      },
      () => runPulse(6)
    );
    holder.entry = { unit: u, mark };
    set.add(holder.entry);

    for (let n = 1; n <= 5; n++) {
      w.later(n * 10, () => runPulse(n));
    }
  },
  cast(_w, h, slot, _target, token) {
    if (h.lolRules && slot === 'R') delete token.tether;
  },
  primitive({ w, h, p, target, rank, token }) {
    if (!h.lolRules || token.slot !== 'R') return;
    if (p !== activeKit(h).R.primitives[0]) return true;
    const victims: Unit[] = [];
    for (const foe of w.teams[opposite(h.side)]) {
      if (foe.hp > 0 && foe.marks.dream_dust?.sourceSeat === h.seatId && foe.marks.dream_dust.expiresTick > w.tick) {
        victims.push(foe);
      }
    }
    if (!victims.length && target?.hp && target.side !== h.side && target.type === 'hero') {
      victims.push(target);
    }
    const sleepTicks = [40, 45, 50][Math.min(2, Math.max(0, rank - 1))]!;
    const wakeDamage = [100, 150, 200][Math.min(2, Math.max(0, rank - 1))]! + Math.round(0.4 * h.stats.abilityPower);
    for (const victim of victims) {
      slow(w, victim, 1500, 30, h);
      w.later(10, () => { if (victim.hp > 0) slow(w, victim, 3000, 20, h); });
      w.later(20, () => { if (victim.hp > 0) slow(w, victim, 5000, 10, h); });
      w.later(30, () => {
        if (!victim.hp) return;
        hardControl(w, h, victim, 'stun', sleepTicks);
        const until = victim.stunned;
        if (until <= w.tick) return;
        const prior = victim.afterHit;
        const wake: NonNullable<Unit['afterHit']> = (world, source, dealt, hitKind) => {
          prior?.(world, source, dealt, hitKind);
          if (!source || source.side === victim.side || dealt <= 0 || (hitKind !== 'attack' && hitKind !== 'spell')) return;
          if (victim.afterHit === wake) victim.afterHit = prior;
          if (victim.stunned === until) victim.stunned = world.tick;
          if (victim.hp > 0 && world.tick < until) {
            world.damage(h, victim, wakeDamage, 'magic', 'proc');
          }
        };
        victim.afterHit = wake;
        w.later(sleepTicks, () => {
          if (victim.afterHit === wake) victim.afterHit = prior;
        });
      });
    }
    return true;
  },
};

// ---------------------------------------------------------------------------
// 12. Gragas — Q Barrel Roll (Flight + Mid-Air Queue + 2s Fermentation + on_finish CD)
// ---------------------------------------------------------------------------
interface GragasBarrelState {
  readonly rank: number;
  readonly token: CastToken;
  readonly placement: Vec2;
  landedAt: number | null;
  detonateOnArrival: boolean;
  detonated: boolean;
  cooldownStarted: boolean;
  visionUnit?: Deployable;
}

const gragasBarrels = new WeakMap<Hero, GragasBarrelState>();

const GRAGAS_RECAST_SPEC: Part<'P23'> = {
  id: 'P23',
  kind: 'RECAST_FOLLOWUP',
  range: 850,
  radius: 0,
  width: 0,
  angleDeg: 0,
  projectileSpeed: 0,
  castDelayTicks: 0,
  blockedByMinions: false,
  canPierceTerrain: true,
  trigger: 'cast',
  windowTicks: 100,
  cooldownMode: 'on_finish',
  followup: { kind: 'detonate', radius: 0, damage: NO_MAGIC_DAMAGE },
};

function startGragasQCooldown(w: RiftWorld, h: Hero, barrel: GragasBarrelState) {
  if (barrel.cooldownStarted) return;
  barrel.cooldownStarted = true;
  const baseCd = activeKit(h).Q.cooldownTicksByRank[Math.max(0, barrel.rank - 1)] ?? 200;
  h.skills.Q.cooldownTicks = hastedCooldownTicks(w, h, 'Q', baseCd, w.tick);
}

function detonateGragasBarrel(w: RiftWorld, h: Hero, barrel: GragasBarrelState, recastToken?: CastToken) {
  if (barrel.detonated) return;
  barrel.detonated = true;
  if (gragasBarrels.get(h) === barrel) gragasBarrels.delete(h);

  w.skills.endFields(h, 'Q');
  if (barrel.visionUnit) {
    barrel.visionUnit.hp = 0;
    w.space.remove(barrel.visionUnit);
    w.units.delete(barrel.visionUnit.id);
    barrel.visionUnit = undefined;
  }
  if (h.recasts.Q || h.skills.Q.stage) {
    closeRecast(h, 'Q');
  }

  const elapsed = barrel.landedAt !== null ? Math.max(0, w.tick - barrel.landedAt) : 0;
  const factor = 1 + 0.5 * Math.min(1, elapsed / 40);
  const baseRaw = (80 + 40 * (barrel.rank - 1) + 0.8 * h.stats.abilityPower) * factor;
  const slowBps = Math.round((4000 + 500 * (barrel.rank - 1)) * factor);
  const impactToken: CastToken =
    recastToken ?? {
      slot: 'Q',
      hit: false,
      rank: barrel.rank,
      stage: 1,
      opening: null,
      caster: h,
      credit: barrel.token,
    };

  for (const u of w.enemiesIn(h, barrel.placement, 250)) {
    if (u.type === 'ward' || w.skills.resisted(u, impactToken)) continue;
    const raw = u.type === 'minion' ? baseRaw * 0.7 : baseRaw;
    const dealt = w.damage(h, u, raw, 'magic', 'spell', false, impactToken);
    if (dealt > 0) {
      w.skills.landed(h, u, impactToken);
      h.hooks?.hit?.(w, h, u, impactToken);
    }
    if (u.hp > 0 && (u.type === 'hero' || u.type === 'minion' || u.type === 'monster')) {
      slow(w, u, slowBps, 40, h);
    }
  }

  startGragasQCooldown(w, h, barrel);
}

export const gragas: ChampionHooks = {
  incomingMultiplier(w, h, _source, _hit, type) {
    if (!h.lolRules || type === 'true' || (h.stacks.gragasDefense ?? 0) <= w.tick) return 10000;
    return Math.max(0, 10000 - Math.round(frozenCalculation(h, 'W', 'DamageReduction') * 10000));
  },
  attackReach(w, h) {
    if (h.lolRules && h.empower?.token.slot === 'W' && h.empower.until > w.tick)
      return h.stats.attackRange + frozenValue(h, 'W', 'AttackRangeBuff');
  },
  attackImpact(w, h, target, released) {
    const empower = released?.empower;
    if (!h.lolRules || empower?.token.slot !== 'W' || !empower.p.onHitDamage) return;
    const d = empower.p.onHitDamage;
    for (const u of w.enemiesIn(h, target.position, 250)) {
      if (u === target || u.type === 'ward' || u.type === 'structure') continue;
      const cap = u.type === 'monster' ? frozenValue(h, 'W', 'MonsterDamageCap') : Infinity;
      w.damage(h, u, Math.min(cap, skillPower(h, d, empower.rank, u)), d.type, 'effect');
    }
  },
  canCast(_w, h, slot) {
    if (!h.lolRules || slot !== 'Q') return true;
    const barrel = gragasBarrels.get(h);
    if (barrel && !barrel.detonated && !h.recasts.Q) return false;
    return true;
  },

  cast(w, h, slot, _target, token, aim) {
    if (!h.lolRules) return;
    if (!token.stage && w.tick >= h.passiveAt) {
      // Spend the same passive timer as the catalog's on_cast fallback.
      h.passiveAt = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'HealCooldown'));
      heal(w, h, h, frozenCalculation(h, 'P', 'HealAmount'));
    }
    if (slot === 'W') h.stacks.gragasDefense = w.tick + Math.round(20 * frozenValue(h, 'W', 'DefenseDuration'));
    if (slot === 'E') token.onImpact = () => {
      delete token.onImpact;
      h.skills.E.cooldownTicks = Math.round(h.skills.E.cooldownTicks * (1 - frozenValue(h, 'E', 'CooldownRefund')));
    };
    if (slot !== 'Q') return;
    const existing = gragasBarrels.get(h);

    if (token.stage && existing && !existing.detonated) {
      if (existing.landedAt === null) {
        existing.detonateOnArrival = true;
      } else {
        detonateGragasBarrel(w, h, existing, token);
      }
      return;
    }

    if (h.recasts.Q || existing) return;

    const rank = Math.max(1, token.rank ?? h.skills.Q.rank);
    h.skills.Q.cooldownTicks = 0;

    const origin = { ...(token.origin ?? h.position) };
    const dist = Math.sqrt(distance2(origin, aim));
    const placement = dist > 850 ? toward(origin, aim, 850) : { ...aim };
    const travelDist = Math.round(Math.sqrt(distance2(origin, placement)));

    const barrel: GragasBarrelState = {
      rank,
      token,
      placement,
      landedAt: null,
      detonateOnArrival: false,
      detonated: false,
      cooldownStarted: false,
    };
    gragasBarrels.set(h, barrel);

    openRecast(w, h, GRAGAS_RECAST_SPEC, token, null, { x: -50000, y: -50000 }, rank);
    const opened = h.recasts.Q as Recast | undefined;
    if (opened) {
      // Replace reference so openRecast's fixed 80-tick kit timer does not prematurely close before flight + 80 ticks.
      h.recasts.Q = {
        ...opened,
        onClose: () => {
          if (barrel.landedAt !== null || barrel.detonated) {
            startGragasQCooldown(w, h, barrel);
          }
        },
      };
      h.skills.Q.recastUntil = w.tick + 100;
    }

    const missileSpec: Part<'P02'> = {
      id: 'P02',
      kind: 'LINEAR_PIERCING_SHOT',
      range: Math.max(1, travelDist),
      radius: 0,
      width: 90,
      angleDeg: 0,
      projectileSpeed: 50,
      castDelayTicks: 0,
      blockedByMinions: false,
      canPierceTerrain: true,
      damage: NO_MAGIC_DAMAGE,
      damageFalloffBps: 0,
      heroesOnly: false,
    };

    const m = w.skills.launch(h, missileSpec, placement, rank, token, Math.max(1, travelDist), undefined, origin);
    m.onContact = () => 'pierce';
    m.onRangeEnd = () => {
      if (barrel.detonated || gragasBarrels.get(h) !== barrel) return;
      barrel.landedAt = w.tick;
      if (barrel.detonateOnArrival) {
        detonateGragasBarrel(w, h, barrel);
        return;
      }

      const kitZone = activeKit(h).Q.primitives.find((part): part is Part<'P19'> => part.id === 'P19');
      const zoneSpec: Part<'P19'> = kitZone
        ? { ...kitZone, radius: 250, durationTicks: 80, damage: NO_MAGIC_DAMAGE }
        : {
            id: 'P19',
            kind: 'ZONE_CONTROL_FIELD',
            range: 850,
            radius: 250,
            width: 0,
            angleDeg: 0,
            projectileSpeed: 0,
            castDelayTicks: 0,
            blockedByMinions: false,
            canPierceTerrain: true,
            durationTicks: 80,
            pulseIntervalTicks: 20,
            slowBps: 0,
            grounding: false,
            damage: NO_MAGIC_DAMAGE,
          };
      const field = w.skills.field(
        h,
        'P19',
        placement,
        { shape: 'circle', center: { ...placement }, radius: 250 },
        w.tick + 80
      );
      field.slot = 'Q';
      field.zone = { spec: zoneSpec, rank, token };
      field.impact = w.tick + 80;
      w.skills.addZone(field);

      const sight = w.deploy(h, 'shadow', placement, 1, 80, 'spirit', 250);
      sight.visionRadius = 250;
      sight.sightBin = -1;
      w.space.update(sight);
      barrel.visionUnit = sight;

      if (h.recasts.Q) {
        h.skills.Q.recastUntil = w.tick + 80;
      }

      w.later(80, () => {
        if (!barrel.detonated && gragasBarrels.get(h) === barrel) {
          detonateGragasBarrel(w, h, barrel);
        }
      });
    };

    const maxFlightTicks = Math.ceil(Math.max(1, travelDist) / 50) + 2;
    w.later(maxFlightTicks, () => {
      if (!barrel.detonated && barrel.landedAt === null && gragasBarrels.get(h) === barrel) {
        barrel.detonated = true;
        gragasBarrels.delete(h);
        if (h.recasts.Q || h.skills.Q.stage) closeRecast(h, 'Q');
        startGragasQCooldown(w, h, barrel);
      }
    });
  },

  primitive({ w, h, token, origin, aim, p, rank }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q') return true;
    if (token.slot !== 'R') return;
    if (p.id === 'P25') return true;
    if (p.id === 'P04') {
      const kick = h.spec.kit.R.primitives.find(x => x.id === 'P25')!;
      const center = distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : aim;
      token.onImpact = u => {
        const from = distance2(u.position, center) ? center : token.origin ?? origin;
        forceMove(w, h, u, toward(u.position, from, -kick.knockbackDistance), kick.knockbackTicks, undefined, rank);
      };
    }
  },

  death(w, h) {
    const barrel = gragasBarrels.get(h);
    if (barrel && !barrel.detonated && barrel.landedAt === null) {
      barrel.detonated = true;
      gragasBarrels.delete(h);
      startGragasQCooldown(w, h, barrel);
    }
  },
};

export const m23JungleHooks: Readonly<Record<string, ChampionHooks>> = Object.freeze({
  graves,
  jarvan_iv: jarvanIv,
  amumu,
  kha_zix: khaZix,
  wukong,
  sejuani,
  hecarim,
  kayn,
  rek_sai: rekSai,
  zac,
  lillia,
  gragas,
});
