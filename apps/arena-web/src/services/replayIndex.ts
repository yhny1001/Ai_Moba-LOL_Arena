import { recordedCompanion, type CompanionEntity, type HeroStatus, type StageReplay } from './stageReplay.js';
import { HERO_STATUS_BITS as B, SKILL_SLOTS, EpicMonsterSchema, type EpicMonster, resolveItemSpec, type ItemId, LOL_S16_CONSTANTS, RIFT_MAP_SPEC, decodeReplayChunk, REPLAY_FRAME_ENCODING_V2, SEAT_IDS, sideOf } from '@arena/protocol';
import type { DragonElement, Expression, ReplayEvent, ReplayFrameState, SeatId, Vec2 } from '@arena/protocol';
import { bySeat, clamp, resolveChampion, lanesForChampion } from '../data/catalog.js';
import { damageLedgers, objectiveSchedules, upper } from '../data/demo-replay.js';
import type { DamageSample, Stats } from '../data/demo-replay.js';

export type MonsterKind = Extract<StageReplay['entities'][number], { kind: 'monster' }>['monsterKind'];
export function isEpicMonster(kind: MonsterKind): kind is EpicMonster {
  return Object.hasOwn(EpicMonsterSchema.enum, kind);
}
export interface MonsterTrack {
  readonly entityIndex: number;
  readonly id: string;
  readonly monsterKind: MonsterKind;
  readonly campId?: string;
  readonly home: Vec2;
  readonly spawns: readonly number[];
  readonly deaths: readonly number[];
}

export const MONSTER_INITIAL_SPAWN_TICKS: Readonly<Record<MonsterKind, number>> = {
  blue_buff: 600,
  red_buff: 600,
  gromp: 600,
  wolves: 600,
  raptors: 600,
  krugs: 600,
  scuttle: 2400,
  elemental_dragon: 6000,
  herald: 9600,
  voidgrubs: 6000,
  baron: 24000,
  elder_dragon: Infinity,
};

export const MONSTER_RESPAWN_TICKS: Readonly<Record<MonsterKind, number>> = {
  blue_buff: 6000,
  red_buff: 6000,
  gromp: 2400,
  wolves: 2400,
  raptors: 2400,
  krugs: 2400,
  scuttle: 3000,
  elemental_dragon: 6000,
  herald: Infinity,
  voidgrubs: Infinity,
  baron: 7200,
  elder_dragon: 7200,
};

const structureSites = new Map(RIFT_MAP_SPEC.structures.map(site => [site.id as string, site]));
const INHIBITOR_RESPAWN_TICKS = 6000;

function monsterHomePosition(entity: Extract<StageReplay['entities'][number], { kind: 'monster' }>): Vec2 {
  const camp = RIFT_MAP_SPEC.camps.find((c) => c.id === entity.id || c.id === entity.campId);
  if (camp) return camp.position;
  const scuttle = RIFT_MAP_SPEC.scuttles.find((s) => s.id === entity.id || s.id === entity.campId);
  if (scuttle) return scuttle.waypoints[1] ?? scuttle.waypoints[0] ?? RIFT_MAP_SPEC.center;
  if (entity.monsterKind === 'elemental_dragon' || entity.monsterKind === 'elder_dragon') return RIFT_MAP_SPEC.pits.dragon.center;
  if (entity.monsterKind === 'voidgrubs') return RIFT_MAP_SPEC.pits.baron.voidgrubs.find(g => g.id === entity.id)?.position ?? RIFT_MAP_SPEC.pits.baron.center;
  if (entity.monsterKind === 'herald' || entity.monsterKind === 'baron') return RIFT_MAP_SPEC.pits.baron.center;
  return RIFT_MAP_SPEC.center;
}


type Ev<K extends ReplayEvent['kind']> = Extract<ReplayEvent, { kind: K }>;
const at = (v: { tick: number }) => v.tick;
export const latest = <T extends { tick: number }>(rows: readonly T[], t: number) => rows[upper(rows, t, at) - 1];
type Boon = { kind: 'soul' | 'baron' | 'elder_dragon'; seat: SeatId; start: number; end: number; expires: number; color: string };
type Knot = { tick: number; state?: ReplayFrameState; blink?: boolean };
const MAX_WALK_STEP = 55;
const MAX_DASH_STEP = 190;
function canDepart(state: ReplayFrameState) {
  return state.hp > 0 && state.pose !== 'dead' && state.pose !== 'recall' && state.pose !== 'channel';
}
export function summonerSpell(index: ReplayIndex, cast: Ev<'cast'>) {
  if (cast.slot === 'SUMMONER_1' || cast.slot === 'SUMMONER_2')
    return index.replay.header.draft.assignments[cast.seatId].summonerSpells[cast.slot === 'SUMMONER_1' ? 0 : 1];
}
const ORB_WALK_GAP_TICKS = 4;

function dampHeroMicroPingPong(row: Knot[]) {
  if (row.length < 5) return;
  const orig = row.map(k => k.state);
  const isReversal = (k: number): boolean => {
    const k0 = row[k - 2]!, k1 = row[k - 1]!, k2 = row[k]!;
    const s0 = orig[k - 2], s1 = orig[k - 1], s2 = orig[k];
    if (!s0 || !s1 || !s2 || k1.blink || k2.blink) return false;
    if (k1.tick !== k0.tick + 1 || k2.tick !== k1.tick + 1) return false;
    if (s1.pose !== 'move' && s2.pose !== 'move') return false;
    const dx0 = s1.x - s0.x, dy0 = s1.y - s0.y, d0Sq = dx0 * dx0 + dy0 * dy0;
    const dx1 = s2.x - s1.x, dy1 = s2.y - s1.y, d1Sq = dx1 * dx1 + dy1 * dy1;
    if (d0Sq <= 0 || d0Sq > 28 * 28 || d1Sq <= 0 || d1Sq > 28 * 28) return false;
    if (dx0 * dx1 + dy0 * dy1 >= 0) return false;
    const rx = dx0 + dx1, ry = dy0 + dy1;
    return rx * rx + ry * ry <= 10 * 10;
  };
  let k = 2;
  while (k < row.length) {
    if (!isReversal(k)) { k++; continue; }
    const start = k;
    while (k + 1 < row.length && isReversal(k + 1)) k++;
    if (k - start + 1 >= 3) {
      const anchorHeading = orig[start - 2]!.headingDeg;
      for (let m = start - 1; m <= k; m++) {
        const s = orig[m]!, prev = orig[m - 1]!;
        row[m] = {
          ...row[m]!,
          state: {
            ...s,
            x: Math.round((prev.x + s.x) / 2),
            y: Math.round((prev.y + s.y) / 2),
            headingDeg: anchorHeading,
            pose: s.pose === 'move' ? 'idle' : s.pose,
          },
        };
      }
    }
    k++;
  }
}

function hermiteWalkTangents(
  row: readonly Knot[],
  j: number,
  state: ReplayFrameState,
  next: ReplayFrameState,
  dx: number,
  dy: number,
  dt: number,
  dist: number,
  neighborTicks: number,
) {
  let tax = dx,
    tay = dy,
    tbx = dx,
    tby = dy;
  const p0 = row[j - 2];
  if (p0?.state && !row[j - 1]!.blink && canDepart(p0.state)) {
    const dt0 = row[j - 1]!.tick - p0.tick;
    if (dt0 > 0 && dt0 <= neighborTicks) {
      const dx0 = state.x - p0.state.x,
        dy0 = state.y - p0.state.y,
        d0Sq = dx0 * dx0 + dy0 * dy0;
      if (d0Sq === 0) {
        tax = dx * 0.55;
        tay = dy * 0.55;
      } else if (d0Sq <= (MAX_WALK_STEP * dt0) ** 2) {
        const w0 = dt / (dt0 + dt),
          w1 = dt0 / (dt0 + dt);
        tax = (w0 * (dx0 / dt0) + w1 * (dx / dt)) * dt;
        tay = (w0 * (dy0 / dt0) + w1 * (dy / dt)) * dt;
      }
    }
  }
  const p3 = row[j + 1];
  if (p3?.state && !p3.blink && p3.state.pose !== 'dead' && canDepart(next)) {
    const dt2 = p3.tick - row[j]!.tick;
    if (dt2 > 0 && dt2 <= neighborTicks) {
      const dx2 = p3.state.x - next.x,
        dy2 = p3.state.y - next.y,
        d2Sq = dx2 * dx2 + dy2 * dy2;
      if (d2Sq === 0) {
        tbx = dx * 0.55;
        tby = dy * 0.55;
      } else if (d2Sq <= (MAX_WALK_STEP * dt2) ** 2) {
        const w1 = dt2 / (dt + dt2),
          w2 = dt / (dt + dt2);
        tbx = (w1 * (dx / dt) + w2 * (dx2 / dt2)) * dt;
        tby = (w1 * (dy / dt) + w2 * (dy2 / dt2)) * dt;
      }
    }
  }
  const maxDev = dist * 0.6;
  const devA = Math.hypot(tax - dx, tay - dy);
  if (devA > maxDev) {
    const s = maxDev / devA;
    tax = dx + (tax - dx) * s;
    tay = dy + (tay - dy) * s;
  }
  const devB = Math.hypot(tbx - dx, tby - dy);
  if (devB > maxDev) {
    const s = maxDev / devB;
    tbx = dx + (tbx - dx) * s;
    tby = dy + (tby - dy) * s;
  }
  return { tax, tay, tbx, tby };
}
export function expressionFor(
  t: number,
  hp: number,
  max: number,
  cast?: number,
  kill?: number,
  death?: number,
  proposal?: number,
): Expression {
  if (hp === 0) return t - (death ?? t) < 22 ? 'shock' : 'cry';
  if (t - (kill ?? -Infinity) < 72) return 'smug';
  if (max > 0 && hp / max < 0.25) return 'angry';
  if (t - (proposal ?? -Infinity) < 36 || t - (cast ?? -Infinity) < 14) return 'think';
  return 'normal';
}
export class ReplayIndex {
  readonly stats = bySeat(() => [] as (Stats & HeroStatus)[]);
  readonly statuses = bySeat(() => [] as Ev<'hero_status'>[]);
  readonly snowballs = bySeat(() => [] as { tick: number; end: number }[]);
  readonly combatProcs: Ev<'combat_proc'>[] = [];
  private hasStatuses = false;
  private readonly deaths = bySeat(() => [] as Ev<'kill'>[]);
  private readonly cleanses = bySeat(() => [] as Ev<'cast'>[]);
  private readonly effects = bySeat(() => [] as { tick: number; until: number; bits: number }[]);
  readonly intents = bySeat(() => [] as Ev<'intent'>[]);
  readonly casts = bySeat(() => [] as Ev<'cast'>[]);
  readonly companions;
  readonly airborne = new Map<string, Ev<'airborne'>[]>();
  readonly transforms = bySeat(() => [] as Ev<'transform'>[]);
  private readonly formsById = bySeat(() => new Map<string, Ev<'transform'>[]>());
  activeForm(seat: SeatId, form: string, tick: number) {
    const row = latest(this.formsById[seat].get(form) ?? [], tick);
    return row?.active ? row : undefined;
  }
  skaarl(seat: SeatId, tick: number) {
    const change = latest(this.formsById[seat].get('skaarl') ?? [], tick);
    // Kled starts mounted and a death resets the mount without a transform event.
    return change && change.tick > (latest(this.deaths[seat], tick)?.tick ?? -1) ? change : undefined;
  }
  readonly emotes = bySeat(() => [] as Ev<'emote'>[]);
  readonly procs: Ev<'mark_proc'>[] = [];
  readonly impacts: (Ev<'missile_hit'> | Ev<'missile_blocked'> | Ev<'mark_proc'>)[] = [];
  readonly missileContacts = new Map<string, (Ev<'missile_hit'> | Ev<'missile_blocked'>)[]>();
  readonly directorEvents: ReplayEvent[] = [];
  readonly kills: Ev<'kill'>[] = [];
  readonly plates: Ev<'turret_plate'>[] = [];
  readonly structures: (Ev<'structure_destroyed'> | Ev<'inhibitor_respawn'>)[] = [];
  private readonly structureById = new Map<string, (Ev<'structure_destroyed'> | Ev<'inhibitor_respawn'>)[]>();
  private readonly plateById = new Map<string, Ev<'turret_plate'>[]>();
  private monsterTrackCache?: readonly MonsterTrack[];
  private dragonHistory: readonly { tick: number; element: DragonElement }[] = [];
  dragonElementAt(tick: number): DragonElement | undefined {
    const recorded = latest(this.dragonHistory, tick);
    if (recorded) return recorded.element;
    const schedule = objectiveSchedules.get(this.replay);
    if (schedule) return schedule.find(o => o.claim > tick && o.monster === 'elemental_dragon')?.element;
    if (this.riftChange && this.riftChange.tick <= tick) return this.riftChange.riftElement;
    return this.objectives.find(o => o.tick > tick && o.monster === 'elemental_dragon')?.element;
  }
  riftChange?: Ev<'epic_objective'>;
  readonly objectives: Ev<'epic_objective'>[] = [];
  readonly tactics: (Ev<'comms'> | Ev<'contract_locked'> | Ev<'contract_aborted'>)[] = [];
  readonly actions: (Ev<'cast'> | Ev<'kill'> | Ev<'epic_objective'> | Ev<'contract_locked'>)[] = [];
  readonly heroes: Record<SeatId, number>;
  readonly ids: Map<string, number>;
  private readonly grubs: number[];
  readonly singleGrubs: boolean;
  private readonly perTick: boolean;
  private readonly flashTicks = new Map<number, number[]>();
  private cached = -1;
  private chunkEntities: number[] = [];
  private frameEntities = new WeakMap<readonly (ReplayFrameState | undefined)[], readonly number[]>();
  entitiesInFrame(states: readonly (ReplayFrameState | undefined)[]) {
    return this.frameEntities.get(states) ?? states.flatMap((s, i) => s ? [i] : []);
  }
  private knots: Knot[][] = [];
  private lastFrame?: { tick: number; states: (ReplayFrameState | undefined)[] };
  constructor(readonly replay: StageReplay) {
    this.perTick = replay.frames.encoding === REPLAY_FRAME_ENCODING_V2;
    this.heroes = bySeat((seat) => replay.entities.findIndex((e) => e.kind === 'hero' && e.seatId === seat));
    this.ids = new Map(replay.entities.map((e, i) => [e.id, i]));
    this.grubs = replay.entities.flatMap((e, i) => e.kind === 'monster' && e.monsterKind === 'voidgrubs' ? [i] : []);
    this.singleGrubs = this.grubs.some(i => replay.entities[i]!.id !== 'voidgrubs');
    const explicit = new Map(replay.companions?.map(c => [c.id, c]));
    const modern = bySeat(id => lanesForChampion({ slug: replay.header.roster[id].championId }).length > 0);
    this.companions = new Map<number, CompanionEntity>();
    replay.entities.forEach((entity, i) => {
      if (entity.kind === 'monster' && entity.monsterKind === 'elemental_dragon' && entity.elementHistory)
        this.dragonHistory = entity.elementHistory;
      if (entity.kind !== 'summon') return;
      const prop = explicit.get(entity.id) ?? recordedCompanion(entity, modern[entity.owner]);
      if (prop) this.companions.set(i, prop);
    });
    this.directorEvents = replay.events.filter(e => e.kind !== 'hero_stats' && e.kind !== 'intent' &&
      e.kind !== 'hero_status' && e.kind !== 'combat_proc');
    for (const e of replay.events)
      switch (e.kind) {
        case 'hero_status':
          this.hasStatuses = true;
          this.statuses[e.seatId].push(e);
          break;
        case 'combat_proc': this.combatProcs.push(e); break;
        case 'airborne': {
          const rows = this.airborne.get(e.targetId) ?? [];
          rows.push(e);
          this.airborne.set(e.targetId, rows);
          break;
        }
        case 'transform': {
          this.transforms[e.seatId].push(e);
          const forms = this.formsById[e.seatId], history = forms.get(e.formId);
          if (history) history.push(e);
          else forms.set(e.formId, [e]);
          break;
        }
        case 'emote': this.emotes[e.seatId].push(e); break;
        case 'mark_proc': this.procs.push(e); this.impacts.push(e); break;
        case 'missile_hit': case 'missile_blocked': {
          const rows = this.missileContacts.get(e.missileId) ?? [];
          rows.push(e);
          this.missileContacts.set(e.missileId, rows);
          this.impacts.push(e);
          break;
        }
        case 'hero_stats':
          this.stats[e.seatId].push(e);
          break;
        case 'intent':
          this.intents[e.seatId].push(e);
          break;
        case 'cast':
          this.casts[e.seatId].push(e);
          this.actions.push(e);
          if (summonerSpell(this, e) === 'flash') {
            const hero = this.heroes[e.seatId], ticks = this.flashTicks.get(hero) ?? [];
            ticks.push(e.tick);
            this.flashTicks.set(hero, ticks);
          }
          break;
        case 'kill':
          this.deaths[e.victim].push(e);
          this.kills.push(e);
          this.actions.push(e);
          break;
        case 'turret_plate': {
          this.plates.push(e);
          const rows = this.plateById.get(e.structureId) ?? [];
          rows.push(e);
          this.plateById.set(e.structureId, rows);
          break;
        }
        case 'structure_destroyed':
        case 'inhibitor_respawn': {
          this.structures.push(e);
          const rows = this.structureById.get(e.structureId) ?? [];
          rows.push(e);
          this.structureById.set(e.structureId, rows);
          break;
        }
        case 'epic_objective':
          if (e.riftElement) this.riftChange = e;
          this.objectives.push(e);
          this.actions.push(e);
          break;
        case 'contract_locked':
          this.actions.push(e);
          this.tactics.push(e);
          break;
        case 'comms':
        case 'contract_aborted':
          this.tactics.push(e);
          break;
      }
    this.combatProcs.sort((a, b) => a.tick - b.tick);
    for (const seat of SEAT_IDS) {
      const rolls = this.snowballs[seat];
      for (const status of this.statuses[seat].sort((a, b) => a.tick - b.tick)) {
        const last = rolls.at(-1);
        if (status.bits & B.ROLLING_SNOWBALL) {
          if (last?.end !== Infinity) rolls.push({ tick: status.tick, end: Infinity });
        } else if (last?.end === Infinity) last.end = status.tick;
      }
    }
    if (!this.hasStatuses) this.indexLegacyEffects();
  }
  private indexLegacyEffects() {
    const heroSeat = (id?: string) => {
      const entity = this.replay.entities[this.ids.get(id ?? '') ?? -1];
      return entity?.kind === 'hero' ? entity.seatId : undefined;
    };
    for (const seat of SEAT_IDS) {
      const hero = resolveChampion(this.replay.header.roster[seat].championId, []);
      const arrivalRoots = new Map(SKILL_SLOTS.flatMap(slot => {
        const skill = hero?.kit[slot];
        if (skill?.targeting !== 'unit' || !/抵达后.*禁锢/.test(skill.description)) return [];
        const dash = skill.primitives.find(p => p.id === 'P07'), tether = skill.primitives.find(p => p.id === 'P12');
        return dash && tether ? [[slot, { dash: dash.dashTicks, root: tether.rootTicks }] as const] : [];
      }));
      for (const cast of this.casts[seat]) {
        const spell = summonerSpell(this, cast), target = heroSeat(cast.targetId);
        const arrival = SKILL_SLOTS.find(slot => slot === cast.slot && arrivalRoots.has(slot));
        if (target && arrival && sideOf(target) !== sideOf(seat) && this.perTick) {
          const timing = arrivalRoots.get(arrival)!;
          // A targeted dash emits no missile event. Its landing frame records both
          // bodies at the same point and the target's corresponding health loss.
          const victim = this.heroes[target], caster = this.heroes[seat];
          let before = this.frame(cast.tick - 1)[victim];
          for (let tick = cast.tick; tick <= cast.tick + timing.dash; tick++) {
            const frame = this.frame(tick), after = frame[victim], source = frame[caster];
            if (before && after?.hp && source?.hp && source.x === after.x && source.y === after.y &&
                before.hp + before.shield > after.hp + after.shield) {
              let until = tick + 1;
              while (until < tick + timing.root && until <= this.replay.header.durationTicks) {
                const next = this.frame(until)[victim];
                if (!next?.hp || next.x !== after.x || next.y !== after.y) break;
                until++;
              }
              this.effects[target].push({ tick, until, bits: B.ROOTED });
              break;
            }
            before = after;
          }
        }
        if (spell === 'cleanse' || cast.slot === 'ITEM_ACTIVE' &&
            (cast.itemId === 'quicksilver_sash' || cast.itemId === 'mercurial_scimitar')) this.cleanses[seat].push(cast);
        if ((spell === 'ignite' || spell === 'exhaust') && target && sideOf(target) !== sideOf(seat)) {
          this.effects[target].push({ tick: cast.tick, until: cast.tick + (spell === 'ignite' ? 100 : 60),
            bits: spell === 'ignite' ? B.IGNITED | B.GRIEVOUS : B.EXHAUSTED });
        } else if (spell === 'ghost') {
          this.effects[seat].push({ tick: cast.tick, until: cast.tick + 200, bits: B.GHOSTED });
        } else if (spell === 'teleport') {
          const until = Math.min(cast.tick + 60, this.replay.header.durationTicks + 1);
          let channelStarted = false, end = cast.tick;
          for (; end < until; end++) {
            const state = this.frame(end)[this.heroes[seat]];
            if (!state?.hp || (channelStarted && state.pose !== 'channel')) break;
            if (state.pose === 'channel') channelStarted = true;
          }
          this.effects[seat].push({ tick: cast.tick, until: end, bits: B.TELEPORTING });
        }
      }
    }
    for (const hit of this.impacts) {
      if (hit.kind !== 'missile_hit') continue;
      const target = heroSeat(hit.targetId);
      const missile = this.replay.entities[this.ids.get(hit.missileId) ?? -1];
      if (!target || missile?.kind !== 'skillshot' || sideOf(target) === sideOf(missile.owner)) continue;
      const hero = resolveChampion(this.replay.header.roster[missile.owner].championId, []);
      if (!hero) continue;
      // Require a recorded enemy contact and an unambiguous matching projectile.
      const matching = SKILL_SLOTS.filter(slot => hero.kit[slot].primitives.some(p =>
        p.id === missile.primitiveId && 'width' in p && missile.geometry.shape === 'line' && p.width === missile.geometry.width));
      if (matching.length !== 1) continue;
      const slot = matching[0]!, skill = hero.kit[slot];
      const cast = this.window(this.casts[missile.owner], hit.tick - 40, hit.tick).reverse().find(c => c.slot === slot);
      if (!cast) continue;
      // Legacy profiles retain effect descriptions and tether durations, but omit
      // runtime timers for hook-defined controls. Report those only at contact.
      const effect = skill.description.split(/[。！]/)[0] ?? '';
      const charm = /命中.*魅惑/.test(effect);
      const root = /束缚并伤害|禁锢命中的第一个|将一名敌人禁锢在原地|对(?:命中的敌方单位|沿途的敌人)造成伤害和禁锢/.test(effect);
      if (!charm && !root) continue;
      const tether = skill.primitives.find(p => p.id === 'P12' && p.tetherTicks === 1);
      // A unit-target tether can attach independently of the missile.
      if (tether && cast.targetId !== hit.targetId) continue;
      const duration = root && tether?.id === 'P12' ? Math.max(1, cast.tick + tether.tetherTicks + tether.rootTicks - hit.tick) : 1;
      this.effects[target].push({ tick: hit.tick, until: hit.tick + duration, bits: charm ? B.CHARMED : B.ROOTED });
    }
    for (const seat of SEAT_IDS) this.effects[seat].sort((a, b) => a.tick - b.tick);
  }
  heroStatusAt(seat: SeatId, tick: number, frameState = this.frame(tick)[this.heroes[seat]]) {
    if (frameState && (frameState.hp <= 0 || frameState.pose === 'dead')) return 0;
    if (this.hasStatuses) return latest(this.statuses[seat], tick)?.bits ?? 0;
    const reset = Math.max(latest(this.deaths[seat], tick)?.tick ?? -Infinity, latest(this.cleanses[seat], tick)?.tick ?? -Infinity);
    let bits = 0;
    for (const effect of this.window(this.effects[seat], tick - 200, tick)) {
      if (effect.tick <= reset || tick >= effect.until || effect.bits === B.TELEPORTING && frameState?.pose !== 'channel') continue;
      bits |= effect.bits;
    }
    const entity = this.replay.entities[this.heroes[seat]];
    const air = entity && latest(this.airborne.get(entity.id) ?? [], tick);
    if (air && air.tick > reset && tick < air.tick + air.durationTicks) bits |= B.AIRBORNE;
    else if (frameState?.pose === 'stunned' && reset < tick && !this.activeForm(seat, 'zhonya_stasis', tick)) bits |= B.STUNNED;
    return bits;
  }
  legacyIgnitePulse(seat: SeatId, tick: number) {
    if (this.hasStatuses || this.combatProcs.length) return false;
    const reset = Math.max(latest(this.deaths[seat], tick - 1)?.tick ?? -Infinity, latest(this.cleanses[seat], tick)?.tick ?? -Infinity);
    return this.window(this.effects[seat], tick - 100, tick - 20).some(effect =>
      (effect.bits & B.IGNITED) && effect.tick > reset && (tick - effect.tick) % 20 === 0);
  }
  window<T extends { tick: number }>(rows: readonly T[], from: number, to: number) {
    return rows.slice(upper(rows, from - 0.0001, at), upper(rows, to, at));
  }
  frame(time: number) {
    const t = clamp(time, 0, this.replay.header.durationTicks),
      chunks = this.replay.frames.chunks;
    if (this.lastFrame?.tick === t) return this.lastFrame.states;
    const i = upper(chunks, t, (c) => c.startTick) - 1;
    if (i !== this.cached) {
      this.cached = i;
      // A match can reserve thousands of entity IDs. Only a wave or two exists in any one chunk.
      this.knots = new Array<Knot[]>(this.replay.entities.length);
      const current = new Map<number, ReplayFrameState>();
      const decode = (idx: number, maxTick = Infinity) => {
        const chunk = chunks[idx];
        if (!chunk) return;
        let tick = chunk.startTick;
        for (const changes of decodeReplayChunk(chunk)) {
          for (const c of changes) {
            const state =
              c.kind === 'remove'
                ? undefined
                : c.kind === 'spawn'
                  ? c.state
                  : { ...current.get(c.entity)!, ...c.state };
            if (state) current.set(c.entity, state);
            else current.delete(c.entity);
            const row = this.knots[c.entity] ??= [], previous = row.at(-1);
            const flashes = this.flashTicks.get(c.entity);
            const after = this.perTick ? tick - 1 : previous?.tick ?? tick - 1;
            const flash = flashes?.[upper(flashes, after, n => n)];
            if (flash !== undefined && flash < tick && previous?.state && state) {
              // Sparse V1 samples report the landing later. Only the position
              // changes at the cast tick. HP, pose and other fields keep their timestamps.
              row.push({ tick: flash, state: { ...previous.state, x: state.x, y: state.y }, blink: true });
            }
            row.push({ tick, state, blink: flash === tick });
          }
          if (tick >= maxTick) break;
          tick++;
        }
      };
      decode(i);
      const horizon = (chunks[i + 1]?.startTick ?? Infinity) + ORB_WALK_GAP_TICKS;
      for (let nextIdx = i + 1; nextIdx < chunks.length && chunks[nextIdx]!.startTick <= horizon; nextIdx++) {
        decode(nextIdx, horizon);
      }
      this.chunkEntities = this.knots.flatMap((_, id) => [id]);
      if (this.perTick) {
        for (const id of this.chunkEntities) {
          if (this.replay.entities[id]?.kind === 'hero') dampHeroMicroPingPong(this.knots[id]!);
        }
      }
      for (const id of this.chunkEntities) {
        const prop = this.companions.get(id);
        if (prop?.companionKind !== 'shadow') continue;
        const owner = this.knots[this.heroes[prop.owner]];
        if (!owner) continue;
        const shadow = this.knots[id]!;
        for (let j = 1; j < shadow.length; j++) {
          const knot = shadow[j]!, before = shadow[j - 1]!.state, after = knot.state;
          if (!before || !after || (before.x === after.x && before.y === after.y)) continue;
          const p = upper(owner, knot.tick, at) - 1, landing = owner[p], origin = owner[p - 1]?.state;
          if (landing?.tick === knot.tick && origin?.x === after.x && origin.y === after.y &&
              landing.state?.x === before.x && landing.state.y === before.y) {
            knot.blink = landing.blink = true;
          }
        }
      }
    }
    const states = new Array<ReplayFrameState | undefined>(this.knots.length);
    for (const id of this.chunkEntities) {
      const row = this.knots[id]!, j = upper(row, t, at), a = row[j - 1], b = row[j];
      const state = a?.state, next = b?.state;
      states[id] = state;
      if (!state || !next || t === a.tick) continue;
      const step = this.step(a, b, t, this.replay.entities[id]?.kind === 'skillshot');
      if (!step) continue;
      const { dx, dy, dt, f, distSq } = step;
      if (step.walk) {
        const { tax, tay, tbx, tby } = hermiteWalkTangents(row, j, state, next, dx, dy, dt, Math.sqrt(distSq), this.perTick ? 1 : 6);
        const u = 1 - f, fU = f * u;
        states[id] = {
          ...state,
          x: state.x + dx * f + fU * (u * (tax - dx) - f * (tbx - dx)),
          y: state.y + dy * f + fU * (u * (tay - dy) - f * (tby - dy)),
        };
      } else {
        states[id] = { ...state, x: state.x + dx * f, y: state.y + dy * f };
      }
    }
    this.frameEntities.set(states, this.chunkEntities);
    this.lastFrame = { tick: t, states };
    return states;
  }
  private step(a: Knot, b: Knot, t: number, projectile = false) {
    const from = a.state, to = b.state;
    if (!from || !to || b.blink || !canDepart(from) || !to.hp || to.pose === 'dead') return;
    const span = b.tick - a.tick;
    // V2 omits unchanged ticks. V1 exhibitions also contain deliberately decimated motion.
    const dt = this.perTick ? 1 : span;
    if (this.perTick && span > 1 && t <= b.tick - 1) return;
    const dx = to.x - from.x, dy = to.y - from.y, distSq = dx * dx + dy * dy;
    const limit = projectile ? 2600 : Math.min(2600, MAX_DASH_STEP * dt);
    if (!distSq || distSq > limit * limit) return;
    return { dx, dy, distSq, dt, f: (t - (b.tick - dt)) / dt,
      walk: !projectile && span === dt && dt <= 6 && distSq <= (MAX_WALK_STEP * dt) ** 2 };
  }
  private orbWalkBridge(row: readonly Knot[], j: number, t: number) {
    let prevYaw: number | undefined,
      prevSpeed = 0,
      prevEndTick = -Infinity;
    for (let p = j - 1; p > 0 && t - row[p]!.tick <= ORB_WALK_GAP_TICKS; p--) {
      const k0 = row[p - 1]!, k1 = row[p]!;
      if (!k0.state || !k1.state || k1.blink || !canDepart(k0.state) || !canDepart(k1.state)) break;
      const pdx = k1.state.x - k0.state.x, pdy = k1.state.y - k0.state.y, pdt = this.perTick ? 1 : k1.tick - k0.tick;
      const pDistSq = pdx * pdx + pdy * pdy;
      if (pDistSq > (MAX_WALK_STEP * pdt) ** 2) break;
      if (pDistSq > 0) {
        prevYaw = Math.atan2(pdx, -pdy);
        prevSpeed = Math.sqrt(pDistSq) / pdt;
        prevEndTick = k1.tick;
        break;
      }
    }
    if (prevYaw === undefined) return;
    for (let q = Math.max(1, j); q < row.length; q++) {
      const k0 = row[q - 1]!, k1 = row[q]!;
      if (k0.tick - prevEndTick > ORB_WALK_GAP_TICKS) break;
      if (!k0.state || !k1.state || k1.blink || !canDepart(k0.state) || !canDepart(k1.state)) break;
      const ndx = k1.state.x - k0.state.x, ndy = k1.state.y - k0.state.y, ndt = this.perTick ? 1 : k1.tick - k0.tick;
      const nDistSq = ndx * ndx + ndy * ndy;
      const nextStart = k1.tick - ndt;
      if (nextStart - prevEndTick > ORB_WALK_GAP_TICKS || nDistSq > (MAX_WALK_STEP * ndt) ** 2) break;
      if (nDistSq > 0) {
        const nextYaw = Math.atan2(ndx, -ndy);
        const nextSpeed = Math.sqrt(nDistSq) / ndt;
        const u = clamp((t - prevEndTick) / Math.max(1, nextStart - prevEndTick), 0, 1);
        const s = u * u * (3 - 2 * u);
        const diff = Math.atan2(Math.sin(nextYaw - prevYaw), Math.cos(nextYaw - prevYaw));
        return {
          yaw: Math.atan2(Math.sin(prevYaw + diff * s), Math.cos(prevYaw + diff * s)),
          speed: prevSpeed + (nextSpeed - prevSpeed) * s,
        };
      }
    }
  }
  private motion(entity: number, t: number) {
    this.frame(t);
    const row = this.knots[entity];
    if (!row) return;
    const j = upper(row, t, at), a = row[j - 1], b = row[j];
    const state = a?.state, next = b?.state;
    if (!state || !canDepart(state)) return;
    if (next && (state.x !== next.x || state.y !== next.y)) {
      const step = this.step(a, b, t);
      if (!step) return;
      const { dx, dy, dt, distSq, f } = step;
      let vx = dx, vy = dy;
      const distance = Math.sqrt(distSq);
      if (step.walk) {
        const { tax, tay, tbx, tby } = hermiteWalkTangents(row, j, state, next, dx, dy, dt, distance, this.perTick ? 1 : 6);
        const c1 = 1 - 4 * f + 3 * f * f, c2 = 2 * f - 3 * f * f;
        vx += c1 * (tax - dx) - c2 * (tbx - dx);
        vy += c1 * (tay - dy) - c2 * (tby - dy);
      }
      return { yaw: Math.atan2(vx, -vy), speed: distance / dt };
    }
    if (state.pose !== 'stunned') return this.orbWalkBridge(row, j, t);
  }
  movement(entity: number, t: number) {
    return this.motion(entity, t)?.yaw;
  }
  speed(entity: number, t: number) {
    return this.motion(entity, t)?.speed ?? 0;
  }
  score(t: number) {
    const kda = bySeat(() => [0, 0, 0]),
      kills = { blue: 0, red: 0 },
      towers = { blue: 0, red: 0 },
      gold = { blue: 0, red: 0 };
    for (const e of this.kills) {
      if (e.tick > t) break;
      if (e.killer) {
        kda[e.killer][0]!++;
        kills[sideOf(e.killer)]++;
      }
      kda[e.victim][1]!++;
      for (const a of e.assists) kda[a][2]!++;
    }
    for (const e of this.structures) {
      if (e.tick > t) break;
      if (e.kind === 'structure_destroyed' && !/crystal|nexus$/.test(e.structureId)) towers[e.creditedSide]++;
    }
    for (const id of SEAT_IDS) {
      const s = latest(this.stats[id], t);
      if (s) gold[sideOf(id)] += s.earned ?? s.inventory.reduce((sum, slot) => sum + (slot ? this.item(slot.itemId).gold : 0), s.gold);
    }
    return { kda, kills, towers, gold };
  }
  private boonCache?: Boon[];
  get boons(): readonly Boon[] {
    if (this.boonCache) return this.boonCache;
    const boons: Boon[] = [];
    for (const e of this.objectives) {
      if (e.soulElement) {
        for (const seat of SEAT_IDS)
          if (sideOf(seat) === e.creditedSide)
            boons.push({
              kind: 'soul', seat,
              start: e.tick,
              end: Infinity, expires: Infinity,
              color: { infernal: '#FF935F', mountain: '#F9D178', ocean: '#6DF6DD', cloud: '#C7E6FF', hextech: '#75CBFF', chemtech: '#BEF56D' }[e.soulElement],
            });
      }
      if (e.monster !== 'baron' && e.monster !== 'elder_dragon') continue;
      const frame = this.frame(e.tick);
      const expires = e.tick + (e.monster === 'baron' ? 3600 : 3000);
      for (const seat of SEAT_IDS) {
        if (sideOf(seat) !== e.creditedSide || !frame[this.heroes[seat]]?.hp) continue;
        const death = this.kills.find((k) => k.tick >= e.tick && k.victim === seat);
        boons.push({
          kind: e.monster, seat,
          start: e.tick,
          end: Math.min(death?.tick ?? Infinity, expires), expires,
          color: e.monster === 'baron' ? '#C38AFF' : '#FFF3B3',
        });
      }
    }
    this.boonCache = boons;
    return boons;
  }
  private observed?: DamageSample[];
  damage(t: number) {
    const exact = SEAT_IDS.map(id => ({ id, damage: latest(this.stats[id], t)?.damageDealt }));
    if (exact.every(row => row.damage !== undefined)) return {
      estimated: false,
      rows: exact.map(row => ({ id: row.id, total: row.damage!, n: Math.round(row.damage! / Math.max(1 / 1200, t / 1200)) })).sort((a,b) => b.n - a.n),
    };
    let samples = damageLedgers.get(this.replay);
    if (!samples && !this.observed) {
      // Live v1 lacks an attributed damage event. Attribute an observed HP loss only to a single recent attacker.
      this.observed = [];
      const victims = new Map<number, SeatId>();
      for (const id of SEAT_IDS) victims.set(this.heroes[id], id);
      const last = new Map<number, number>(),
        source = new Map<number, { seat: SeatId; tick: number; ambiguous: boolean }>();
      let cursor = 0;
      for (const chunk of this.replay.frames.chunks) {
        let tick = chunk.startTick;
        for (const changes of decodeReplayChunk(chunk)) {
          while (cursor < this.actions.length && this.actions[cursor]!.tick <= tick) {
            const e = this.actions[cursor++]!;
            if (e.kind !== 'cast') continue;
            const target = this.ids.get(e.targetId ?? '');
            if (target === undefined || !victims.has(target)) continue;
            const prior = source.get(target);
            source.set(target, {
              seat: e.seatId,
              tick: e.tick,
              ambiguous: !!prior && prior.seat !== e.seatId && e.tick - prior.tick < 8,
            });
          }
          for (const change of changes) {
            if (change.kind === 'remove' || !victims.has(change.entity) || change.state.hp === undefined) continue;
            const hp = change.state.hp,
              old = last.get(change.entity),
              hit = source.get(change.entity);
            if (old !== undefined && old > hp && hit && !hit.ambiguous && tick - hit.tick <= 12)
              this.observed.push({ tick, seat: hit.seat, amount: old - hp });
            last.set(change.entity, hp);
          }
          tick++;
        }
      }
    }
    samples ??= this.observed ?? [];
    const dealt = bySeat(() => 0);
    for (const row of samples) {
      if (row.tick > t) break;
      dealt[row.seat] += row.amount;
    }
    return {
      estimated: !damageLedgers.has(this.replay),
      rows: SEAT_IDS.map((id) => ({ id, total: dealt[id], n: Math.round(dealt[id] / Math.max(1, t / 1200)) })).sort((a, b) => b.n - a.n),
    };
  }
  baronPit(t: number): { kind: 'voidgrubs' | 'herald' | 'baron'; spawn: number } | undefined {
    if (!this.grubs.length) return; // Exhibition replays supply their own objective schedule.
    const { voidgrubs, herald, baron } = LOL_S16_CONSTANTS.monsters;
    const grubStart = this.singleGrubs ? voidgrubs.spawnTick : 6000;
    const heraldStart = this.singleGrubs ? herald.spawnTick : 9600;
    const frame = this.frame(t);
    if (t < grubStart) return { kind: 'voidgrubs', spawn: grubStart };
    if (this.grubs.some(i => (frame[i]?.hp ?? 0) > 0)) return { kind: 'voidgrubs', spawn: t };
    if (!this.singleGrubs && t < heraldStart) {
      const kills = this.objectives.filter(o => o.monster === 'voidgrubs' && o.tick <= t);
      const next = kills.length === 1 ? kills[0]!.tick + 1800 : Infinity;
      if (t < next && next < heraldStart) return { kind: 'voidgrubs', spawn: next };
    }
    if (t < heraldStart || (frame[this.ids.get('herald') ?? -1]?.hp ?? 0) > 0) return { kind: 'herald', spawn: heraldStart };
    const last = this.objectives.filter(o => o.monster === 'baron' && o.tick <= t).at(-1);
    return { kind: 'baron', spawn: last ? last.tick + baron.respawnTicks : baron.spawnTick };
  }
  get monsterTracks(): readonly MonsterTrack[] {
    if (this.monsterTrackCache) return this.monsterTrackCache;
    const byEntity = new Map<
      number,
      {
        entityIndex: number;
        id: string;
        monsterKind: MonsterKind;
        campId?: string;
        home: Vec2;
        hasHome: boolean;
        spawns: number[];
        deaths: number[];
        alive: boolean;
      }
    >();
    this.replay.entities.forEach((entity, i) => {
      if (entity.kind !== 'monster') return;
      const camp = RIFT_MAP_SPEC.camps.find((c) => c.id === entity.id || c.id === entity.campId);
      const scuttle = RIFT_MAP_SPEC.scuttles.find((s) => s.id === entity.id || s.id === entity.campId);
      byEntity.set(i, {
        entityIndex: i,
        id: entity.id,
        monsterKind: entity.monsterKind,
        campId: entity.campId,
        home: monsterHomePosition(entity),
        hasHome: !!(camp || scuttle || isEpicMonster(entity.monsterKind)),
        spawns: [],
        deaths: [],
        alive: false,
      });
    });
    if (!byEntity.size) {
      this.monsterTrackCache = [];
      return this.monsterTrackCache;
    }
    const isAliveState = (state: { hp?: number; pose?: string }, prevAlive: boolean) => {
      if (state.pose === 'dead') return false;
      if (state.hp !== undefined) return state.hp > 0;
      return prevAlive;
    };
    for (const chunk of this.replay.frames.chunks) {
      let f = 0;
      let tick = chunk.startTick;
      for (const changes of decodeReplayChunk(chunk)) {
        if (f === 0) {
          const present = new Set<number>();
          for (const c of changes) {
            const track = byEntity.get(c.entity);
            if (!track) continue;
            if (c.kind === 'spawn' && isAliveState(c.state, false)) {
              present.add(c.entity);
              if (!track.hasHome) {
                track.home = { x: c.state.x, y: c.state.y };
                track.hasHome = true;
              }
              if (!track.alive) {
                track.spawns.push(tick);
                track.alive = true;
              }
            }
          }
          for (const [idx, track] of byEntity) {
            if (track.alive && !present.has(idx)) {
              track.deaths.push(tick);
              track.alive = false;
            }
          }
          f++;
          tick++;
          continue;
        }
        for (const c of changes) {
          const track = byEntity.get(c.entity);
          if (!track) continue;
          if (c.kind === 'remove') {
            if (track.alive) {
              track.deaths.push(tick);
              track.alive = false;
            }
          } else if (c.kind === 'spawn') {
            if (!track.hasHome) {
              track.home = { x: c.state.x, y: c.state.y };
              track.hasHome = true;
            }
            const nowAlive = isAliveState(c.state, false);
            if (nowAlive && !track.alive) {
              track.spawns.push(tick);
              track.alive = true;
            } else if (!nowAlive && track.alive) {
              track.deaths.push(tick);
              track.alive = false;
            }
          } else {
            const nowAlive = isAliveState(c.state, track.alive);
            if (nowAlive && !track.alive) {
              track.spawns.push(tick);
              track.alive = true;
            } else if (!nowAlive && track.alive) {
              track.deaths.push(tick);
              track.alive = false;
            }
          }
        }
        f++;
        tick++;
      }
    }
    // Short recordings can end before a registered S16 pit monster ever appears.
    if (this.singleGrubs) for (const track of byEntity.values()) {
      const kind = track.monsterKind;
      if (!track.spawns.length && (kind === 'voidgrubs' || kind === 'herald') &&
          this.replay.header.durationTicks < LOL_S16_CONSTANTS.monsters[kind].spawnTick)
        track.spawns.push(LOL_S16_CONSTANTS.monsters[kind].spawnTick);
    }
    this.monsterTrackCache = [...byEntity.values()].map(
      ({ entityIndex, id, monsterKind, campId, home, spawns, deaths }) => ({
        entityIndex,
        id,
        monsterKind,
        campId,
        home,
        spawns,
        deaths,
      }),
    );
    return this.monsterTrackCache;
  }
  item(id: ItemId) {
    const header = this.replay.header;
    const oldSupportItem = id === 'world_atlas' || id === 'runic_compass' || id === 'bounty_of_worlds';
    return resolveItemSpec(id, header.s16RulesVersion === 2 || header.combatTelemetryVersion === 1 && !oldSupportItem);
  }
  structure(id: string, t: number) {
    const rows = this.structureById.get(id) ?? [];
    const idx = upper(rows, t, at);
    const last = rows[idx - 1];
    const site = structureSites.get(id);
    const revised = this.replay.header.s16RulesVersion === 2;
    const gate = revised && site?.kind === 'turret' && site.tier === 'nexus';
    const destroyed = last?.kind === 'structure_destroyed' && (!gate || t < last.tick + 3600);
    const destroyedAt = destroyed ? last.tick : undefined;
    let respawnAt: number | undefined;
    if (destroyed && destroyedAt !== undefined && id.endsWith('-crystal')) {
      const nextRespawn = rows.slice(idx).find((e) => e.kind === 'inhibitor_respawn');
      respawnAt = nextRespawn ? nextRespawn.tick : destroyedAt + INHIBITOR_RESPAWN_TICKS;
    }
    if (gate && destroyedAt !== undefined) respawnAt = destroyedAt + 3600;
    const plated = site?.kind === 'turret' && (revised ? site.tier !== 'nexus' : site.tier === 'outer' && t < 16800);
    return {
      plates: plated && !destroyed ? latest(this.plateById.get(id) ?? [], t)?.platesRemaining ?? 5 : 0,
      destroyed,
      destroyedAt,
      respawnAt,
    };
  }
  face(id: SeatId, t: number, hp: number, max: number) {
    const recent = this.window(this.kills, t - 120, t),
      msgs = this.window(this.tactics, t - 36, t);
    if (
      hp > 0 &&
      msgs.some((e) => e.kind === 'comms' && e.message.operation.kind === 'REJECT' && e.message.from === id)
    )
      return 'angry';
    if (hp > 0 && this.window(this.objectives, t - 60, t).some((e) => e.slayer === id && e.stolen)) return 'smug';
    const attackers = new Set(
      this.window(this.actions, t - 15, t).flatMap((e) =>
        e.kind === 'cast' && this.ids.get(e.targetId ?? '') === this.heroes[id] ? [e.seatId] : [],
      ),
    );
    if (hp > 0 && attackers.size >= 2) return 'shock';
    return expressionFor(
      t,
      hp,
      max,
      latest(this.casts[id], t)?.tick,
      recent.filter((e) => e.killer === id).at(-1)?.tick,
      latest(
        this.kills.filter((e) => e.victim === id),
        t,
      )?.tick,
      msgs.filter((e) => e.kind === 'comms' && e.message.from === id).at(-1)?.tick,
    );
  }
}
