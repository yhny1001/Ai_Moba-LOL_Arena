import { RANGED_ATTACK_MIN_RANGE } from '@arena/protocol';
import type { SkillSlot, Vec2 } from '@arena/protocol';
import { closeRecast, openRecast, procMark, setMark } from '../advanced.js';
import { applySpellOnHit, hastedCooldownTicks, heal, owner, shield, slow } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import { activeKit, baseAttackDamage, opposite, refresh } from '../entities.js';
import type { CastToken, DamageSpec, Deployable, Hero, Monster, Minion, Recast, Unit } from '../entities.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import { clearControl, hardControl } from '../s16-mechanics.js';
import type { Missile } from '../skills.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks, Part } from './types.js';

const ZERO_MAGIC_DAMAGE: DamageSpec = Object.freeze({
  type: 'magic',
  base: 0,
  perRank: 0,
  attackDamageBps: 0,
  abilityPowerBps: 0,
});

const ZERO_PHYSICAL_DAMAGE: DamageSpec = Object.freeze({
  type: 'physical',
  base: 0,
  perRank: 0,
  attackDamageBps: 0,
  abilityPowerBps: 0,
});

const FAR_OFFMAP_POINT: Vec2 = Object.freeze({ x: -10000, y: -10000 });

function bonusAd(h: Hero): number {
  return Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
}

function headingAim(h: Hero, origin: Vec2, dist = 1000): Vec2 {
  const rad = (h.heading * Math.PI) / 180;
  return {
    x: origin.x + Math.round(dist * Math.sin(rad)),
    y: origin.y - Math.round(dist * Math.cos(rad)),
  };
}

function aimOrHeading(h: Hero, origin: Vec2, aim: Vec2): Vec2 {
  return aim.x === origin.x && aim.y === origin.y ? headingAim(h, origin) : aim;
}

function makeRecastSpec(
  base: Part<'P23'> | undefined,
  windowTicks: number,
  damage: DamageSpec,
  options: Pick<Part<'P23'>, 'minRecastTicks' | 'cooldownMode' | 'autoDetonateOnExpire'> = {},
): Part<'P23'> {
  return {
    range: base?.range ?? 0,
    radius: 0,
    width: 0,
    angleDeg: 0,
    projectileSpeed: 0,
    castDelayTicks: 0,
    blockedByMinions: false,
    canPierceTerrain: true,
    id: 'P23',
    kind: 'RECAST_FOLLOWUP',
    trigger: 'cast',
    windowTicks,
    followup: { kind: 'detonate', radius: 0, damage },
    ...options,
  };
}

// ---------------------------------------------------------------------------
// 1. Ornn
// ---------------------------------------------------------------------------
interface OrnnRamState {
  missile: Missile;
  alive: boolean;
  castDir: Vec2;
  rank: number;
}
const activeOrnnRams = new WeakMap<Hero, OrnnRamState>();

function applyOrnnBrittle(w: RiftWorld, h: Hero, u: Unit): void {
  if (!u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
  setMark(w, h, u, 'ornn_brittle', 1, 1, 60);
}

function makeOrnnRamSpec(width: number, range: number, speed: number): Part<'P02'> {
  return {
    range,
    radius: 0,
    width,
    angleDeg: 0,
    projectileSpeed: speed,
    castDelayTicks: 0,
    blockedByMinions: false,
    canPierceTerrain: true,
    id: 'P02',
    kind: 'LINEAR_PIERCING_SHOT',
    damageFalloffBps: 0,
    heroesOnly: false,
    damage: {
      type: 'magic',
      base: 125,
      perRank: 50,
      baseByRank: [125, 175, 225],
      attackDamageBps: 0,
      abilityPowerBps: 2000,
    },
  };
}

function canRedirectOrnnRam(h: Hero): boolean {
  const ram = activeOrnnRams.get(h);
  return !!ram && ram.alive && distance2(h.position, ram.missile.position) <= 440 ** 2;
}

export const ornn: ChampionHooks = {
  stats(h) {
    if (!h.lolRules) return;
    const ampBps = 1000 + Math.min(5, Math.max(0, h.level - 12)) * 400;
    h.stats.armor += Math.round(((h.items.armor ?? 0) * ampBps) / 10000);
    h.stats.magicResist += Math.round(((h.items.magicResist ?? 0) * ampBps) / 10000);
    h.stats.health += Math.round(((h.items.health ?? 0) * ampBps) / 10000);
  },
  canCast(w, h, slot) {
    if (!h.lolRules || slot !== 'R') return true;
    if (h.recasts.R || (h.skills.R.stage === 1 && (h.skills.R.recastUntil ?? 0) > w.tick)) {
      return canRedirectOrnnRam(h);
    }
    return true;
  },
  hit(w, h, u, token) {
    if (!h.lolRules) return;
    if (token.slot === 'W' || token.slot === 'R') {
      applyOrnnBrittle(w, h, u);
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    const mark = u.marks.ornn_brittle;
    if (!mark || mark.expiresTick <= w.tick) return;
    delete u.marks.ornn_brittle;
    procMark(w, h, u, 'ornn_brittle', 1);
    airborne(w, u, 6, h);
    if (u.type === 'hero' || u.type === 'minion') {
      forceMove(w, h, u, toward(u.position, h.position, -100), 6);
    }
    const pct = 0.1 + (0.08 * (h.level - 1)) / 17;
    const rawDmg = Math.round(u.maxHp * pct);
    w.damage(h, u, u.type === 'monster' ? Math.min(250, rawDmg) : rawDmg, 'magic');
  },
  cast(w, h, slot, _target, token, aim) {
    if (!h.lolRules || slot !== 'R' || !token.stage) return;
    const ram = activeOrnnRams.get(h);
    if (!ram || !ram.alive || distance2(h.position, ram.missile.position) > 440 ** 2) return;
    ram.alive = false;
    activeOrnnRams.delete(h);
    closeRecast(h, 'R');
    const ramPos = { ...ram.missile.position };
    ram.missile.distance = ram.missile.range;
    ram.missile.expires = w.tick;
    w.skills.removeMissile(ram.missile);

    const rank = token.rank ?? ram.rank;
    const headbuttEnd = w.nav.landing(h.position, toward(h.position, ramPos, 160), false);
    h.dash = {
      end: headbuttEnd,
      remaining: 4,
      through: false,
      hit: new Set(),
      rank,
      token,
    };

    const redirectAim =
      aim.x === ramPos.x && aim.y === ramPos.y
        ? { x: ramPos.x + ram.castDir.x, y: ramPos.y + ram.castDir.y }
        : aim;
    const r2Token: CastToken = {
      slot: 'R',
      hit: false,
      rank,
      stage: 1,
      caster: h,
      opening: null,
      credit: token.credit ?? token,
      onImpact: (u) => {
        applyOrnnBrittle(w, h, u);
        if (u.hp) airborne(w, u, 20, h);
      },
    };
    const r2Spec = makeOrnnRamSpec(340, 1800, 80);
    w.skills.launch(h, r2Spec, redirectAim, rank, r2Token, 1800, undefined, ramPos);
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules || token.slot !== 'R') return;
    if (token.stage || token.opened) return true;
    if (!h.skills.R.cooldownTicks) {
      const baseCd = activeKit(h).R.cooldownTicksByRank[Math.max(0, rank - 1)]!;
      h.skills.R.cooldownTicks = hastedCooldownTicks(w, h, 'R', baseCd, w.tick);
    }
    const effAim = aimOrHeading(h, origin, aim);
    const castDir = { x: effAim.x - origin.x, y: effAim.y - origin.y };
    const startPos = toward(origin, effAim, 2200);
    const travelRange = Math.max(440, Math.round(Math.sqrt(distance2(startPos, origin))) + 440);
    const r1Token: CastToken = {
      slot: 'R',
      hit: false,
      rank,
      stage: 0,
      caster: h,
      opening: token.opening,
      credit: token,
      onImpact: (u) => {
        applyOrnnBrittle(w, h, u);
        if (u.hp) slow(w, u, (30 + 10 * Math.max(1, rank)) * 100, 40, h);
      },
    };
    token.opening = null;
    const r1Spec = makeOrnnRamSpec(340, travelRange, 53);
    const missile = w.skills.launch(h, r1Spec, origin, rank, r1Token, travelRange, undefined, startPos);
    const state: OrnnRamState = { missile, alive: true, castDir, rank };
    activeOrnnRams.set(h, state);

    const baseP23 = p.id === 'P23' ? p : activeKit(h).R.primitives.find((x): x is Part<'P23'> => x.id === 'P23');
    const recastSpec = makeRecastSpec(baseP23, 65, ZERO_MAGIC_DAMAGE);
    openRecast(w, h, recastSpec, token, null, FAR_OFFMAP_POINT, rank);
    const entry = h.recasts.R;
    if (entry) {
      Object.defineProperty(entry, 'readyAt', {
        configurable: true,
        enumerable: true,
        get: () => (canRedirectOrnnRam(h) ? 0 : Number.MAX_SAFE_INTEGER),
      });
    }
    missile.onRangeEnd = () => {
      state.alive = false;
      if (activeOrnnRams.get(h) === state) activeOrnnRams.delete(h);
      if (entry && h.recasts.R === entry) closeRecast(h, 'R');
    };
    return true;
  },
  death(_w, h) {
    const prev = activeOrnnRams.get(h);
    if (prev) prev.alive = false;
    activeOrnnRams.delete(h);
  },
};

// ---------------------------------------------------------------------------
// 2. Jax
// ---------------------------------------------------------------------------
const jaxDodgeTickBySource = new WeakMap<Hero, Map<number, number>>();
const jaxDodgedMissiles = new WeakSet<Missile>();

function recordJaxDodge(w: RiftWorld, h: Hero, sourceIndex: number): void {
  if ((h.dodgeAttackUntil ?? 0) <= w.tick) return;
  let map = jaxDodgeTickBySource.get(h);
  if (!map) {
    map = new Map();
    jaxDodgeTickBySource.set(h, map);
  }
  if (map.get(sourceIndex) === w.tick) return;
  map.set(sourceIndex, w.tick);
  h.stacks.counter_strike_dodges = Math.min(5, (h.stacks.counter_strike_dodges ?? 0) + 1);
}

function detonateJaxCounterStrike(w: RiftWorld, h: Hero, rank: number, parentToken: CastToken): void {
  const dodges = Math.min(5, h.stacks.counter_strike_dodges ?? 0);
  const factor = 1 + 0.2 * dodges;
  const detonateToken: CastToken = {
    slot: 'E',
    hit: false,
    rank,
    stage: 1,
    caster: h,
    opening: null,
    credit: parentToken.credit ?? parentToken,
  };
  const basePart = activeKit(h).E.primitives[0];
  const baseDamage: DamageSpec =
    basePart && 'damage' in basePart && basePart.damage
      ? { ...basePart.damage, monsterCapByRank: [155, 185, 215, 245, 275] }
      : {
          type: 'magic',
          base: 40,
          perRank: 30,
          baseByRank: [40, 70, 100, 130, 160],
          attackDamageBps: 0,
          abilityPowerBps: 7000,
          targetMaxHealthBpsByRank: [350, 350, 350, 350, 350],
          monsterCapByRank: [155, 185, 215, 245, 275],
        };
  for (const u of w.enemiesIn(h, h.position, 300)) {
    if (w.skills.hit(h, u, baseDamage, rank, detonateToken, factor) && u.hp) {
      hardControl(w, h, u, 'stun', 20);
    }
  }
}

export const jax: ChampionHooks = {
  attack(w, h) {
    if (!h.lolRules) return;
    h.stacks.relentless_assault = Math.min(8, (h.stacks.relentless_assault ?? 0) + 1);
    h.stacks.relentless_until = w.tick + 50;
    refresh(h, w.tick);
  },
  bonusAttackSpeedBps(h) {
    if (!h.lolRules) return 0;
    return (h.stacks.relentless_assault ?? 0) * (350 + Math.round((750 * (h.level - 1)) / 17));
  },
  canCast(w, h, slot) {
    if (!h.lolRules || slot !== 'E') return true;
    if (h.recasts.E && w.tick < h.recasts.E.readyAt) return false;
    return true;
  },
  cast(w, h, slot, _target, token) {
    if (!h.lolRules || slot !== 'E' || token.stage) return;
    h.dodgeAttackUntil = w.tick + 40;
    h.stacks.counter_strike_dodges = 0;
    jaxDodgeTickBySource.get(h)?.clear();
    h.skills.E.activeUntil = w.tick + 40;
    h.skills.E.cooldownTicks = 0;
  },
  incomingMultiplier(w, h, source, hit, type) {
    if (!h.lolRules || (h.dodgeAttackUntil ?? 0) <= w.tick) return 10000;
    if (hit === 'attack' && source && source.type !== 'structure') {
      recordJaxDodge(w, h, source.index);
      return 0;
    }
    return type !== 'true' ? 7500 : 10000;
  },
  beforeDamage(w, h, source) {
    if (!h.lolRules || (h.dodgeAttackUntil ?? 0) <= w.tick || !source || source.side === h.side || source.type === 'structure') {
      return;
    }
    if (source.type === 'hero' && source.attackTarget === h && (source.attackAt === w.tick || source.lastAttack === w.tick)) {
      recordJaxDodge(w, h, source.index);
    }
  },
  primitive({ w, h, p, rank, token }) {
    if (!h.lolRules || token.slot !== 'E') return;
    if (token.stage || token.opened) return true;
    const baseP23 = p.id === 'P23' ? p : activeKit(h).E.primitives.find((x): x is Part<'P23'> => x.id === 'P23');
    const recastSpec = makeRecastSpec(baseP23, 40, ZERO_MAGIC_DAMAGE, {
      minRecastTicks: 20,
      cooldownMode: 'on_finish',
      autoDetonateOnExpire: true,
    });
    openRecast(w, h, recastSpec, token, null, FAR_OFFMAP_POINT, rank);
    const entry = h.recasts.E;
    if (entry) {
      const startCooldown = entry.onClose;
      entry.onClose = () => {
        h.dodgeAttackUntil = 0;
        delete h.skills.E.activeUntil;
        if (h.hp > 0) detonateJaxCounterStrike(w, h, rank, token);
        startCooldown?.();
      };
    }
    return true;
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.relentless_assault ?? 0) > 0 && w.tick >= (h.stacks.relentless_until ?? 0)) {
      h.stacks.relentless_assault = 0;
      refresh(h, w.tick);
    }
    if ((h.dodgeAttackUntil ?? 0) > w.tick) {
      for (const foe of w.teams[opposite(h.side)]) {
        if (
          foe.hp > 0 &&
          foe.attackTarget === h &&
          foe.attackAt === w.tick &&
          foe.blinded <= w.tick &&
          foe.stats.attackRange < RANGED_ATTACK_MIN_RANGE &&
          distance2(foe.position, h.position) <= (foe.stats.attackRange + h.radius + 80) ** 2
        ) {
          recordJaxDodge(w, h, foe.index);
        }
      }
      for (const m of w.skills.missiles) {
        if (
          m.target === h &&
          m.p === null &&
          !jaxDodgedMissiles.has(m) &&
          distance2(m.position, h.position) <= (m.speed + h.radius) ** 2
        ) {
          jaxDodgedMissiles.add(m);
          recordJaxDodge(w, h, m.owner.index);
        }
      }
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    h.stacks.relentless_assault = 0;
    h.stacks.counter_strike_dodges = 0;
    h.dodgeAttackUntil = 0;
    jaxDodgeTickBySource.get(h)?.clear();
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 3. Fiora
// ---------------------------------------------------------------------------
// 0 = N (+y), 1 = E (+x), 2 = S (-y), 3 = W (-x). Alternates {0, 2} <-> {1, 3}.
const FIORA_NORMALS: readonly [number, number][] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

interface FioraTargetState {
  readyAt?: number;
  lastGroup?: 0 | 1;
}
const fioraVitalMap = new WeakMap<Hero, Map<number, FioraTargetState>>();

function getFioraTargetState(h: Hero, targetIndex: number): FioraTargetState {
  let map = fioraVitalMap.get(h);
  if (!map) {
    map = new Map();
    fioraVitalMap.set(h, map);
  }
  let state = map.get(targetIndex);
  if (!state) {
    state = {};
    map.set(targetIndex, state);
  }
  return state;
}

function fioraAttackDirection(h: Hero, u: Hero, token?: CastToken): [number, number] | null {
  let dx = h.position.x - u.position.x;
  let dy = h.position.y - u.position.y;
  let len = Math.hypot(dx, dy);
  if (len < 1 && token?.origin) {
    dx = token.origin.x - u.position.x;
    dy = token.origin.y - u.position.y;
    len = Math.hypot(dx, dy);
  }
  if (len < 1) return null;
  return [dx / len, dy / len];
}

function triggerFioraVitalEffect(w: RiftWorld, h: Hero, u: Hero): void {
  const pct = 0.03 + (0.04 * bonusAd(h)) / 100;
  w.damage(h, u, Math.max(1, Math.round(pct * u.maxHp)), 'true');
  heal(w, h, h, 40 + Math.round((75 * (h.level - 1)) / 17));
  const msBps = 2000 + Math.round((2500 * (h.level - 1)) / 17);
  h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, msBps);
  h.fast = Math.max(h.fast, w.tick + 35);
}

function tryConsumeFioraVital(w: RiftWorld, h: Hero, u: Unit, token?: CastToken): void {
  if (!h.lolRules || u.type !== 'hero' || u.side === h.side || !u.hp) return;
  const dir = fioraAttackDirection(h, u, token);
  const state = getFioraTargetState(h, u.index);

  // Check R Grand Challenge 4-vital ring first.
  const rMark = u.marks.fiora_r_vitals;
  if (rMark && rMark.sourceSeat === h.seatId && rMark.expiresTick > w.tick && (rMark.payload ?? 0) > 0) {
    const mask = rMark.payload ?? 0;
    let bestQ = -1;
    let bestDot = -Infinity;
    for (let q = 0; q < 4; q++) {
      if (!(mask & (1 << q))) continue;
      if (!dir) {
        bestQ = q;
        break;
      }
      const normal = FIORA_NORMALS[q]!;
      const dot = dir[0] * normal[0] + dir[1] * normal[1];
      if (dot >= 0.35 && dot > bestDot) {
        bestDot = dot;
        bestQ = q;
      }
    }
    if (bestQ >= 0) {
      const nextMask = mask & ~(1 << bestQ);
      let left = 0;
      for (let q = 0; q < 4; q++) if (nextMask & (1 << q)) left++;
      procMark(w, h, u, 'fiora_vital', left);
      if (left > 0) {
        rMark.payload = nextMask;
        rMark.stacks = left;
      } else {
        delete u.marks.fiora_r_vitals;
        delete u.marks.grand_challenge;
        state.readyAt = w.tick + 10;
        const rank = Math.max(1, h.skills.R.rank);
        const healPerSec = [80, 105, 130][Math.min(2, rank - 1)]!;
        const center = { ...u.position };
        for (let s = 1; s <= 5; s++) {
          w.later(s * 20, () => {
            for (const ally of w.teams[h.side]) {
              if (ally.hp > 0 && distance2(ally.position, center) <= 600 ** 2) {
                heal(w, h, ally, healPerSec);
              }
            }
          });
        }
      }
      triggerFioraVitalEffect(w, h, u);
      return;
    }
  }

  // Fallback if grand_challenge mark exists directly without fiora_r_vitals.
  const gc = u.marks.grand_challenge;
  const anyQuadrant = !!gc && gc.sourceSeat === h.seatId && gc.expiresTick > w.tick;

  const vital = u.marks.fiora_vital;
  if (!vital || vital.sourceSeat !== h.seatId || vital.expiresTick <= w.tick) {
    if (anyQuadrant) {
      triggerFioraVitalEffect(w, h, u);
      state.readyAt = w.tick + 10;
    }
    return;
  }
  const q = (vital.payload ?? 0) & 3;
  const normal = FIORA_NORMALS[q]!;
  const matched = anyQuadrant || (dir !== null && dir[0] * normal[0] + dir[1] * normal[1] >= 0.35);
  if (!matched) return;

  delete u.marks.fiora_vital;
  procMark(w, h, u, 'fiora_vital', 1);
  state.lastGroup = q % 2 === 0 ? 0 : 1;
  state.readyAt = w.tick + 10;
  triggerFioraVitalEffect(w, h, u);
}

export const fiora: ChampionHooks = {
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    for (const foe of w.teams[opposite(h.side)]) {
      const state = getFioraTargetState(h, foe.index);
      const inRange = foe.hp > 0 && w.fog.seesHero(h.side, foe) && distance2(h.position, foe.position) <= 1150 ** 2;
      if (!inRange) {
        if (foe.marks.fiora_vital?.sourceSeat === h.seatId) delete foe.marks.fiora_vital;
        state.readyAt = undefined;
        continue;
      }
      const activeR = foe.marks.fiora_r_vitals;
      if (activeR && activeR.sourceSeat === h.seatId && activeR.expiresTick > w.tick) continue;
      const activeVital = foe.marks.fiora_vital;
      if (activeVital && activeVital.sourceSeat === h.seatId && activeVital.expiresTick > w.tick) continue;

      if (state.readyAt === undefined) {
        state.readyAt = (w.tick <= 1 ? 0 : w.tick) + 35;
      }
      if (w.tick < state.readyAt) continue;

      const nextGroup: 0 | 1 =
        state.lastGroup === undefined ? (w.rng.int('mist', 2) === 0 ? 0 : 1) : state.lastGroup === 0 ? 1 : 0;
      const quadrant = nextGroup === 0 ? w.rng.int('mist', 2) * 2 : 1 + w.rng.int('mist', 2) * 2;
      state.lastGroup = nextGroup;
      state.readyAt = undefined;
      setMark(w, h, foe, 'fiora_vital', 1, 1, 300, quadrant, (current) => {
        if (current) state.readyAt = w.tick + 35;
      });
    }
  },
  cast(w, h, slot, target) {
    if (!h.lolRules || slot !== 'R' || !target || target.type !== 'hero' || target.side === h.side) return;
    if (target.marks.fiora_vital?.sourceSeat === h.seatId) delete target.marks.fiora_vital;
    setMark(w, h, target, 'fiora_r_vitals', 4, 4, 160, 0b1111, (current) => {
      if (current) getFioraTargetState(h, target.index).readyAt = w.tick + 10;
    });
  },
  primitive({ h, p, token }) {
    if (!h.lolRules) return;
    // Authentic R uses the 4 directional Grand Challenge vitals instead of the placeholder 4-AA true-damage P29.
    if (token.slot === 'R' && p.id === 'P29') return true;
  },
  attackImpact(w, h, u) {
    if (!h.lolRules) return;
    tryConsumeFioraVital(w, h, u);
  },
  hit(w, h, u, token) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && !token.opened) {
      token.opened = true;
      h.skills.Q.cooldownTicks = Math.floor(h.skills.Q.cooldownTicks * 0.5);
    }
    tryConsumeFioraVital(w, h, u, token);
  },
};

// ---------------------------------------------------------------------------
// 4. Sett
// ---------------------------------------------------------------------------
export const sett: ChampionHooks = {
  attackReach(w, h) {
    if (!h.lolRules) return undefined;
    if ((h.stacks.right_punch ?? 0) > 0 && (h.stacks.right_punch_until ?? 0) > w.tick) {
      return h.stats.attackRange + 50;
    }
    return undefined;
  },
  attackImpact(w, h, u) {
    if (!h.lolRules) return;
    if ((h.stacks.right_punch ?? 0) > 0 && (h.stacks.right_punch_until ?? 0) > w.tick) {
      h.stacks.right_punch = 0;
      h.stacks.right_punch_until = 0;
      if (u.hp > 0 && u.type !== 'ward') {
        w.damage(h, u, 5 * h.level + Math.round(0.55 * bonusAd(h)), 'physical');
      }
    } else {
      h.stacks.right_punch = 1;
      h.stacks.right_punch_until = w.tick + 40;
      if (h.nextAttack > w.tick) {
        h.nextAttack = w.tick + Math.max(3, Math.round((h.nextAttack - w.tick) / 4));
      }
      h.attackRemainder = 0;
    }
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    if ((h.stacks.right_punch ?? 0) > 0 && w.tick >= (h.stacks.right_punch_until ?? 0)) {
      h.stacks.right_punch = 0;
      h.stacks.right_punch_until = 0;
    }
    if (h.hp < h.maxHp && w.tick > 0 && w.tick % 10 === 0) {
      const buckets = Math.floor(((h.maxHp - h.hp) * 20) / h.maxHp);
      if (buckets > 0) {
        const perBucketMilli = Math.round(150 + (350 * (h.level - 1)) / 17);
        const totalMilli = (h.stacks.sett_regen_rem ?? 0) + buckets * perBucketMilli;
        const hpGain = Math.floor(totalMilli / 1000);
        h.stacks.sett_regen_rem = totalMilli % 1000;
        if (hpGain > 0) heal(w, h, h, hpGain);
      }
    }
  },
  death(_w, h) {
    h.stacks.right_punch = 0;
    h.stacks.right_punch_until = 0;
    h.stacks.sett_regen_rem = 0;
  },
};

// ---------------------------------------------------------------------------
// 5. Rumble
// ---------------------------------------------------------------------------
const rumbleDangerZoneTokens = new WeakSet<CastToken>();
let rumbleBypassPrimitive = false;

export const rumble: ChampionHooks = {
  managesFury: true,
  cast(w, h, slot, _target, token) {
    if (!h.lolRules || slot === 'R') return;
    const priorHeat = h.stacks.heat ?? 0;
    if (priorHeat >= 50 && priorHeat < 100) {
      rumbleDangerZoneTokens.add(token);
    }
    const nextHeat = Math.min(150, priorHeat + 20);
    h.stacks.heat = nextHeat;
    h.stacks.heat_last_cast = w.tick;
    h.mana = Math.min(h.maxMana || 100, nextHeat);
    if (nextHeat >= 100) {
      h.stacks.overheated = 1;
      h.stacks.overheat_until = w.tick + 105;
      h.silenced = Math.max(h.silenced, w.tick + 105);
      refresh(h, w.tick);
    }
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules || rumbleBypassPrimitive || !rumbleDangerZoneTokens.has(token)) return;
    if (token.slot === 'Q' && p.id === 'P06') {
      const effAim = aimOrHeading(h, origin, aim);
      const dx = effAim.x - origin.x;
      const dy = effAim.y - origin.y;
      const cos = Math.cos((p.angleDeg * Math.PI) / 360);
      for (const u of w.enemiesIn(h, origin, p.range)) {
        const x = u.position.x - origin.x;
        const y = u.position.y - origin.y;
        if (x * dx + y * dy < Math.sqrt((x * x + y * y) * (dx * dx + dy * dy)) * cos) continue;
        w.skills.hit(h, u, p.damage, rank, token, 1.5);
      }
      return true;
    }
    if (token.slot === 'W' && p.id === 'P17') {
      const baseShield = p.numberKey
        ? Math.round(frozenCalculation(h, 'W', p.numberKey, h, rank))
        : p.base + p.perRank * (rank - 1) + Math.floor((h.stats.abilityPower * p.abilityPowerBps) / 10000);
      shield(w, h, h, Math.round(baseShield * 1.5), p.durationTicks, 'W');
      return true;
    }
    if (token.slot === 'W' && p.id === 'P18') {
      rumbleBypassPrimitive = true;
      try {
        w.skills.apply(h, { ...p, moveSpeedBps: Math.round(p.moveSpeedBps * 1.5) }, aim, target, rank, token, origin);
      } finally {
        rumbleBypassPrimitive = false;
      }
      return true;
    }
    if (token.slot === 'E' && p.id === 'P01') {
      const m = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin, target);
      m.power = 1.5;
      return true;
    }
  },
  bonusAttackSpeedBps(h) {
    if (!h.lolRules || !h.stacks.overheated) return 0;
    return 5000 + Math.round((8000 * (h.level - 1)) / 17);
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !h.stacks.overheated || (h.stacks.overheat_until ?? 0) <= w.tick) return;
    if (!u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    const rawDmg = Math.round(5 + 2 * h.level + 0.25 * h.stats.abilityPower + 0.05 * u.maxHp);
    w.damage(h, u, u.type === 'monster' ? Math.min(80, rawDmg) : rawDmg, 'magic');
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if (h.stacks.overheated) {
      if (w.tick >= (h.stacks.overheat_until ?? 0)) {
        h.stacks.overheated = 0;
        h.stacks.overheat_until = 0;
        h.stacks.heat = 0;
        h.mana = 0;
        refresh(h, w.tick);
      }
      return;
    }
    const heat = h.stacks.heat ?? 0;
    if (heat <= 0) return;
    const elapsed = w.tick - (h.stacks.heat_last_cast ?? 0);
    if (elapsed >= 80 && (elapsed - 80) % 10 === 0) {
      const next = Math.max(0, heat - 5);
      h.stacks.heat = next;
      h.mana = Math.min(h.maxMana || 100, next);
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    h.stacks.heat = 0;
    h.stacks.overheated = 0;
    h.stacks.overheat_until = 0;
    h.mana = 0;
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 6. Jayce
// ---------------------------------------------------------------------------
function isJayceHammer(h: Hero): boolean {
  return h.form?.p.formId !== 'mercury_cannon' && h.stats.attackRange < 300;
}

function applyJayceCannonShred(w: RiftWorld, h: Hero, u: Unit): void {
  const pct = 0.1 + (0.15 * (h.level - 1)) / 17;
  setMark(w, h, u, 'jayce_shred', 1, 1, 100, Math.round(pct * 10000));
  if (u.type === 'hero') {
    const armorKey = 'stat_drain_armor_' + h.seatId;
    const mrKey = 'stat_drain_magicResist_' + h.seatId;
    const priorArmor = u.marks[armorKey]?.expiresTick && u.marks[armorKey]!.expiresTick > w.tick ? (u.marks[armorKey]!.payload ?? 0) : 0;
    const priorMr = u.marks[mrKey]?.expiresTick && u.marks[mrKey]!.expiresTick > w.tick ? (u.marks[mrKey]!.payload ?? 0) : 0;
    const armorLoss = Math.round((u.stats.armor + priorArmor) * pct);
    const mrLoss = Math.round((u.stats.magicResist + priorMr) * pct);
    setMark(w, h, u, armorKey, 1, 1, 100, armorLoss, (current) => {
      if (current) refresh(u, w.tick);
    });
    setMark(w, h, u, mrKey, 1, 1, 100, mrLoss, (current) => {
      if (current) refresh(u, w.tick);
    });
    if (!u.armorStacks) u.shredUntil = Math.max(u.shredUntil, w.tick + 100);
    refresh(u, w.tick);
  } else if (u.type === 'monster' || u.type === 'minion') {
    const armorLoss = Math.round(u.armor * pct);
    const mrLoss = u.type === 'monster' ? Math.round(u.magicResist * pct) : 0;
    u.armor = Math.max(0, u.armor - armorLoss);
    if (u.type === 'monster') u.magicResist = Math.max(0, u.magicResist - mrLoss);
    w.later(100, () => {
      if (!u.hp) return;
      u.armor += armorLoss;
      if (u.type === 'monster') u.magicResist += mrLoss;
    });
  }
}

export const jayce: ChampionHooks = {
  cast(w, h, slot) {
    if (!h.lolRules || slot !== 'R') return;
    h.fast = w.tick + 25;
    h.fastBps = 1200;
    h.stacks.jayce_transform_strike = 1;
  },
  stats(h) {
    if (!h.lolRules || !isJayceHammer(h)) return;
    const resist = 5 + Math.round((30 * (h.level - 1)) / 17);
    h.stats.armor += resist;
    h.stats.magicResist += resist;
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !h.stacks.jayce_transform_strike) return;
    if (!u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    h.stacks.jayce_transform_strike = 0;
    if (isJayceHammer(h)) {
      const dmg = 25 + Math.round((140 * (h.level - 1)) / 17 + 0.25 * bonusAd(h));
      w.damage(h, u, dmg, 'magic');
    } else {
      applyJayceCannonShred(w, h, u);
    }
  },
  death(_w, h) {
    h.stacks.jayce_transform_strike = 0;
  },
};

// ---------------------------------------------------------------------------
// 7. Sion
// ---------------------------------------------------------------------------
const sionZombieKiller = new WeakMap<Hero, Hero | null>();

function hasSionWShield(h: Hero): boolean {
  return h.temporaryShields.some((s) => s.source === h.seatId && s.effect === 'W' && s.amount > 0);
}

function cancelSionWIfShieldBroken(h: Hero): boolean {
  if (h.recasts.W && !hasSionWShield(h)) {
    closeRecast(h, 'W');
    return true;
  }
  return false;
}

function consumeSionWShield(h: Hero): void {
  const layers = h.temporaryShields;
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]!;
    if (layer.source === h.seatId && layer.effect === 'W') {
      h.shield = Math.max(0, h.shield - layer.amount);
      layers.splice(i, 1);
    }
  }
  h.shieldUntil = layers.at(-1)?.expires ?? 0;
}

export const sion: ChampionHooks = {
  init(_w, h) {
    if (!h.lolRules) return;
    h.preventDeath = (w, self, source) => {
      if (!self.lolRules || self.stacks.sion_zombie) return false;
      if (self.passives.has('revive') && self.reviveReady <= w.tick) return false;

      sionZombieKiller.set(self, owner(source));
      self.charge = null;
      self.dash = null;
      self.recallAt = 0;
      self.teleportStart = self.teleportAt = 0;
      self.teleportTarget = null;
      self.burns.length = 0;
      self.deferred = 0;
      self.temporaryShields.length = 0;
      self.shield = 0;
      self.shieldUntil = 0;
      for (const slot of ['Q', 'W', 'E', 'R'] as const) {
        if (self.recasts[slot] || self.skills[slot].stage) closeRecast(self, slot);
      }
      self.stunned = self.rooted = self.slow = 0;
      clearControl(self, w.tick, true);

      self.stacks.sion_zombie = 1;
      self.stacks.sion_zombie_start = w.tick;
      self.silenced = Math.max(self.silenced, w.tick + 170);
      self.fast = Math.max(self.fast, w.tick + 35);
      self.fastBps = Math.max(self.fast > w.tick ? self.fastBps : 0, 5000);
      refresh(self, w.tick);
      self.hp = self.maxHp;
      w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'glory_in_death', active: true });
      return true;
    };
  },
  canCast(w, h, slot) {
    if (!h.lolRules) return true;
    if (h.stacks.sion_zombie) return false;
    if (slot === 'W' && h.recasts.W) {
      if (cancelSionWIfShieldBroken(h)) return false;
      if (w.tick < h.recasts.W.readyAt) return false;
    }
    return true;
  },
  cast(_w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'W' && token.stage) {
      consumeSionWShield(h);
    }
  },
  primitive({ w, h, p, target, origin, rank, token }) {
    if (!h.lolRules || token.slot !== 'W' || p.id !== 'P23') return;
    const readyTick = w.tick + 60;
    openRecast(w, h, { ...p, minRecastTicks: 60 }, token, target, origin, rank);
    const entry: Recast | undefined = h.recasts.W;
    if (entry) {
      Object.defineProperty(entry, 'readyAt', {
        configurable: true,
        enumerable: true,
        get: () => (hasSionWShield(h) ? readyTick : Number.MAX_SAFE_INTEGER),
      });
      Object.defineProperty(entry, 'point', {
        configurable: true,
        enumerable: true,
        get: () => h.position,
        set: () => {},
      });
    }
    const wLayer = h.temporaryShields.find((s) => s.source === h.seatId && s.effect === 'W' && s.amount > 0);
    if (wLayer) {
      const priorOnDamage = wLayer.onDamage;
      wLayer.onDamage = (attacker, hitKind) => {
        priorOnDamage?.(attacker, hitKind);
        cancelSionWIfShieldBroken(h);
      };
    } else {
      closeRecast(h, 'W');
    }
    return true;
  },
  takeDamage(_w, h) {
    if (!h.lolRules) return;
    cancelSionWIfShieldBroken(h);
  },
  stats(h) {
    if (!h.lolRules) return;
    if (h.stacks.sion_zombie) {
      h.stats.attacksPerThousandTicks = 88;
    }
  },
  lifeStealBps(h) {
    return h.lolRules && h.stacks.sion_zombie ? 10000 : 0;
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !h.stacks.sion_zombie || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') {
      return;
    }
    const bonus = Math.round(u.maxHp * 0.1);
    const dealt = w.damage(h, u, u.type === 'monster' ? Math.min(75, bonus) : bonus, 'physical');
    if (dealt > 0 && h.hp > 0) heal(w, h, h, dealt);
  },
  kill(w, h, u) {
    if (!h.lolRules || !h.skills.W.rank) return;
    const large =
      u.type === 'hero' ||
      (u.type === 'minion' && u.kind === 'siege') ||
      (u.type === 'monster' && (!u.homeSide || u.maxHp >= 1000));
    h.bonusPermHp += large ? 15 : 4;
    refresh(h, w.tick);
  },
  tick(w, h) {
    if (!h.lolRules) return;
    cancelSionWIfShieldBroken(h);
    if (!h.stacks.sion_zombie || !h.hp) return;
    h.silenced = Math.max(h.silenced, w.tick + 10);
    const elapsed = w.tick - (h.stacks.sion_zombie_start ?? w.tick);
    if (elapsed > 0 && elapsed % 5 === 0) {
      const step = elapsed / 5;
      const drain = Math.max(1, Math.ceil((h.maxHp * step) / 136));
      if (elapsed >= 160 || drain >= h.hp) {
        const killer = sionZombieKiller.get(h) ?? null;
        sionZombieKiller.delete(h);
        w.damage(killer, h, h.hp + h.shield + 1, 'true', 'execute', false, undefined, killer ?? undefined);
      } else {
        h.hp -= drain;
      }
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    if (h.stacks.sion_zombie) {
      h.stacks.sion_zombie = 0;
      delete h.stacks.sion_zombie_start;
      sionZombieKiller.delete(h);
      w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'glory_in_death', active: false });
      refresh(h, w.tick);
    }
  },
  fountainArrival(w, h) {
    if (!h.lolRules) return;
    if (h.stacks.sion_zombie) {
      h.stacks.sion_zombie = 0;
      delete h.stacks.sion_zombie_start;
      sionZombieKiller.delete(h);
      refresh(h, w.tick);
    }
  },
};

// ---------------------------------------------------------------------------
// 8. Dr. Mundo
// ---------------------------------------------------------------------------
const mundoCanisters = new WeakSet<Deployable>();

function spawnMundoCanister(w: RiftWorld, h: Hero): void {
  let baseAngle = (h.heading * Math.PI) / 180;
  let nearestDist2 = Infinity;
  for (const foe of w.teams[opposite(h.side)]) {
    if (!foe.hp) continue;
    const d2 = distance2(h.position, foe.position);
    if (d2 < nearestDist2) {
      nearestDist2 = d2;
      baseAngle = Math.atan2(foe.position.x - h.position.x, -(foe.position.y - h.position.y));
    }
  }
  const jitterIdx = w.rng.int('mist', 3) - 1; // -1, 0, +1
  const offsets = [jitterIdx * 0.45, 0, 0.78, -0.78, 1.57, -1.57, 2.35, -2.35, Math.PI];
  let chosen = w.nav.landing(h.position, headingAim(h, h.position, 220), false);
  for (const off of offsets) {
    const theta = baseAngle + off;
    const candidate = {
      x: h.position.x + Math.round(220 * Math.sin(theta)),
      y: h.position.y - Math.round(220 * Math.cos(theta)),
    };
    const landed = w.nav.landing(h.position, candidate, false);
    if (distance2(h.position, landed) >= 150 ** 2 && w.nav.isWalkable(landed)) {
      chosen = landed;
      break;
    }
  }
  const orb = w.deploy(h, 'orb', chosen, 1, 120, 'spell_shard', 120);
  mundoCanisters.add(orb);
}

function resolveMundoCanister(w: RiftWorld, h: Hero, d: Deployable): void {
  if (!d.hp || d.owner !== h || !mundoCanisters.has(d)) return;
  if (w.tick >= d.expires) {
    d.hp = 0;
    return;
  }
  if (h.hp > 0 && distance2(h.position, d.position) <= 120 ** 2) {
    d.hp = 0;
    heal(w, h, h, Math.round(h.maxHp * 0.04));
    h.hookReady = Math.max(0, h.hookReady - 300);
    return;
  }
  for (const foe of w.teams[opposite(h.side)]) {
    if (foe.hp > 0 && distance2(foe.position, d.position) <= 110 ** 2) {
      d.hp = 0;
      return;
    }
  }
}

export const drMundo: ChampionHooks = {
  controlImmune(w, h) {
    if (!h.lolRules) return false;
    if ((h.stacks.mundo_cc_block_tick ?? -1) === w.tick) return true;
    if (w.tick < h.hookReady) return false;

    h.stacks.mundo_cc_block_tick = w.tick;
    const hpLoss = Math.floor(h.hp * 0.04);
    if (hpLoss > 0 && h.hp > 1) h.hp = Math.max(1, h.hp - hpLoss);
    const cd = 600 - 20 * Math.min(15, h.level - 1);
    h.hookReady = w.tick + cd;
    spawnMundoCanister(w, h);
    return true;
  },
  companion(w, d) {
    if (!d.owner.lolRules || d.variant !== 'spell_shard' || !mundoCanisters.has(d)) return;
    resolveMundoCanister(w, d.owner, d);
    return true;
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    for (const d of w.deployables) {
      if (d.hp > 0 && d.owner === h && d.variant === 'spell_shard' && mundoCanisters.has(d)) {
        resolveMundoCanister(w, h, d);
      }
    }
    if (h.hp < h.maxHp && w.tick > 0 && w.tick % 10 === 0) {
      const per5sBps = 40 + Math.round((190 * (h.level - 1)) / 17);
      const acc = (h.stacks.mundo_regen_rem ?? 0) + h.maxHp * per5sBps;
      const gain = Math.floor(acc / 100000);
      h.stacks.mundo_regen_rem = acc % 100000;
      if (gain > 0) heal(w, h, h, gain);
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    h.stacks.mundo_regen_rem = 0;
    for (const d of w.deployables) {
      if (d.owner === h && mundoCanisters.has(d)) d.hp = 0;
    }
  },
};

// ---------------------------------------------------------------------------
// 9. Pantheon
// ---------------------------------------------------------------------------
const pantheonEmpoweredCasts = new WeakSet<CastToken>();

export const pantheon: ChampionHooks = {
  init(_w, h) {
    if (!h.lolRules) return;
    h.stacks.mortal_will = 5;
  },
  fountainArrival(_w, h) {
    if (!h.lolRules) return;
    h.stacks.mortal_will = 5;
  },
  cast(w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'R') {
      h.stacks.mortal_will = 5;
      return;
    }
    if ((h.stacks.mortal_will ?? 0) >= 5) {
      h.stacks.mortal_will = 0;
      token.stage = 5;
      pantheonEmpoweredCasts.add(token);
      if (slot === 'W') {
        h.stacks.pantheon_w_flurry_until = w.tick + 80;
        h.nextAttack = 0;
        h.attackRemainder = 0;
      } else if (slot === 'E') {
        h.fast = Math.max(h.fast, w.tick + 50);
        h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, 6000);
        h.stacks.pantheon_e_resists_until = w.tick + 50;
        refresh(h, w.tick);
        w.later(50, () => refresh(h, w.tick));
      }
    } else {
      h.stacks.mortal_will = Math.min(5, (h.stacks.mortal_will ?? 0) + 1);
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && (token.stage === 5 || pantheonEmpoweredCasts.has(token))) {
      if (u.hp > 0) {
        const bonusDmg = 20 + Math.round((220 * (h.level - 1)) / 17 + 1.15 * bonusAd(h));
        w.damage(h, u, bonusDmg, 'physical', 'spell', false, token);
      }
      if (u.hp > 0) slow(w, u, 3000, 50, h);
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules) return;
    if ((h.stacks.pantheon_w_flurry_until ?? 0) > w.tick) {
      h.stacks.pantheon_w_flurry_until = 0;
      h.stacks.mortal_will = Math.min(5, (h.stacks.mortal_will ?? 0) + 3);
      if (u.hp > 0 && u.type !== 'ward') {
        // Base AA already dealt 100% total AD (strike 1); the two extra flurry strikes bring total AD scaling to 135%..165%.
        const extraPct = 0.35 + (0.3 * (h.level - 1)) / 17;
        const extraTotal = Math.max(1, Math.round(h.stats.attackDamage * extraPct));
        const strike2 = Math.floor(extraTotal / 2);
        const strike3 = extraTotal - strike2;
        for (const extra of [strike2, strike3]) {
          if (!u.hp) break;
          const dealt = extra > 0 ? w.damage(h, u, extra, 'physical', 'attack') : 0;
          applySpellOnHit(w, h, u, dealt, 10000);
        }
      }
      return;
    }
    h.stacks.mortal_will = Math.min(5, (h.stacks.mortal_will ?? 0) + 1);
  },
  stats(h, tick) {
    if (!h.lolRules) return;
    if ((h.stacks.pantheon_e_resists_until ?? 0) > tick) {
      const resist = 5 + Math.round((25 * (h.level - 1)) / 17);
      h.stats.armor += resist;
      h.stats.magicResist += resist;
    }
  },
  death(_w, h) {
    h.stacks.pantheon_w_flurry_until = 0;
    h.stacks.pantheon_e_resists_until = 0;
  },
};

// ---------------------------------------------------------------------------
// 10. Rell
// ---------------------------------------------------------------------------
interface RellStolenEntry {
  armor: number;
  mr: number;
  expires: number;
}
const rellStolenByVictim = new WeakMap<Hero, Map<Unit, RellStolenEntry>>();
const rellNonHeroDrained = new WeakMap<Monster | Minion, Map<string, { armor: number; mr: number }>>();

function applyRellShatter(w: RiftWorld, h: Hero, u: Unit): void {
  if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
  const prior = u.marks.rell_shatter;
  const count = prior?.sourceSeat === h.seatId && prior.expiresTick > w.tick ? prior.stacks : 0;
  const stacks = Math.min(5, count + 1);

  let stolenMap = rellStolenByVictim.get(h);
  if (!stolenMap) {
    stolenMap = new Map();
    rellStolenByVictim.set(h, stolenMap);
  }

  let stolenArmor = 2 * stacks;
  let stolenMr = 2 * stacks;

  if (u.type === 'hero') {
    const armorKey = 'stat_drain_armor_' + h.seatId;
    const mrKey = 'stat_drain_magicResist_' + h.seatId;
    const priorArmor = u.marks[armorKey]?.expiresTick && u.marks[armorKey]!.expiresTick > w.tick ? (u.marks[armorKey]!.payload ?? 0) : 0;
    const priorMr = u.marks[mrKey]?.expiresTick && u.marks[mrKey]!.expiresTick > w.tick ? (u.marks[mrKey]!.payload ?? 0) : 0;
    const baseArmor = Math.max(0, u.stats.armor + priorArmor);
    const baseMr = Math.max(0, u.stats.magicResist + priorMr);
    stolenArmor = Math.max(2 * stacks, Math.round(baseArmor * 0.03 * stacks));
    stolenMr = Math.max(2 * stacks, Math.round(baseMr * 0.03 * stacks));
    setMark(w, h, u, armorKey, 1, 1, 100, stolenArmor, (current) => {
      if (current) refresh(u, w.tick);
    });
    setMark(w, h, u, mrKey, 1, 1, 100, stolenMr, (current) => {
      if (current) refresh(u, w.tick);
    });
    refresh(u, w.tick);
  } else if (u.type === 'monster' || u.type === 'minion') {
    let drainedBySeat = rellNonHeroDrained.get(u);
    if (!drainedBySeat) {
      drainedBySeat = new Map();
      rellNonHeroDrained.set(u, drainedBySeat);
    }
    const prev = drainedBySeat.get(h.seatId) ?? { armor: 0, mr: 0 };
    const origArmor = u.armor + prev.armor;
    const origMr = u.type === 'monster' ? u.magicResist + prev.mr : 0;
    stolenArmor = Math.max(2 * stacks, Math.round(origArmor * 0.03 * stacks));
    stolenMr = Math.max(2 * stacks, Math.round(origMr * 0.03 * stacks));
    const appliedArmor = Math.min(origArmor, stolenArmor);
    const appliedMr = u.type === 'monster' ? Math.min(origMr, stolenMr) : 0;
    u.armor = origArmor - appliedArmor;
    if (u.type === 'monster') u.magicResist = origMr - appliedMr;
    drainedBySeat.set(h.seatId, { armor: appliedArmor, mr: appliedMr });
  }

  const expires = w.tick + 100;
  stolenMap.set(u, { armor: stolenArmor, mr: stolenMr, expires });
  setMark(w, h, u, 'rell_shatter', stacks, 5, 100, (stolenArmor << 16) | (stolenMr & 0xffff), (current) => {
    if (!current) return;
    rellStolenByVictim.get(h)?.delete(u);
    if (u.type === 'monster' || u.type === 'minion') {
      const prev = rellNonHeroDrained.get(u)?.get(h.seatId);
      if (prev) {
        u.armor += prev.armor;
        if (u.type === 'monster') u.magicResist += prev.mr;
        rellNonHeroDrained.get(u)?.delete(h.seatId);
      }
    }
    if (u.type === 'hero') refresh(u, w.tick);
    refresh(h, w.tick);
  });
  refresh(h, w.tick);
}

export const rell: ChampionHooks = {
  attackImpact(w, h, u) {
    applyRellShatter(w, h, u);
  },
  hit(w, h, u) {
    applyRellShatter(w, h, u);
  },
  stats(h, tick) {
    if (!h.lolRules) return;
    const stolenMap = rellStolenByVictim.get(h);
    if (!stolenMap) return;
    let totalArmor = 0;
    let totalMr = 0;
    for (const [victim, entry] of stolenMap) {
      if (entry.expires <= tick) {
        stolenMap.delete(victim);
        continue;
      }
      totalArmor += entry.armor;
      totalMr += entry.mr;
    }
    h.stats.armor += totalArmor;
    h.stats.magicResist += totalMr;
  },
  death(w, h) {
    if (!h.lolRules) return;
    rellStolenByVictim.get(h)?.clear();
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 11. Skarner
// ---------------------------------------------------------------------------
const skarnerQuakingVictims = new WeakMap<Hero, Set<Unit>>();

function applySkarnerQuaking(w: RiftWorld, h: Hero, u: Unit): void {
  if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
  const prior = u.marks.skarner_quaking;
  const count = prior?.sourceSeat === h.seatId && prior.expiresTick > w.tick ? prior.stacks : 0;
  const stacks = Math.min(3, count + 1);
  setMark(w, h, u, 'skarner_quaking', stacks, 3, 80);
  let set = skarnerQuakingVictims.get(h);
  if (!set) {
    set = new Set();
    skarnerQuakingVictims.set(h, set);
  }
  set.add(u);
}

export const skarner: ChampionHooks = {
  attackImpact(w, h, u) {
    applySkarnerQuaking(w, h, u);
  },
  hit(w, h, u) {
    applySkarnerQuaking(w, h, u);
  },
  tick(w, h) {
    if (!h.lolRules) return;
    const set = skarnerQuakingVictims.get(h);
    if (!set || !set.size) return;
    const shouldPulse = w.tick > 0 && w.tick % 10 === 0;
    const pct4s = 0.05 + (0.06 * (h.level - 1)) / 17;
    const monsterCap4s = 100 + Math.round((200 * (h.level - 1)) / 17);
    const victims = [...set].sort((a, b) => a.index - b.index);
    for (const u of victims) {
      const mark = u.marks.skarner_quaking;
      if (!u.hp || !mark || mark.sourceSeat !== h.seatId || mark.expiresTick <= w.tick) {
        set.delete(u);
        continue;
      }
      if (shouldPulse && mark.stacks >= 3) {
        const total4s = pct4s * u.maxHp;
        const capped4s = u.type === 'monster' ? Math.min(monsterCap4s, total4s) : total4s;
        w.damage(h, u, Math.max(1, Math.round(capped4s / 8)), 'magic');
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 12. Camille
// ---------------------------------------------------------------------------
interface CamillePendingHook {
  rank: number;
  fireAt: number;
}
const camillePendingHooks = new WeakMap<Hero, CamillePendingHook>();

function raycastCamilleTerrain(w: RiftWorld, origin: Vec2, aim: Vec2): { wallPos: Vec2; dist: number } | null {
  const originOpen = w.nav.isWalkable(origin);
  let sawWalkable = originOpen;
  for (let dist = 25; dist <= 800; dist += 25) {
    const probe = toward(origin, aim, dist);
    const open = w.nav.isWalkable(probe);
    if (open) {
      sawWalkable = true;
    } else if (sawWalkable) {
      return { wallPos: probe, dist };
    }
  }
  return null;
}

export const camille: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!h.lolRules || u.type !== 'hero' || u.side === h.side || w.tick < h.passiveAt) return;
    const amount = Math.round(frozenCalculation(h, 'P', 'ShieldAmount'));
    const cdTicks = Math.round(20 * frozenCalculation(h, 'P', 'PassiveCooldown'));
    h.passiveAt = w.tick + cdTicks;
    shield(w, h, h, amount, 40, 'adaptive_defenses');
  },
  bonusAttackSpeedBps(h) {
    if (!h.lolRules) return 0;
    return h.stacks.camille_e_as_bps ?? 0;
  },
  cast(w, h, slot, _target, token, aim) {
    if (!h.lolRules || slot !== 'E') return;
    if (!token.stage) {
      const effAim = aimOrHeading(h, h.position, aim);
      if (raycastCamilleTerrain(w, h.position, effAim)) {
        h.skills.E.cooldownTicks = 0;
        const delay = activeKit(h).E.primitives[0]?.castDelayTicks ?? 0;
        camillePendingHooks.set(h, { rank: token.rank ?? h.skills.E.rank, fireAt: w.tick + delay });
      }
      return;
    }

    // Stage 1: Wall Dive (E2)
    camillePendingHooks.delete(h);
    const effAim = aimOrHeading(h, h.position, aim);
    const dx = effAim.x - h.position.x;
    const dy = effAim.y - h.position.y;
    const aimLen = Math.hypot(dx, dy) || 1;
    let towardChampion = false;
    for (const foe of w.teams[opposite(h.side)]) {
      if (!foe.hp || !w.fog.seesHero(h.side, foe)) continue;
      const fx = foe.position.x - h.position.x;
      const fy = foe.position.y - h.position.y;
      const fDist2 = fx * fx + fy * fy;
      if (fDist2 > (800 + 175) ** 2) continue;
      if (!fDist2) {
        towardChampion = true;
        break;
      }
      const dot = fx * dx + fy * dy;
      if (dot > 0 && dot >= 0.6 * Math.sqrt(fDist2) * aimLen) {
        towardChampion = true;
        break;
      }
    }
    const maxRange = towardChampion ? 800 : 400;
    const rawDist = Math.sqrt(distance2(h.position, aim));
    const leapDist = Math.min(maxRange, rawDist > 0 ? rawDist : maxRange);
    const dest = w.nav.landing(h.position, toward(h.position, effAim, leapDist), true);
    const dashTicks = Math.max(3, Math.ceil(leapDist / 105));
    const rank = token.rank ?? h.skills.E.rank;
    const e2Damage: DamageSpec = {
      type: 'physical',
      base: 80 + 30 * Math.max(0, rank - 1),
      perRank: 0,
      attackDamageBps: 0,
      abilityPowerBps: 0,
      bonusAttackDamageBps: 9000,
    };

    h.dash = {
      end: dest,
      remaining: dashTicks,
      through: true,
      collideHeroes: true,
      hit: new Set(),
      rank,
      token,
      landing: () => {
        let hitChamp = false;
        for (const u of w.enemiesIn(h, h.position, 175)) {
          if (!w.skills.hit(h, u, e2Damage, rank, token)) continue;
          if (u.type === 'hero') hitChamp = true;
          if (u.hp) hardControl(w, h, u, 'stun', 15);
        }
        if (hitChamp) {
          h.stacks.camille_e_as_bps = 4000 + 1000 * Math.max(0, rank - 1);
          h.stacks.camille_e_as_until = w.tick + 100;
          refresh(h, w.tick);
        }
      },
    };
  },
  primitive({ w, h, aim, origin, rank, token }) {
    if (!h.lolRules || token.slot !== 'E') return;
    if (token.stage || h.recasts.E) return true;
    camillePendingHooks.delete(h);

    const effAim = aimOrHeading(h, origin, aim);
    const hit = raycastCamilleTerrain(w, origin, effAim);
    const cableRange = hit ? hit.dist : 800;
    const cableSpec: Part<'P02'> = {
      range: cableRange,
      radius: 0,
      width: 60,
      angleDeg: 0,
      projectileSpeed: 90,
      castDelayTicks: 0,
      blockedByMinions: false,
      canPierceTerrain: true,
      id: 'P02',
      kind: 'LINEAR_PIERCING_SHOT',
      damageFalloffBps: 0,
      heroesOnly: false,
      damage: ZERO_PHYSICAL_DAMAGE,
    };
    const cable = w.skills.launch(h, cableSpec, effAim, rank, token, cableRange, undefined, origin);
    cable.onContact = () => 'pierce';

    if (!hit) {
      if (!h.skills.E.cooldownTicks) {
        const baseCd = activeKit(h).E.cooldownTicksByRank[Math.max(0, rank - 1)]!;
        h.skills.E.cooldownTicks = hastedCooldownTicks(w, h, 'E', baseCd, w.tick);
      }
      return true;
    }

    const clingPos = w.nav.landing(origin, hit.wallPos, false);
    h.skills.E.cooldownTicks = 0;
    const recastSpec = makeRecastSpec(undefined, 26, ZERO_PHYSICAL_DAMAGE, {
      cooldownMode: 'on_finish',
    });
    openRecast(w, h, recastSpec, token, null, FAR_OFFMAP_POINT, rank);

    h.dash = {
      end: clingPos,
      remaining: 6,
      through: false,
      hit: new Set(),
      rank,
      token,
      landing: () => {
        if (h.recasts.E?.token === token) {
          h.skills.E.cooldownTicks = 0;
        }
      },
    };
    return true;
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.camille_e_as_bps ?? 0) > 0 && w.tick >= (h.stacks.camille_e_as_until ?? 0)) {
      h.stacks.camille_e_as_bps = 0;
      refresh(h, w.tick);
    }
    const pending = camillePendingHooks.get(h);
    if (pending && w.tick > pending.fireAt && !h.recasts.E && !h.skills.E.cooldownTicks) {
      camillePendingHooks.delete(h);
      const baseCd = activeKit(h).E.cooldownTicksByRank[Math.max(0, pending.rank - 1)]!;
      h.skills.E.cooldownTicks = hastedCooldownTicks(w, h, 'E', baseCd, w.tick);
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    camillePendingHooks.delete(h);
    h.stacks.camille_e_as_bps = 0;
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 13. Riven
// ---------------------------------------------------------------------------
function makeWindSlashSpec(): Part<'P02'> {
  return {
    range: 1100,
    radius: 0,
    width: 140,
    angleDeg: 0,
    projectileSpeed: 110,
    castDelayTicks: 0,
    blockedByMinions: false,
    canPierceTerrain: true,
    id: 'P02',
    kind: 'LINEAR_PIERCING_SHOT',
    damageFalloffBps: 0,
    heroesOnly: false,
    damage: {
      type: 'physical',
      base: 1,
      perRank: 0,
      attackDamageBps: 0,
      abilityPowerBps: 0,
    },
  };
}

export const riven: ChampionHooks = {
  canCast(w, h, slot) {
    if (!h.lolRules || slot !== 'R') return true;
    if (h.recasts.R && w.tick < h.recasts.R.readyAt) return false;
    return true;
  },
  stats(h) {
    if (!h.lolRules) return;
    if (h.form?.p.formId === 'blade_of_the_exile') {
      if (!h.form.p.attackDamageBonusBps) {
        h.stats.attackDamage += Math.round(h.stats.attackDamage * 0.2);
      }
      if (!h.form.p.attackRange) {
        h.stats.attackRange += 75;
      }
    }
  },
  cast(w, h, slot, _target, token, aim) {
    if (!h.lolRules) return;
    h.stacks.runic_blade = Math.min(3, (h.stacks.runic_blade ?? 0) + 1);
    h.stacks.runic_blade_until = w.tick + 120;

    if (slot !== 'R' || !token.stage) return;
    const effAim = aimOrHeading(h, h.position, aim);
    const dx = effAim.x - h.position.x;
    const dy = effAim.y - h.position.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const rank = token.rank ?? Math.max(1, h.skills.R.rank);
    const sharedSeen = new Set<number>();
    const waveSpec = makeWindSlashSpec();

    for (const deg of [-15, 0, 15] as const) {
      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rx = ux * cos - uy * sin;
      const ry = ux * sin + uy * cos;
      const fanAim = {
        x: h.position.x + Math.round(rx * 1100),
        y: h.position.y + Math.round(ry * 1100),
      };
      const m = w.skills.launch(h, waveSpec, fanAim, rank, token, 1100, undefined, h.position);
      m.seen = sharedSeen;
      m.impactPower = (u) => {
        const minDmg = 100 + 50 * Math.max(0, rank - 1) + 0.6 * bonusAd(h);
        const missingRatio = Math.min(0.75, Math.max(0, u.maxHp - u.hp) / Math.max(1, u.maxHp));
        return minDmg * (1 + (2 * missingRatio) / 0.75);
      };
    }
  },
  attackImpact(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.runic_blade ?? 0) > 0 && (h.stacks.runic_blade_until ?? 0) > w.tick) {
      const left = h.stacks.runic_blade! - 1;
      h.stacks.runic_blade = left;
      const remTicks = (h.stacks.runic_blade_until ?? w.tick) - w.tick;
      if (left > 0 && remTicks > 0 && !h.empower) {
        const passiveEffect = activeKit(h).passive.effect;
        if (passiveEffect.kind === 'primitive' && passiveEffect.primitive.id === 'P29') {
          h.empower = {
            p: passiveEffect.primitive,
            left: 1,
            until: w.tick + remTicks,
            rank: 1,
            token: { slot: null as SkillSlot | null, hit: false, opening: null, caster: h },
          };
        }
      }
    }
  },
  primitive({ w, h, p, rank, token }) {
    if (!h.lolRules || token.slot !== 'R' || p.id !== 'P23') return;
    if (!h.skills.R.cooldownTicks) {
      const baseCd = activeKit(h).R.cooldownTicksByRank[Math.max(0, rank - 1)]!;
      h.skills.R.cooldownTicks = hastedCooldownTicks(w, h, 'R', baseCd, w.tick);
    }
    const recastSpec = makeRecastSpec(p, 300, ZERO_PHYSICAL_DAMAGE, {
      minRecastTicks: 10,
    });
    openRecast(w, h, recastSpec, token, null, FAR_OFFMAP_POINT, rank);
    return true;
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.runic_blade ?? 0) > 0 && w.tick >= (h.stacks.runic_blade_until ?? 0)) {
      h.stacks.runic_blade = 0;
    }
  },
  death(_w, h) {
    h.stacks.runic_blade = 0;
    h.stacks.runic_blade_until = 0;
  },
};

export const m23TopFighterHooks: Readonly<Record<string, ChampionHooks>> = Object.freeze({
  ornn,
  jax,
  fiora,
  sett,
  rumble,
  jayce,
  sion,
  dr_mundo: drMundo,
  pantheon,
  rell,
  skarner,
  camille,
  riven,
});
