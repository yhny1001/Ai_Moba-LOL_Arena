import {
  MAP_SIZE,
  SEAT_IDS,
  freezeData,
  LOL_S16_CONSTANTS,
  RIFT_MAP_SPEC,
  SKILL_SLOTS,
  pointInPolygon,
  projectPointToPolyline,
  resolveItemSpec,
  segmentIntersectsObstacles,
  sideOf,
} from '@arena/protocol';
import { createShopHelper } from '@arena/rift-sim';
import type { CombatMathHelper, LolChampionSpec, PlayerObservation, TacticsHelper, VisibleEnemyState, SkillPrimitiveSpecV2, SkillSlot, TickContext, Vec2 } from '@arena/protocol';

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const walkable = (p: Vec2) =>
  pointInPolygon(p, RIFT_MAP_SPEC.lowland.polygon) &&
  !RIFT_MAP_SPEC.obstacles.some((o) => pointInPolygon(p, o.polygon));
const clear = (a: Vec2, b: Vec2) => !segmentIntersectsObstacles(a, b);

// Visibility graph vertices sit just outside each rock. Static edges are shared by all seats.
const corners = RIFT_MAP_SPEC.obstacles.flatMap(({ polygon }) => {
  const center = polygon.reduce((p, q) => ({ x: p.x + q.x / polygon.length, y: p.y + q.y / polygon.length }), {
    x: 0,
    y: 0,
  });
  return polygon
    .map((p) => ({ x: p.x + Math.sign(p.x - center.x) * 5, y: p.y + Math.sign(p.y - center.y) * 5 }))
    .filter(walkable);
});
const edges = corners.map((a) => corners.flatMap((b, i) => (a !== b && clear(a, b) ? [i] : [])));
function findPath(from: Vec2, to: Vec2): readonly Vec2[] {
  if (!walkable(from) || !walkable(to)) return [];
  if (clear(from, to)) return [to];
  const points = [...corners, from, to],
    start = corners.length,
    goal = start + 1;
  const costs = points.map(() => Infinity),
    parent = points.map(() => -1),
    visited = new Set<number>();
  costs[start] = 0;
  while (true) {
    let best = Infinity,
      current = -1;
    for (let i = 0; i < points.length; i++) {
      const score = costs[i]! + distance(points[i]!, to);
      if (!visited.has(i) && score < best) {
        best = score;
        current = i;
      }
    }
    if (current < 0) return [];
    if (current === goal) {
      const path: Vec2[] = [];
      for (let i = goal; i !== start; i = parent[i]!) path.push(points[i]!);
      return path.reverse();
    }
    visited.add(current);
    const next = current === start ? corners.flatMap((p, i) => (clear(from, p) ? [i] : [])) : [...edges[current]!];
    if (clear(points[current]!, to)) next.push(goal);
    for (const i of next) {
      const cost = costs[current]! + distance(points[current]!, points[i]!);
      if (cost < costs[i]!) {
        costs[i] = cost;
        parent[i] = current;
      }
    }
  }
}

function intercept(origin: Vec2, target: Vec2, velocity: Vec2, speed: number): Vec2 | null {
  if (speed <= 0) return null;
  const dx = target.x - origin.x,
    dy = target.y - origin.y;
  const a = velocity.x ** 2 + velocity.y ** 2 - speed ** 2;
  const b = 2 * (dx * velocity.x + dy * velocity.y),
    c = dx * dx + dy * dy;
  if (!c) return target;
  const d = b * b - 4 * a * c;
  const roots = a === 0 ? [-c / b] : [(-b - Math.sqrt(d)) / (2 * a), (-b + Math.sqrt(d)) / (2 * a)];
  const t = Math.min(...roots.filter((v) => Number.isFinite(v) && v >= 0));
  if (!Number.isFinite(t)) return null;
  const coordinate = (n: number) => Math.max(0, Math.min(MAP_SIZE, Math.round(n)));
  return { x: coordinate(target.x + velocity.x * t), y: coordinate(target.y + velocity.y * t) };
}

export function canExecuteInView(obs: PlayerObservation, math: Pick<CombatMathHelper, 'canExecute' | 'estimateDamage'>,
  slot: SkillSlot, targetId: string): boolean {
  if (!SKILL_SLOTS.includes(slot) || !obs.self.skills[slot].rank) return false;
  const execute = obs.myHeroSpec[slot].primitives.find(p => p.id === 'P15');
  if (!execute) return false;
  const { sense } = obs;
  const side = sideOf(obs.self.seatId);
  const enemy = sense.visibleEnemies.find(e => e.id === targetId) ??
    sense.minions.find(m => m.id === targetId && m.side !== side) ??
    sense.structures.find(s => s.id === targetId && s.side !== side) ??
    sense.monsters.find(m => m.id === targetId);
  if (!enemy) {
    // Visible deployables do not expose HP. Only the engine can evaluate them.
    const visible = sense.companions?.some(c => c.id === targetId && c.side !== side) ||
      sense.wards.some(w => w.id === targetId && w.side !== side);
    return !!visible && math.canExecute?.(slot, targetId) === true;
  }
  if (!enemy.hp || !enemy.maxHp || enemy.hp * 10000 > enemy.maxHp * execute.healthThresholdBps) return false;
  if (obs.self.lolRules && sense.structures.some(s => s.id === targetId)) return false;
  if (math.canExecute) return math.canExecute(slot, targetId) === true;
  if (obs.self.lolRules && obs.self.championId === 'darius' && !('seatId' in enemy)) return false;
  const shield = 'shield' in enemy && obs.self.championId !== 'pyke' ? enemy.shield : 0;
  return math.estimateDamage(slot, targetId) >= enemy.hp + shield;
}

export function createSdkHelpers(obs: PlayerObservation & { math?: CombatMathHelper }, catalog?: readonly LolChampionSpec[]): Pick<TickContext, 'nav' | 'math' | 'shop'> & { tactics: TacticsHelper } {
  const { self, sense } = obs;
  const items = self.inventory.flatMap(slot => slot ? [resolveItemSpec(slot.itemId, self.lolRules)] : []);
  const bonus = (stat: 'health' | 'mana' | 'attackDamage' | 'armor' | 'magicResist' | 'armorPen' | 'critChanceBps') =>
    items.reduce((total, item) => total + (item.stats[stat] ?? 0), 0);
  function estimate(slot: SkillSlot | 'AA', targetId: string, executeOnly = false): number {
    const enemy = sense.visibleEnemies.find(e => e.id === targetId);
    const target = enemy ?? sense.minions.find(m => m.id === targetId) ?? sense.monsters.find(m => m.id === targetId) ??
      sense.structures.find(s => s.id === targetId);
    if (!target?.hp || !target.maxHp) {
      if (self.lolRules && slot === 'AA' && !self.blindedTicks &&
          sense.wards.some(w => w.id === targetId && w.side !== sideOf(self.seatId)))
        return items.some(i => i.uniquePassives.includes('blackout')) ? 3 : 1;
      return 0;
    }
    if (slot === 'AA') {
      const minionFocus = self.lolRules && sense.minions.some(m => m.id === targetId) &&
        items.some(i => i.uniquePassives.includes('focus_minion')) ? 5 : 0;
      return Math.floor((self.stats.attackDamage + minionFocus) * (enemy ? 100 / 125 : 1));
    }
    if (self.lolRules && sense.structures.some(s => s.id === targetId)) return 0;
    const state = self.skills[slot];
    if (!state?.rank) return 0;
    const { maxHp, hp } = target, missing = maxHp - hp, index = state.rank - 1;
    const atRank = (values: readonly number[] | undefined, fallback = 0) =>
      values?.[Math.min(index, values.length - 1)] ?? fallback;
    function amount(damage: Extract<SkillPrimitiveSpecV2, { id: 'P01' }>['damage'], extra = 0) {
      const scaling = self.stats.attackDamage * atRank(damage.attackDamageBpsByRank, damage.attackDamageBps) +
        bonus('attackDamage') * atRank(damage.bonusAttackDamageBpsByRank, damage.bonusAttackDamageBps) +
        self.stats.abilityPower * atRank(damage.abilityPowerBpsByRank, damage.abilityPowerBps) +
        self.stats.armor * atRank(damage.armorBpsByRank, damage.armorBps) +
        bonus('armor') * atRank(damage.bonusArmorBpsByRank, damage.bonusArmorBps) +
        bonus('magicResist') * atRank(damage.bonusMagicResistBpsByRank, damage.bonusMagicResistBps) +
        self.maxHp * atRank(damage.maxHealthBpsByRank, damage.maxHealthBps) +
        bonus('health') * atRank(damage.bonusHealthBpsByRank, damage.bonusHealthBps) +
        bonus('mana') * atRank(damage.bonusManaBpsByRank, damage.bonusManaBps) +
        bonus('armorPen') * atRank(damage.lethalityBpsByRank) +
        hp * atRank(damage.targetCurrentHealthBpsByRank, damage.targetCurrentHealthBps) +
        maxHp * atRank(damage.targetMaxHealthBpsByRank) + missing * atRank(damage.targetMissingHealthBpsByRank, damage.missingHealthDamageBps);
      let raw = atRank(damage.baseByRank, damage.base + index * damage.perRank) + Math.floor(scaling / 10000);
      if (damage.critScaleBps) {
        const critBonus = damage.critScaleUsesCritDamage === false ? 10000 : LOL_S16_CONSTANTS.critDamageBps - 10000 +
          (items.some(item => item.uniquePassives.includes('crit_amp')) ? LOL_S16_CONSTANTS.infinityEdgeCritBonusBps : 0);
        raw += Math.floor(raw * damage.critScaleBps * Math.min(10000, bonus('critChanceBps')) * critBonus / 1e12);
      }
      return Math.floor((raw + extra) * (enemy && damage.type !== 'true' ? 100 / 125 : 1));
    }
    const primitives = obs.myHeroSpec[slot].primitives;
    const recast = primitives.find(p => p.id === 'P23');
    if (!executeOnly && recast && (state.recastUntil ?? 0) > obs.tick) {
      if ((state.recastReadyAt ?? 0) > obs.tick) return 0;
      const follow = recast.followup;
      if (follow.kind === 'swap' || !follow.damage) return 0;
      if (follow.kind === 'dash_to_mark' && recast.trigger === 'hit' && enemy) {
        const mark = enemy.marks?.[self.championId + '_' + slot.toLowerCase()];
        if (mark?.sourceSeat !== self.seatId || mark.expiresTick <= obs.tick) return 0;
      }
      return amount(follow.damage);
    }
    let total = 0;
    for (const p of primitives) {
      if (executeOnly && p.id !== 'P15') continue;
      if ('damage' in p) total += amount(p.damage, p.id === 'P15' ? Math.floor(missing * p.missingHealthDamageBps / 10000) : 0);
      else if (p.id === 'P14') total += amount(p.openingDamage);
      else if (p.id === 'P16' && p.effect.kind === 'beam') total += amount(p.effect.damage);
      else if (p.id === 'P29' && p.onHitDamage) total += amount(p.onHitDamage);
      else if (p.id === 'P24') {
        const stage = p.stages[state.stage ?? 0];
        if (stage) total += amount(stage.damage);
      } else if (p.id === 'P22' && p.effect.kind === 'damage' && !sense.structures.some(s => s.id === targetId)) {
        const mark = enemy?.marks?.[p.markId];
        const stacks = mark?.sourceSeat === self.seatId && mark.expiresTick > obs.tick ? mark.stacks : 0;
        if (p.trigger === slot || (p.trigger === 'max_stacks' && stacks + 1 >= p.maxStacks)) total += amount(p.effect.damage);
      }
    }
    return total;
  }
  const damageMath = obs.math ?? { estimateDamage: (slot: SkillSlot | 'AA', id: string) => estimate(slot, id, true) };
  let tactics: TacticsHelper | undefined;
  let tacticsTick = -1;
  const helpers: Pick<TickContext, 'nav' | 'math' | 'shop'> & { tactics: TacticsHelper } = {
    get tactics() {
      if (!tactics || tacticsTick !== obs.tick) {
        tactics = createTacticsHelper(obs, catalog);
        tacticsTick = obs.tick;
      }
      return tactics;
    },
    nav: {
      findPath,
      isWalkable: walkable,
      isBrush: (p) => RIFT_MAP_SPEC.brushes.some((b) => pointInPolygon(p, b.polygon)),
    },
    math: {
      predictIntercept: intercept,
      isBlockedByMinion: (from, to, width) =>
        sense.minions.some(
          (m) =>
            m.hp > 0 &&
            m.side !== sideOf(self.seatId) &&
            projectPointToPolyline(m.position, [from, to]).distanceSquared <= (32 + width / 2) ** 2,
        ),
      estimateDamage: obs.math?.estimateDamage ?? estimate,
      canExecute: (slot, id) => canExecuteInView(obs, damageMath, slot, id),
    },
    shop: createShopHelper(self.inventory, self.lolRules, self.gold, self.level, self.championId,
      !!self.runeStates?.magical_footwear?.cooldownTicks, self.runeStates?.cash_back?.value),
  };
  // Legacy hosts spread enumerable fields into their strict observation payload.
  if (!self.lolRules && catalog === undefined) Object.defineProperty(helpers, 'tactics', { enumerable: false });
  return helpers;
}

function lockTicks(enemy: VisibleEnemyState) {
  return Math.max(enemy.stunnedTicks ?? 0, enemy.rootedTicks ?? 0, enemy.suppressedTicks ?? 0,
    enemy.airborneTicks ?? 0, enemy.charmedTicks ?? 0, enemy.tauntedTicks ?? 0, enemy.polymorphedTicks ?? 0);
}

// One immutable public projection per source spec, shared across seats and frames.
const publicSpecs = new WeakMap<LolChampionSpec, LolChampionSpec>();
function publicSpec(source: LolChampionSpec) {
  let copy = publicSpecs.get(source);
  if (!copy) {
    copy = freezeData(structuredClone(source));
    publicSpecs.set(source, copy);
  }
  return copy;
}

export function createTacticsHelper(obs: PlayerObservation, catalog: readonly LolChampionSpec[] = []): TacticsHelper {
  const { self, sense } = obs;
  const side = sideOf(self.seatId);
  function heroSpec(id: string) {
    const source = catalog.find(s => s.slug === id);
    return source ? publicSpec(source) : null;
  }
  const visible = (id: string) => sense.visibleEnemies.find(e => e.id === id);
  function alliedMarksOn(id: string) {
    const unit = visible(id) ?? sense.minions.find(m => m.id === id && m.side !== side) ??
      sense.monsters.find(m => m.id === id && m.hp !== null);
    return freezeData(Object.entries(unit?.marks ?? {}).flatMap(([markId, mark]) =>
      SEAT_IDS.includes(mark.sourceSeat) && sideOf(mark.sourceSeat) === side && mark.expiresTick > obs.tick
        ? [{ markId, stacks: mark.stacks, maxStacks: mark.maxStacks, remainingStacks: mark.maxStacks - mark.stacks,
          expiresTick: mark.expiresTick, sourceSeat: mark.sourceSeat }] : []));
  }
  return Object.freeze<TacticsHelper>({
    heroSpec, alliedMarksOn,
    ccLockTicks: id => { const enemy = visible(id); return enemy ? lockTicks(enemy) : 0; },
    stasisTicks: id => visible(id)?.stasisTicks ?? 0,
  });
}
