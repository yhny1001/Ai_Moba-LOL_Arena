import { decodeReplayChunk, ECONOMY_SAMPLE_INTERVAL_TICKS, ITEM_CATALOG, lolMinionGoldAtSpawn, readReplaySnapshot, RIFT_MAP_SPEC, SEAT_IDS, sideOf, SKILL_SLOTS } from '@arena/protocol';
import type { CombatProcKind, ReplayEvent, ReplayFrameState, SeatId, Side, SkillPrimitiveSpecV2, SkillSlot, SummonerSpell, Vec2 } from '@arena/protocol';
import { championKey, heroes as catalog, resolveChampion } from '../data/catalog.js';
import { statAtLevel, type ChampionProfile } from '../data/champion-profile.js';
import { damageLedgers, objectiveSchedules, upper, type Entity, type Stats } from '../data/demo-replay.js';
import { latest, summonerSpell, type ReplayIndex } from '../services/replayIndex.js';

export { summonerSpell };

export function fieldCue(primitiveId: string) {
  if (primitiveId === 'P18') return 'empower';
  if (primitiveId === 'P19') return 'control';
}

type Cast = Extract<ReplayEvent, { kind: 'cast' }>;
type States = readonly (ReplayFrameState | undefined)[];
export interface SummonerCue {
  tick: number; spell: SummonerSpell; caster: SeatId; origin: Vec2; destination: Vec2;
  target?: number;
}
export interface Impact {
  tick: number; entity: number; seat?: SeatId; position: Vec2;
  hpBefore: number; hpAfter: number; damage: number; heal: number; maxHp: number;
  tower?: Vec2; towerLock?: boolean; source?: Vec2; cast?: Cast; skillHit?: boolean; ultimate?: boolean; smite?: boolean; died?: boolean;
}
export interface CombatTransition { tick: number; position: Vec2; kind: 'stun' | 'shield' | 'nexus_shatter' | 'last_hit' }
export interface TurretShot { tick: number; target: number; endTick: number; attackPose: boolean }
interface ShotCandidate extends TurretShot { tower: number; distance: number; needsPriorShot: boolean; impact?: Impact }
interface LockRelease { tick: number; tower: number; target?: number }
interface CombatChunk {
  impacts: Impact[]; spells: SummonerCue[]; transitions: CombatTransition[]; lastHits: LastHit[];
  candidates: ShotCandidate[]; releases: LockRelease[]; shots?: ShotCandidate[];
}
type SpawnHealth = { tick: number; hp: number; opening: boolean; birthTick: number };
type LastHit = CombatNumber & { seat: SeatId; direct: boolean; contactTick: number };
const legacyMinionGold = { melee: 21, ranged: 14, siege: 60, super: 60 };
const oldS16MinionGold = { melee: 20, ranged: 14, siege: 49, super: 49 };
const retainedCombatChunks = 16;
const turretPeriod = 20;
export const inTurretRange = (tower: Vec2, target: Vec2) => (target.x - tower.x) ** 2 + (target.y - tower.y) ** 2 <= 800 ** 2;
function possibleTroopHit(entity: Entity, prev: ReplayFrameState, next?: ReplayFrameState) {
  if (next) return !next.hp || prev.hp - next.hp >= 70;
  // Minions disappear on death. A healthy summon can also disappear when its lifetime expires.
  return entity.kind === 'minion' || prev.hp <= 160;
}
export function turretTargetSide(entity: Entity) {
  if (entity.kind === 'hero') return sideOf(entity.seatId);
  if (entity.kind === 'minion') return entity.side;
  if (entity.kind === 'summon' && entity.summonKind !== 'beacon') return sideOf(entity.owner);
}
export function alignedTurretDistance2(tower: ReplayFrameState, target: Vec2) {
  const dx = target.x - tower.x, dy = target.y - tower.y, d2 = dx * dx + dy * dy;
  if (d2 > 800 ** 2) return Infinity;
  if (!d2) return 0;
  const bearing = (Math.round(Math.atan2(dx, -dy) * 180 / Math.PI) + 360) % 360;
  const diff = Math.abs(bearing - tower.headingDeg);
  return Math.min(diff, 360 - diff) <= 3 ? d2 : Infinity;
}
export type DamageStyle = 'physical' | 'magic' | 'true' | 'crit';
export interface CombatNumber {
  id: string;
  tick: number;
  position: Vec2;
  kind: 'damage' | 'heal' | 'gold' | 'smite';
  lastHit?: true;
  amount: number;
  major: boolean;
  parts?: number;
  damageStyle?: DamageStyle;
  procTag?: 'ignite' | 'keystone' | 'rune';
}
const burnProcs = new Set<CombatProcKind>(['ignite_tick', 'red_burn', 'elder_burn', 'elder_execute']);
const keystoneDamage = new Set<CombatProcKind>(['electrocute', 'arcane_comet', 'summon_aery', 'aftershock_burst',
  'grasp_of_the_undying', 'press_the_attack', 'lethal_tempo', 'first_strike', 'dark_harvest', 'hail_of_blades']);
const minorDamage = new Set<CombatProcKind>(['scorch', 'sudden_impact', 'cheap_shot', 'shield_bash', 'demolish']);
export const isBurst = (damage: number, maxHp: number) => damage >= 180 || damage >= maxHp * .08;

function primitiveDamageType(p: SkillPrimitiveSpecV2): 'physical' | 'magic' | 'true' | undefined {
  if ('damage' in p && p.damage) return p.damage.type;
  if (p.id === 'P10' && p.deployable.kind === 'turret') return p.deployable.damage.type;
  if (p.id === 'P14') return p.openingDamage.type;
  if (p.id === 'P16' && p.effect.kind === 'beam') return p.effect.damage.type;
  if (p.id === 'P18' || p.id === 'P29') return p.onHitDamage?.type;
  if (p.id === 'P22' && p.effect.kind === 'damage') return p.effect.damage.type;
  if (p.id === 'P23') {
    if (p.followup.kind === 'dash_to_mark') return p.followup.damage?.type;
    if (p.followup.kind === 'detonate') return p.followup.damage.type;
  }
  if (p.id === 'P24') return p.stages[0]?.damage.type;
}

const trueExecuteUltChamps = new Set(['darius', 'pyke', 'garen', 'chogath']);
function skillDamageType(hero: ChampionProfile | undefined, slot: SkillSlot): 'physical' | 'magic' | 'true' {
  if (!hero) return 'physical';
  if (slot === 'R' && trueExecuteUltChamps.has(championKey(hero))) return 'true';
  const types = hero.kit[slot].primitives.map(primitiveDamageType).filter((v): v is 'physical' | 'magic' | 'true' => !!v);
  if (types.includes('true')) return 'true';
  if (types.includes('magic')) return 'magic';
  if (types.includes('physical')) return 'physical';
  return hero.class === 'Mage' || hero.class === 'Support' ? 'magic' : 'physical';
}
// Live flash events contain the *landing* position. A killing smite can remove its target
// from the same snapshot. Resolve both endpoints once, on the authoritative tick.
export function resolveSummoner(index: ReplayIndex, e: Cast, spell: SummonerSpell, before: States, after: States): SummonerCue {
  const caster = index.heroes[e.seatId];
  let target = e.targetId ? index.ids.get(e.targetId) : undefined;
  let destination = e.targetPos ?? e.position;
  if (spell === 'flash') return { tick: e.tick, caster: e.seatId, spell,
    origin: before[caster] ?? e.position, destination: after[caster] ?? destination };
  if (spell === 'smite' && target === undefined) {
    const claim = index.window(index.objectives, e.tick, e.tick).find(o => o.slayer === e.seatId);
    if (claim) {
      destination = claim.position;
      target = (claim.monsterId ? index.ids.get(claim.monsterId) : undefined) ?? index.replay.entities.findIndex((entity, i) => entity.kind === 'monster' && entity.monsterKind === claim.monster
        && !!before[i]?.hp && Math.hypot(before[i]!.x - destination.x, before[i]!.y - destination.y) <= 700);
      if (target < 0) target = undefined;
    }
  }
  if (target === undefined && (spell === 'heal' || spell === 'ignite' || spell === 'exhaust')) {
    const ally = spell === 'heal';
    let best = Infinity;
    for (const id of SEAT_IDS) {
      const i = index.heroes[id], s = before[i] ?? after[i];
      if (!s?.hp || id === e.seatId || (sideOf(id) === sideOf(e.seatId)) !== ally) continue;
      const distance = Math.hypot(s.x - e.position.x, s.y - e.position.y);
      const score = ally ? s.hp : distance;
      if (distance <= (ally ? 850 : 650) && score < best) { best = score; target = i; }
    }
  }
  if (target !== undefined) destination = after[target] ?? before[target] ?? destination;
  return { tick: e.tick, caster: e.seatId, spell, origin: e.position, destination, target };
}

export class CombatCues {
  private readonly chunks = new Map<number, CombatChunk>();
  private readonly towers;
  private readonly heroes;
  private readonly targetSides;
  private readonly tracked;
  private readonly nexus;
  private readonly spawnHealth = new Map<number, Map<number, SpawnHealth[]>>();
  private readonly creditedMinions = new WeakMap<Stats, Set<string>>();
  private readonly usesLolRules;
  private readonly firstBlood;

  constructor(
    private readonly index: ReplayIndex,
    private readonly baseHp?: Readonly<Record<SeatId, number>>,
    private readonly lineup?: Partial<Record<SeatId, ChampionProfile>>,
  ) {
    this.towers = new Map(RIFT_MAP_SPEC.structures.filter(s => s.kind === 'turret')
      .flatMap(site => { const i = index.ids.get(site.id); return i === undefined ? [] : [[i, site] as const]; }));
    this.heroes = new Map(SEAT_IDS.filter(id => index.heroes[id] >= 0).map(id => [index.heroes[id], id]));
    this.targetSides = index.replay.entities.map(turretTargetSide);
    this.nexus = index.ids.get(index.replay.header.winner === 'blue' ? 'red-nexus' : 'blue-nexus');
    this.tracked = new Set([...this.towers.keys(),
      ...index.replay.entities.flatMap((e, i) => this.targetSides[i] || e.kind === 'monster' ? [i] : [])]);
    if (this.nexus !== undefined) this.tracked.add(this.nexus);
    this.firstBlood = index.kills.find(e => e.killer);
    this.usesLolRules = index.replay.header.s16RulesVersion === 2 || index.replay.header.combatTelemetryVersion === 1 || SEAT_IDS.some(seat => {
      const champion = this.heroOf(seat);
      return champion?.lolPatch || champion?.useLolNonlinearGrowth;
    });
  }

  private spawnsInChunk(i: number) {
    const cached = this.spawnHealth.get(i);
    if (cached) return cached;
    const chunk = this.index.replay.frames.chunks[i]!;
    const spawns = new Map<number, SpawnHealth[]>();
    let tick = chunk.startTick;
    for (const changes of decodeReplayChunk(chunk)) {
      for (const change of changes) {
        const kind = this.index.replay.entities[change.entity]?.kind;
        if (kind !== 'minion' && kind !== 'monster' && !this.towers.has(change.entity)) continue;
        const hp = change.kind === 'remove' ? 0 : change.state.hp;
        if (hp === undefined) continue;
        const rows = spawns.get(change.entity) ?? [];
        if (change.kind !== 'spawn' && Boolean(rows.at(-1)?.hp) === Boolean(hp)) continue;
        rows.push({ tick, hp, birthTick: tick, opening: tick === chunk.startTick && i > 0 });
        spawns.set(change.entity, rows);
      }
      tick++;
    }
    this.spawnHealth.set(i, spawns);
    return spawns;
  }

  objectiveMaxHp(entity: number, t: number, hp: number) {
    const target = this.index.replay.entities[entity];
    const growth = target?.kind === 'monster' && target.healthGrowth && latest(target.healthGrowth, t);
    if (growth) return growth.maxHp;
    const schedule = target?.kind === 'monster' ? objectiveSchedules.get(this.index.replay)
      ?.find(o => o.monster === target.monsterKind && o.spawn <= t && t < o.claim) : undefined;
    return this.spawnMaxHp(entity, t, hp, target?.kind === 'structure' ? 0 : schedule?.spawn);
  }

  /** Opening keyframes may already show wounds. Follow this life back to the recorded spawn. */
  spawnMaxHp(entity: number, t: number, hp: number, knownSpawn?: number) {
    return Math.max(hp, this.spawnLife(entity, knownSpawn ?? t, knownSpawn)?.hp ?? hp);
  }

  private spawnLife(entity: number, start: number, knownSpawn?: number) {
    const chunks = this.index.replay.frames.chunks;
    let openings: SpawnHealth[] | undefined;
    let baseline: SpawnHealth | undefined;
    for (let i = upper(chunks, start, c => c.startTick) - 1; i >= 0; i--) {
      const rows = this.spawnsInChunk(i).get(entity);
      const spawn = rows && latest(rows, start);
      if (!spawn?.hp) break;
      baseline = spawn;
      if (!spawn.opening || spawn.tick === knownSpawn) break;
      (openings ??= []).push(spawn);
    }
    if (baseline && openings) for (const row of openings) {
      row.hp = baseline.hp; row.birthTick = baseline.birthTick; row.opening = false;
    }
    return baseline;
  }

  private chunk(i: number): CombatChunk {
    const cached = this.chunks.get(i);
    if (cached) {
      this.chunks.delete(i);
      this.chunks.set(i, cached);
      return cached;
    }
    const { index } = this, chunks = index.replay.frames.chunks, chunk = chunks[i]!;
    let states: (ReplayFrameState | undefined)[] = [];
    const troops = new Set<number>();
    let explicitPoses = false;
    if (i) for (const [id, s] of readReplaySnapshot(chunks, chunk.startTick - 1)) {
      if (this.tracked.has(id)) states[id] = s;
      if (s.hp && this.targetSides[id] && !this.heroes.has(id)) troops.add(id);
      if (this.towers.has(id) && s.pose === 'attack') explicitPoses = true;
    }
    const impacts: Impact[] = [], spells: SummonerCue[] = [], transitions: CombatTransition[] = [], lastHits: LastHit[] = [];
    let lastCoinTick = -Infinity;
    const candidates: ShotCandidate[] = [], releases: LockRelease[] = [], watchUntil = new Map<number, number>();
    const casts = index.window(index.actions, chunk.startTick, chunk.startTick + chunk.tickCount - 1)
      .flatMap(e => { const spell = e.kind === 'cast' && summonerSpell(index, e); return spell && e.kind === 'cast' ? [{ e, spell }] : []; });
    let tick = chunk.startTick, cursor = 0;
    const recordExit = (id: number, side: Side, prev: ReplayFrameState, next?: ReplayFrameState) => {
      if (next?.hp && next.x === prev.x && next.y === prev.y) return;
      // The opening period can still have locks from the previous chunk.
      if (tick >= chunk.startTick + turretPeriod && tick >= (watchUntil.get(id) ?? 0)) return;
      for (const [tower, site] of this.towers) {
        const p = states[tower] ?? site.position;
        if (site.side !== side && inTurretRange(p, prev) && (!next?.hp || !inTurretRange(p, next)))
          releases.push({ tick, tower, target: id });
      }
    };
    for (const changes of decodeReplayChunk(chunk)) {
      const keyframe = tick === chunk.startTick;
      const before = keyframe ? states : casts[cursor]?.e.tick === tick ? states.slice() : undefined;
      if (keyframe) states = [];
      const victims: { id: number; side: Side; position: Vec2; impact?: Impact }[] = [];
      const aimed = new Set<number>();
      for (const change of changes) {
        const id = change.entity;
        if (!this.tracked.has(id)) continue;
        const prev = (before ?? states)[id];
        const next = change.kind === 'remove' ? undefined : change.kind === 'spawn' ? change.state : { ...prev!, ...change.state };
        states[id] = next;
        if (this.towers.has(id) && next) {
          if (next.pose === 'attack') explicitPoses = true;
          if (prev?.pose === 'attack' && next.pose === 'idle') releases.push({ tick, tower: id });
          if (prev && (prev.headingDeg !== next.headingDeg || prev.pose !== next.pose)) aimed.add(id);
        }
        const seat = this.heroes.get(id), side = this.targetSides[id];
        if (side && prev?.hp) recordExit(id, side, prev, next);
        if (side && !seat) {
          if (next?.hp) troops.add(id); else troops.delete(id);
          if (prev?.hp && possibleTroopHit(index.replay.entities[id]!, prev, next))
            victims.push({ id, side, position: next ?? prev });
          continue;
        }
        if (!prev?.hp || !next) continue;
        if (id === this.nexus && next.hp === 0) transitions.push({ tick, position: next, kind: 'nexus_shatter' });
        if (!seat || prev.pose === 'dead') continue;
        if (prev.pose !== 'stunned' && next.pose === 'stunned') transitions.push({ tick, position: next, kind: 'stun' });
        if (next.shield > prev.shield) transitions.push({ tick, position: next, kind: 'shield' });
        const damage = Math.max(0, prev.hp + prev.shield - next.hp - next.shield);
        const heal = Math.max(0, next.hp - prev.hp);
        if (!damage && !heal && next.hp === prev.hp) continue;
        const maxHp = latest(index.stats[seat], tick)?.maxHp ?? this.baseHp?.[seat]
          ?? catalog.get(index.replay.header.roster[seat].championId)?.baseStats.health ?? prev.hp;
        const impact = { tick, entity: id, seat, damage, heal, maxHp, hpBefore: prev.hp, hpAfter: next.hp,
          position: next, died: next.hp === 0 || next.pose === 'dead' };
        impacts.push(impact);
        if (damage) victims.push({ id, side: sideOf(seat), position: next, impact });
      }
      // The recorder omits dead troops from a chunk's opening keyframe.
      if (keyframe) for (const id of troops) if (!states[id]) {
        const prev = before![id]!, side = this.targetSides[id]!;
        recordExit(id, side, prev);
        if (possibleTroopHit(index.replay.entities[id]!, prev)) victims.push({ id, side, position: prev });
        troops.delete(id);
      }
      const volley: ShotCandidate[] = [];
      const actions = victims.length ? index.window(index.actions, tick - 9, tick).reverse() : [];
      for (const { id, side, position, impact } of victims) {
        const source = actions.find(e => {
          if (e.kind !== 'cast' || sideOf(e.seatId) === side) return false;
          if (e.targetId) return e.targetId === index.replay.entities[id]!.id;
          return ['Q', 'W', 'E', 'R'].includes(e.slot) && e.targetPos &&
            Math.hypot(e.targetPos.x - position.x, e.targetPos.y - position.y) <= 350;
        });
        if (impact && source?.kind === 'cast') {
          impact.source = source.position;
          impact.cast = source;
          impact.skillHit = ['Q', 'W', 'E', 'R'].includes(source.slot);
          impact.ultimate = source.slot === 'R';
        }
        const entity = index.replay.entities[id];
        if (!impact && entity?.kind === 'minion' && !states[id]?.hp) {
          const hit = index.window(index.impacts, tick - 4, tick).reverse()
            .find(e => e.kind === 'missile_hit' && e.targetId === entity.id);
          const missile = hit?.kind === 'missile_hit' ? index.replay.entities[index.ids.get(hit.missileId) ?? -1] : undefined;
          const owner = missile?.kind === 'skillshot' && sideOf(missile.owner) !== side ? missile.owner : undefined;
          const seat = owner ?? (source?.kind === 'cast' ? source.seatId : undefined);
          if (seat) {
            const kind = entity.minionKind;
            let amount: number;
            if (index.replay.header.s16RulesVersion === 2) {
              const birth = kind === 'siege' || kind === 'super' ? this.spawnLife(id, tick - 1)?.birthTick : 0;
              amount = lolMinionGoldAtSpawn(kind, birth ?? 0);
            } else {
              const oldGold = this.usesLolRules ? oldS16MinionGold : legacyMinionGold;
              amount = kind === 'siege' ? Math.min(90, oldGold.siege + 3 * Math.floor(tick / 3600)) : oldGold[kind];
            }
            lastHits.push({ tick, position, id: tick + '/' + id + '/cs', kind: 'gold', lastHit: true, amount, major: false,
              seat, contactTick: owner ? hit!.tick : source!.tick, direct: !!owner || (source?.kind === 'cast' && source.targetId === entity.id) });
          }
          if ((source || hit) && tick - lastCoinTick >= 4) {
            transitions.push({ tick, position, kind: 'last_hit' });
            lastCoinTick = tick;
          }
        }
        for (const [tower, site] of this.towers) {
          const s = states[tower];
          if (!s?.hp || site.side === side) continue;
          const distance = alignedTurretDistance2(s, position);
          if (distance === Infinity) continue;
          let ambiguous = !!source;
          // An unchanged ray can pass through an allied wave or coincide with enemy minion chip damage.
          if (impact && !ambiguous && !aimed.has(tower)) for (const troop of troops) {
            const at = states[troop]!;
            const competes = this.targetSides[troop] === side ? alignedTurretDistance2(s, at) < distance :
              impact.damage < 100 && (at.x - position.x) ** 2 + (at.y - position.y) ** 2 <= 600 ** 2;
            if (competes) { ambiguous = true; break; }
          }
          const endTick = states[id]?.hp ? tick + turretPeriod : tick;
          watchUntil.set(id, endTick);
          volley.push({ tick, tower, target: id, endTick, attackPose: s.pose === 'attack', distance,
            needsPriorShot: ambiguous && !aimed.has(tower), impact });
        }
      }
      candidates.push(...volley.sort((a, b) => a.distance - b.distance || a.tower - b.tower || a.target - b.target));
      const smitten = new Set<number>();
      while (casts[cursor]?.e.tick === tick) {
        const { e, spell } = casts[cursor++]!;
        const cue = resolveSummoner(index, e, spell, before!, states);
        spells.push(cue);
        const id = cue.target;
        if (spell !== 'smite' || id === undefined || smitten.has(id) || !before![id]?.hp) continue;
        const prev = before![id]!, next = states[id], damage = prev.hp + prev.shield - (next ? next.hp + next.shield : 0);
        if (damage > 0) impacts.push({ tick, entity: id, position: cue.destination, hpBefore: prev.hp, hpAfter: next?.hp ?? 0,
          damage, heal: 0, maxHp: prev.hp, smite: true, source: cue.origin });
        smitten.add(id);
      }
      tick++;
    }
    // Historical turrets never set an attack pose. Where the replay supplies it, idle is authoritative.
    const result = { impacts, spells, transitions, lastHits, releases, candidates: explicitPoses ? candidates.filter(c => c.attackPose) : candidates };
    this.chunks.set(i, result);
    return result;
  }

  private shots(i: number): ShotCandidate[] {
    const rows = this.chunk(i);
    if (rows.shots) return rows.shots;
    const chunks = this.index.replay.frames.chunks, start = chunks[i]!.startTick;
    const priorShots = new Map<number, TurretShot>();
    const opening = this.index.window(rows.candidates, start, start + turretPeriod - 1);
    // Only a volley overlapping this boundary can affect which opening candidates are accepted.
    for (let j = Math.max(0, upper(chunks, start - turretPeriod, c => c.startTick) - 1); opening.length && j < i; j++) {
      const tail = this.index.window(this.chunk(j).candidates, start - turretPeriod, start - 1);
      const overlaps = tail.some(prior => opening.some(shot => {
        if (shot.tower !== prior.tower) return false;
        const gap = shot.tick - prior.tick;
        return gap < turretPeriod || (gap === turretPeriod && shot.needsPriorShot && shot.target === prior.target);
      }));
      if (!overlaps) continue;
      for (const shot of this.index.window(this.shots(j), start - turretPeriod, start - 1)) priorShots.set(shot.tower, shot);
    }
    const shots: ShotCandidate[] = [], claimed = new Set<number>();
    let tick = -1;
    for (const shot of rows.candidates) {
      if (tick !== shot.tick) { claimed.clear(); tick = shot.tick; }
      const prior = priorShots.get(shot.tower);
      if (claimed.has(shot.target) || (prior && tick - prior.tick < turretPeriod)) continue;
      if (shot.needsPriorShot && !(prior?.target === shot.target && prior.endTick === tick)) continue;
      for (let j = i; j < chunks.length && chunks[j]!.startTick < shot.endTick; j++) {
        const release = this.index.window(this.chunk(j).releases, tick, shot.endTick - 1)
          .find(r => r.tower === shot.tower && (r.target === undefined || r.target === shot.target));
        if (release) shot.endTick = release.tick;
      }
      shots.push(shot);
      priorShots.set(shot.tower, shot);
      claimed.add(shot.target);
      if (shot.impact) {
        shot.impact.tower = this.towers.get(shot.tower)!.position;
        shot.impact.source ??= shot.impact.tower;
      }
    }
    rows.shots = shots;
    return shots;
  }

  sample(t: number) {
    const chunks = this.index.replay.frames.chunks, last = upper(chunks, t, c => c.startTick) - 1;
    const first = Math.max(0, upper(chunks, t - 210, c => c.startTick) - 1);
    const impacts: Impact[] = [], spells: SummonerCue[] = [], transitions: CombatTransition[] = [];
    const turretShots = new Map<number, TurretShot>(), locks = new Set<Impact>();
    for (let i = first; i <= last; i++) {
      const rows = this.chunk(i);
      for (const shot of this.index.window(this.shots(i), t - 15 - turretPeriod, t)) {
        const prior = turretShots.get(shot.tower);
        if (shot.impact && (prior?.target !== shot.target || prior.endTick < shot.tick)) locks.add(shot.impact);
        turretShots.set(shot.tower, shot);
      }
      for (const hit of this.index.window(rows.impacts, t - 15, t)) impacts.push(locks.has(hit) ? { ...hit, towerLock: true } : hit);
      spells.push(...this.index.window(rows.spells, t - 210, t));
      transitions.push(...this.index.window(rows.transitions, t - 15, t));
    }
    // Keep recently visited chunks for scrubbing, bounded independently of match length.
    while (this.chunks.size > Math.max(retainedCombatChunks, last - first + 1))
      this.chunks.delete(this.chunks.keys().next().value!);
    for (const [tower, shot] of turretShots) if (t - shot.tick >= turretPeriod) turretShots.delete(tower);
    return { impacts, spells, transitions, turretShots };
  }
  recent(t: number) { return this.sample(t).impacts; }

  private heroOf(seat: SeatId): ChampionProfile | undefined {
    const slug = this.index.replay.header.roster[seat].championId;
    return this.lineup?.[seat] ?? resolveChampion(slug, []) ?? catalog.get(slug);
  }

  private creditedLastHit(hit: LastHit) {
    const rows = this.index.stats[hit.seat], i = upper(rows, hit.tick - 1, r => r.tick);
    const before = rows[i - 1], after = rows[i];
    if (!before || !after) return hit.direct;
    const jungle = after.jungleCs !== undefined && before.jungleCs !== undefined ? after.jungleCs - before.jungleCs : 0;
    const gained = after.cs - before.cs - jungle;
    if (gained <= 0) return false;
    if (after.tick - before.tick > ECONOMY_SAMPLE_INTERVAL_TICKS) return hit.direct;
    let credited = this.creditedMinions.get(after);
    if (!credited) {
      const chunks = this.index.replay.frames.chunks, first = before.tick + 1;
      const candidates: LastHit[] = [];
      for (let j = Math.max(0, upper(chunks, first, c => c.startTick) - 1); chunks[j] && chunks[j]!.startTick <= after.tick; j++)
        for (const n of this.index.window(this.chunk(j).lastHits, first, after.tick))
          if (n.seat === hit.seat) candidates.push(n);
      // When several minions die after a poke, prefer direct contacts on the death tick.
      // If even these exceed the recorded CS gain, the archive cannot identify the recipients.
      const eligible = candidates.length <= gained ? candidates : candidates.filter(n => n.direct && n.contactTick === n.tick);
      credited = new Set(eligible.length <= gained ? eligible.map(n => n.id) : []);
      this.creditedMinions.set(after, credited);
    }
    return credited.has(hit.id);
  }

  private resolveHitContext(h: Impact) {
    const entityId = this.index.replay.entities[h.entity]?.id;
    const proc = entityId
      ? this.index.window(this.index.procs, h.tick - 1, h.tick).find((p) => p.targetId === entityId)
      : undefined;
    const missileHit = entityId && h.cast?.slot !== 'AA'
      ? this.index
          .window(this.index.impacts, h.tick - 1, h.tick)
          .find((e): e is Extract<(typeof this.index.impacts)[number], { kind: 'missile_hit' }> => {
            if (e.kind !== 'missile_hit' || e.targetId !== entityId) return false;
            const ent = this.index.replay.entities[this.index.ids.get(e.missileId) ?? -1];
            return !(ent?.kind === 'skillshot' && ent.geometry.shape === 'line' && ent.geometry.width <= 24);
          })
      : undefined;
    let nearbySkillCast: Cast | undefined;
    if (!h.cast && !missileHit && !h.tower && h.seat) {
      const victimSide = sideOf(h.seat);
      nearbySkillCast = this.index
        .window(this.index.actions, h.tick - 9, h.tick)
        .reverse()
        .find((e): e is Cast =>
          e.kind === 'cast' &&
          sideOf(e.seatId) !== victimSide &&
          (SKILL_SLOTS as readonly string[]).includes(e.slot) &&
          Math.hypot(e.position.x - h.position.x, e.position.y - h.position.y) <= 560,
        );
    }
    return { proc, missileHit, nearbySkillCast };
  }

  private classifyDamage(
    h: Impact,
    major: boolean,
    ctx: ReturnType<CombatCues['resolveHitContext']>,
  ): DamageStyle {
    if (h.smite) return 'true';
    const { proc, missileHit, nearbySkillCast } = ctx;
    if (proc) {
      const caster = this.heroOf(proc.sourceSeat);
      if (caster) {
        const passive = caster.kit.passive.effect;
        const prims: SkillPrimitiveSpecV2[] = [
          ...(passive?.kind === 'primitive' ? [passive.primitive] : []),
          ...SKILL_SLOTS.flatMap((s) => caster.kit[s].primitives),
        ];
        const matched = prims.find((p) => (p.id === 'P22' || p.id === 'P30') && p.markId === proc.markId);
        const procType = matched && primitiveDamageType(matched);
        if (procType) return procType;
        if (championKey(caster) === 'vayne' || /silver_bolts|true|execute/.test(proc.markId)) return 'true';
      } else if (/silver_bolts|true|execute/.test(proc.markId)) return 'true';
    }
    if (h.tower) return 'physical';
    if (h.cast?.slot === 'AA' || (!h.skillHit && !h.ultimate && !nearbySkillCast && !missileHit)) {
      if (h.cast?.slot === 'AA') {
        const aaCast = h.cast;
        const caster = this.heroOf(aaCast.seatId);
        if (caster) {
          const recentEmpower = this.index
            .window(this.index.casts[aaCast.seatId], h.tick - 120, aaCast.tick)
            .reverse()
            .find((c) => {
              const s = SKILL_SLOTS.find((k) => k === c.slot);
              if (!s) return false;
              const p = caster.kit[s].primitives.find((pr) => pr.id === 'P29' || pr.id === 'P18');
              if (!p || h.tick - c.tick > p.durationTicks) return false;
              if (p.id === 'P29') {
                const maxAttacks = p.attacks ?? 1;
                const autosUsed = this.index
                  .window(this.index.casts[aaCast.seatId], c.tick, aaCast.tick)
                  .filter((a) => a.slot === 'AA').length;
                if (autosUsed > maxAttacks) return false;
              }
              return true;
            });
          if (recentEmpower) {
            const empSlot = SKILL_SLOTS.find((k) => k === recentEmpower.slot)!;
            const p29 = caster.kit[empSlot].primitives.find((pr) => pr.id === 'P29');
            if (p29?.guaranteedCrit) return 'crit';
            const empType = primitiveDamageType(
              caster.kit[empSlot].primitives.find((pr) => pr.id === 'P29' || pr.id === 'P18')!,
            );
            if (empType === 'true') return 'true';
            if (empType === 'magic' && !major) return 'magic';
          }
        }
        const stats = latest(this.index.stats[aaCast.seatId], h.tick);
        const level = stats?.level ?? 1;
        const baseAd = caster ? statAtLevel(caster, 'attackDamage', level) : 65;
        let bonusAd = 0;
        for (const item of stats?.inventory ?? []) if (item) bonusAd += ITEM_CATALOG[item.itemId]?.stats.attackDamage ?? 0;
        const adEstimate = baseAd + bonusAd * 0.5;
        if (h.damage > adEstimate * 1.55 || (major && !h.skillHit)) return 'crit';
        return 'physical';
      }
      if (major && !h.skillHit) return 'crit';
      return 'physical';
    }
    const cast = h.cast ?? nearbySkillCast;
    const slot = cast && SKILL_SLOTS.find((s) => s === cast.slot);
    if (cast && slot) return skillDamageType(this.heroOf(cast.seatId), slot);
    if (missileHit) {
      const ent = this.index.replay.entities[this.index.ids.get(missileHit.missileId) ?? -1];
      if (ent?.kind === 'skillshot') {
        const caster = this.heroOf(ent.owner);
        const missileSlot = caster && SKILL_SLOTS.find((s) => caster.kit[s].primitives.some((p) => p.id === ent.primitiveId));
        if (missileSlot) return skillDamageType(caster, missileSlot);
        const fallbackPrim = caster && SKILL_SLOTS.flatMap((s) => caster.kit[s].primitives).find((p) => p.id === ent.primitiveId);
        if (fallbackPrim) return primitiveDamageType(fallbackPrim) ?? 'magic';
      }
    }
    return major ? 'crit' : 'physical';
  }

  numbers(t: number, impacts: readonly Impact[], mergeDamage = false) {
    const numbers: CombatNumber[] = [];
    const groups = new Map<string, CombatNumber>();
    const add = (n: CombatNumber, target?: number, small = false) => {
      if (!mergeDamage || n.kind !== 'damage' || n.major || n.damageStyle === 'crit' || target === undefined) {
        if (!small) numbers.push(n);
        return;
      }
      // Fixed 300 ms windows are deterministic on rewind. Expire the whole
      // group together so a displayed total can never count backwards.
      const tick = n.tick - n.tick % 6;
      const id = [tick, target, n.damageStyle, n.procTag].join('/');
      const prev = groups.get(id);
      if (!prev) {
        groups.set(id, { ...n, id, tick, parts: 1 });
        if (!small) numbers.push(groups.get(id)!);
      } else {
        prev.amount += n.amount;
        prev.parts = prev.parts! + 1;
        prev.position = n.position;
        if ((!small || prev.amount >= 28) && !numbers.includes(prev)) numbers.push(prev);
      }
    };
    const recorded = new Map<string, number>();
    const occurrences = new Map<string, number>();
    for (const e of this.index.window(this.index.combatProcs, t - 15, t)) {
      if (!e.amount || e.damageType === 'shield') continue;
      const heal = e.proc === 'triumph' || e.proc === 'fleet_footwork';
      if (heal ? e.damageType && e.damageType !== 'heal' :
          e.damageType === 'heal' || !(burnProcs.has(e.proc) || keystoneDamage.has(e.proc) || minorDamage.has(e.proc))) continue;
      const target = e.targetId ? this.index.ids.get(e.targetId) : heal ? this.index.heroes[e.sourceSeat] : undefined;
      const kind = heal ? 'heal' : 'damage';
      if (target !== undefined) {
        const key = e.tick + '/' + target + '/' + kind;
        recorded.set(key, (recorded.get(key) ?? 0) + e.amount);
      }
      const key = [e.tick, 'proc', e.sourceSeat, e.targetId ?? '', e.proc].join('/');
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      const keystone = keystoneDamage.has(e.proc) || e.proc === 'fleet_footwork';
      const minor = minorDamage.has(e.proc) || e.proc === 'triumph';
      add({ id: key + '/' + occurrence, tick: e.tick,
        position: e.position, amount: e.amount, kind, major: keystone,
        procTag: e.proc === 'ignite_tick' ? 'ignite' : keystone ? 'keystone' : minor ? 'rune' : undefined,
        damageStyle: heal ? undefined : e.damageType === 'physical' || e.damageType === 'magic' || e.damageType === 'true' ? e.damageType :
          burnProcs.has(e.proc) ? 'true' : undefined }, target);
    }
    for (const impact of impacts) {
      const base = impact.tick + '/' + impact.entity;
      const h = { ...impact, damage: Math.max(0, impact.damage - (recorded.get(base + '/damage') ?? 0)),
        heal: Math.max(0, impact.heal - (recorded.get(base + '/heal') ?? 0)) };
      const id = h.tick + '/' + h.entity;
      const ctx = h.damage > 0 ? this.resolveHitContext(h) : undefined;
      const skillPoke = !!(h.skillHit || ctx?.proc || ctx?.missileHit || ctx?.nearbySkillCast);
      const tradeHit = !!(h.cast && !h.tower && (h.damage >= 55 || h.damage >= h.maxHp * 0.055));
      const ignite = h.seat && h.damage >= 10 && h.damage <= 110 && !h.cast && !h.tower && h.hpBefore > h.hpAfter && this.index.legacyIgnitePulse(h.seat, h.tick);
      const visible = ignite || h.smite || isBurst(h.damage, h.maxHp) || (skillPoke && h.damage >= 28) || tradeHit;
      if (h.damage > 0 && (visible || (mergeDamage && h.seat && (skillPoke || h.cast)))) {
        const major = !!h.smite || h.damage >= h.maxHp * .18;
        add({
          id: id + '/d',
          tick: h.tick,
          position: h.position,
          amount: h.damage,
          kind: h.smite ? 'smite' : 'damage',
          major,
          procTag: ignite ? 'ignite' : undefined,
          damageStyle: ignite ? 'true' : this.classifyDamage(h, major, ctx ?? { proc: undefined, missileHit: undefined, nearbySkillCast: undefined }),
        }, h.entity, !visible);
      }
      if (h.heal >= h.maxHp * .08) numbers.push({ id: id + '/h', tick: h.tick, position: h.position,
        amount: h.heal, kind: 'heal', major: false });
    }
    for (const e of this.index.window(this.index.kills, t - 15, t)) {
      if (!e.killer) continue;
      const firstBonus = e === this.firstBlood && !damageLedgers.has(this.index.replay) ? 150 : 0;
      numbers.push({ id: e.tick + '/' + e.victim + '/g', tick: e.tick, position: e.position, kind: 'gold',
        amount: 300 + (e.bountyGold ?? 0) + firstBonus, major: !!e.bountyGold });
    }
    const chunks = this.index.replay.frames.chunks, last = upper(chunks, t, c => c.startTick) - 1;
    for (let i = Math.max(0, upper(chunks, t - 15, c => c.startTick) - 1); i <= last; i++)
      for (const hit of this.index.window(this.chunk(i).lastHits, t - 15, t))
        if (this.creditedLastHit(hit)) numbers.push(hit);
    return numbers;
  }
}
