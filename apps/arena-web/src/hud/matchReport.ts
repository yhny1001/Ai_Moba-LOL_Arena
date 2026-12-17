import { ITEM_CATALOG, RIFT_MAP_SPEC, SEAT_IDS, sideOf, type DragonElement, type MatchReplayPackage, type Side } from '@arena/protocol';
import { bySeat, clock } from '../data/catalog.js';
import { damageLedgers } from '../data/demo-replay.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { highlightDirectory } from './tacticalStats.js';

export const elementNames = { infernal: '炼狱', mountain: '山脉', ocean: '海洋', cloud: '云霄',
  hextech: '海克斯科技', chemtech: '炼金科技',
} satisfies Record<DragonElement, string>;
export const monsterNames = {
  elemental_dragon: '元素龙',
  baron: '纳什男爵',
  elder_dragon: '远古巨龙',
  herald: '峡谷先锋',
  voidgrubs: '虚空巢虫',
};

export function matchReport(index: ReplayIndex) {
  const { durationTicks, winner } = index.replay.header;
  const score = index.score(durationTicks),
    damage = bySeat(() => 0),
    objectives = bySeat(() => 0);
  const ledger = damageLedgers.get(index.replay);
  const hasTotals = SEAT_IDS.every((id) => index.stats[id].at(-1)?.damageDealt !== undefined);
  if (!hasTotals) {
    if (ledger) for (const hit of ledger) damage[hit.seat] += hit.amount;
    else
      for (const row of index.damage(durationTicks).rows)
        damage[row.id] = Math.round(row.n * Math.max(1, durationTicks / 1200));
  }
  const epicIds = new Map(
    index.replay.entities.flatMap((e) => (e.kind === 'monster' ? [[e.id, e.monsterKind] as const] : [])),
  );
  const epics = {
    blue: { elemental_dragon: 0, baron: 0, elder_dragon: 0, herald: 0, voidgrubs: 0 },
    red: { elemental_dragon: 0, baron: 0, elder_dragon: 0, herald: 0, voidgrubs: 0 },
  };
  for (const event of [...index.structures, ...index.objectives]) {
    if (event.kind === 'epic_objective') epics[event.creditedSide][event.monster]++;
    if (event.kind === 'inhibitor_respawn') continue;
    if (
      event.kind === 'structure_destroyed' &&
      !RIFT_MAP_SPEC.structures.some((s) => s.id === event.structureId && s.kind === 'turret')
    )
      continue;
    const participants = new Set(event.kind === 'epic_objective' ? [event.slayer] : []);
    for (const cast of index.window(index.actions, event.tick - 100, event.tick)) {
      if (cast.kind !== 'cast' || !cast.targetId || sideOf(cast.seatId) !== event.creditedSide) continue;
      if (
        event.kind === 'structure_destroyed'
          ? cast.targetId === event.structureId
          : event.monsterId ? cast.targetId === event.monsterId : epicIds.get(cast.targetId) === event.monster
      )
        participants.add(cast.seatId);
    }
    for (const id of participants) objectives[id]++;
  }
  const rows = SEAT_IDS.map((id) => {
    const stats = index.stats[id].at(-1),
      kda = score.kda[id],
      involvement = kda[0]! + kda[2]!;
    const gold =
      stats?.earned ??
      stats?.inventory.reduce((sum, s) => sum + (s ? ITEM_CATALOG[s.itemId].gold : 0), stats.gold) ??
      0;
    return {
      id,
      stats,
      kda,
      gold,
      damage: stats?.damageDealt ?? damage[id],
      objectives: objectives[id],
      participation: involvement / Math.max(1, score.kills[sideOf(id)]),
      efficiency: involvement / Math.max(1, kda[1]!),
    };
  });
  const winners = rows.filter((row) => sideOf(row.id) === winner);
  const weights = { efficiency: 0.25, damage: 0.25, gold: 0.15, participation: 0.2, objectives: 0.15 } as const;
  const factors = Object.keys(weights) as (keyof typeof weights)[];
  const ranks = winners.map((row) => ({
    row,
    value: factors.reduce(
      (sum, k) => sum + (weights[k] * row[k]) / (Math.max(...winners.map((other) => other[k])) || 1),
      0,
    ),
  }));
  const mvp = ranks.sort((a, b) => b.value - a.value)[0]!.row;
  return {
    rows,
    score,
    epics,
    mvp,
    estimated: !hasTotals && !ledger,
    maxDamage: Math.max(1, ...rows.map((row) => row.damage)),
  };
}

export function serializeMatchReportJson(report: ReturnType<typeof matchReport>, replay: MatchReplayPackage): string {
  const { matchId, seriesId, winner, durationTicks, tickRateHz, roster } = replay.header;
  function teamScore(side: Side) {
    const { score, epics } = report;
    return {
      kills: score.kills[side], towers: score.towers[side], gold: score.gold[side],
      dragons: epics[side].elemental_dragon, barons: epics[side].baron, elders: epics[side].elder_dragon, heralds: epics[side].herald, voidgrubs: epics[side].voidgrubs,
    };
  }
  function player(row: typeof report.mvp) {
    const { championId, family } = roster[row.id];
    const [kills, deaths, assists] = row.kda;
    return { seat: row.id, champion: championId, family, kda: { kills, deaths, assists } };
  }

  const teamDamage = { blue: 0, red: 0 }, cumulativeDamage = { blue: 0, red: 0 };
  for (const row of report.rows) teamDamage[sideOf(row.id)] += row.damage;
  const seats = report.rows.map(row => {
    const side = sideOf(row.id), total = teamDamage[side];
    // Round cumulative shares in basis points to keep each nonzero team's displayed total at 100%.
    const before = cumulativeDamage[side];
    cumulativeDamage[side] += row.damage;
    const damageSharePct = total
      ? (Math.round(cumulativeDamage[side] / total * 10000) - Math.round(before / total * 10000)) / 100 : 0;
    return {
      ...player(row), modelId: roster[row.id].modelId, cs: row.stats?.cs ?? null,
      jungleCs: row.stats?.jungleCs ?? null, visionScore: row.stats?.visionScore ?? null,
      damageDealt: row.damage, damageSharePct, earnedGold: row.gold,
      items: row.stats?.inventory.map(slot => slot?.itemId ?? null) ?? null,
    };
  });
  const { mvp } = report;
  return JSON.stringify({
    matchId, seriesId: seriesId ?? null, winner, durationSeconds: durationTicks / tickRateHz, durationTicks,
    score: { blue: teamScore('blue'), red: teamScore('red') },
    mvp: {
      ...player(mvp), killParticipationPct: Math.round(mvp.participation * 10000) / 100,
      damageDealt: mvp.damage, earnedGold: mvp.gold, objectives: mvp.objectives,
    },
    damageEstimated: report.estimated,
    seats,
    curatedHighlights: highlightDirectory(replay.highlights).精选.map(({ tick, kind, focusSeats }) => ({
      timestamp: clock(tick), tick, kind, focusSeats,
    })),
  }, null, 2) + '\n';
}
