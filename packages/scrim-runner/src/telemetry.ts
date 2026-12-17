import { BatchScrimTelemetrySchema, MatchScrimTelemetrySchema, SEAT_IDS, SKILL_SLOTS, emptyCommsBill, sideOf } from '@arena/protocol';
import type { MatchScrimTelemetry } from '@arena/protocol';
import { bySeat, opponent } from './common.js';

const rate = () => ({ hits: 0, attempts: 0 });
export function emptyMetrics() {
  return {
    missedCs: { mistimedAttack: 0, outOfRange: 0, alliedMinion: 0, tower: 0, contested: 0, deadOrRecalled: 0 },
    laneTradeNetHp: 0,
    skillHitRateBySlot: { Q: rate(), W: rate(), E: rate(), R: rate() },
    hookExposure: rate(),
    redCircleExposure: rate(),
    comms: emptyCommsBill(),
    cpu: { steps: 0, averageMs: 0, peakMs: 0, timeoutCount: 0 },
  };
}
function add<T extends Record<string, number>>(target: T, source: Readonly<T>) {
  for (const k of Object.keys(target) as (keyof T)[]) (target as Record<keyof T, number>)[k] += source[k]!;
}
export function aggregateBatchTelemetry(matches: readonly MatchScrimTelemetry[], batchId?: string) {
  const first = matches[0];
  if (!first) throw new RangeError('A batch requires at least one match');
  const seats = bySeat(() => ({
    ...emptyMetrics(),
    wins: 0,
    losses: 0,
    deaths: 0,
    csAt10Min: { total: 0, samples: 0 },
    heroProficiency: [] as { championId: string; games: number; wins: number; csDiffAt10Total: number }[],
  }));
  for (const match of matches) {
    MatchScrimTelemetrySchema.parse(match);
    if (match.campaignId !== first.campaignId || match.generation !== first.generation)
      throw new Error('Mixed campaign or generation in batch');
    for (const id of SEAT_IDS) {
      const s = match.seats[id],
        t = seats[s.trainingSeat],
        win = Number(sideOf(id) === match.winner);
      t.wins += win;
      t.losses += 1 - win;
      t.deaths += s.deathTraces.length;
      t.laneTradeNetHp += s.laneTradeNetHp;
      if (s.csAt10Min !== null) {
        t.csAt10Min.total += s.csAt10Min;
        t.csAt10Min.samples++;
      }
      add(t.missedCs, s.missedCs);
      add(t.hookExposure, s.hookExposure);
      add(t.redCircleExposure, s.redCircleExposure);
      for (const slot of SKILL_SLOTS) add(t.skillHitRateBySlot[slot], s.skillHitRateBySlot[slot]);
      const { rejectsSent, pingsSent, ...counts } = s.comms;
      for (const k of Object.keys(counts) as (keyof typeof counts)[]) t.comms[k] += counts[k];
      add(t.comms.rejectsSent, rejectsSent);
      add(t.comms.pingsSent, pingsSent);
      t.cpu.steps += s.cpu.steps;
      t.cpu.averageMs += s.cpu.steps * s.cpu.averageMs;
      t.cpu.peakMs = Math.max(t.cpu.peakMs, s.cpu.peakMs);
      t.cpu.timeoutCount += s.cpu.timeoutCount;
      let hero = t.heroProficiency.find((h) => h.championId === s.championId);
      if (!hero) {
        hero = { championId: s.championId, games: 0, wins: 0, csDiffAt10Total: 0 };
        t.heroProficiency.push(hero);
      }
      hero.games++;
      hero.wins += win;
      const enemyCs = match.seats[opponent(id)].csAt10Min;
      if (s.csAt10Min !== null && enemyCs !== null) hero.csDiffAt10Total += s.csAt10Min - enemyCs;
    }
  }
  for (const { cpu } of Object.values(seats))
    cpu.averageMs = cpu.steps ? Math.min(cpu.peakMs, cpu.averageMs / cpu.steps) : 0;
  return BatchScrimTelemetrySchema.parse({
    scope: 'batch',
    campaignId: first.campaignId,
    generation: first.generation,
    batchId: batchId ?? first.campaignId + '-' + first.generation,
    matchIds: matches.map((m) => m.matchId),
    seats,
  });
}
