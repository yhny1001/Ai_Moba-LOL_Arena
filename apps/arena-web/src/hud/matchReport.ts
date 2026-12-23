import { ITEM_CATALOG, rankMatchMvp, SEAT_IDS, sideOf, type DragonElement, type MatchReplayPackage, type Side } from '@arena/protocol';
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

export function matchReport(index: ReplayIndex, version: 1 | 2 = 2) {
  const { durationTicks } = index.replay.header;
  const score = index.score(durationTicks), damage = bySeat(() => 0);
  const ledger = damageLedgers.get(index.replay);
  const hasTotals = SEAT_IDS.every((id) => index.stats[id].at(-1)?.damageDealt !== undefined);
  if (!hasTotals) {
    if (ledger) for (const hit of ledger) damage[hit.seat] += hit.amount;
    else
      for (const row of index.damage(durationTicks).rows)
        damage[row.id] = Math.round(row.n * Math.max(1, durationTicks / 1200));
  }
  const epics = {
    blue: { elemental_dragon: 0, baron: 0, elder_dragon: 0, herald: 0, voidgrubs: 0 },
    red: { elemental_dragon: 0, baron: 0, elder_dragon: 0, herald: 0, voidgrubs: 0 },
  };
  for (const event of index.objectives) {
    if (event.kind === 'epic_objective') epics[event.creditedSide][event.monster]++;
  }
  const { rows, ranking, mvp } = rankMatchMvp(index.replay, SEAT_IDS.map((id) => {
    const stats = index.stats[id].at(-1);
    const gold =
      stats?.earned ??
      stats?.inventory.reduce((sum, s) => sum + (s ? ITEM_CATALOG[s.itemId].gold : 0), stats.gold) ??
      0;
    return { id, stats, kda: score.kda[id], gold, damage: stats?.damageDealt ?? damage[id], visionScore: stats?.visionScore ?? 0 };
  }), version);
  return {
    version,
    rows,
    score,
    epics,
    mvp,
    ranking,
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
  function player(row: typeof report.rows[number]) {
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
    mvpScoring: {
      version: report.version,
      ranking: report.ranking.map(({ id, mvpScore, mvpPoints, objectiveUnits, moments, structures }) => ({
        seat: id, score: Number((mvpScore * 100).toFixed(2)), points: mvpPoints,
        ...(report.version === 2 && { objectiveUnits, moments, structures }),
      })),
    },
    damageEstimated: report.estimated,
    seats,
    curatedHighlights: highlightDirectory(replay.highlights).精选.map(({ tick, kind, focusSeats }) => ({
      timestamp: clock(tick), tick, kind, focusSeats,
    })),
  }, null, 2) + '\n';
}
