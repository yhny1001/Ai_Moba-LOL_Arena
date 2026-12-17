import { RIFT_MAP_SPEC, SEAT_IDS, TICK_RATE_HZ, decodeReplayChunk, readReplaySnapshot, seatsForSide, sideOf } from '@arena/protocol';
import type { BatchScrimTelemetry, DragonElement, ItemId, JunglePet, KeystoneId, KeystoneTree, MatchReplayPackage, MatchScrimTelemetry, RejectedShopOp, ReplayEvent, ReplayFrameState, SeatId, Side, SummonerSpell, Vec2 } from '@arena/protocol';
import type { WorkspaceFiles } from '@arena/sandbox';
import { bySeat, opponent, otherSide } from './common.js';

const epicKey = { elemental_dragon: 'dragons', herald: 'herald', baron: 'barons', elder_dragon: 'elders', voidgrubs: 'voidgrubs' } as const;
const NON_COMBAT_ACTIVES = new Set<ItemId>([
  'health_potion', 'refillable_potion', 'control_ward', 'world_atlas', 'runic_compass', 'bounty_of_worlds',
]);
const epicCounts = () => ({ dragons: 0, herald: 0, barons: 0, elders: 0, voidgrubs: 0 });
type EpicCounts = ReturnType<typeof epicCounts>;
export const combatMetricKeys = ['intentPingPongs', 'pitOscillations', 'ultCasts', 'earlyUltSelfCancels', 'missedSmiteInPit', 'teamBaronBouts'] as const;
export type CombatMetrics = Partial<Record<typeof combatMetricKeys[number], number>>;

export function sumCombatMetrics(samples: readonly CombatMetrics[]): CombatMetrics {
  const sums: CombatMetrics = {};
  for (const key of combatMetricKeys) {
    if (samples.length && samples.every(sample => sample[key] !== undefined)) {
      sums[key] = samples.reduce((sum, sample) => sum + sample[key]!, 0);
    }
  }
  return sums;
}

type Intent = Extract<ReplayEvent, { kind: 'intent' }>;
const pitIntents = new Set(['争夺史诗资源', '龙坑']);
const laneOrRegroup = new Set(['推线', '脱战补给', '等待队友']);
function pitReversal(first: Intent, middle: Intent, last: Intent) {
  if (!(pitIntents.has(first.intentTag) && laneOrRegroup.has(middle.intentTag) ||
        laneOrRegroup.has(first.intentTag) && pitIntents.has(middle.intentTag))) return false;
  return Object.values(RIFT_MAP_SPEC.pits).some(({ center }) =>
    [first, middle, last].every(({position}) => Math.hypot(position.x - center.x, position.y - center.y) <= 1400));
}

export interface SeatDiagnostics extends CombatMetrics {
  matchId: string;
  physicalSeat: SeatId;
  keystone?: KeystoneId;
  /** Secondary rune path of the seat's locked rune page (compact; full pages stay in the draft). */
  secondaryTree?: KeystoneTree;
  junglePet?: JunglePet;
  opponentChampionId: string;
  championId: string;
  won: boolean;
  durationMinutes: number;
  kills: number;
  deaths: number;
  assists: number;
  teamKills: { allied: number; enemy: number };
  castsTargetingEnemyHeroes: number;
  finalLevel: number;
  finalCs: number;
  itemsBuilt: ItemId[];
  opponentItemsBuilt: ItemId[];
  avgUnspentGoldOnDeath: number;
  peakUnspentGoldOnDeath: number;
  unusedActiveItemCount: number;
  unusedActiveItems: ItemId[];
  combatActiveItemCasts?: Partial<Record<ItemId, number>>;
  rejectedShopOps: readonly RejectedShopOp[];
  teamEpics: { allied: EpicCounts; enemy: EpicCounts };
  riftElement?: DragonElement;
  dragonSoul?: { side: Side; element: DragonElement };
  voidgrubKills: number;
  voidgrubSteals: number;
  baronKills: number;
  teamStructuresDestroyed: { allied: number; enemy: number };
  finalGoldDiff: number;
  csAt10Min: number | null;
  opponentCsAt10Min: number | null;
  visionScore: number;
  opponentVisionScore: number;
  contractsLocked: number;
  lastDeath?: Omit<MatchScrimTelemetry['seats'][SeatId]['deathTraces'][number], 'trajectory'>;
}
export type MatchDiagnostics = Record<SeatId, SeatDiagnostics>;

/** Retain the terminal event and frame evidence when a training replay is discarded. */
export function nexusFinish(replay: MatchReplayPackage) {
  const { durationTicks, winner } = replay.header;
  const structureId = otherSide(winner) + '-nexus';
  const event = replay.events.find(e => e.kind === 'structure_destroyed' && e.structureId === structureId);
  if (event?.kind !== 'structure_destroyed') return null;
  const index = replay.entities.findIndex(e => e.kind === 'structure' && e.id === structureId);
  const frame = readReplaySnapshot(replay.frames.chunks, durationTicks);
  return { structureId: event.structureId, tick: event.tick, creditedSide: event.creditedSide, hp: frame.get(index)?.hp };
}

/** The enclosing key follows the player between map sides. Inventory and economy are the last recorded samples. */
export function matchDiagnostics(match: MatchScrimTelemetry, replay?: Pick<MatchReplayPackage, 'events' | 'economySamples'> & Partial<Pick<MatchReplayPackage, 'header'>>) {
  const epics = { blue: epicCounts(), red: epicCounts() };
  const structures = { blue: 0, red: 0 };
  const teamKills = { blue: 0, red: 0 };
  const goldDiff = replay?.economySamples.at(-1)?.goldDiff ?? 0;
  const physical = bySeat<SeatDiagnostics>((physicalSeat) => {
    const side = sideOf(physicalSeat), enemy = otherSide(side), seat = match.seats[physicalSeat];
    const assignment = replay?.header?.draft.assignments[physicalSeat];
    const directive = replay?.header?.playbooks[side].seatDirectives[physicalSeat];
    const keystone = assignment?.keystone ?? directive?.keystone;
    const junglePet = assignment?.junglePet ?? directive?.junglePet;
    const secondaryTree = (assignment?.runes ?? directive?.runes)?.secondaryTree;
    const death = seat.deathTraces.at(-1);
    const deadGolds = seat.deathTraces.flatMap(d => d.unspentGold !== undefined ? [d.unspentGold] : []);
    const unusedActives = seat.deathTraces.flatMap(d => d.unusedActiveItems);
    return {
      matchId: match.matchId, physicalSeat, opponentChampionId: match.seats[opponent(physicalSeat)].championId, championId: seat.championId, won: match.winner === side,
      ...(keystone !== undefined && { keystone }), ...(junglePet !== undefined && { junglePet }),
      ...(secondaryTree !== undefined && { secondaryTree }),
      durationMinutes: match.durationTicks / (60 * TICK_RATE_HZ),
      kills: 0, deaths: replay ? 0 : seat.deathTraces.length, assists: 0, teamKills: { allied: 0, enemy: 0 },
      castsTargetingEnemyHeroes: 0, finalLevel: 1, finalCs: seat.csAt10Min ?? 0,
      itemsBuilt: [], opponentItemsBuilt: [],
      avgUnspentGoldOnDeath: deadGolds.length ? Math.round(deadGolds.reduce((a, b) => a + b, 0) / deadGolds.length) : 0,
      peakUnspentGoldOnDeath: deadGolds.length ? Math.max(...deadGolds) : 0,
      unusedActiveItemCount: unusedActives.length,
      unusedActiveItems: [...new Set(unusedActives)],
      rejectedShopOps: seat.rejectedShopOps ?? [],
      teamEpics: { allied: epics[side], enemy: epics[enemy] }, voidgrubKills: 0, voidgrubSteals: 0, baronKills: 0,
      teamStructuresDestroyed: { allied: 0, enemy: 0 }, finalGoldDiff: side === 'blue' ? goldDiff : 0 - goldDiff,
      csAt10Min: seat.csAt10Min, opponentCsAt10Min: match.seats[opponent(physicalSeat)].csAt10Min,
      visionScore: seat.visionScore ?? 0, opponentVisionScore: match.seats[opponent(physicalSeat)].visionScore ?? 0,
      contractsLocked: seat.comms.contractsLocked,
      ...(death && { lastDeath: { deathTick: death.deathTick, killer: death.killer, lastCast: death.lastCast,
        unusedSummoners: death.unusedSummoners, unusedActiveItems: death.unusedActiveItems,
        ...(death.unspentGold !== undefined && { unspentGold: death.unspentGold }) } }),
    };
  });
  const history = bySeat((): Intent[] => []);
  const lastBaron = { blue: -Infinity, red: -Infinity };
  const bouts = { blue: 0, red: 0 };
  let riftElement: DragonElement | undefined;
  let dragonSoul: { side: Side; element: DragonElement } | undefined;
  for (const seat of Object.values(physical)) {
    if (replay) Object.assign(seat, { intentPingPongs: 0, pitOscillations: 0, ultCasts: 0, combatActiveItemCasts: {} });
    if (replay?.header?.combatTelemetryVersion === 1) Object.assign(seat, {earlyUltSelfCancels: 0, missedSmiteInPit: 0});
  }
  for (const e of replay?.events ?? []) {
    if (e.kind === 'intent') {
      const changes = history[e.seatId];
      if (changes.at(-1)?.intentTag === e.intentTag) continue;
      const [first, middle] = changes;
      if (first && middle && first.intentTag === e.intentTag && e.tick - first.tick <= 45) {
        physical[e.seatId].intentPingPongs!++;
        if (pitReversal(first, middle, e)) physical[e.seatId].pitOscillations!++;
      }
      if (changes.length === 2) changes.shift();
      changes.push(e);
    } else if (e.kind === 'channel_interrupted' && e.slot === 'R' && (e.reason === 'move' || e.reason === 'cast')
      && e.tick >= e.startedTick && e.tick - e.startedTick <= 2 && physical[e.seatId].earlyUltSelfCancels !== undefined) {
      physical[e.seatId].earlyUltSelfCancels!++;
    } else if (e.kind === 'hero_stats') {
      const seat = physical[e.seatId];
      seat.finalLevel = e.level;
      seat.finalCs = e.cs;
      seat.itemsBuilt = e.inventory.flatMap(slot => slot ? [slot.itemId] : []);
    } else if (e.kind === 'cast') {
      if (e.slot === 'R') physical[e.seatId].ultCasts!++;
      if (e.slot === 'ITEM_ACTIVE' && e.itemId && !NON_COMBAT_ACTIVES.has(e.itemId)) {
        const counts = physical[e.seatId].combatActiveItemCasts;
        if (counts) counts[e.itemId] = (counts[e.itemId] ?? 0) + 1;
      }
      if (e.targetId && Object.hasOwn(physical, e.targetId) && e.targetId[0] !== e.seatId[0]) physical[e.seatId].castsTargetingEnemyHeroes++;
      if (e.targetId === 'baron' && e.tick >= 20 * 60 * TICK_RATE_HZ) {
        const side = sideOf(e.seatId);
        if (e.tick - lastBaron[side] > 160) bouts[side]++;
        lastBaron[side] = e.tick;
      }
    } else if (e.kind === 'kill') {
      if (e.killer) { physical[e.killer].kills++; teamKills[sideOf(e.killer)]++; }
      physical[e.victim].deaths++;
      for (const id of e.assists) physical[id].assists++;
    } else if (e.kind === 'epic_objective') {
      for (const seat of e.outOfRangeReadySmite ?? []) {
        if (physical[seat].missedSmiteInPit !== undefined) physical[seat].missedSmiteInPit!++;
      }
      if (e.riftElement) riftElement = e.riftElement;
      if (e.soulElement) dragonSoul = { side: e.creditedSide, element: e.soulElement };
      epics[e.creditedSide][epicKey[e.monster]]++;
      if (e.monster === 'voidgrubs') {
        physical[e.slayer].voidgrubKills++;
        if (e.stolen) physical[e.slayer].voidgrubSteals++;
      } else if (e.monster === 'baron') physical[e.slayer].baronKills++;
    } else if (e.kind === 'structure_destroyed') structures[e.creditedSide]++;
  }
  if (!replay) for (const bill of Object.values(match.seats)) {
    for (const death of bill.deathTraces) if (death.killer) {
      physical[death.killer].kills++; teamKills[sideOf(death.killer)]++;
    }
  }
  const players = {} as MatchDiagnostics;
  for (const seat of Object.values(physical)) {
    const side = sideOf(seat.physicalSeat);
    const bill = match.seats[seat.physicalSeat];
    if (replay) {
      seat.teamBaronBouts = bouts[side];
      if (riftElement) seat.riftElement = riftElement;
      if (dragonSoul) seat.dragonSoul = dragonSoul;
    }
    seat.deaths = Math.max(seat.deaths, bill.deathTraces.length);
    seat.opponentItemsBuilt = [...physical[opponent(seat.physicalSeat)].itemsBuilt];
    seat.teamKills = { allied: teamKills[side], enemy: teamKills[otherSide(side)] };
    seat.teamStructuresDestroyed = { allied: structures[side], enemy: structures[otherSide(side)] };
    players[bill.trainingSeat] = seat;
  }
  return players;
}

// Follow the same relative file / .js / directory-index resolution as the seat VM.
// A computed require can refer to any descendant of its importing directory.
export function workspaceDiagnostics(files: WorkspaceFiles) {
  const paths = Object.keys(files).sort(), reachable = new Set<string>();
  const pending = ['index.js'];
  while (pending.length) {
    const path = pending.pop()!;
    if (reachable.has(path) || !Object.hasOwn(files, path)) continue;
    reachable.add(path);
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const calls = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\brequire\b(?:\s*\(\s*(?:(['"])(\.\/[^'"\\]+)\1\s*\))?)?/g;
    for (const match of files[path]!.matchAll(calls)) {
      const templateImport = match[0].startsWith('`') && match[0].includes('${') && /\brequire\b/.test(match[0]);
      if (!match[0].startsWith('require') && !templateImport) continue;
      if (!match[2]) {
        pending.push(...paths.filter(p => p.endsWith('.js') && p.startsWith(directory) && !reachable.has(p)));
        continue;
      }
      const base = directory + match[2].slice(2);
      const resolved = [base, base + '.js', base + '/index.js'].find(p => p.endsWith('.js') && Object.hasOwn(files, p));
      if (resolved) pending.push(resolved);
    }
  }
  return {
    unreachableFiles: paths.filter(p => p.endsWith('.js') && !reachable.has(p)),
    activeModuleCount: reachable.size,
    specialistChampions: paths.flatMap(path => {
      const slug = /^heroes\/([a-z0-9]+(?:_[a-z0-9]+)*)\.js$/.exec(path)?.[1];
      return slug && reachable.has(path) ? [slug] : [];
    }),
  };
}

type ChampionResults = BatchScrimTelemetry['seats'][SeatId]['heroProficiency'];
export function topChampions(batches: readonly ChampionResults[]) {
  const totals = new Map<string, ChampionResults[number]>();
  for (const batch of batches) for (const hero of batch) {
    const prior = totals.get(hero.championId);
    totals.set(hero.championId, { ...hero, games: hero.games + (prior?.games ?? 0),
      wins: hero.wins + (prior?.wins ?? 0), csDiffAt10Total: hero.csDiffAt10Total + (prior?.csDiffAt10Total ?? 0) });
  }
  return [...totals.values()].sort((a, b) => b.games - a.games || b.wins / b.games - a.wins / a.games ||
    a.championId.localeCompare(b.championId)).slice(0, 3);
}

// ---------- Pure Factual Review Evidence Extractor (Zero Scores / Zero Judgments) ----------

export type GankWindow = '0-5m' | '5-10m' | '10-15m' | '15-20m';

export interface SeatTimelineFact {
  tick: number;
  timeSec: number;
  category: 'death' | 'kill' | 'assist' | 'teamfight' | 'pre_epic' | 'cast' | 'ward' | 'comms' | 'gank';
  summary: string;
}

export interface SeatDeathFact {
  deathTick: number;
  timeSec: number;
  killerSeat: SeatId | null;
  assists: SeatId[];
  position: Vec2;
  zone: string;
  lastCast: string | null;
  unusedSummoners: readonly SummonerSpell[];
  unusedActiveItems: readonly ItemId[];
  unspentGold?: number;
  recentCastsBeforeDeath: Array<{ tick: number; slot: string; spell?: SummonerSpell; itemId?: ItemId }>;
  recentCommsBeforeDeath: Array<{ tick: number; kind: string; intent?: string }>;
}

export interface SeatPreEpicFact {
  monster: string;
  epicTick: number;
  epicTimeSec: number;
  creditedSquad: Side;
  zone60sBefore: string;
  zone30sBefore: string;
  alive60sBefore: boolean;
  distanceToPit60sBefore: number;
}

export interface SeatReviewFacts {
  seatId: SeatId;
  physicalSeat: SeatId;
  squad: Side;
  physicalSide: Side;
  championId: string;
  opponentChampionId: string;
  won: boolean;
  kills: number;
  deaths: number;
  assists: number;
  csAt10Min: number | null;
  finalCs: number;
  earnedGold: number;
  damageDealt: number;
  visionScore: number;
  wardsPlaced: number;
  faultCount: number;
  itemsBuilt?: readonly ItemId[];
  deathsDetail: SeatDeathFact[];
  teamfights: Array<{ startTick: number; endTick: number; zone: string; kills: number; deaths: number; assists: number; castsCount: number }>;
  preEpicPresence: SeatPreEpicFact[];
  keyCasts: Array<{ tick: number; timeSec: number; slot: string; spell?: SummonerSpell; itemId?: ItemId; targetId?: string; zone: string; interrupted?: boolean }>;
  summonerCasts: Array<{ tick: number; timeSec: number; spell: SummonerSpell; slot: 'SUMMONER_1' | 'SUMMONER_2'; zone: string }>;
  wardPlacements: Array<{ tick: number; timeSec: number; position: Vec2; zone: string }>;
  comms: {
    sentCount: number;
    proposalsSent: number;
    acksSent: number;
    rejectsSent: number;
    sosSent: number;
    contractsLocked: number;
    events: Array<{ tick: number; timeSec: number; kind: string; intent?: string; proposalId?: string; reason?: string }>;
  };
  gankEvents: Array<{ tick: number; timeSec: number; zone: string; window: GankWindow; hadKillOrAssist: boolean }>;
  timeline: SeatTimelineFact[];
}

export interface PreEpicWindowFact {
  monster: string;
  epicTick: number;
  epicTimeSec: number;
  windowStartTick: number;
  creditedSquad: Side;
  slayer: SeatId;
  stolen: boolean;
  positionsAtMinus60s: Partial<Record<SeatId, { zone: string; alive: boolean; position: Vec2 }>>;
  positionsAtMinus30s: Partial<Record<SeatId, { zone: string; alive: boolean; position: Vec2 }>>;
  wardsNearPit: Record<Side, number>;
  killsInWindow: Array<{ tick: number; killer: SeatId | null; victim: SeatId }>;
}

export interface OpponentReplayFacts {
  opponentSquad: Side;
  junglePath: Array<{ tick: number; timeSec: number; seatId: SeatId; championId: string; zone: string; position: Vec2 }>;
  wardPlacements: Array<{ tick: number; timeSec: number; seatId: SeatId; championId: string; zone: string; position: Vec2 }>;
  gankDistribution: {
    byWindow: Record<GankWindow, number>;
    events: Array<{ tick: number; timeSec: number; seatId: SeatId; championId: string; zone: string; hadKillOrAssist: boolean }>;
  };
  summonerCasts: Array<{ tick: number; timeSec: number; seatId: SeatId; championId: string; spell: SummonerSpell; slot: 'SUMMONER_1' | 'SUMMONER_2'; zone: string }>;
  seatSummaries: Array<{
    seatId: SeatId;
    championId: string;
    kills: number;
    deaths: number;
    assists: number;
    csAt10Min: number | null;
    finalCs: number;
    wardsPlaced: number;
    summoners: readonly [SummonerSpell, SummonerSpell];
  }>;
}

export interface GlobalReplayFacts {
  matchId: string;
  durationTicks: number;
  durationSeconds: number;
  winnerPhysicalSide: Side;
  winningSquad: Side;
  economySamples: Array<{ tick: number; timeSec: number; goldDiffBlueMinusRed: number; experienceDiffBlueMinusRed: number }>;
  killsTimeline: Array<{ tick: number; timeSec: number; killer: SeatId | null; victim: SeatId; assists: SeatId[]; zone: string }>;
  epicsTimeline: Array<{ tick: number; timeSec: number; monster: string; creditedSquad: Side; slayer: SeatId; stolen: boolean; outOfRangeReadySmite: SeatId[] }>;
  structuresTimeline: Array<{ tick: number; timeSec: number; structureId: string; creditedSquad: Side }>;
  closingTimeline?: readonly string[];
  teamfights: Array<{ startTick: number; endTick: number; zone: string; participants: SeatId[]; killCount: number; killsBySquad: Record<Side, number> }>;
  preEpicWindows: PreEpicWindowFact[];
  commsBySquad: Record<Side, { messages: number; proposals: number; acks: number; rejects: number; sos: number; contractsLocked: number; contractsAborted: number }>;
}

export interface MatchReviewEvidence {
  matchId: string;
  globalFacts: GlobalReplayFacts;
  seatTimelines: Record<SeatId, SeatReviewFacts>;
  opponentFacts: Record<Side, OpponentReplayFacts>;
}

function classifyRiftZone(x: number, y: number): string {
  if (x < 2100 && y < 2100) return 'blue_fountain';
  if (x > 13900 && y > 13900) return 'red_fountain';
  if (x < 3800 && y < 3800) return 'blue_base';
  if (x > 12200 && y > 12200) return 'red_base';
  const baron = RIFT_MAP_SPEC.pits.baron.center;
  if (Math.hypot(x - baron.x, y - baron.y) <= 1600) return 'baron_pit';
  const dragon = RIFT_MAP_SPEC.pits.dragon.center;
  if (Math.hypot(x - dragon.x, y - dragon.y) <= 1600) return 'dragon_pit';
  if (Math.abs(x + y - 16000) <= 1700) return y > 8000 ? 'top_river' : 'bot_river';
  if (Math.abs(x - y) <= 1500) return 'mid_lane';
  if (x < 3000 || y > 13000) return 'top_lane';
  if (y < 3000 || x > 13000) return 'bot_lane';
  return x + y < 16000 ? 'blue_jungle' : 'red_jungle';
}

function gankWindowForTick(tick: number): GankWindow {
  if (tick < 5 * 60 * TICK_RATE_HZ) return '0-5m';
  if (tick < 10 * 60 * TICK_RATE_HZ) return '5-10m';
  if (tick < 15 * 60 * TICK_RATE_HZ) return '10-15m';
  return '15-20m';
}

function formatTickClock(tick: number): string {
  const sec = Math.floor(tick / TICK_RATE_HZ);
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function extractReviewEvidence(match: MatchScrimTelemetry, replay: MatchReplayPackage): MatchReviewEvidence {
  const diag = matchDiagnostics(match, replay);
  const physToTrain = bySeat((phys) => match.seats[phys].trainingSeat);
  const trainToPhys = {} as Record<SeatId, SeatId>;
  for (const phys of SEAT_IDS) trainToPhys[physToTrain[phys]] = phys;
  const squadForPhysicalSide = (physSide: Side): Side => sideOf(physToTrain[seatsForSide(physSide)[0]!]);
  const winningSquad = squadForPhysicalSide(match.winner);

  const heroIdxByPhys = new Map<SeatId, number>();
  const wardOwnerByIdx = new Map<number, SeatId>();
  for (let idx = 0; idx < replay.entities.length; idx++) {
    const ent = replay.entities[idx]!;
    if (ent.kind === 'hero') heroIdxByPhys.set(ent.seatId, idx);
    else if (ent.kind === 'ward') wardOwnerByIdx.set(idx, ent.owner);
  }

  const wardPlacementsByTrain = bySeat<SeatReviewFacts['wardPlacements']>(() => []);
  const allWardPlacements: Array<{ tick: number; timeSec: number; seatId: SeatId; squad: Side; championId: string; zone: string; position: Vec2 }> = [];
  const junglePathBySquad: Record<Side, OpponentReplayFacts['junglePath']> = { blue: [], red: [] };
  const lastJgZoneBySquad: Partial<Record<Side, string>> = {};
  const gankEventsByTrain = bySeat<SeatReviewFacts['gankEvents']>(() => []);
  const lastGankTickByTrain = bySeat(() => -1000);

  const epicWindows = replay.events
    .filter((e): e is Extract<ReplayEvent, { kind: 'epic_objective' }> => e.kind === 'epic_objective')
    .map((ev) => ({
      ev,
      minus60Tick: Math.max(0, ev.tick - 60 * TICK_RATE_HZ),
      minus30Tick: Math.max(0, ev.tick - 30 * TICK_RATE_HZ),
      captured60: false,
      captured30: false,
      positionsAtMinus60s: {} as PreEpicWindowFact['positionsAtMinus60s'],
      positionsAtMinus30s: {} as PreEpicWindowFact['positionsAtMinus30s'],
      wardsNearPit: { blue: 0, red: 0 } as Record<Side, number>,
    }));

  const live = new Map<number, { x: number; y: number; hp: number; pose: ReplayFrameState['pose'] }>();
  const seenWards = new Set<number>();
  for (const chunk of replay.frames.chunks) {
    let offset = 0;
    for (const changes of decodeReplayChunk(chunk, replay.frames.encoding)) {
      const tick = chunk.startTick + offset++;
      const timeSec = Number((tick / TICK_RATE_HZ).toFixed(1));
      for (const ch of changes) {
        if (ch.kind === 'remove') {
          live.delete(ch.entity);
        } else if (ch.kind === 'spawn') {
          live.set(ch.entity, { x: ch.state.x, y: ch.state.y, hp: ch.state.hp, pose: ch.state.pose });
          const ownerPhys = wardOwnerByIdx.get(ch.entity);
          if (ownerPhys && !seenWards.has(ch.entity)) {
            seenWards.add(ch.entity);
            const ownerTrain = physToTrain[ownerPhys];
            const squad = sideOf(ownerTrain);
            const pos = { x: ch.state.x, y: ch.state.y };
            const zone = classifyRiftZone(pos.x, pos.y);
            wardPlacementsByTrain[ownerTrain].push({ tick, timeSec, position: pos, zone });
            allWardPlacements.push({
              tick, timeSec, seatId: ownerTrain, squad, championId: match.seats[ownerPhys].championId, zone, position: pos,
            });
          }
        } else {
          const cur = live.get(ch.entity);
          if (cur) {
            if (ch.state.x !== undefined) cur.x = ch.state.x;
            if (ch.state.y !== undefined) cur.y = ch.state.y;
            if (ch.state.hp !== undefined) cur.hp = ch.state.hp;
            if (ch.state.pose !== undefined) cur.pose = ch.state.pose;
          }
        }
      }

      // Sample jungler pathing (0-10m) and gank visits (0-20m) deterministically
      if (tick % 200 === 0 && tick <= 20 * 60 * TICK_RATE_HZ) {
        for (const physSeat of SEAT_IDS) {
          const trainSeat = physToTrain[physSeat];
          if (trainSeat[1] !== '2') continue;
          const idx = heroIdxByPhys.get(physSeat);
          const st = idx === undefined ? undefined : live.get(idx);
          if (!st || st.hp <= 0 || st.pose === 'dead') continue;
          const squad = sideOf(trainSeat);
          const zone = classifyRiftZone(st.x, st.y);
          if (tick <= 10 * 60 * TICK_RATE_HZ && (lastJgZoneBySquad[squad] !== zone || tick % 1200 === 0)) {
            lastJgZoneBySquad[squad] = zone;
            junglePathBySquad[squad].push({
              tick, timeSec, seatId: trainSeat, championId: match.seats[physSeat].championId, zone, position: { x: st.x, y: st.y },
            });
          }
          if ((zone === 'top_lane' || zone === 'mid_lane' || zone === 'bot_lane') && tick - lastGankTickByTrain[trainSeat] >= 400) {
            lastGankTickByTrain[trainSeat] = tick;
            gankEventsByTrain[trainSeat].push({
              tick, timeSec, zone, window: gankWindowForTick(tick), hadKillOrAssist: false,
            });
          }
        }
      }

      for (const ew of epicWindows) {
        if (!ew.captured60 && tick >= ew.minus60Tick) {
          ew.captured60 = true;
          for (const physSeat of SEAT_IDS) {
            const idx = heroIdxByPhys.get(physSeat);
            const st = idx === undefined ? undefined : live.get(idx);
            const trainSeat = physToTrain[physSeat];
            const pos = st ? { x: st.x, y: st.y } : { x: 0, y: 0 };
            ew.positionsAtMinus60s[trainSeat] = {
              zone: st ? classifyRiftZone(st.x, st.y) : 'unknown',
              alive: Boolean(st && st.hp > 0 && st.pose !== 'dead'),
              position: pos,
            };
          }
          for (const [wIdx, ownerPhys] of wardOwnerByIdx) {
            const wst = live.get(wIdx);
            if (!wst || wst.hp <= 0) continue;
            if (Math.hypot(wst.x - ew.ev.position.x, wst.y - ew.ev.position.y) <= 2600) {
              const sq = sideOf(physToTrain[ownerPhys]);
              ew.wardsNearPit[sq]++;
            }
          }
        }
        if (!ew.captured30 && tick >= ew.minus30Tick) {
          ew.captured30 = true;
          for (const physSeat of SEAT_IDS) {
            const idx = heroIdxByPhys.get(physSeat);
            const st = idx === undefined ? undefined : live.get(idx);
            const trainSeat = physToTrain[physSeat];
            const pos = st ? { x: st.x, y: st.y } : { x: 0, y: 0 };
            ew.positionsAtMinus30s[trainSeat] = {
              zone: st ? classifyRiftZone(st.x, st.y) : 'unknown',
              alive: Boolean(st && st.hp > 0 && st.pose !== 'dead'),
              position: pos,
            };
          }
        }
      }
    }
  }

  // Events extraction
  const killsTimeline: GlobalReplayFacts['killsTimeline'] = [];
  const epicsTimeline: GlobalReplayFacts['epicsTimeline'] = [];
  const structuresTimeline: GlobalReplayFacts['structuresTimeline'] = [];
  const commsBySquad: GlobalReplayFacts['commsBySquad'] = {
    blue: { messages: 0, proposals: 0, acks: 0, rejects: 0, sos: 0, contractsLocked: 0, contractsAborted: 0 },
    red: { messages: 0, proposals: 0, acks: 0, rejects: 0, sos: 0, contractsLocked: 0, contractsAborted: 0 },
  };
  const keyCastsByTrain = bySeat<SeatReviewFacts['keyCasts']>(() => []);
  const summonerCastsByTrain = bySeat<SeatReviewFacts['summonerCasts']>(() => []);
  const commsByTrain = bySeat<SeatReviewFacts['comms']>(() => ({
    sentCount: 0, proposalsSent: 0, acksSent: 0, rejectsSent: 0, sosSent: 0, contractsLocked: 0, events: [],
  }));
  const allCastsByTrain = bySeat<Array<{ tick: number; slot: string; spell?: SummonerSpell; itemId?: ItemId; targetId?: string }>>(() => []);

  for (const ev of replay.events) {
    const timeSec = Number((ev.tick / TICK_RATE_HZ).toFixed(1));
    if (ev.kind === 'kill') {
      const killer = ev.killer ? physToTrain[ev.killer] : null;
      const victim = physToTrain[ev.victim];
      const assists = ev.assists.map((a) => physToTrain[a]);
      const zone = classifyRiftZone(ev.position.x, ev.position.y);
      killsTimeline.push({ tick: ev.tick, timeSec, killer, victim, assists, zone });
      if (ev.tick <= 20 * 60 * TICK_RATE_HZ) {
        for (const actor of [killer, ...assists]) {
          if (actor && actor[1] === '2') {
            const recent = gankEventsByTrain[actor].find((g) => Math.abs(g.tick - ev.tick) <= 300);
            if (recent) recent.hadKillOrAssist = true;
            else {
              gankEventsByTrain[actor].push({
                tick: ev.tick, timeSec, zone, window: gankWindowForTick(ev.tick), hadKillOrAssist: true,
              });
            }
          }
        }
      }
    } else if (ev.kind === 'epic_objective') {
      const creditedSquad = squadForPhysicalSide(ev.creditedSide);
      const slayer = physToTrain[ev.slayer];
      epicsTimeline.push({
        tick: ev.tick,
        timeSec,
        monster: ev.monster,
        creditedSquad,
        slayer,
        stolen: ev.stolen,
        outOfRangeReadySmite: (ev.outOfRangeReadySmite ?? []).map((s) => physToTrain[s]),
      });
    } else if (ev.kind === 'structure_destroyed') {
      structuresTimeline.push({
        tick: ev.tick,
        timeSec,
        structureId: ev.structureId,
        creditedSquad: squadForPhysicalSide(ev.creditedSide),
      });
    } else if (ev.kind === 'cast') {
      const trainSeat = physToTrain[ev.seatId];
      const zone = classifyRiftZone(ev.position.x, ev.position.y);
      const summoners = replay.header.draft.assignments[ev.seatId].summonerSpells;
      const spell = ev.slot === 'SUMMONER_1' ? summoners[0] : ev.slot === 'SUMMONER_2' ? summoners[1] : undefined;
      allCastsByTrain[trainSeat].push({ tick: ev.tick, slot: ev.slot, spell, itemId: ev.itemId, targetId: ev.targetId });
      if (ev.slot === 'SUMMONER_1' || ev.slot === 'SUMMONER_2') {
        if (spell) summonerCastsByTrain[trainSeat].push({ tick: ev.tick, timeSec, spell, slot: ev.slot, zone });
      }
      if (ev.slot === 'R' || ev.slot === 'SUMMONER_1' || ev.slot === 'SUMMONER_2' || ev.slot === 'ITEM_ACTIVE' || ev.slot === 'WARD') {
        keyCastsByTrain[trainSeat].push({
          tick: ev.tick,
          timeSec,
          slot: ev.slot,
          ...(spell ? { spell } : {}),
          ...(ev.itemId ? { itemId: ev.itemId } : {}),
          ...(ev.targetId ? { targetId: ev.targetId } : {}),
          zone,
        });
      }
    } else if (ev.kind === 'channel_interrupted' && ev.slot === 'R') {
      const trainSeat = physToTrain[ev.seatId];
      keyCastsByTrain[trainSeat].push({
        tick: ev.tick,
        timeSec,
        slot: 'R',
        zone: classifyRiftZone(ev.position.x, ev.position.y),
        interrupted: true,
      });
    } else if (ev.kind === 'comms') {
      const fromTrain = physToTrain[ev.message.from];
      const sq = sideOf(fromTrain);
      const op = ev.message.operation;
      const squadStats = commsBySquad[sq];
      squadStats.messages++;
      const seatComms = commsByTrain[fromTrain];
      seatComms.sentCount++;
      if (op.kind === 'PROPOSE') {
        squadStats.proposals++;
        seatComms.proposalsSent++;
        seatComms.events.push({ tick: ev.tick, timeSec, kind: op.kind, intent: op.intent, proposalId: ev.message.proposalId });
      } else if (op.kind === 'ACK') {
        squadStats.acks++;
        seatComms.acksSent++;
        seatComms.events.push({ tick: ev.tick, timeSec, kind: op.kind, proposalId: op.proposalId });
      } else if (op.kind === 'REJECT') {
        squadStats.rejects++;
        seatComms.rejectsSent++;
        seatComms.events.push({ tick: ev.tick, timeSec, kind: op.kind, proposalId: op.proposalId, reason: op.reason });
      } else if (op.kind === 'SOS') {
        squadStats.sos++;
        seatComms.sosSent++;
        seatComms.events.push({ tick: ev.tick, timeSec, kind: op.kind, proposalId: ev.message.proposalId });
      }
    } else if (ev.kind === 'contract_locked') {
      const initiator = physToTrain[ev.contract.initiator];
      const sq = sideOf(initiator);
      commsBySquad[sq].contractsLocked++;
      commsByTrain[initiator].contractsLocked++;
    } else if (ev.kind === 'contract_aborted') {
      commsBySquad[squadForPhysicalSide(ev.side)].contractsAborted++;
    }
  }

  // Cluster kills into skirmishes/teamfights
  const teamfights: Array<{
    startTick: number;
    endTick: number;
    zone: string;
    participants: Set<SeatId>;
    killCount: number;
    killsBySquad: Record<Side, number>;
    killsBySeat: Partial<Record<SeatId, number>>;
    deathsBySeat: Partial<Record<SeatId, number>>;
    assistsBySeat: Partial<Record<SeatId, number>>;
  }> = [];
  for (const k of killsTimeline) {
    const last = teamfights.at(-1);
    if (last && k.tick - last.endTick <= 300 && last.zone === k.zone) {
      last.endTick = k.tick;
      last.killCount++;
      last.killsBySquad[sideOf(k.victim) === 'blue' ? 'red' : 'blue']++;
      if (k.killer) {
        last.participants.add(k.killer);
        last.killsBySeat[k.killer] = (last.killsBySeat[k.killer] ?? 0) + 1;
      }
      last.participants.add(k.victim);
      last.deathsBySeat[k.victim] = (last.deathsBySeat[k.victim] ?? 0) + 1;
      for (const a of k.assists) {
        last.participants.add(a);
        last.assistsBySeat[a] = (last.assistsBySeat[a] ?? 0) + 1;
      }
    } else {
      const participants = new Set<SeatId>([k.victim, ...(k.killer ? [k.killer] : []), ...k.assists]);
      const killsBySquad: Record<Side, number> = { blue: 0, red: 0 };
      killsBySquad[sideOf(k.victim) === 'blue' ? 'red' : 'blue']++;
      const killsBySeat: Partial<Record<SeatId, number>> = {};
      if (k.killer) killsBySeat[k.killer] = 1;
      const deathsBySeat: Partial<Record<SeatId, number>> = { [k.victim]: 1 };
      const assistsBySeat: Partial<Record<SeatId, number>> = {};
      for (const a of k.assists) assistsBySeat[a] = 1;
      teamfights.push({
        startTick: Math.max(0, k.tick - 100),
        endTick: k.tick,
        zone: k.zone,
        participants,
        killCount: 1,
        killsBySquad,
        killsBySeat,
        deathsBySeat,
        assistsBySeat,
      });
    }
  }

  const preEpicWindows: PreEpicWindowFact[] = epicWindows.map((ew) => ({
    monster: ew.ev.monster,
    epicTick: ew.ev.tick,
    epicTimeSec: Number((ew.ev.tick / TICK_RATE_HZ).toFixed(1)),
    windowStartTick: ew.minus60Tick,
    creditedSquad: squadForPhysicalSide(ew.ev.creditedSide),
    slayer: physToTrain[ew.ev.slayer],
    stolen: ew.ev.stolen,
    positionsAtMinus60s: ew.positionsAtMinus60s,
    positionsAtMinus30s: ew.positionsAtMinus30s,
    wardsNearPit: ew.wardsNearPit,
    killsInWindow: killsTimeline
      .filter((k) => k.tick >= ew.minus60Tick && k.tick <= ew.ev.tick)
      .map((k) => ({ tick: k.tick, killer: k.killer, victim: k.victim })),
  }));

  const seatTimelines = bySeat<SeatReviewFacts>((trainSeat) => {
    const physSeat = trainToPhys[trainSeat];
    const seatTel = match.seats[physSeat];
    const sd = diag[trainSeat];
    const squad = sideOf(trainSeat);
    const timeline: SeatTimelineFact[] = [];

    const deathsDetail: SeatDeathFact[] = seatTel.deathTraces.map((dt) => {
      const pos = dt.trajectory.at(-1)?.position ?? { x: 0, y: 0 };
      const zone = classifyRiftZone(pos.x, pos.y);
      const killEv = killsTimeline.find((k) => k.tick === dt.deathTick && k.victim === trainSeat);
      const recentCastsBeforeDeath = allCastsByTrain[trainSeat]
        .filter((c) => c.tick >= dt.deathTick - 120 && c.tick <= dt.deathTick)
        .slice(-6)
        .map((c) => ({ tick: c.tick, slot: c.slot, ...(c.spell ? { spell: c.spell } : {}), ...(c.itemId ? { itemId: c.itemId } : {}) }));
      const recentCommsBeforeDeath = commsByTrain[trainSeat].events
        .filter((c) => c.tick >= dt.deathTick - 200 && c.tick <= dt.deathTick)
        .slice(-4)
        .map((c) => ({ tick: c.tick, kind: c.kind, ...(c.intent ? { intent: c.intent } : {}) }));
      const killerSeat = dt.killer ? physToTrain[dt.killer] : null;
      const timeSec = Number((dt.deathTick / TICK_RATE_HZ).toFixed(1));
      timeline.push({
        tick: dt.deathTick,
        timeSec,
        category: 'death',
        summary: `${formatTickClock(dt.deathTick)} 阵亡于 ${zone}（击杀者=${killerSeat ?? '塔/野怪'}，未用召唤师=[${dt.unusedSummoners.join(',') || '无'}]，身上金币=${dt.unspentGold ?? 0}）`,
      });
      return {
        deathTick: dt.deathTick,
        timeSec,
        killerSeat,
        assists: killEv?.assists ?? [],
        position: pos,
        zone,
        lastCast: dt.lastCast,
        unusedSummoners: dt.unusedSummoners,
        unusedActiveItems: dt.unusedActiveItems,
        ...(dt.unspentGold !== undefined ? { unspentGold: dt.unspentGold } : {}),
        recentCastsBeforeDeath,
        recentCommsBeforeDeath,
      };
    });

    const seatTeamfights: SeatReviewFacts['teamfights'] = [];
    for (const tf of teamfights) {
      const castsCount = allCastsByTrain[trainSeat].filter((c) => c.tick >= tf.startTick && c.tick <= tf.endTick).length;
      if (tf.participants.has(trainSeat) || castsCount > 0) {
        const entry = {
          startTick: tf.startTick,
          endTick: tf.endTick,
          zone: tf.zone,
          kills: tf.killsBySeat[trainSeat] ?? 0,
          deaths: tf.deathsBySeat[trainSeat] ?? 0,
          assists: tf.assistsBySeat[trainSeat] ?? 0,
          castsCount,
        };
        seatTeamfights.push(entry);
        timeline.push({
          tick: tf.startTick,
          timeSec: Number((tf.startTick / TICK_RATE_HZ).toFixed(1)),
          category: 'teamfight',
          summary: `${formatTickClock(tf.startTick)}-${formatTickClock(tf.endTick)} 参与 ${tf.zone} 交战（${entry.kills}/${entry.deaths}/${entry.assists}，施法 ${castsCount} 次）`,
        });
      }
    }

    const preEpicPresence: SeatPreEpicFact[] = preEpicWindows.map((pw, i) => {
      const s60 = pw.positionsAtMinus60s[trainSeat];
      const s30 = pw.positionsAtMinus30s[trainSeat];
      const epicEv = epicWindows[i]!.ev;
      const dist60 = s60 ? Math.round(Math.hypot(s60.position.x - epicEv.position.x, s60.position.y - epicEv.position.y)) : 0;
      const row: SeatPreEpicFact = {
        monster: pw.monster,
        epicTick: pw.epicTick,
        epicTimeSec: pw.epicTimeSec,
        creditedSquad: pw.creditedSquad,
        zone60sBefore: s60?.zone ?? 'unknown',
        zone30sBefore: s30?.zone ?? 'unknown',
        alive60sBefore: s60?.alive ?? false,
        distanceToPit60sBefore: dist60,
      };
      timeline.push({
        tick: pw.windowStartTick,
        timeSec: Number((pw.windowStartTick / TICK_RATE_HZ).toFixed(1)),
        category: 'pre_epic',
        summary: `${formatTickClock(pw.windowStartTick)} 距 ${pw.monster}(${formatTickClock(pw.epicTick)}) 刷新前60s 位于 ${row.zone60sBefore}（距坑 ${dist60}u，30s前在 ${row.zone30sBefore}）`,
      });
      return row;
    });

    for (const c of keyCastsByTrain[trainSeat].slice(0, 24)) {
      timeline.push({
        tick: c.tick,
        timeSec: c.timeSec,
        category: 'cast',
        summary: `${formatTickClock(c.tick)} 释放 ${c.spell ?? c.itemId ?? c.slot}${c.interrupted ? '(引导被打断)' : ''} @${c.zone}`,
      });
    }
    for (const w of wardPlacementsByTrain[trainSeat].slice(0, 16)) {
      timeline.push({
        tick: w.tick,
        timeSec: w.timeSec,
        category: 'ward',
        summary: `${formatTickClock(w.tick)} 插眼 @${w.zone}(${w.position.x},${w.position.y})`,
      });
    }
    for (const ce of commsByTrain[trainSeat].events.slice(0, 16)) {
      timeline.push({
        tick: ce.tick,
        timeSec: ce.timeSec,
        category: 'comms',
        summary: `${formatTickClock(ce.tick)} 通信 ${ce.kind}${ce.intent ? `(${ce.intent})` : ''}${ce.reason ? `(${ce.reason})` : ''}`,
      });
    }
    for (const ge of gankEventsByTrain[trainSeat]) {
      timeline.push({
        tick: ge.tick,
        timeSec: ge.timeSec,
        category: 'gank',
        summary: `${formatTickClock(ge.tick)} 边路/河道动向 @${ge.zone}${ge.hadKillOrAssist ? '(产生击杀/助攻)' : ''}`,
      });
    }

    timeline.sort((a, b) => a.tick - b.tick || a.category.localeCompare(b.category));

    return {
      seatId: trainSeat,
      physicalSeat: physSeat,
      squad,
      physicalSide: sideOf(physSeat),
      championId: seatTel.championId,
      opponentChampionId: sd.opponentChampionId,
      won: sd.won,
      kills: sd.kills,
      deaths: sd.deaths,
      assists: sd.assists,
      csAt10Min: sd.csAt10Min,
      finalCs: sd.finalCs,
      earnedGold: seatTel.earned ?? 0,
      damageDealt: seatTel.damageDealt ?? 0,
      visionScore: sd.visionScore,
      wardsPlaced: wardPlacementsByTrain[trainSeat].length,
      faultCount: seatTel.faults.length,
      itemsBuilt: sd.itemsBuilt,
      deathsDetail,
      teamfights: seatTeamfights,
      preEpicPresence,
      keyCasts: keyCastsByTrain[trainSeat].slice(0, 40),
      summonerCasts: summonerCastsByTrain[trainSeat],
      wardPlacements: wardPlacementsByTrain[trainSeat],
      comms: {
        ...commsByTrain[trainSeat],
        events: commsByTrain[trainSeat].events.slice(0, 32),
      },
      gankEvents: [...gankEventsByTrain[trainSeat]].sort((a, b) => a.tick - b.tick),
      timeline,
    };
  });

  const buildOpponentFacts = (observingSquad: Side): OpponentReplayFacts => {
    const oppSquad = otherSide(observingSquad);
    const oppSeats = seatsForSide(oppSquad);
    const oppGankEvents = oppSeats
      .flatMap((s) =>
        gankEventsByTrain[s].map((ge) => ({
          tick: ge.tick,
          timeSec: ge.timeSec,
          seatId: s,
          championId: seatTimelines[s].championId,
          zone: ge.zone,
          window: ge.window,
          hadKillOrAssist: ge.hadKillOrAssist,
        })),
      )
      .sort((a, b) => a.tick - b.tick);
    const byWindow: Record<GankWindow, number> = { '0-5m': 0, '5-10m': 0, '10-15m': 0, '15-20m': 0 };
    for (const ge of oppGankEvents) byWindow[ge.window]++;

    return {
      opponentSquad: oppSquad,
      junglePath: junglePathBySquad[oppSquad],
      wardPlacements: allWardPlacements
        .filter((w) => w.squad === oppSquad)
        .map(({ tick, timeSec, seatId, championId, zone, position }) => ({ tick, timeSec, seatId, championId, zone, position })),
      gankDistribution: {
        byWindow,
        events: oppGankEvents.map(({ tick, timeSec, seatId, championId, zone, hadKillOrAssist }) => ({
          tick, timeSec, seatId, championId, zone, hadKillOrAssist,
        })),
      },
      summonerCasts: oppSeats
        .flatMap((s) =>
          summonerCastsByTrain[s].map((sc) => ({
            tick: sc.tick,
            timeSec: sc.timeSec,
            seatId: s,
            championId: seatTimelines[s].championId,
            spell: sc.spell,
            slot: sc.slot,
            zone: sc.zone,
          })),
        )
        .sort((a, b) => a.tick - b.tick),
      seatSummaries: oppSeats.map((s) => {
        const st = seatTimelines[s];
        return {
          seatId: s,
          championId: st.championId,
          kills: st.kills,
          deaths: st.deaths,
          assists: st.assists,
          csAt10Min: st.csAt10Min,
          finalCs: st.finalCs,
          wardsPlaced: st.wardsPlaced,
          summoners: replay.header.draft.assignments[st.physicalSeat].summonerSpells,
        };
      }),
    };
  };

  return {
    matchId: match.matchId,
    globalFacts: {
      matchId: match.matchId,
      durationTicks: match.durationTicks,
      durationSeconds: Number((match.durationTicks / TICK_RATE_HZ).toFixed(1)),
      winnerPhysicalSide: match.winner,
      winningSquad,
      economySamples: replay.economySamples
        .filter((s, idx) => idx === 0 || idx === replay.economySamples.length - 1 || s.tick % 3000 === 0)
        .map((s) => ({
          tick: s.tick,
          timeSec: Number((s.tick / TICK_RATE_HZ).toFixed(1)),
          goldDiffBlueMinusRed: s.goldDiff,
          experienceDiffBlueMinusRed: s.experienceDiff,
        })),
      killsTimeline,
      epicsTimeline,
      structuresTimeline,
      teamfights: teamfights.map((tf) => ({
        startTick: tf.startTick,
        endTick: tf.endTick,
        zone: tf.zone,
        participants: [...tf.participants].sort(),
        killCount: tf.killCount,
        killsBySquad: tf.killsBySquad,
      })),
      preEpicWindows,
      commsBySquad,
    },
    seatTimelines,
    opponentFacts: {
      blue: buildOpponentFacts('blue'),
      red: buildOpponentFacts('red'),
    },
  };
}
