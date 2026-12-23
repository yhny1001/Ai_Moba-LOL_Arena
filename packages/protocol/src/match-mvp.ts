import { SEAT_IDS, TICK_RATE_HZ, sideOf, type SeatId } from './ids.js';
import { RIFT_MAP_SPEC } from './map-spec.js';
import type { MatchReplayPackage } from './replay-and-telemetry.js';

type Player = { id: SeatId; kda: readonly number[]; damage: number; gold: number; visionScore: number };

// Use physical seats throughout. Training seats can swap sides between games.
export function rankMatchMvp<T extends Player>(
  { events, entities, header: { winner } }: Pick<MatchReplayPackage, 'events' | 'entities' | 'header'>,
  players: readonly T[],
  version: 1 | 2 = 2,
) {
  const credit = new Map(SEAT_IDS.map(id => [id, {
    objectives: 0, objectiveUnits: 0, structures: { turret: 0, inhibitor: 0, nexus: 0 },
    firstBlood: 0, firstTower: 0, shutdown: 0, steal: 0, closing: 0,
  }]));
  const structures = new Map(RIFT_MAP_SPEC.structures.map(s => [s.id, s.kind]));
  const respawns = new Map<string, number>();
  const epicIds = new Map(entities.flatMap(e => e.kind === 'monster' ? [[e.id, e.monsterKind] as const] : []));
  const casts = events.filter(e => e.kind === 'cast');
  const finish = events.find(e => e.kind === 'structure_destroyed' && structures.get(e.structureId) === 'nexus');
  const kills = { blue: 0, red: 0 };
  let firstBlood = true, firstTower = true;
  for (const event of events) {
    if (event.kind === 'kill' && event.killer) {
      kills[sideOf(event.killer)]++;
      for (const id of [event.killer, ...event.assists]) {
        const c = credit.get(id)!;
        if (firstBlood) c.firstBlood = 2;
        c.shutdown = Math.min(2, c.shutdown + (event.bountyGold ?? 0) / 200);
        if (finish && event.tick >= finish.tick - 45 * TICK_RATE_HZ && event.tick <= finish.tick)
          c.closing = Math.min(3, c.closing + 1);
      }
      firstBlood = false;
      continue;
    }
    if (event.kind === 'inhibitor_respawn') {
      respawns.set(event.structureId, event.tick);
      continue;
    }
    if (event.kind !== 'epic_objective' && event.kind !== 'structure_destroyed') continue;
    const epic = event.kind === 'epic_objective';
    const structure = epic ? undefined : structures.get(event.structureId);
    if (!epic && (!structure || (version === 1 && structure !== 'turret'))) continue;
    const target = epic ? event.monsterId : event.structureId;
    // Buildings keep damage across pushes. A respawn starts a new inhibitor life.
    const start = !epic && version === 2 ? respawns.get(event.structureId) ?? 0 : event.tick - 5 * TICK_RATE_HZ;
    const participants = new Set<SeatId>(epic ? [event.slayer] : []);
    for (const cast of casts) {
      if (cast.tick < start || cast.tick > event.tick) continue;
      if (!cast.targetId || sideOf(cast.seatId) !== event.creditedSide) continue;
      if (target ? cast.targetId === target : epic && epicIds.get(cast.targetId) === event.monster)
        participants.add(cast.seatId);
    }
    // Integer thirds keep one full camp of three voidgrubs worth one objective.
    const units = !epic ? 3 : event.monster === 'voidgrubs' ? 1 :
      event.monster === 'baron' || event.monster === 'elder_dragon' ? 6 : 3;
    for (const id of participants) {
      const c = credit.get(id)!;
      c.objectives++;
      c.objectiveUnits += units;
      if (structure) c.structures[structure]++;
      if (structure === 'turret' && firstTower) c.firstTower = 1;
    }
    if (structure === 'turret') firstTower = false;
    if (epic && event.stolen) credit.get(event.slayer)!.steal = 2;
  }

  const rows = players.map(player => {
    const { objectives, objectiveUnits, structures, ...moments } = credit.get(player.id)!;
    const involvement = player.kda[0]! + player.kda[2]!;
    return {
      ...player, objectives, objectiveUnits: objectiveUnits / 3, structures, moments,
      participation: involvement / Math.max(1, kills[sideOf(player.id)]),
      efficiency: involvement / Math.max(1, player.kda[1]!),
    };
  });
  const winners = rows.filter(row => sideOf(row.id) === winner);
  const best = (key: 'damage' | 'gold' | 'visionScore' | 'objectiveUnits', floor = 1) =>
    Math.max(floor, ...winners.map(row => row[key]));
  const points = (n: number) => Math.round(n * 100) / 100;
  const ranking = winners.map(row => {
    const involvement = row.kda[0]! + row.kda[2]!;
    // Archived awards retain their original five factors and pre-rounding precision.
    if (version === 1) {
      const ratio = (key: 'efficiency' | 'damage' | 'gold' | 'participation' | 'objectives') =>
        row[key] / (Math.max(...winners.map(other => other[key])) || 1);
      const mvpPoints = {
        efficiency: 25 * ratio('efficiency'), damage: 25 * ratio('damage'), gold: 15 * ratio('gold'),
        participation: 20 * ratio('participation'), objectives: 15 * ratio('objectives'),
      };
      const total = Object.values(mvpPoints).reduce((sum, n) => sum + n, 0);
      return { ...row, mvpPoints, mvpScore: Math.round(total * 100) / 10000 };
    }
    // Bounded survival credit. One death must not halve a player's whole KDA component.
    const mvpPoints = {
      damage: points(25 * row.damage / best('damage')),
      participation: points(20 * Math.min(1, row.participation)),
      survival: points(10 * involvement / (involvement + 2 * (row.kda[1]! + 1))),
      gold: points(10 * row.gold / best('gold')),
      vision: points(5 * row.visionScore / best('visionScore')),
      objectives: points(20 * row.objectiveUnits / best('objectiveUnits', 5)),
      moments: Object.values(row.moments).reduce((sum, n) => sum + n, 0),
    };
    const total = Object.values(mvpPoints).reduce((sum, n) => sum + n, 0);
    return { ...row, mvpPoints, mvpScore: Math.round(total * 100) / 10000 };
  }).sort((a, b) => b.mvpScore - a.mvpScore || (version === 2 ? b.participation - a.participation : 0) ||
    SEAT_IDS.indexOf(a.id) - SEAT_IDS.indexOf(b.id));
  return { rows, ranking, mvp: ranking[0]!, version };
}
