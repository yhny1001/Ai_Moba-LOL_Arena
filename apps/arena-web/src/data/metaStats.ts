import type { ChampionProfile } from './champion-profile.js';
import { ChampionCatalogSchema, resolveItemSpec, ITEM_IDS, SEAT_IDS, SKILL_SLOTS, sideOf } from '@arena/protocol';
import type {
  BatchScrimTelemetry, ChampionClass, ChampionSpec, ItemId, LockedDraft, PowerSpike,
  ReplayEvent, ReplayHeader, Side, SkillPrimitiveSpecV2,
} from '@arena/protocol';
import type { ArenaClient, LiveData } from '../services/arenaClient.js';
import { bySeat, CATALOG, lanesForChampion, type ChampionLane } from './catalog.js';

export const primitiveLabels: Record<SkillPrimitiveSpecV2['id'], string> = {
  P01: '可挡直射', P02: '贯穿弹道', P03: '钩索牵引', P04: '延迟爆破', P05: '外圈斩击',
  P06: '扇面控制', P07: '突进打击', P08: '后撤跳跃', P09: '弹道屏障', P10: '部署装置',
  P11: '蓄力狙击', P12: '系链禁锢', P13: '地形造墙', P14: '潜行伏击', P15: '处决刷新',
  P16: '远程支援', P17: '奶盾', P18: '自增益', P19: '控场阵', P20:'冲锋击飞', P21:'向心牵引', P22:'印记叠层', P23:'二段重施', P24:'多段连击',
  P25:'击退撞墙', P26:'瞬身滞空', P27:'伴随控制', P28:'变身强化', P29:'普攻重置', P30:'延时引爆',
};
export interface HeroFilter {
  query?: string;
  lane?: ChampionLane;
  role?: ChampionClass;
  spike?: PowerSpike;
  primitive?: SkillPrimitiveSpecV2['id'];
}
export function filterHeroes<H extends ChampionProfile>(catalog: readonly H[], filter: HeroFilter) {
  const query = filter.query?.trim().toLowerCase();
  return catalog.filter(h => {
    if (filter.role && h.class !== filter.role || filter.spike && h.powerSpike !== filter.spike) return false;
    if (filter.lane && !lanesForChampion(h).includes(filter.lane)) return false;
    if (query && ![h.name, h.slug, h.title, h.prototype?.modelId ?? ''].some(v => v.toLowerCase().includes(query))) return false;
    const effect = h.kit.passive.effect;
    return !filter.primitive || (effect?.kind === 'primitive' && effect.primitive.id === filter.primitive)
      || SKILL_SLOTS.some(slot => h.kit[slot].primitives.some(p => p.id === filter.primitive));
  });
}
export function recipeFor(id: ItemId, catalogIds: readonly ItemId[] = ITEM_IDS, lolRules = false) {
  const item = resolveItemSpec(id, lolRules);
  const buildsFrom = item.recipe.map(part => resolveItemSpec(part, lolRules));
  return {
    buildsFrom, combineFee: item.gold - buildsFrom.reduce((sum, part) => sum + part.gold, 0),
    buildsInto: catalogIds.filter(parent => resolveItemSpec(parent, lolRules).recipe.includes(id)),
  };
}

type Kda = [kills: number, deaths: number, assists: number];
export type MetaMatch = {
  matchId: string;
  picks: { hero: string; won: boolean; kda?: Kda }[];
  bans: readonly string[];
};
export function draftMatch(matchId: string, draft: LockedDraft, winner: Side): MetaMatch {
  return { matchId, bans: draft.selections.filter(s => s.action === 'ban').map(s => s.championId),
    picks: SEAT_IDS.map(seat => ({ hero: draft.assignments[seat].championId, won: sideOf(seat) === winner })) };
}
export function replayMatch(header: ReplayHeader, events: readonly PickKill[]): MetaMatch {
  const match = draftMatch(header.matchId, header.draft, header.winner);
  const scores = bySeat((): Kda => [0, 0, 0]);
  for (const e of events) {
    if (e.killer) scores[e.killer][0]++;
    scores[e.victim][1]++;
    for (const assist of e.assists) scores[assist][2]++;
  }
  SEAT_IDS.forEach((seat, index) => { match.picks[index]!.kda = scores[seat]; });
  return match;
}
type PickKill = Pick<Extract<ReplayEvent, { kind: 'kill' }>, 'killer' | 'victim' | 'assists'>;

function emptyRow(hero: string) {
  return { hero, picks: 0, bans: 0, wins: 0, losses: 0, draftedPicks: 0,
    kills: 0, deaths: 0, assists: 0, kdaGames: 0 };
}
export type MetaRow = ReturnType<typeof emptyRow> & { presence: number | null; winrate: number | null; kda: number | null };
export type SortMetric = 'presence' | 'winrate' | 'picks' | 'bans';
export function sortMeta(rows: readonly MetaRow[], metric: SortMetric) {
  return [...rows].sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1)
    || b.picks - a.picks || a.hero.localeCompare(b.hero));
}
export function aggregateMeta(catalog: readonly Pick<ChampionSpec, 'slug'>[], matches: readonly MetaMatch[],
  batches: readonly BatchScrimTelemetry[] = []) {
  const rows = new Map(catalog.map(h => [h.slug, emptyRow(h.slug)]));
  const row = (hero: string) => {
    if (!rows.has(hero)) rows.set(hero, emptyRow(hero));
    return rows.get(hero)!;
  };
  const counted = new Set<string>();
  for (const batch of batches) {
    if (batch.matchIds.every(id => counted.has(id))) continue;
    // A batch has no per-match assignment data, so its published totals are indivisible.
    if (batch.matchIds.some(id => counted.has(id))) throw Error('训练批次的对局编号部分重叠');
    batch.matchIds.forEach(id => counted.add(id));
    for (const seat of SEAT_IDS) for (const h of batch.seats[seat].heroProficiency) {
      const r = row(h.championId);
      r.picks += h.games; r.wins += h.wins; r.losses += h.games - h.wins;
    }
  }
  const drafts = new Map<string, MetaMatch>();
  for (const match of matches) {
    if (!drafts.has(match.matchId) || match.picks.some(p => p.kda)) drafts.set(match.matchId, match);
  }
  let replayGames = 0;
  for (const match of drafts.values()) {
    for (const id of match.bans) row(id).bans++;
    for (const pick of match.picks) {
      const r = row(pick.hero);
      r.draftedPicks++;
      if (!counted.has(match.matchId)) {
        r.picks++; r.wins += Number(pick.won); r.losses += Number(!pick.won);
      }
      if (pick.kda) {
        r.kills += pick.kda[0]; r.deaths += pick.kda[1]; r.assists += pick.kda[2]; r.kdaGames++;
      }
    }
    if (match.picks.some(p => p.kda)) replayGames++;
    counted.add(match.matchId);
  }
  return {
    games: counted.size, draftGames: drafts.size, replayGames,
    rows: Array.from(rows.values(), (r): MetaRow => ({ ...r,
      presence: drafts.size ? 100 * (r.draftedPicks + r.bans) / drafts.size : null,
      winrate: r.picks ? 100 * r.wins / r.picks : null,
      kda: r.kdaGames ? (r.kills + r.assists) / Math.max(1, r.deaths) : null,
    })),
  };
}

async function mapConcurrent<T, R>(items: readonly T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function loadMetaHistory(client: ArenaClient, live: LiveData, signal: AbortSignal) {
  const matches: MetaMatch[] = [], batches: BatchScrimTelemetry[] = [], missing: string[] = [];
  const replayIds = new Set<string>();
  async function tryRead<T>(id: string, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; id: string }> {
    signal.throwIfAborted();
    try {
      return { ok: true, value: await fn() };
    } catch {
      signal.throwIfAborted();
      return { ok: false, id };
    }
  }
  const campaigns = new Map(live.campaigns.map(c => [c.id, c.currentGeneration]));
  if (live.campaign && !campaigns.has(live.campaign.id)) campaigns.set(live.campaign.id, live.campaign.currentGeneration);
  const loadedCampaigns = await mapConcurrent([...campaigns.entries()], 8, async ([id, generation]) =>
    id === live.campaign?.id && live.campaign.currentGeneration >= generation
      ? { ok: true as const, value: live.campaign }
      : tryRead(id, () => client.campaign(id, signal)),
  );
  for (const res of loadedCampaigns) {
    if (!res.ok) {
      missing.push(res.id);
      continue;
    }
    for (const g of res.value.generations ?? []) {
      if (g.evaluation) batches.push(g.evaluation);
      if (g.representativeReplayId) replayIds.add(g.representativeReplayId);
    }
  }
  const seriesIds = new Set(live.competitions.filter(s => !s.running).map(s => s.id));
  if (live.series && !live.series.running) seriesIds.add(live.series.id);
  const loadedSeries = await mapConcurrent([...seriesIds], 8, async (id) =>
    id === live.series?.id && !live.series.running
      ? { ok: true as const, value: live.series }
      : tryRead(id, () => client.series(id, signal)),
  );
  for (const res of loadedSeries) {
    if (!res.ok) {
      missing.push(res.id);
      continue;
    }
    for (const game of res.value.games ?? []) {
      matches.push(draftMatch(game.matchId, game.draft, game.winner));
      replayIds.add(game.matchId);
    }
  }
  const loadedReplays = await mapConcurrent([...replayIds], 8, async (id) => {
    const current = live.replay;
    if (current?.header.matchId === id) {
      return { ok: true as const, value: replayMatch(current.header, current.events.filter(e => e.kind === 'kill')) };
    }
    return tryRead(id, () => client.matchStats(id));
  });
  for (const res of loadedReplays) {
    if (!res.ok) missing.push(res.id);
    else matches.push(res.value);
  }
  return { ...aggregateMeta(live.catalog, matches, batches), missing };
}

// Catalog v2 changes against the bundled exhibition roster. The browser package
// owns its offline snapshot and keeps the tournament assembly code server-side.
type KitUpdate = Partial<Record<'Q' | 'W' | 'E' | 'R', object>> & { passive?: object };
type CatalogUpdate = { weaponId?: string; prototype?: object; baseStats: object; skillOrder: readonly string[]; kit: KitUpdate };
const catalogUpdates: Record<string, CatalogUpdate> = {
  sonnet_weaver: {
    weaponId: "twin_lapis_rapiers",
    prototype: {"modelId":"anthropic/claude-sonnet-5.5","displayName":"Claude Sonnet 5.5","contextLength":1000000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["long_context","multimodal"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"name":"疾梭","description":"双剑交织成光，步伐加快，连续刺击汲取敌人的生命。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":80,"attackSpeedBps":2800,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":8,"perRank":3,"attackDamageBps":790,"abilityPowerBps":0}}],"cooldownTicksByRank":[248,238,228,218,208]},
      E: {"primitives":[{"range":480,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":200,"vaultTicks":5,"damage":{"type":"physical","base":60,"perRank":21,"attackDamageBps":5614,"abilityPowerBps":0}},{"range":510,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":690,"tetherTicks":30,"rootTicks":22}],"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"primitives":[{"range":0,"radius":350,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":203,"innerDamageBps":4500,"healPerChampion":22,"damage":{"type":"physical","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"Q","damage":{"type":"true","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}}]},
    },
  },
  basalt_smith: {
    weaponId: "basalt_rivet_maul",
    prototype: {"modelId":"qwen/qwen3-coder-flash","displayName":"Qwen3 Coder Flash","contextLength":1000000,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["coder","moe"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"name":"淬锤","description":"点燃锤面，短时加快落锤速度并以余热灼伤目标。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":70,"attackSpeedBps":2500,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":1000,"onHitDamage":{"type":"physical","base":8,"perRank":3,"attackDamageBps":790,"abilityPowerBps":0}}],"cooldownTicksByRank":[190,180,170,160,150]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":330,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0},"control":{"kind":"knockback","durationTicks":6,"distance":165}},{"range":840,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"true","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0},"damageFalloffBps":1200,"heroesOnly":false}]},
    },
  },
  tide_duelist: {
    weaponId: "curved_tide_sabres",
    prototype: {"modelId":"mistralai/mistral-medium-3-5","displayName":"Mistral Medium 3.5","contextLength":262144,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["multimodal"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":380,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0},"control":{"kind":"knockback","durationTicks":6,"distance":165}},{"range":520,"radius":260,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":15,"knockupTicks":6,"damage":{"type":"physical","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0}}]},
    },
  },
  reed_lancer: {
    weaponId: "reed_tassel_spear",
    prototype: {"modelId":"qwen/qwen3.8-max-prime","displayName":"Qwen3.8 Max Prime","contextLength":1000000,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["reasoning"]},
    baseStats: {"moveSpeed":183},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"primitives":[{"range":520,"radius":235,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":18,"knockupTicks":6,"damage":{"type":"physical","base":60,"perRank":25,"attackDamageBps":6476,"abilityPowerBps":0}},{"range":0,"radius":370,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":214,"innerDamageBps":4500,"healPerChampion":22,"damage":{"type":"physical","base":60,"perRank":25,"attackDamageBps":6476,"abilityPowerBps":0}}]},
    },
  },
  ash_marshal: {
    weaponId: "charcoal_banner_glaive",
    prototype: {"modelId":"bytedance-seed/seed-2-1-turbo","displayName":"Seed 2.1 Turbo","contextLength":262144,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["reasoning","long_context"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"primitives":[{"range":610,"radius":200,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":14,"knockupTicks":6,"damage":{"type":"physical","base":61,"perRank":21,"attackDamageBps":5714,"abilityPowerBps":0}}],"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":300,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":300,"dashTicks":5,"hitMode":"path","damage":{"type":"physical","base":30,"perRank":11,"attackDamageBps":2807,"abilityPowerBps":0}},{"range":300,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":30,"perRank":11,"attackDamageBps":2807,"abilityPowerBps":0},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}}],"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  granite_axeman: {
    weaponId: "split_granite_axe",
    prototype: {"modelId":"z-ai/glm-5.3","displayName":"GLM 5.3","contextLength":1048576,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["long_context"]},
    baseStats: {"moveSpeed":183},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"name":"断层发力","description":"借岩脊稳住重心，挥斧更快，也更易挣脱控制。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":90,"attackSpeedBps":1800,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":2200,"onHitDamage":{"type":"physical","base":8,"perRank":3,"attackDamageBps":840,"abilityPowerBps":0}}],"cooldownTicksByRank":[270,260,250,240,230]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  snow_courier: {
    weaponId: "frost_post_halberd",
    prototype: {"modelId":"bytedance-seed/seed-2.0-mini","displayName":"Seed 2.0 Mini","contextLength":262144,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["compact"]},
    baseStats: {"moveSpeed":188},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":400,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":149,"perRank":29,"attackDamageBps":9524,"abilityPowerBps":0},"control":{"kind":"silence","durationTicks":16}},{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":360,"durationTicks":80}]},
    },
  },
  coil_breaker: {
    weaponId: "copper_solenoid_gauntlets",
    prototype: {"modelId":"nvidia/nemotron-3.5-super-vl","displayName":"Nemotron 3.5 Super VL","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["reasoning"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":480,"radius":255,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":16,"knockupTicks":6,"damage":{"type":"physical","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"E","damage":{"type":"physical","base":65,"perRank":23,"attackDamageBps":6095,"abilityPowerBps":0}}]},
    },
  },
  bronze_ram: {
    weaponId: "bronze_ram_head_polearm",
    prototype: {"modelId":"tencent/hy4","displayName":"Tencent Hy4","contextLength":1048576,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["moe","reasoning"]},
    baseStats: {"moveSpeed":183},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"primitives":[{"range":450,"radius":215,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":13,"knockupTicks":6,"damage":{"type":"physical","base":56,"perRank":23,"attackDamageBps":6071,"abilityPowerBps":0}}],"cooldownTicksByRank":[192,182,172,162,152]},
      E: {"name":"叩城势","description":"架起铜角快步进逼，以连续重击汲取生命。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":70,"attackSpeedBps":3000,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":8,"perRank":3,"attackDamageBps":840,"abilityPowerBps":0}}],"cooldownTicksByRank":[230,220,210,200,190]},
      R: {"primitives":[{"range":0,"radius":405,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":234,"innerDamageBps":4500,"healPerChampion":22,"damage":{"type":"physical","base":133,"perRank":55,"attackDamageBps":14316,"abilityPowerBps":0}},{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":490,"durationTicks":80}]},
    },
  },
  gale_fencer: {
    weaponId: "falcon_scissor_swords",
    prototype: {"modelId":"bytedance-seed/seed-2.0-lite","displayName":"Seed 2.0 Lite","contextLength":262144,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["compact"]},
    baseStats: {"moveSpeed":188},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
    },
  },
  jade_warden: {
    weaponId: "jade_branch_sword",
    baseStats: {"moveSpeed":183},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[192,182,172,162,152]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  furnace_duke: {
    weaponId: "furnace_door_cleaver",
    prototype: {"modelId":"meta/muse-ember","displayName":"Meta Muse Ember","contextLength":1048576,"architecture":{"inputModalities":["text","image","video","file","audio"],"outputModalities":["text"]},"traits":["flagship"]},
    baseStats: {"moveSpeed":180},
    skillOrder: ["Q","E","W"],
    kit: {
      passive: {"effect":{"kind":"primitive","primitive":{"range":0,"radius":200,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":15,"knockupTicks":6,"damage":{"type":"physical","base":19,"perRank":14,"attackDamageBps":3220,"abilityPowerBps":0}}}},
      Q: {"primitives":[{"range":0,"radius":360,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":208,"innerDamageBps":4500,"healPerChampion":35,"damage":{"type":"physical","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0}}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"primitives":[{"range":345,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":48,"perRank":35,"attackDamageBps":8214,"abilityPowerBps":0},"control":{"kind":"silence","durationTicks":16}}],"cooldownTicksByRank":[226,204,182,160,138]},
      E: {"primitives":[{"range":270,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":270,"dashTicks":5,"hitMode":"next_attack","damage":{"type":"physical","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0}}],"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":830,"radius":0,"width":55,"angleDeg":0,"projectileSpeed":80,"castDelayTicks":4,"blockedByMinions":true,"canPierceTerrain":false,"id":"P03","kind":"HOOK_DISPLACE","damage":{"type":"physical","base":57,"perRank":41,"attackDamageBps":9684,"abilityPowerBps":0},"pullDistance":570,"stunTicks":8},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"R","damage":{"type":"physical","base":57,"perRank":41,"attackDamageBps":9684,"abilityPowerBps":0}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  qwen_bastion: {
    weaponId: "amethyst_tower_shield_halberd",
    prototype: {"modelId":"qwen/qwen4-max","displayName":"Qwen4 Max","contextLength":1000000,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["flagship"]},
    baseStats: {"moveSpeed":176},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"primitives":[{"range":335,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":48,"perRank":35,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":116,"bonusHealthBps":161,"armorBps":1964},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[178,156,134,112,90]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":300,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":300,"dashTicks":5,"hitMode":"path","damage":{"type":"magic","base":47,"perRank":34,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":114,"bonusHealthBps":158,"armorBps":1930}},{"range":455,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":635,"tetherTicks":30,"rootTicks":22}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":6800,"radius":425,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"ally_arrival","shield":506,"knockupTicks":12}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  maverick_titan: {
    weaponId: "twin_magma_sledgehammers",
    prototype: {"modelId":"meta-llama/llama-4-maverick","displayName":"Llama 4 Maverick","contextLength":524288,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["moe","multimodal","long_context"]},
    baseStats: {"moveSpeed":181},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"primitives":[{"range":550,"radius":220,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":15,"knockupTicks":6,"damage":{"type":"magic","base":61,"perRank":21,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":116,"bonusHealthBps":161,"armorBps":1964}}],"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":290,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":290,"dashTicks":5,"hitMode":"path","damage":{"type":"magic","base":27,"perRank":10,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":52,"bonusHealthBps":71,"armorBps":873}},{"range":315,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":27,"perRank":10,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":52,"bonusHealthBps":71,"armorBps":873},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[172,162,152,142,132]},
      R: {"description":"锤开熔岩裂谷，炽热地面持续灼伤并缚地减速。","primitives":[{"range":860,"radius":335,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":100,"pulseIntervalTicks":10,"slowBps":2000,"grounding":true,"damage":{"type":"magic","base":13,"perRank":4,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":24,"bonusHealthBps":33,"armorBps":406}}]},
    },
  },
  citadel_prime: {
    weaponId: "celestial_buttress_lance",
    prototype: {"modelId":"nvidia/nemotron-3-ultra-550b-a55b","displayName":"Nemotron 3 Ultra 550B","contextLength":262144,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["flagship","reasoning"]},
    baseStats: {"moveSpeed":176},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":1500,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200},"minRange":410,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"description":"使穹顶下方的地面持续塌陷，减速并缚住敌人的脚步。","primitives":[{"range":650,"radius":355,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":90,"pulseIntervalTicks":10,"slowBps":2000,"grounding":true,"damage":{"type":"magic","base":11,"perRank":8,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":27,"bonusHealthBps":37,"armorBps":451}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  levee_keeper: {
    weaponId: "gilt_floodgate_spade",
    prototype: {"modelId":"qwen/qwen3.8-2.4t-a95b","displayName":"Qwen3.8 2.4T A95B","contextLength":1000000,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["flagship","moe"]},
    baseStats: {"moveSpeed":176},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":0,"radius":335,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":194,"innerDamageBps":4500,"healPerChampion":34,"damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200}}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":390,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":47,"perRank":34,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":114,"bonusHealthBps":158,"armorBps":1930},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}},{"range":0,"radius":0,"width":450,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":7100,"radius":410,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"ally_arrival","shield":506,"knockupTicks":12}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  iron_surveyor: {
    weaponId: "iron_survey_tripod",
    baseStats: {"moveSpeed":179},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"primitives":[{"range":700,"radius":0,"width":55,"angleDeg":0,"projectileSpeed":80,"castDelayTicks":4,"blockedByMinions":true,"canPierceTerrain":false,"id":"P03","kind":"HOOK_DISPLACE","damage":{"type":"magic","base":55,"perRank":23,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":114,"bonusHealthBps":158,"armorBps":1930},"pullDistance":370,"stunTicks":8},{"range":480,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":660,"tetherTicks":30,"rootTicks":22}],"cooldownTicksByRank":[144,134,124,114,104]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"primitives":[{"range":810,"radius":355,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":17,"knockupTicks":6,"damage":{"type":"magic","base":135,"perRank":56,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":279,"bonusHealthBps":386,"armorBps":4714}}]},
    },
  },
  bell_abbot: {
    weaponId: "bronze_temple_bell",
    prototype: {"modelId":"anthropic/claude-fable-5.2","displayName":"Claude Fable 5.2","contextLength":1000000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["flagship","reasoning","multimodal"]},
    baseStats: {"moveSpeed":176},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"primitives":[{"range":365,"radius":0,"width":0,"angleDeg":100,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":48,"perRank":35,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":116,"bonusHealthBps":161,"armorBps":1964},"control":{"kind":"silence","durationTicks":16}}],"cooldownTicksByRank":[178,156,134,112,90]},
      W: {"name":"金钟护体","description":"以钟鸣稳住身形，缩短受控时间并加快还击，声浪将近敌推开。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":90,"attackSpeedBps":1800,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":3000,"onHitDamage":{"type":"magic","base":3,"perRank":2,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":7,"bonusHealthBps":9,"armorBps":114}},{"range":275,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":17,"perRank":12,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":40,"bonusHealthBps":56,"armorBps":683},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[328,306,284,262,240]},
      E: {"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":725,"radius":375,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":20,"knockupTicks":6,"damage":{"type":"magic","base":116,"perRank":84,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":279,"bonusHealthBps":386,"armorBps":4714}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  frost_bulwark: {
    weaponId: "glacier_crenel_shield",
    prototype: {"modelId":"mistralai/mistral-large-4-0","displayName":"Mistral Large 4","contextLength":1048576,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["flagship"]},
    baseStats: {"moveSpeed":176},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":710,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"name":"冻土","description":"铺开霜冻地面，持续造成伤害，使敌人的脚步减慢。","primitives":[{"range":620,"radius":230,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":70,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":7,"perRank":5,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":16,"bonusHealthBps":22,"armorBps":266}}],"cooldownTicksByRank":[284,262,240,218,196]},
      E: {"primitives":[{"range":270,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":270,"dashTicks":5,"hitMode":"next_attack","damage":{"type":"magic","base":47,"perRank":34,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":114,"bonusHealthBps":158,"armorBps":1930}},{"range":0,"radius":0,"width":495,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":420,"radius":0,"width":0,"angleDeg":115,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":124,"bonusHealthBps":171,"armorBps":2095},"control":{"kind":"knockback","durationTicks":6,"distance":165}},{"range":590,"radius":330,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":16,"knockupTicks":6,"damage":{"type":"magic","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":124,"bonusHealthBps":171,"armorBps":2095}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  vessel_guard: {
    weaponId: "chain_ballast_anchor",
    prototype: {"modelId":"moonshotai/kimi-k2.6","displayName":"Kimi K2.6","contextLength":262144,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["long_context"]},
    baseStats: {"moveSpeed":181},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":790,"radius":0,"width":55,"angleDeg":0,"projectileSpeed":80,"castDelayTicks":4,"blockedByMinions":true,"canPierceTerrain":false,"id":"P03","kind":"HOOK_DISPLACE","damage":{"type":"magic","base":68,"perRank":24,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200},"pullDistance":490,"stunTicks":8}],"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":0,"radius":350,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":203,"innerDamageBps":4500,"healPerChampion":29,"damage":{"type":"magic","base":68,"perRank":24,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200}}],"cooldownTicksByRank":[148,138,128,118,108]},
    },
  },
  cairn_porter: {
    weaponId: "stacked_cairn_backplate",
    prototype: {"modelId":"inclusionai/lingsante-3.1-air-vl","displayName":"LingSante 3.1 Air VL","contextLength":131072,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["compact","moe"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":325,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":325,"dashTicks":5,"hitMode":"path","damage":{"type":"magic","base":78,"perRank":15,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200}}],"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"description":"卸下石碑后疾步近身，短时间内迅速挥拳汲血。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":70,"attackSpeedBps":2200,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":2000,"onHitDamage":{"type":"magic","base":10,"perRank":2,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":16,"bonusHealthBps":22,"armorBps":272}}],"cooldownTicksByRank":[206,201,196,191,186]},
      E: {"primitives":[{"range":305,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":68,"perRank":13,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":114,"bonusHealthBps":158,"armorBps":1930},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}},{"range":0,"radius":0,"width":400,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[128,123,118,113,108]},
    },
  },
  ochre_mason: {
    weaponId: "ochre_mortar_trowel",
    prototype: {"modelId":"qwen/qwen3-coder-next","displayName":"Qwen3 Coder Next","contextLength":262144,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["coder","moe","long_context"]},
    baseStats: {"moveSpeed":181},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"primitives":[{"range":700,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"true","base":68,"perRank":24,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":130,"bonusHealthBps":180,"armorBps":2200},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"primitives":[{"range":480,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P10","kind":"DEPLOY_TURRET_OR_WARD","deployable":{"kind":"turret","attackRange":505,"attackPeriodTicks":24,"damage":{"type":"magic","base":17,"perRank":6,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":32,"bonusHealthBps":45,"armorBps":550}},"hitPoints":175,"durationTicks":140}],"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":680,"radius":290,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":15,"knockupTicks":6,"damage":{"type":"magic","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":124,"bonusHealthBps":171,"armorBps":2095}},{"range":385,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":0,"maxHealthBps":124,"bonusHealthBps":171,"armorBps":2095},"control":{"kind":"knockback","durationTicks":6,"distance":165}}]},
    },
  },
  haiku_wind: {
    weaponId: "triple_leaf_wind_shuriken",
    prototype: {"modelId":"anthropic/claude-haiku-5.5","displayName":"Claude Haiku 5.5","contextLength":1000000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["compact","multimodal"]},
    baseStats: {"moveSpeed":192},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"primitives":[{"range":360,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":true,"id":"P07","kind":"DASH_STRIKE","dashDistance":360,"dashTicks":5,"hitMode":"path","damage":{"type":"physical","base":34,"perRank":7,"attackDamageBps":2193,"abilityPowerBps":0}},{"range":400,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":140,"vaultTicks":5,"damage":{"type":"physical","base":34,"perRank":7,"attackDamageBps":2193,"abilityPowerBps":0}}],"cooldownTicksByRank":[128,123,118,113,108]},
    },
  },
  r1_abyss: {
    weaponId: "glacial_horse_cleaver",
    prototype: {"modelId":"deepseek/deepseek-v4-pro","displayName":"DeepSeek V4 Pro","contextLength":1048576,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["reasoning","moe"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["E","Q","W"],
    kit: {
      passive: {"effect":{"kind":"damage","damage":{"type":"true","base":19,"perRank":14,"attackDamageBps":3220,"abilityPowerBps":0}}},
      Q: {"primitives":[{"range":880,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"true","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0},"damageFalloffBps":1200,"heroesOnly":true}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"description":"凝神辨认甲隙，短时加快剑速，每次命中追加剑气。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":60,"attackSpeedBps":3200,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":7,"perRank":5,"attackDamageBps":1136,"abilityPowerBps":0}}],"cooldownTicksByRank":[274,252,230,208,186]},
      E: {"primitives":[{"range":400,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":true,"id":"P07","kind":"DASH_STRIKE","dashDistance":400,"dashTicks":5,"hitMode":"path","damage":{"type":"physical","base":47,"perRank":34,"attackDamageBps":8070,"abilityPowerBps":0}},{"range":470,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":650,"tetherTicks":30,"rootTicks":22}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"R","damage":{"type":"true","base":130,"perRank":94,"attackDamageBps":22080,"abilityPowerBps":0}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  ink_stiletto: {
    weaponId: "crescent_ink_stilettos",
    prototype: {"modelId":"moonshotai/kimi-k3.1-pro","displayName":"Kimi K3.1 Pro","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["reasoning","moe","long_context"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["E","W","Q"],
    kit: {
      Q: {"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":67,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":47,"perRank":34,"attackDamageBps":8070,"abilityPowerBps":0}},{"range":650,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P10","kind":"DEPLOY_TURRET_OR_WARD","deployable":{"kind":"ward","visionRadius":700,"revealsStealth":true},"hitPoints":90,"durationTicks":300}],"cooldownTicksByRank":[226,204,182,160,138]},
      E: {"primitives":[{"range":390,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":true,"id":"P07","kind":"DASH_STRIKE","dashDistance":390,"dashTicks":5,"hitMode":"next_attack","damage":{"type":"physical","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0}}],"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":1770,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"physical","base":57,"perRank":41,"attackDamageBps":9684,"abilityPowerBps":0},"minRange":580,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"E","damage":{"type":"physical","base":57,"perRank":41,"attackDamageBps":9684,"abilityPowerBps":0}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  phase_fox: {
    weaponId: "folding_fox_fangs",
    prototype: {"modelId":"openai/gpt-6.1-terra","displayName":"GPT-6.1 Terra","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["compact","reasoning"]},
    baseStats: {"moveSpeed":192},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"name":"狐火附刃","description":"将狐火引到双刃上，短时疾行，连续普攻灼伤对手。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":60,"attackSpeedBps":2900,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":10,"perRank":2,"attackDamageBps":617,"abilityPowerBps":0}}],"cooldownTicksByRank":[196,191,186,181,176]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":560,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":740,"tetherTicks":30,"rootTicks":22},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"Q","damage":{"type":"physical","base":164,"perRank":32,"attackDamageBps":10526,"abilityPowerBps":0}}]},
    },
  },
  night_comet: {
    weaponId: "obsidian_comet_knife",
    prototype: {"modelId":"x-ai/grok-4.20-multi-agent","displayName":"Grok 4.20 Multi-Agent","contextLength":2000000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["compact","reasoning"]},
    baseStats: {"moveSpeed":192},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"primitives":[{"range":320,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":320,"dashTicks":5,"hitMode":"path","damage":{"type":"physical","base":31,"perRank":6,"attackDamageBps":1984,"abilityPowerBps":0}},{"range":330,"radius":155,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":11,"knockupTicks":6,"damage":{"type":"physical","base":31,"perRank":6,"attackDamageBps":1984,"abilityPowerBps":0}}],"cooldownTicksByRank":[140,135,130,125,120]},
    },
  },
  cipher_moth: {
    weaponId: "cipher_needle_bracer",
    prototype: {"modelId":"moonshotai/kimi-k2.7-code","displayName":"Kimi K2.7 Code","contextLength":262144,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["coder"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":385,"durationTicks":80},{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":48,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":60,"perRank":21,"attackDamageBps":5614,"abilityPowerBps":0}}],"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"primitives":[{"range":390,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":true,"id":"P07","kind":"DASH_STRIKE","dashDistance":390,"dashTicks":5,"hitMode":"next_attack","damage":{"type":"physical","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"R","damage":{"type":"true","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}}]},
    },
  },
  scarlet_wisp: {
    weaponId: "wick_trimmer_shears",
    prototype: {"modelId":"minimax/minimax-m3.1-flash","displayName":"MiniMax M3.1 Flash","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["coder","moe"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":315,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":61,"perRank":21,"attackDamageBps":5714,"abilityPowerBps":0},"control":{"kind":"silence","durationTicks":16}}],"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"primitives":[{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":370,"durationTicks":80},{"range":465,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P10","kind":"DEPLOY_TURRET_OR_WARD","deployable":{"kind":"turret","attackRange":415,"attackPeriodTicks":24,"damage":{"type":"physical","base":15,"perRank":6,"attackDamageBps":1403,"abilityPowerBps":0}},"hitPoints":175,"durationTicks":140}],"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":0,"radius":310,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P05","kind":"RING_SWEETSPOT_SLASH","innerRadius":179,"innerDamageBps":4500,"healPerChampion":22,"damage":{"type":"physical","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"E","damage":{"type":"true","base":72,"perRank":25,"attackDamageBps":6737,"abilityPowerBps":0}}]},
    },
  },
  glass_viper: {
    weaponId: "glass_viper_fang",
    prototype: {"modelId":"xiaomi/mimo-v2.6-flash-mopd","displayName":"MiMo V2.6 Flash","contextLength":1048576,"architecture":{"inputModalities":["text","image","video","audio"],"outputModalities":["text"]},"traits":["compact","moe","reasoning"]},
    baseStats: {"moveSpeed":192},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"primitives":[{"range":455,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":635,"tetherTicks":30,"rootTicks":22},{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":43,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":68,"perRank":13,"attackDamageBps":4386,"abilityPowerBps":0}}],"cooldownTicksByRank":[148,143,138,133,128]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
    },
  },
  salt_jackal: {
    weaponId: "salt_flint_khopesh",
    prototype: {"modelId":"z-ai/glm-5.3-flashx","displayName":"GLM 5.3 FlashX","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["compact","multimodal"]},
    baseStats: {"moveSpeed":192},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"primitives":[{"range":290,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":31,"perRank":6,"attackDamageBps":1984,"abilityPowerBps":0},"control":{"kind":"silence","durationTicks":16}},{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":46,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":31,"perRank":6,"attackDamageBps":1984,"abilityPowerBps":0}}],"cooldownTicksByRank":[160,155,150,145,140]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":730,"radius":0,"width":55,"angleDeg":0,"projectileSpeed":80,"castDelayTicks":4,"blockedByMinions":true,"canPierceTerrain":false,"id":"P03","kind":"HOOK_DISPLACE","damage":{"type":"physical","base":82,"perRank":16,"attackDamageBps":5263,"abilityPowerBps":0},"pullDistance":460,"stunTicks":8},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"Q","damage":{"type":"physical","base":82,"perRank":16,"attackDamageBps":5263,"abilityPowerBps":0}}]},
    },
  },
  dusk_lynx: {
    weaponId: "sunset_talon_blades",
    baseStats: {"moveSpeed":187},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"name":"逐日","description":"双爪汲取余晖，加快追击步伐与出爪速度。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":70,"attackSpeedBps":2600,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":8,"perRank":3,"attackDamageBps":840,"abilityPowerBps":0}}],"cooldownTicksByRank":[250,240,230,220,210]},
      E: {"primitives":[{"range":480,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":230,"vaultTicks":5,"damage":{"type":"physical","base":28,"perRank":11,"attackDamageBps":2982,"abilityPowerBps":0}},{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":42,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":28,"perRank":11,"attackDamageBps":2982,"abilityPowerBps":0}}],"cooldownTicksByRank":[172,162,152,142,132]},
      R: {"primitives":[{"range":400,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":true,"id":"P07","kind":"DASH_STRIKE","dashDistance":400,"dashTicks":5,"hitMode":"path","damage":{"type":"physical","base":66,"perRank":27,"attackDamageBps":7158,"abilityPowerBps":0}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"R","damage":{"type":"physical","base":66,"perRank":27,"attackDamageBps":7158,"abilityPowerBps":0}}]},
    },
  },
  opus_arbiter: {
    weaponId: "gilded_codex_prism_staff",
    prototype: {"modelId":"anthropic/claude-opus-5.5","displayName":"Claude Opus 5.5","contextLength":1000000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["flagship","reasoning","long_context","multimodal"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["Q","W","E"],
    kit: {
      passive: {"effect":{"kind":"primitive","primitive":{"range":0,"radius":155,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":14,"knockupTicks":6,"damage":{"type":"magic","base":19,"perRank":14,"attackDamageBps":0,"abilityPowerBps":3220}}}},
      Q: {"primitives":[{"range":870,"radius":245,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":18,"knockupTicks":6,"damage":{"type":"magic","base":48,"perRank":35,"attackDamageBps":0,"abilityPowerBps":8214}}],"cooldownTicksByRank":[178,156,134,112,90]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":22628,"radius":0,"width":245,"angleDeg":0,"projectileSpeed":440,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"beam","damage":{"type":"magic","base":130,"perRank":94,"attackDamageBps":0,"abilityPowerBps":22080}}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  codex_forger: {
    weaponId: "matrix_wrench_shoulder_turret",
    prototype: {"modelId":"openai/gpt-5.3-codex","displayName":"GPT-5.3 Codex","contextLength":400000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["coder","long_context","multimodal"]},
    baseStats: {"moveSpeed":182},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":780,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P10","kind":"DEPLOY_TURRET_OR_WARD","deployable":{"kind":"turret","attackRange":650,"attackPeriodTicks":24,"damage":{"type":"magic","base":17,"perRank":6,"attackDamageBps":0,"abilityPowerBps":1523}},"hitPoints":175,"durationTicks":140},{"range":780,"radius":285,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":16,"knockupTicks":6,"damage":{"type":"magic","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":6095}}]},
    },
  },
  astral_oracle: {
    weaponId: "ecliptic_orrery_staff",
    prototype: {"modelId":"google/gemini-4-hydrogen","displayName":"Gemini 4 Hydrogen","contextLength":1048576,"architecture":{"inputModalities":["audio","file","image","text","video"],"outputModalities":["text"]},"traits":["flagship","reasoning","long_context","multimodal"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"description":"星盘投下缓行光带，星辉反复灼伤经过的敌人。","primitives":[{"range":905,"radius":230,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":70,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":7,"perRank":5,"attackDamageBps":0,"abilityPowerBps":1114}}],"cooldownTicksByRank":[236,214,192,170,148]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":605,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":785,"tetherTicks":30,"rootTicks":22},{"range":555,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":47,"perRank":34,"attackDamageBps":0,"abilityPowerBps":8070},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":8200,"radius":375,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"ally_arrival","shield":506,"knockupTicks":12}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  salt_geomancer: {
    weaponId: "halite_masonry_chisel",
    prototype: {"modelId":"mistralai/devstral-2512","displayName":"Mistral Devstral 2","contextLength":262144,"architecture":{"inputModalities":["text","file"],"outputModalities":["text"]},"traits":["coder","long_context"]},
    baseStats: {"moveSpeed":182},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
      R: {"primitives":[{"range":775,"radius":270,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":17,"knockupTicks":6,"damage":{"type":"magic","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":6095}},{"range":980,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"true","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":6095},"damageFalloffBps":1200,"heroesOnly":false}]},
    },
  },
  mirror_judge: {
    weaponId: "silver_verdict_mirror",
    prototype: {"modelId":"thinkingmachines/inkling","displayName":"Thinking Machines Inkling","contextLength":1048576,"architecture":{"inputModalities":["text","image","audio"],"outputModalities":["text"]},"traits":["reasoning"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["Q","E","W"],
    kit: {
      passive: {"effect":{"kind":"damage","damage":{"type":"magic","base":19,"perRank":14,"attackDamageBps":0,"abilityPowerBps":3220}}},
      Q: {"primitives":[{"range":1700,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200},"minRange":580,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":570,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":240,"vaultTicks":5,"damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200}}],"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":820,"radius":300,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":20,"knockupTicks":6,"damage":{"type":"magic","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":8762}},{"range":370,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P15","kind":"EXECUTE_RESET","healthThresholdBps":3000,"missingHealthDamageBps":1600,"assistWindowTicks":40,"resetSlot":"R","damage":{"type":"true","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":8762}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  jade_abacus: {
    weaponId: "jade_orbit_abacus",
    prototype: {"modelId":"z-ai/glm-5.2","displayName":"GLM 5.2","contextLength":1048576,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["reasoning"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"description":"玉珠布成棋阵，持续震伤阵中敌人并禁止位移。","primitives":[{"range":825,"radius":195,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":60,"pulseIntervalTicks":10,"slowBps":2000,"grounding":true,"damage":{"type":"magic","base":7,"perRank":5,"attackDamageBps":0,"abilityPowerBps":1180}}],"cooldownTicksByRank":[226,204,182,160,138]},
      W: {"primitives":[{"range":860,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":410,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":48,"perRank":35,"attackDamageBps":0,"abilityPowerBps":8214},"control":{"kind":"silence","durationTicks":16}}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":680,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":860,"tetherTicks":30,"rootTicks":22},{"range":2020,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"magic","base":114,"perRank":82,"attackDamageBps":0,"abilityPowerBps":19368},"minRange":580,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  ember_astrolabe: {
    weaponId: "brass_ember_astrolabe",
    prototype: {"modelId":"openai/gpt-6.2-sol-pro","displayName":"GPT-6.2 Sol Pro","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["reasoning","multimodal"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["Q","E","W"],
    kit: {
      passive: {"effect":{"kind":"primitive","primitive":{"range":0,"radius":165,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":12,"knockupTicks":6,"damage":{"type":"magic","base":19,"perRank":14,"attackDamageBps":0,"abilityPowerBps":3220}}}},
      Q: {"primitives":[{"range":920,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"primitives":[{"range":555,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":215,"vaultTicks":5,"damage":{"type":"magic","base":47,"perRank":34,"attackDamageBps":0,"abilityPowerBps":8070}},{"range":0,"radius":0,"width":355,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[206,184,162,140,118]},
      R: {"primitives":[{"range":860,"radius":300,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":18,"knockupTicks":6,"damage":{"type":"magic","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":8762}},{"range":22628,"radius":0,"width":215,"angleDeg":0,"projectileSpeed":440,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"beam","damage":{"type":"magic","base":51,"perRank":37,"attackDamageBps":0,"abilityPowerBps":8762}}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  pearl_diviner: {
    weaponId: "pearl_tide_divining_rod",
    prototype: {"modelId":"tencent/hy4-flash","displayName":"Tencent Hy4 Flash","contextLength":1048576,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["reasoning"]},
    baseStats: {"moveSpeed":177},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":845,"radius":0,"width":60,"angleDeg":0,"projectileSpeed":90,"castDelayTicks":3,"blockedByMinions":true,"canPierceTerrain":false,"id":"P01","kind":"LINEAR_BLOCKABLE_SHOT","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200}}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"description":"在卦位布下回流，水浪持续伤敌并减速。","primitives":[{"range":795,"radius":225,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":80,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":6,"perRank":4,"attackDamageBps":0,"abilityPowerBps":975}}],"cooldownTicksByRank":[294,272,250,228,206]},
      E: {"primitives":[{"range":780,"radius":0,"width":55,"angleDeg":0,"projectileSpeed":80,"castDelayTicks":4,"blockedByMinions":true,"canPierceTerrain":false,"id":"P03","kind":"HOOK_DISPLACE","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200},"pullDistance":385,"stunTicks":8}],"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":2340,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"magic","base":130,"perRank":94,"attackDamageBps":0,"abilityPowerBps":22080},"minRange":700,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  rune_cartographer: {
    weaponId: "folding_rune_compass",
    prototype: {"modelId":"stepfun/step-5-preview","displayName":"Step 5 Preview","contextLength":1000000,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["reasoning","moe","multimodal"]},
    baseStats: {"moveSpeed":182},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"description":"以墨线勾出一片泥沼，敌人踏入后持续受伤并被缚地。","primitives":[{"range":785,"radius":200,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":70,"pulseIntervalTicks":10,"slowBps":2000,"grounding":true,"damage":{"type":"magic","base":7,"perRank":3,"attackDamageBps":0,"abilityPowerBps":703}}],"cooldownTicksByRank":[190,180,170,160,150]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[148,138,128,118,108]},
    },
  },
  lantern_scholar: {
    weaponId: "painted_lantern_brush",
    prototype: {"modelId":"baidu/ernie-light-dt-1.0-intl","displayName":"ERNIE Light DT 1.0","contextLength":1024000,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["moe","multimodal"]},
    baseStats: {"moveSpeed":180},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"primitives":[{"range":790,"radius":0,"width":60,"angleDeg":0,"projectileSpeed":90,"castDelayTicks":3,"blockedByMinions":true,"canPierceTerrain":false,"id":"P01","kind":"LINEAR_BLOCKABLE_SHOT","damage":{"type":"magic","base":28,"perRank":11,"attackDamageBps":0,"abilityPowerBps":2982}},{"range":900,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":28,"perRank":11,"attackDamageBps":0,"abilityPowerBps":2982},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[144,134,124,114,104]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"description":"纸灯在地面映出光阵，光晕反复灼伤并减速敌人。","targeting":"point","primitives":[{"range":690,"radius":220,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":80,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":7,"perRank":3,"attackDamageBps":0,"abilityPowerBps":720}}],"cooldownTicksByRank":[240,230,220,210,200]},
    },
  },
  prism_herald: {
    weaponId: "spectral_hourglass_wand",
    prototype: {"modelId":"inclusionai/ling-3.2-flash","displayName":"Ling 3.2 Flash","contextLength":1048576,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["compact","reasoning"]},
    baseStats: {"moveSpeed":185},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":735,"radius":165,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":10,"knockupTicks":6,"damage":{"type":"magic","base":70,"perRank":13,"attackDamageBps":0,"abilityPowerBps":4464}}],"cooldownTicksByRank":[100,95,90,85,80]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":540,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P12","kind":"TETHER_LOCK","breakRadius":720,"tetherTicks":30,"rootTicks":22},{"range":720,"radius":230,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":12,"knockupTicks":6,"damage":{"type":"magic","base":149,"perRank":29,"attackDamageBps":0,"abilityPowerBps":9524}}]},
    },
  },
  chalk_alchemist: {
    weaponId: "chalk_hopper_cannon",
    prototype: {"modelId":"bytedance/ui-tars-1.5-7b","displayName":"ByteDance UI-TARS 1.5","contextLength":128000,"architecture":{"inputModalities":["image","text"],"outputModalities":["text"]},"traits":["coder"]},
    baseStats: {"moveSpeed":182},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":415,"durationTicks":80},{"range":365,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":54,"perRank":19,"attackDamageBps":0,"abilityPowerBps":5079},"control":{"kind":"silence","durationTicks":16}}],"cooldownTicksByRank":[172,162,152,142,132]},
      R: {"primitives":[{"range":965,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"true","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":6095},"damageFalloffBps":1200,"heroesOnly":false},{"range":760,"radius":255,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":16,"knockupTicks":6,"damage":{"type":"magic","base":65,"perRank":23,"attackDamageBps":0,"abilityPowerBps":6095}}]},
    },
  },
  astra_ranger: {
    weaponId: "starlight_twin_pulse_rifle",
    prototype: {"modelId":"openai/gpt-6.2-astra-pro","displayName":"GPT-6.2 Astra Pro","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["long_context","multimodal"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  o4_prism: {
    weaponId: "folding_magnetic_railbow",
    prototype: {"modelId":"openai/gpt-6.2-sol","displayName":"GPT-6.2 Sol","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["reasoning","multimodal"]},
    baseStats: {"moveSpeed":181},
    skillOrder: ["Q","E","W"],
    kit: {
      passive: {"effect":{"kind":"damage","damage":{"type":"physical","base":19,"perRank":14,"attackDamageBps":3220,"abilityPowerBps":0}}},
      Q: {"primitives":[{"range":2050,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"physical","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0},"minRange":650,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"name":"偏振加速","description":"将极光聚到磁轨上，连续射击加快，每箭追加极光伤害。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":90,"attackSpeedBps":2800,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":7,"perRank":5,"attackDamageBps":1136,"abilityPowerBps":0}}],"cooldownTicksByRank":[304,282,260,238,216]},
      E: {"primitives":[{"range":650,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":275,"vaultTicks":5,"damage":{"type":"physical","base":54,"perRank":39,"attackDamageBps":9200,"abilityPowerBps":0}}],"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":22628,"radius":0,"width":220,"angleDeg":0,"projectileSpeed":440,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"beam","damage":{"type":"physical","base":130,"perRank":94,"attackDamageBps":22080,"abilityPowerBps":0}}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  flash_bolt: {
    prototype: {"modelId":"google/gemini-4-carbon","displayName":"Gemini 4 Carbon","contextLength":1048576,"architecture":{"inputModalities":["audio","file","image","text","video"],"outputModalities":["text"]},"traits":["compact","long_context","multimodal"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"primitives":[{"range":625,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":230,"vaultTicks":5,"damage":{"type":"physical","base":34,"perRank":7,"attackDamageBps":2193,"abilityPowerBps":0}},{"range":360,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":34,"perRank":7,"attackDamageBps":2193,"abilityPowerBps":0},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}}],"cooldownTicksByRank":[148,143,138,133,128]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":1200,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"physical","base":82,"perRank":16,"attackDamageBps":5263,"abilityPowerBps":0},"damageFalloffBps":1200,"heroesOnly":false},{"range":625,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":280,"vaultTicks":5,"damage":{"type":"physical","base":82,"perRank":16,"attackDamageBps":5263,"abilityPowerBps":0}}]},
    },
  },
  crane_archer: {
    weaponId: "crane_wing_scout_bow",
    prototype: {"modelId":"meta-llama/llama-4-scout","displayName":"Llama 4 Scout","contextLength":1310720,"architecture":{"inputModalities":["text","image"],"outputModalities":["text"]},"traits":["moe","multimodal","long_context"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"primitives":[{"range":1740,"radius":0,"width":65,"angleDeg":0,"projectileSpeed":155,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P11","kind":"CHANNEL_SNIPE","damage":{"type":"physical","base":66,"perRank":27,"attackDamageBps":7158,"abilityPowerBps":0},"minRange":580,"minChargeTicks":10,"maxChargeTicks":30,"selfSlowBps":4500},{"range":22628,"radius":0,"width":155,"angleDeg":0,"projectileSpeed":440,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"beam","damage":{"type":"physical","base":66,"perRank":27,"attackDamageBps":7158,"abilityPowerBps":0}}}]},
    },
  },
  rivet_sniper: {
    weaponId: "rivet_driver_arbalest",
    prototype: {"modelId":"qwen/qwen3.8-omni-flash","displayName":"Qwen3.8 Omni Flash","contextLength":1000000,"architecture":{"inputModalities":["text","image","audio","video"],"outputModalities":["text"]},"traits":["coder"]},
    baseStats: {"moveSpeed":186},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"primitives":[{"range":650,"radius":0,"width":100,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P13","kind":"TERRAIN_PILLAR_WALL","length":355,"durationTicks":80},{"range":625,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":210,"vaultTicks":5,"damage":{"type":"physical","base":60,"perRank":21,"attackDamageBps":5614,"abilityPowerBps":0}}],"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  cinder_slinger: {
    weaponId: "cinder_pocket_slingshot",
    prototype: {"modelId":"openai/gpt-6.2-astra","displayName":"GPT-6.2 Astra","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["compact","long_context","multimodal"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":490,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"physical","base":74,"perRank":14,"attackDamageBps":4762,"abilityPowerBps":0},"control":{"kind":"slow","durationTicks":28,"slowBps":3500}},{"range":680,"radius":225,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":11,"knockupTicks":6,"damage":{"type":"physical","base":74,"perRank":14,"attackDamageBps":4762,"abilityPowerBps":0}}]},
    },
  },
  echo_harrier: {
    weaponId: "echo_reed_blowgun",
    prototype: {"modelId":"google/gemini-4-neon","displayName":"Gemini 4 Neon","contextLength":1048576,"architecture":{"inputModalities":["audio","file","image","text","video"],"outputModalities":["text"]},"traits":["compact","long_context","multimodal"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P14","kind":"STEALTH_AMBUSH","durationTicks":48,"moveSpeedBonusBps":2200,"openingDamage":{"type":"physical","base":68,"perRank":13,"attackDamageBps":4386,"abilityPowerBps":0}},{"range":650,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P10","kind":"DEPLOY_TURRET_OR_WARD","deployable":{"kind":"ward","visionRadius":775,"revealsStealth":true},"hitPoints":90,"durationTicks":300}],"cooldownTicksByRank":[148,143,138,133,128]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
    },
  },
  comet_ballista: {
    weaponId: "comet_wheel_ballista",
    prototype: {"modelId":"x-ai/grok-4.6","displayName":"Grok 4.6","contextLength":500000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["compact","reasoning","long_context","multimodal"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"name":"飞轮连弩","description":"松开轮闸驱动弩机，强化连射并借后坐力翻撤。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":60,"attackSpeedBps":3500,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":4,"perRank":1,"attackDamageBps":280,"abilityPowerBps":0}},{"range":625,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P08","kind":"KITE_VAULT_BACK","vaultDistance":170,"vaultTicks":5,"damage":{"type":"physical","base":26,"perRank":5,"attackDamageBps":1678,"abilityPowerBps":0}}],"cooldownTicksByRank":[208,203,198,193,188]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
    },
  },
  silk_crossbow: {
    weaponId: "silk_spool_crossbow",
    prototype: {"modelId":"xiaomi/mimo-v2.6-pro-ultraspeed","displayName":"MiMo V2.6 Pro UltraSpeed","contextLength":1048576,"architecture":{"inputModalities":["text","image","video","audio"],"outputModalities":["text"]},"traits":["multimodal"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[192,182,172,162,152]},
      E: {"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"name":"百梭织锦","description":"锦梭缠臂，移步如飞，一段时间内快速射出汲血锦箭。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":110,"attackSpeedBps":4200,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":19,"perRank":8,"attackDamageBps":2015,"abilityPowerBps":0}}]},
    },
  },
  aurora_gunner: {
    weaponId: "sunrise_signal_carbine",
    prototype: {"modelId":"nvidia/nemotron-3.5-lightning","displayName":"Nemotron 3.5 Lightning","contextLength":1048576,"architecture":{"inputModalities":["text"],"outputModalities":["text"]},"traits":["compact","reasoning"]},
    baseStats: {"moveSpeed":189},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"name":"曙色齐射","description":"号声提振步伐，连续射击附带晨光。","targeting":"self","primitives":[{"range":0,"radius":0,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P18","kind":"SELF_EMPOWER_STEROID","durationTicks":70,"attackSpeedBps":2600,"moveSpeedBps":1000,"lifestealBps":800,"tenacityBps":0,"onHitDamage":{"type":"physical","base":10,"perRank":2,"attackDamageBps":617,"abilityPowerBps":0}}],"cooldownTicksByRank":[206,201,196,191,186]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
    },
  },
  kimi_moon: {
    weaponId: "silver_crescent_bell_staff",
    prototype: {"modelId":"moonshotai/kimi-k3","displayName":"Kimi K3","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["long_context","moe"]},
    baseStats: {"moveSpeed":184},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"description":"以弯月为附近受伤盟友施盾。","targeting":"self","primitives":[{"range":0,"radius":590,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P17","kind":"ALLY_HEAL_SHIELD","mode":"shield","base":64,"perRank":18,"abilityPowerBps":2600,"durationTicks":50}],"cooldownTicksByRank":[148,138,128,118,108]},
    },
  },
  grok_hook: {
    weaponId: "electromagnetic_claw_hook",
    prototype: {"modelId":"x-ai/grok-4.7","displayName":"Grok 4.7","contextLength":500000,"architecture":{"inputModalities":["text","image","file"],"outputModalities":["text"]},"traits":["reasoning","multimodal"]},
    baseStats: {"moveSpeed":187,"attackRange":190},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"cooldownTicksByRank":[116,111,106,101,96]},
      R: {"primitives":[{"range":430,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":74,"perRank":14,"attackDamageBps":0,"abilityPowerBps":4762},"control":{"kind":"silence","durationTicks":16}},{"range":500,"radius":250,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":12,"knockupTicks":6,"damage":{"type":"magic","base":74,"perRank":14,"attackDamageBps":0,"abilityPowerBps":4762}}]},
    },
  },
  relay_cantor: {
    weaponId: "beacon_pitchfork_lyre",
    baseStats: {"moveSpeed":182},
    skillOrder: ["Q","W","E"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"description":"奏响和弦治疗附近受伤盟友。","targeting":"self","primitives":[{"range":0,"radius":550,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P17","kind":"ALLY_HEAL_SHIELD","mode":"heal","base":48,"perRank":18,"abilityPowerBps":2600,"durationTicks":0}],"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"cooldownTicksByRank":[172,162,152,142,132]},
    },
  },
  veil_heron: {
    weaponId: "heron_reed_censer",
    baseStats: {"moveSpeed":187},
    skillOrder: ["W","E","Q"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"description":"渡口的雾气治疗附近受伤友军。","targeting":"self","primitives":[{"range":0,"radius":560,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P17","kind":"ALLY_HEAL_SHIELD","mode":"heal","base":48,"perRank":18,"abilityPowerBps":2600,"durationTicks":0}],"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"primitives":[{"range":335,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":70,"perRank":13,"attackDamageBps":0,"abilityPowerBps":4464},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[128,123,118,113,108]},
      R: {"description":"雾鸟反复掠击水泽中的敌人，以雾幕拦截迎面弹道。","primitives":[{"range":705,"radius":250,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":100,"pulseIntervalTicks":10,"slowBps":2000,"grounding":true,"damage":{"type":"magic","base":13,"perRank":3,"attackDamageBps":0,"abilityPowerBps":833}},{"range":0,"radius":0,"width":445,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}]},
    },
  },
  ocean_archivist: {
    weaponId: "nautilus_scroll_case",
    prototype: {"modelId":"minimax/minimax-m3","displayName":"MiniMax M3","contextLength":1048576,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["moe","multimodal","long_context"]},
    baseStats: {"moveSpeed":179},
    skillOrder: ["W","Q","E"],
    kit: {
      Q: {"primitives":[{"range":860,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":54,"perRank":39,"attackDamageBps":0,"abilityPowerBps":9200},"damageFalloffBps":1200,"heroesOnly":false}],"cooldownTicksByRank":[166,144,122,100,78]},
      W: {"description":"以藏卷为附近受伤盟友施盾。","targeting":"self","primitives":[{"range":0,"radius":600,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P17","kind":"ALLY_HEAL_SHIELD","mode":"shield","base":64,"perRank":18,"abilityPowerBps":2600,"durationTicks":50}],"cooldownTicksByRank":[214,192,170,148,126]},
      E: {"cooldownTicksByRank":[194,172,150,128,106]},
      R: {"primitives":[{"range":8100,"radius":390,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"ally_arrival","shield":506,"knockupTicks":12}}],"cooldownTicksByRank":[1920,1440,960]},
    },
  },
  stair_lamplighter: {
    weaponId: "cloudstep_lantern_pole",
    prototype: {"modelId":"stepfun/step-3.7-flash","displayName":"Step 3.7 Flash","contextLength":256000,"architecture":{"inputModalities":["text","image","video"],"outputModalities":["text"]},"traits":["moe"]},
    baseStats: {"moveSpeed":184,"attackRange":205},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[120,110,100,90,80]},
      W: {"cooldownTicksByRank":[168,158,148,138,128]},
      E: {"name":"云灯阵","description":"布下云灯，翻涌的云气反复伤敌，减慢追兵。","primitives":[{"range":625,"radius":210,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":70,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":8,"perRank":3,"attackDamageBps":0,"abilityPowerBps":775}}],"cooldownTicksByRank":[218,208,198,188,178]},
      R: {"primitives":[{"range":5550,"radius":305,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":18,"blockedByMinions":false,"canPierceTerrain":true,"id":"P16","kind":"GLOBAL_OR_SEMI_GLOBAL_ULT","effect":{"kind":"ally_arrival","shield":347,"knockupTicks":12}},{"range":0,"radius":0,"width":460,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}]},
    },
  },
  opal_chorister: {
    weaponId: "opal_window_harp",
    baseStats: {"moveSpeed":182},
    skillOrder: ["E","Q","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"primitives":[{"range":380,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":50,"perRank":21,"attackDamageBps":0,"abilityPowerBps":5397},"control":{"kind":"silence","durationTicks":16}},{"range":0,"radius":0,"width":420,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[204,194,184,174,164]},
      E: {"description":"拨动踏板治疗附近受伤盟友。","targeting":"self","primitives":[{"range":0,"radius":550,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P17","kind":"ALLY_HEAL_SHIELD","mode":"heal","base":48,"perRank":18,"abilityPowerBps":2600,"durationTicks":0}],"cooldownTicksByRank":[160,150,140,130,120]},
    },
  },
  delta_ferryman: {
    weaponId: "forked_river_oar",
    prototype: {"modelId":"meta/muse-wonder","displayName":"Meta Muse Wonder","contextLength":1048576,"architecture":{"inputModalities":["text","image","video","file","audio"],"outputModalities":["text"]},"traits":["moe"]},
    baseStats: {"moveSpeed":182,"attackRange":200},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"primitives":[{"range":270,"radius":0,"width":75,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P07","kind":"DASH_STRIKE","dashDistance":270,"dashTicks":5,"hitMode":"next_attack","damage":{"type":"magic","base":55,"perRank":23,"attackDamageBps":0,"abilityPowerBps":5965}},{"range":0,"radius":0,"width":400,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50}],"cooldownTicksByRank":[172,162,152,142,132]},
    },
  },
  reef_whisper: {
    weaponId: "coral_sounding_fork",
    baseStats: {"moveSpeed":184},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"primitives":[{"range":740,"radius":190,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P04","kind":"DELAYED_CIRCLE_BLAST","detonationTicks":14,"knockupTicks":6,"damage":{"type":"magic","base":61,"perRank":21,"attackDamageBps":0,"abilityPowerBps":5714}}],"cooldownTicksByRank":[132,122,112,102,92]},
      W: {"cooldownTicksByRank":[180,170,160,150,140]},
      E: {"primitives":[{"range":360,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":61,"perRank":21,"attackDamageBps":0,"abilityPowerBps":5714},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[160,150,140,130,120]},
      R: {"description":"以持续震荡的声场减缓敌人的步伐，再向前发出穿透敌阵的回声。","targeting":"point","primitives":[{"range":740,"radius":235,"width":0,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P19","kind":"ZONE_CONTROL_FIELD","durationTicks":90,"pulseIntervalTicks":10,"slowBps":3000,"grounding":false,"damage":{"type":"magic","base":7,"perRank":2,"attackDamageBps":0,"abilityPowerBps":646}},{"range":1110,"radius":0,"width":70,"angleDeg":0,"projectileSpeed":105,"castDelayTicks":4,"blockedByMinions":false,"canPierceTerrain":false,"id":"P02","kind":"LINEAR_PIERCING_SHOT","damage":{"type":"magic","base":62,"perRank":22,"attackDamageBps":0,"abilityPowerBps":5818},"damageFalloffBps":1200,"heroesOnly":false}]},
    },
  },
  pocket_sentinel: {
    weaponId: "pocket_lantern_buckler",
    prototype: {"modelId":"openai/gpt-6-luna","displayName":"GPT-6 Luna","contextLength":1050000,"architecture":{"inputModalities":["file","image","text"],"outputModalities":["text"]},"traits":["compact","long_context","multimodal"]},
    baseStats: {"moveSpeed":187,"attackRange":180},
    skillOrder: ["Q","E","W"],
    kit: {
      Q: {"cooldownTicksByRank":[88,83,78,73,68]},
      W: {"cooldownTicksByRank":[136,131,126,121,116]},
      E: {"primitives":[{"range":0,"radius":0,"width":390,"angleDeg":0,"projectileSpeed":0,"castDelayTicks":0,"blockedByMinions":false,"canPierceTerrain":false,"id":"P09","kind":"PROJECTILE_SHIELD_WALL","durationTicks":50},{"range":305,"radius":0,"width":0,"angleDeg":85,"projectileSpeed":0,"castDelayTicks":3,"blockedByMinions":false,"canPierceTerrain":false,"id":"P06","kind":"CONE_SWEEP_CC","damage":{"type":"magic","base":62,"perRank":12,"attackDamageBps":0,"abilityPowerBps":3968},"control":{"kind":"knockback","durationTicks":6,"distance":165}}],"cooldownTicksByRank":[140,135,130,125,120]},
    },
  },
};
export const offlineHeroes: readonly ChampionSpec[] = ChampionCatalogSchema.parse(CATALOG.map(h => {
  const update = catalogUpdates[h.slug]!;
  return { ...h, ...update, baseStats: { ...h.baseStats, ...update.baseStats },
    kit: Object.fromEntries((['passive', ...SKILL_SLOTS] as const).map(slot => [slot, { ...h.kit[slot], ...update.kit[slot] }])) };
}));

// Compact draft and kill-ledger extract from data/showcase, Worlds S1.
// Picks and replay scores are in B1…B5, R1…R5 order. Scrims have no kill ledger.
const showcaseGames: [string, Side, string[], string[], Kda[]?][] = [
  ["worlds-s1-grand-finals-game-1","red",["maverick_titan","bronze_ram","prism_herald","salt_geomancer","grok_hook","ash_marshal","reed_lancer","rune_cartographer","silk_crossbow","delta_ferryman"],["mirror_judge","reef_whisper","crane_archer","aurora_gunner","ember_astrolabe","pearl_diviner","tide_duelist","kimi_moon","sonnet_weaver","flash_bolt"],[[0,0,0],[0,0,0],[0,0,0],[1,1,0],[0,1,0],[0,0,2],[2,1,0],[0,5,0],[0,0,0],[0,3,2]]],
  ["worlds-s1-grand-finals-game-2","blue",["bell_abbot","snow_courier","opus_arbiter","astra_ranger","ochre_mason","citadel_prime","iron_surveyor","chalk_alchemist","rivet_sniper","codex_forger"],["crane_archer","aurora_gunner","mirror_judge","tide_duelist","ember_astrolabe","comet_ballista","reef_whisper","kimi_moon","pearl_diviner","ash_marshal"],[[0,3,0],[1,0,0],[0,4,0],[0,5,0],[1,1,1],[2,0,4],[1,1,5],[0,3,2],[5,3,3],[3,1,4]]],
  ["worlds-s1-grand-finals-game-3","blue",["vessel_guard","tide_duelist","lantern_scholar","cinder_slinger","stair_lamplighter","frost_bulwark","coil_breaker","astral_oracle","comet_ballista","relay_cantor"],["crane_archer","aurora_gunner","mirror_judge","reef_whisper","ember_astrolabe","pearl_diviner","o4_prism","grok_hook","rivet_sniper","kimi_moon"],[[2,1,0],[0,2,1],[0,0,1],[0,2,1],[0,1,2],[0,0,0],[2,2,0],[0,4,0],[0,2,0],[0,1,0]]],
  ["worlds-s1-grand-finals-game-4","blue",["levee_keeper","qwen_bastion","echo_harrier","o4_prism","pearl_diviner","cairn_porter","gale_fencer","jade_abacus","flash_bolt","kimi_moon"],["crane_archer","aurora_gunner","mirror_judge","rivet_sniper","ember_astrolabe","reef_whisper","grok_hook","ash_marshal","tide_duelist","reed_lancer"],[[1,0,0],[0,0,0],[0,1,0],[2,2,0],[1,0,0],[1,1,1],[1,5,0],[0,3,0],[1,3,1],[0,0,2]]],
  ["worlds-s1-codex-scrim-g0-m1","red",["qwen_bastion","cipher_moth","codex_forger","lantern_scholar","opus_arbiter","vessel_guard","ink_stiletto","phase_fox","basalt_smith","pocket_sentinel"],["levee_keeper","scarlet_wisp","crane_archer","snow_courier","reed_lancer","chalk_alchemist","kimi_moon","opal_chorister","prism_herald","o4_prism"]],
  ["worlds-s1-codex-scrim-g0-m2","blue",["citadel_prime","salt_jackal","astral_oracle","prism_herald","salt_geomancer","reed_lancer","cipher_moth","phase_fox","sonnet_weaver","ochre_mason"],["iron_surveyor","glass_viper","rivet_sniper","coil_breaker","ash_marshal","astra_ranger","relay_cantor","reef_whisper","o4_prism","crane_archer"]],
  ["worlds-s1-codex-scrim-g0-m3","blue",["levee_keeper","dusk_lynx","chalk_alchemist","mirror_judge","salt_geomancer","ash_marshal","haiku_wind","night_comet","scarlet_wisp","basalt_smith"],["bell_abbot","salt_jackal","cinder_slinger","bronze_ram","granite_axeman","o4_prism","veil_heron","pocket_sentinel","flash_bolt","rivet_sniper"]],
  ["worlds-s1-codex-scrim-g0-m4","blue",["ember_astrolabe","bell_abbot","jade_abacus","astra_ranger","opus_arbiter","granite_axeman","cipher_moth","ink_stiletto","salt_jackal","tide_duelist"],["frost_bulwark","dusk_lynx","echo_harrier","gale_fencer","snow_courier","flash_bolt","ocean_archivist","sonnet_weaver","rivet_sniper","comet_ballista"]],
  ["worlds-s1-codex-scrim-g1-m1","red",["ink_stiletto","phase_fox","opus_arbiter","astra_ranger","prism_herald","chalk_alchemist","salt_jackal","lantern_scholar","mirror_judge","salt_geomancer"],["cipher_moth","basalt_smith","levee_keeper","vessel_guard","dusk_lynx","pocket_sentinel","citadel_prime","tide_duelist","bell_abbot","sonnet_weaver"]],
  ["worlds-s1-codex-scrim-g1-m2","red",["reed_lancer","dusk_lynx","ink_stiletto","chalk_alchemist","mirror_judge","bell_abbot","basalt_smith","opus_arbiter","astra_ranger","prism_herald"],["salt_jackal","salt_geomancer","citadel_prime","levee_keeper","astral_oracle","cipher_moth","sonnet_weaver","vessel_guard","tide_duelist","pocket_sentinel"]],
  ["worlds-s1-codex-scrim-g1-m3","red",["bell_abbot","phase_fox","astral_oracle","opus_arbiter","prism_herald","cipher_moth","salt_jackal","chalk_alchemist","lantern_scholar","mirror_judge"],["dusk_lynx","basalt_smith","levee_keeper","citadel_prime","salt_geomancer","pocket_sentinel","vessel_guard","granite_axeman","ink_stiletto","sonnet_weaver"]],
  ["worlds-s1-codex-scrim-g1-m4","blue",["reed_lancer","dusk_lynx","ink_stiletto","chalk_alchemist","mirror_judge","basalt_smith","salt_jackal","ember_astrolabe","astra_ranger","prism_herald"],["opus_arbiter","salt_geomancer","bell_abbot","levee_keeper","jade_abacus","cipher_moth","sonnet_weaver","citadel_prime","tide_duelist","pocket_sentinel"]],
  ["worlds-s1-codex-scrim-g2-m1","red",["reed_lancer","cipher_moth","lantern_scholar","salt_geomancer","cairn_porter","basalt_smith","phase_fox","scarlet_wisp","o4_prism","bell_abbot"],["prism_herald","mirror_judge","opus_arbiter","chalk_alchemist","astra_ranger","salt_jackal","ink_stiletto","astral_oracle","dusk_lynx","ember_astrolabe"]],
  ["worlds-s1-codex-scrim-g2-m2","blue",["bell_abbot","basalt_smith","phase_fox","echo_harrier","ochre_mason","dusk_lynx","ink_stiletto","lantern_scholar","o4_prism","salt_geomancer"],["mirror_judge","prism_herald","chalk_alchemist","opus_arbiter","salt_jackal","astra_ranger","astral_oracle","reed_lancer","ember_astrolabe","cipher_moth"]],
  ["worlds-s1-codex-scrim-g2-m3","blue",["reed_lancer","cipher_moth","haiku_wind","comet_ballista","lantern_scholar","basalt_smith","phase_fox","salt_geomancer","flash_bolt","bell_abbot"],["prism_herald","chalk_alchemist","opus_arbiter","mirror_judge","astra_ranger","salt_jackal","ink_stiletto","astral_oracle","dusk_lynx","ember_astrolabe"]],
  ["worlds-s1-codex-scrim-g2-m4","red",["basalt_smith","phase_fox","r1_abyss","silk_crossbow","bell_abbot","reed_lancer","dusk_lynx","salt_jackal","crane_archer","salt_geomancer"],["mirror_judge","prism_herald","chalk_alchemist","opus_arbiter","ink_stiletto","astra_ranger","astral_oracle","lantern_scholar","ember_astrolabe","cipher_moth"]],
  ["worlds-s1-codex-scrim-g3-m1","blue",["echo_harrier","scarlet_wisp","flash_bolt","o4_prism","silk_crossbow","cipher_moth","dusk_lynx","haiku_wind","comet_ballista","cairn_porter"],["reed_lancer","basalt_smith","salt_geomancer","phase_fox","lantern_scholar","bell_abbot","ochre_mason","salt_jackal","r1_abyss","crane_archer"]],
  ["worlds-s1-codex-scrim-g3-m2","red",["cairn_porter","cipher_moth","dusk_lynx","comet_ballista","crane_archer","ochre_mason","scarlet_wisp","echo_harrier","flash_bolt","silk_crossbow"],["basalt_smith","reed_lancer","bell_abbot","salt_geomancer","phase_fox","lantern_scholar","haiku_wind","o4_prism","salt_jackal","r1_abyss"]],
  ["worlds-s1-codex-scrim-g3-m3","blue",["echo_harrier","ochre_mason","flash_bolt","o4_prism","silk_crossbow","cairn_porter","haiku_wind","comet_ballista","crane_archer","salt_geomancer"],["reed_lancer","basalt_smith","lantern_scholar","phase_fox","cipher_moth","bell_abbot","scarlet_wisp","dusk_lynx","r1_abyss","salt_jackal"]],
  ["worlds-s1-codex-scrim-g3-m4","blue",["cairn_porter","salt_jackal","comet_ballista","crane_archer","lantern_scholar","ochre_mason","scarlet_wisp","flash_bolt","o4_prism","silk_crossbow"],["basalt_smith","reed_lancer","bell_abbot","salt_geomancer","phase_fox","dusk_lynx","cipher_moth","echo_harrier","haiku_wind","r1_abyss"]],
  ["worlds-s1-codex-scrim-g4-m1","red",["haiku_wind","salt_jackal","astral_oracle","lantern_scholar","salt_geomancer","ochre_mason","scarlet_wisp","aurora_gunner","o4_prism","rune_cartographer"],["flash_bolt","comet_ballista","silk_crossbow","cairn_porter","echo_harrier","crane_archer","cipher_moth","maverick_titan","dusk_lynx","basalt_smith"]],
  ["worlds-s1-codex-scrim-g4-m2","blue",["ochre_mason","scarlet_wisp","mirror_judge","o4_prism","ocean_archivist","haiku_wind","salt_jackal","lantern_scholar","aurora_gunner","salt_geomancer"],["comet_ballista","flash_bolt","cairn_porter","silk_crossbow","crane_archer","echo_harrier","bronze_ram","cipher_moth","sonnet_weaver","dusk_lynx"]],
  ["worlds-s1-codex-scrim-g4-m3","red",["haiku_wind","salt_jackal","jade_abacus","lantern_scholar","salt_geomancer","ochre_mason","scarlet_wisp","chalk_alchemist","o4_prism","grok_hook"],["flash_bolt","comet_ballista","silk_crossbow","cairn_porter","echo_harrier","crane_archer","cipher_moth","levee_keeper","dusk_lynx","reed_lancer"]],
  ["worlds-s1-codex-scrim-g4-m4","blue",["ochre_mason","scarlet_wisp","ember_astrolabe","o4_prism","opal_chorister","haiku_wind","salt_jackal","lantern_scholar","salt_geomancer","grok_hook"],["comet_ballista","flash_bolt","cairn_porter","silk_crossbow","crane_archer","echo_harrier","jade_warden","cipher_moth","tide_duelist","dusk_lynx"]],
  ["worlds-s1-codex-scrim-g5-m1","blue",["chalk_alchemist","ocean_archivist","rune_cartographer","aurora_gunner","opal_chorister","astral_oracle","jade_abacus","lantern_scholar","rivet_sniper","kimi_moon"],["salt_geomancer","ochre_mason","haiku_wind","scarlet_wisp","salt_jackal","o4_prism","mirror_judge","grok_hook","ember_astrolabe","granite_axeman"]],
  ["worlds-s1-codex-scrim-g5-m2","red",["astral_oracle","lantern_scholar","pearl_diviner","aurora_gunner","reef_whisper","kimi_moon","ocean_archivist","ember_astrolabe","mirror_judge","opal_chorister"],["o4_prism","haiku_wind","ochre_mason","salt_jackal","scarlet_wisp","salt_geomancer","jade_abacus","rune_cartographer","grok_hook","chalk_alchemist"]],
  ["worlds-s1-codex-scrim-g5-m3","blue",["grok_hook","ocean_archivist","chalk_alchemist","rune_cartographer","opal_chorister","astral_oracle","jade_abacus","salt_geomancer","echo_harrier","veil_heron"],["lantern_scholar","ochre_mason","haiku_wind","o4_prism","salt_jackal","scarlet_wisp","mirror_judge","aurora_gunner","ember_astrolabe","coil_breaker"]],
  ["worlds-s1-codex-scrim-g5-m4","red",["astral_oracle","sonnet_weaver","lantern_scholar","flash_bolt","grok_hook","ocean_archivist","opal_chorister","ember_astrolabe","mirror_judge","stair_lamplighter"],["o4_prism","haiku_wind","ochre_mason","salt_geomancer","scarlet_wisp","salt_jackal","jade_abacus","rune_cartographer","aurora_gunner","chalk_alchemist"]],
  ["worlds-s1-codex-scrim-g6-m1","blue",["echo_harrier","kimi_moon","salt_geomancer","rivet_sniper","reef_whisper","chalk_alchemist","stair_lamplighter","mirror_judge","aurora_gunner","veil_heron"],["ocean_archivist","astral_oracle","opal_chorister","lantern_scholar","rune_cartographer","jade_abacus","pearl_diviner","ember_astrolabe","flash_bolt","grok_hook"]],
  ["worlds-s1-codex-scrim-g6-m2","blue",["ember_astrolabe","kimi_moon","prism_herald","rune_cartographer","stair_lamplighter","pearl_diviner","reef_whisper","salt_geomancer","aurora_gunner","veil_heron"],["astral_oracle","ocean_archivist","lantern_scholar","opal_chorister","jade_abacus","mirror_judge","chalk_alchemist","flash_bolt","grok_hook","rivet_sniper"]],
  ["worlds-s1-codex-scrim-g6-m3","red",["echo_harrier","sonnet_weaver","salt_geomancer","rivet_sniper","veil_heron","grok_hook","kimi_moon","chalk_alchemist","mirror_judge","stair_lamplighter"],["ocean_archivist","astral_oracle","opal_chorister","lantern_scholar","rune_cartographer","jade_abacus","pearl_diviner","ember_astrolabe","flash_bolt","aurora_gunner"]],
  ["worlds-s1-codex-scrim-g6-m4","blue",["ember_astrolabe","ash_marshal","rune_cartographer","crane_archer","stair_lamplighter","pearl_diviner","sonnet_weaver","salt_geomancer","aurora_gunner","grok_hook"],["astral_oracle","ocean_archivist","lantern_scholar","opal_chorister","jade_abacus","mirror_judge","chalk_alchemist","flash_bolt","kimi_moon","rivet_sniper"]],
  ["worlds-s1-codex-scrim-g7-m1","red",["chalk_alchemist","ash_marshal","mirror_judge","flash_bolt","kimi_moon","tide_duelist","grok_hook","pearl_diviner","aurora_gunner","reef_whisper"],["salt_geomancer","stair_lamplighter","rivet_sniper","ember_astrolabe","echo_harrier","rune_cartographer","prism_herald","veil_heron","crane_archer","sonnet_weaver"]],
  ["worlds-s1-codex-scrim-g7-m2","red",["sonnet_weaver","grok_hook","pearl_diviner","cinder_slinger","reef_whisper","ash_marshal","reed_lancer","mirror_judge","prism_herald","kimi_moon"],["stair_lamplighter","salt_geomancer","ember_astrolabe","rivet_sniper","rune_cartographer","echo_harrier","aurora_gunner","chalk_alchemist","veil_heron","crane_archer"]],
  ["worlds-s1-codex-scrim-g7-m3","blue",["chalk_alchemist","ash_marshal","ember_astrolabe","crane_archer","grok_hook","granite_axeman","opal_chorister","pearl_diviner","aurora_gunner","reef_whisper"],["salt_geomancer","stair_lamplighter","rivet_sniper","kimi_moon","echo_harrier","mirror_judge","rune_cartographer","veil_heron","prism_herald","sonnet_weaver"]],
  ["worlds-s1-codex-scrim-g7-m4","red",["sonnet_weaver","kimi_moon","pearl_diviner","silk_crossbow","reef_whisper","ash_marshal","snow_courier","mirror_judge","crane_archer","grok_hook"],["stair_lamplighter","salt_geomancer","ember_astrolabe","rivet_sniper","rune_cartographer","echo_harrier","aurora_gunner","chalk_alchemist","veil_heron","prism_herald"]],
];
export const offlineMeta = aggregateMeta(offlineHeroes, showcaseGames.map(([matchId, winner, picks, bans, scores]) => ({
  matchId, bans, picks: picks.map((hero, index) => ({ hero, won: sideOf(SEAT_IDS[index]!) === winner, kda: scores?.[index] })),
})));
