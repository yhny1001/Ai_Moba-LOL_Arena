import * as catalogPackage from '@arena/hero-catalog';
import { DRAFT_STEPS, LANE_ROLES, LockedDraftSchema, LolChampionCatalogSchema, SEAT_IDS, TICK_RATE_HZ, roleOf, sideOf } from '@arena/protocol';
import type { LaneRole, LolChampionSpec, SeatId, Side, SummonerSpell } from '@arena/protocol';
import { RiftWorld, SplitMix64, type RiftRequest } from '@arena/rift-sim';
import { createDefaultPlaybook, createLolBaselineWorkspace, createMatchSeatController, WORKSPACE_TEMPLATES } from '@arena/sandbox';
import { bySeat, gameSeedFor, opponent } from './common.js';
import { exhibitionBanPool } from './draft.js';
import { frozenLolSnapshot } from './lol-priors.js';

export type AuditCatalog = 'legacy' | 'lol';
export function auditCatalog(kind: AuditCatalog): readonly LolChampionSpec[] {
  if (kind === 'legacy') return catalogPackage.CHAMPION_CATALOG;
  // The frozen stat records have no executable kit. Use the gameplay catalog exported by M1.2.
  if (!('LOL_CATALOG' in catalogPackage))
    throw new Error('LoL balance audit needs the M1.2 gameplay catalog (@arena/hero-catalog LOL_CATALOG) and matching rift-sim.');
  return LolChampionCatalogSchema.parse(catalogPackage.LOL_CATALOG);
}

type RosterRow = Pick<LolChampionSpec,'slug'|'damageDealtBps'|'damageTakenBps'>;
type Farm = { cs: number; gold: number; level: number };
type LevelTicks = Record<'lv6' | 'lv11' | 'lv16', number | null>;
interface Appearance {
  championId: string;
  kills: number;
  deaths: number;
  assists?: number;
  faults?: number;
  damageToChampions: number;
  csAt10: number | null;
  at10?: Farm | null;
  levelTicks?: LevelTicks;
}
export interface AuditMatch {
  index: number;
  winner: Side;
  ticks: number;
  finalStateHash?: string;
  firstTowerTick?: number | null;
  nexusDestroyed: boolean;
  faults: number;
  bans: readonly string[];
  seats: Readonly<Record<SeatId,Appearance>>;
}
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const clampBps = (n: number) => Math.max(9200, Math.min(10800, n));
const ticksPerMinute = TICK_RATE_HZ * 60;
const average = (values: number[], divisor = 1) => values.length ?
  round(values.reduce((sum, value) => sum + value, 0) / (values.length * divisor)) : null;

function pacing(matches: readonly AuditMatch[]) {
  const seats = matches.flatMap(m => SEAT_IDS.map(id => ({ role: roleOf(id), ...m.seats[id] })));
  const averageFarm = (role?: LaneRole) => {
    const samples = seats.flatMap(h => h.at10 && (!role || h.role === role) ? [h.at10] : []);
    return { cs: average(samples.map(s => s.cs)), gold: average(samples.map(s => s.gold)), level: average(samples.map(s => s.level)) };
  };
  const reached = (key: keyof LevelTicks) => seats.flatMap(h => {
    const tick = h.levelTicks?.[key];
    return tick == null ? [] : [tick];
  });
  const lv6 = reached('lv6'), lv11 = reached('lv11'), lv16 = reached('lv16');
  const averageLevelMinutes = { lv6: average(lv6, ticksPerMinute), lv11: average(lv11, ticksPerMinute), lv16: average(lv16, ticksPerMinute) };
  const averageAt10Min = averageFarm(), level = averageAt10Min.level, pacingAlerts: string[] = [];
  if (level !== null && (level < 5 || level > 11)) pacingAlerts.push(`Average level at 10 minutes is ${level} (expected 5–11).`);
  if (lv16.length === seats.length && averageLevelMinutes.lv16 !== null && averageLevelMinutes.lv16 < 16)
    pacingAlerts.push(`All seats reached level 16 in an average of ${averageLevelMinutes.lv16} minutes (before 16 minutes).`);
  return { averageDurationMinutes: average(matches.map(m => m.ticks), ticksPerMinute),
    averageFirstTowerMinute: average(matches.flatMap(m => m.firstTowerTick == null ? [] : [m.firstTowerTick]), ticksPerMinute),
    averageAt10Min, averageAt10MinByRole: Object.fromEntries(LANE_ROLES.map(role => [role, averageFarm(role)])),
    averageLevelMinutes, levelSamples: { lv6: lv6.length, lv11: lv11.length, lv16: lv16.length }, pacingAlerts };
}

export function summarizeBalance(roster: readonly RosterRow[], matches: readonly AuditMatch[]) {
  const totals = new Map(roster.map(h => [h.slug,{ picks:0, wins:0, bans:0, kills:0, deaths:0, dpm:0, csDiff:0, csSamples:0 }]));
  for (const game of matches) {
    for (const slug of game.bans) {
      const row = totals.get(slug);
      if (row) row.bans++;
    }
    for (const seat of SEAT_IDS) {
      const h = game.seats[seat], row = totals.get(h.championId)!;
      row.picks++; row.wins += Number(sideOf(seat) === game.winner);
      row.kills += h.kills; row.deaths += h.deaths;
      row.dpm += h.damageToChampions * 60 * TICK_RATE_HZ / game.ticks;
      const other = game.seats[opponent(seat)].csAt10;
      if (h.csAt10 !== null && other !== null) { row.csDiff += h.csAt10 - other; row.csSamples++; }
    }
  }
  const champions = [...roster].sort((a,b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0).map(h => {
    const s = totals.get(h.slug)!;
    const alert = s.picks < 30 ? null : s.wins*100 > s.picks*56 ? 'high' : s.wins*100 < s.picks*44 ? 'low' : null;
    return {
      slug:h.slug, games:s.picks, wins:s.wins, bans:s.bans, winRate:s.picks ? round(s.wins/s.picks) : null,
      pickRate:matches.length ? round(s.picks/matches.length) : 0, banRate:matches.length ? round(s.bans/matches.length) : 0,
      averageKills:s.picks ? round(s.kills/s.picks) : null, averageDeaths:s.picks ? round(s.deaths/s.picks) : null,
      averageDpm:s.picks ? round(s.dpm/s.picks) : null, csDiffAt10Samples:s.csSamples,
      averageCsDiffAt10:s.csSamples ? round(s.csDiff/s.csSamples) : null, alert,
    };
  });
  const tuningSuggestions = champions.flatMap(row => {
    if (!row.alert) return [];
    const h = roster.find(h => h.slug === row.slug)!;
    const current = { damageDealtBps:h.damageDealtBps ?? 10000, damageTakenBps:h.damageTakenBps ?? 10000 };
    // Split half the observed deviation from 50% between offense and defense; bound absolute coefficients.
    const delta = Math.max(-800, Math.min(800, Math.round((row.wins/row.games - 0.5)*2500)));
    return [{ slug:row.slug, current, suggested:{ damageDealtBps:clampBps(current.damageDealtBps-delta),
      damageTakenBps:clampBps(current.damageTakenBps+delta) } }];
  });
  return { matches:matches.length, nexusFinishes:matches.filter(m => m.nexusDestroyed).length,
    seatFaults:matches.reduce((sum,m) => sum+m.faults,0), pacing: pacing(matches),
    games: matches.map(m => ({ index: m.index, winner: m.winner, ticks: m.ticks, firstTowerTick: m.firstTowerTick,
      finalStateHash: m.finalStateHash, faults: m.faults, nexusDestroyed: m.nexusDestroyed, pacing: pacing([m]), seats: m.seats })),
    champions, tuningSuggestions };
}

function shuffle<T>(input: readonly T[], rng: SplitMix64) {
  const rows = [...input];
  for (let i = rows.length-1; i > 0; i--) {
    const j = rng.int('tiebreak',i+1);
    [rows[i],rows[j]] = [rows[j]!,rows[i]!];
  }
  return rows;
}
const classes: Record<LaneRole,readonly string[]> = {
  top:['Fighter','Tank'], jungle:['Assassin','Fighter','Tank'], mid:['Mage','Assassin'],
  bot:['Marksman'], support:['Support','Tank'],
};
export function auditDraft(roster: readonly LolChampionSpec[], seed: number, swap: boolean, kind: AuditCatalog, lineup?: Readonly<Record<SeatId,string>>) {
  const rng = new SplitMix64(seed), candidates = shuffle(roster,rng), used = new Set<string>();
  const frozen = kind === 'lol' ? frozenLolSnapshot().champions : [];
  const lanes = new Map(frozen.map(h => [h.slug,h]));
  const picks = new Map<SeatId,string>();
  // Assign both sides of the scarce roles before flexing solo laners and junglers.
  for (const index of [3,4,1,2,0]) for (const offset of [0,5]) {
    const seat = SEAT_IDS[index+offset]!, role = roleOf(seat), pool = candidates.filter(h => !used.has(h.slug));
    const h = lineup ? pool.find(h => h.slug === lineup[seat]) : pool.find(h => lanes.get(h.slug)?.lane === role) ?? pool.find(h => lanes.get(h.slug)?.secondaryLanes.includes(role)) ??
      pool.find(h => classes[role].includes(h.class)) ?? pool[0];
    if (!h) throw new Error('Balance audit requires ten different playable champions');
    used.add(h.slug); picks.set(swap ? opponent(seat) : seat,h.slug);
  }
  const assignments = bySeat(seat => ({ championId:picks.get(seat)!, summonerSpells:['flash',
    ({top:'teleport',jungle:'smite',mid:'ignite',bot:'heal',support:'exhaust'} as const)[roleOf(seat)]] as [SummonerSpell,SummonerSpell] }));
  // M1.2's exhibition uses a reserve ban pool while fewer than twenty kits are playable.
  const reserve = kind === 'lol' && exhibitionBanPool(roster);
  const bench = reserve
    ? shuffle(reserve.map(h => h.slug),rng)
    : candidates.filter(h => !used.has(h.slug)).map(h => h.slug);
  const bans = bench.slice(0,10);
  const nextPick = {blue:0,red:5};
  let banIndex = 0;
  const selections = DRAFT_STEPS.map(step => ({ ...step, championId: step.action === 'ban' ? bans[banIndex++] :
    assignments[SEAT_IDS[nextPick[step.side]++]!].championId }));
  return LockedDraftSchema.parse({gameNumber:1,fearlessDraft:false,history:[],selections,assignments});
}

export function createAuditFixtureRunner(kind: AuditCatalog, seed: number) {
  const roster = auditCatalog(kind);
  const files = kind === 'lol' ? createLolBaselineWorkspace(roster).files : WORKSPACE_TEMPLATES.pro_tactician;
  const workspaces = bySeat(() => files);
  return async (index: number, lineup?: Readonly<Record<SeatId,string>>): Promise<AuditMatch> => {
    const pairSeed = gameSeedFor(seed,Math.floor(index/2),true);
    const draft = auditDraft(roster,pairSeed,index%2 === 1,kind,lineup);
    const seats = createMatchSeatController(workspaces);
    try {
      // M1.2 widens RiftRequest.catalog to LolChampionSpec, alongside the LOL_CATALOG export above.
      const w = new RiftWorld({ matchId:'balance-'+index, seed:pairSeed, catalog:roster as RiftRequest['catalog'],
        draft, playbooks:{blue:createDefaultPlaybook('blue'),red:createDefaultPlaybook('red')}, seats, recordReplay:false });
      const farm = bySeat((): Farm | null => null);
      const levelTicks = bySeat((): LevelTicks => ({ lv6: null, lv11: null, lv16: null }));
      let firstTowerTick: number | null = null;
      while (w.step()) {
        if (firstTowerTick === null && w.firstTowerClaimed) firstTowerTick = w.tick;
        for (const h of w.heroList) {
          if (w.tick === 10 * ticksPerMinute) farm[h.seatId] = { cs: h.cs, gold: h.earned, level: h.level };
          const at = levelTicks[h.seatId];
          if (h.level >= 6) at.lv6 ??= w.tick;
          if (h.level >= 11) at.lv11 ??= w.tick;
          if (h.level >= 16) at.lv16 ??= w.tick;
        }
      }
      const { winner, durationTicks:ticks, finalStateHash } = w.output();
      return { index, winner, ticks, finalStateHash, firstTowerTick, nexusDestroyed:w.structures.some(s => s.kind === 'nexus' && s.side !== winner && !s.hp),
        faults:w.heroList.reduce((sum,h) => sum+h.bill.faults.length,0), bans:draft.selections.filter(s => s.action === 'ban').map(s => s.championId),
        seats:bySeat(seat => {
          const h = w.heroes[seat];
          return {championId:h.spec.slug,kills:h.kills,deaths:h.deaths,assists:h.assists,faults:h.bill.faults.length,damageToChampions:h.damageDealt,
            csAt10:h.bill.csAt10Min,at10:farm[seat],levelTicks:levelTicks[seat]};
        }) };
    } finally { await seats.close(); }
  };
}
