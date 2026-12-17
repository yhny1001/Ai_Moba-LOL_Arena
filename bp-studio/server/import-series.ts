import { existsSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { catalog, lanes, sides, spells, type Side } from '../src/core/catalog';
import {
  freshSession,
  sessionSchema,
  sideSchema,
  slugSchema,
  teamBook,
  teamSchema,
  type Session,
} from '../src/core/session';

export const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const showcase = path.resolve(root, '../data/showcase');
const campaign = 'worlds-s16-v3-2bo5';
export const historyFile = path.join(showcase, 'campaigns', campaign, 'bo5-history.json');

export type SeriesPresetInfo = {
  id: string;
  dirName: string;
  seriesId: string;
  label: string;
  bestOf: 1 | 3 | 5;
  games: number[];
};

function formatPresetMeta(dirName: string): { id: string; label: string } {
  const v3 = dirName.match(/^worlds-s16-v3-2bo5-(bo5-\d+)$/);
  if (v3) return { id: v3[1]!, label: 'Worlds S16 · ' + v3[1]!.toUpperCase().replace('-', ' ') };
  const bo1 = dirName.match(/gen(\d+)-showcase-(bo1-[rg]\d+)$/i);
  if (bo1) return { id: bo1[2]!.toLowerCase(), label: `Worlds S16 · Gen${bo1[1]} ${bo1[2]!.toUpperCase().replace('-', ' ')}` };
  const v5 = dirName.match(/^worlds-s16-v5-coach-10bo5-(bo5-\d+)$/);
  if (v5) return { id: 'v5-' + v5[1]!, label: 'Coach V5 · ' + v5[1]!.toUpperCase().replace('-', ' ') };
  const v4 = dirName.match(/^worlds-s16-v4-50bo5-(bo5-\d+)$/);
  if (v4) return { id: 'v4-' + v4[1]!, label: 'Worlds V4 · ' + v4[1]!.toUpperCase().replace('-', ' ') };
  return { id: dirName, label: dirName };
}

function inferHistoryPath(dirName: string, allowDefault = true): string | null {
  for (const camp of ['worlds-s16-s1', 'worlds-s16-v5-coach-10bo5', 'worlds-s16-v4-50bo5', 'worlds-s16-v3-2bo5']) {
    if (dirName.startsWith(camp + '-')) {
      const candidate = path.join(showcase, 'campaigns', camp, 'bo5-history.json');
      return existsSync(candidate) ? candidate : null;
    }
  }
  return allowDefault && existsSync(historyFile) ? historyFile : null;
}

export async function listBuiltInSeries(): Promise<SeriesPresetInfo[]> {
  const seriesRoot = path.join(showcase, 'series');
  if (!existsSync(seriesRoot)) return [];
  const entries = await readdir(seriesRoot, { withFileTypes: true });
  const out: SeriesPresetInfo[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sf = path.join(seriesRoot, ent.name, 'series.json');
    if (!existsSync(sf)) continue;
    try {
      const raw = JSON.parse(await readFile(sf, 'utf8')) as {
        id?: string;
        seriesId?: string;
        bestOf?: number;
        format?: string;
        games?: { gameNumber?: number }[];
      };
      const games = Array.isArray(raw.games)
        ? raw.games.map((g) => Number(g.gameNumber)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5)
        : [];
      if (!games.length) continue;
      const bestOf: 1 | 3 | 5 =
        raw.bestOf === 1 || raw.format === 'bo1' || (games.length === 1 && /-bo1(?:$|-)/i.test(ent.name))
          ? 1
          : raw.bestOf === 3 || raw.format === 'bo3'
            ? 3
            : 5;
      const meta = formatPresetMeta(ent.name);
      out.push({
        id: meta.id,
        dirName: ent.name,
        seriesId: raw.seriesId ?? raw.id ?? ent.name,
        label: meta.label,
        bestOf,
        games,
      });
    } catch {
      // Skip incomplete/in-progress series.json files safely
    }
  }
  return out.sort((a, b) => {
    // Keep BO1 showcase presets & classic Worlds S16 BO5 01/02 prominent and deterministic
    const rank = (x: SeriesPresetInfo) =>
      x.id.startsWith('bo5-0') ? 0 : x.bestOf === 1 ? 1 : x.id.startsWith('v5-') ? 2 : 3;
    return rank(a) - rank(b) || a.id.localeCompare(b.id, undefined, { numeric: true });
  });
}

export async function resolveBuiltInSeries(key: string): Promise<{ file: string; history: string | null } | null> {
  const list = await listBuiltInSeries();
  const hit = list.find((item) => item.id === key || item.dirName === key || item.seriesId === key);
  if (!hit) return null;
  return {
    file: path.join(showcase, 'series', hit.dirName, 'series.json'),
    history: inferHistoryPath(hit.dirName),
  };
}
const selection = z.object({
  step: z.number().int(),
  action: z.enum(['ban', 'pick']),
  side: sideSchema,
  championId: slugSchema.nullable(),
});
const assignment = z.object({
  championId: slugSchema,
  summonerSpells: z.tuple([z.enum(spells), z.enum(spells)]),
});
const perSide = <T extends z.ZodType>(t: T) => z.object({ blue: t, red: t });
const coaches = perSide(teamSchema.shape.coach).partial().optional();
const past = z.object({ gameNumber: z.number().int(), picks: perSide(z.array(slugSchema)) });
const gameSchema = z.object({
  gameNumber: z.number().int(),
  sides: perSide(sideSchema),
  coaches,
  winnerMapSide: sideSchema.optional(),
  winningSquad: sideSchema.optional(),
  draft: z.object({
    selections: z.array(selection).length(20),
    assignments: z.record(z.string(), assignment),
    history: z.array(past).optional(),
    fearlessDraft: z.boolean().optional(),
  }),
});
const seriesSchema = z.object({
  id: z.string().optional(),
  seriesId: z.string().optional(),
  fearlessDraft: z.boolean().optional(),
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
  format: z.enum(['bo1', 'bo3', 'bo5']).optional(),
  games: z.array(gameSchema).min(1).max(5),
  teams: perSide(teamSchema.extend({ coach: teamSchema.shape.coach.optional() })).optional(),
  coaches,
});
const historyStat = z.object({
  games: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  bans: z.number().int().nonnegative().default(0),
});
const historySchema = z.object({
  championStats: z.record(slugSchema, historyStat),
  seatChampionStats: z.record(z.string(), historyStat).default({}),
});
const seat = (side: Side, i: number) => (side === 'blue' ? 'B' : 'R') + (i + 1);
export function populateStats(s: Session, data: unknown, physical: Record<Side, Side>) {
  const history = data ? historySchema.parse(data) : null;
  s.championStats = history?.championStats ?? {};
  s.playerStats = {};
  for (const side of sides)
    for (let i = 0; i < 5; i++) {
      const prefix = seat(physical[side], i) + ':';
      for (const [key, stat] of Object.entries(history?.seatChampionStats ?? {}))
        if (key.startsWith(prefix))
          s.playerStats[s.teams[side].players[i] + ':' + key.slice(prefix.length)] = stat;
    }
}
export function importData(
  seriesData: unknown,
  historyData: unknown,
  n: number,
  previous?: Session,
): Session {
  const series = seriesSchema.parse(seriesData),
    g = series.games.find((g) => g.gameNumber === n);
  if (!g) throw Error('正赛文件中没有 Game ' + n);
  if (g.sides.blue === g.sides.red) throw Error('本局换边映射无效');
  const s = freshSession();
  if (previous)
    for (const k of [
      'eventTitle',
      'stageBackdrop',
      'sound',
      'voice',
      'showChampionStats',
      'showSummonerSpells',
      'lockShowcaseSeconds',
      'stepSeconds',
      'swapSeconds',
      'speed',
      'countdownSeconds',
    ] as const)
      Object.assign(s, { [k]: previous[k] });
  s.gameNumber = n;
  s.bestOf = series.bestOf ?? (series.format === 'bo1' ? 1 : series.format === 'bo3' ? 3 : 5);
  const presets = { blue: teamBook.AML, red: teamBook.CNL };
  const earlier = series.games.filter((v) => v.gameNumber < n);
  for (const side of sides) {
    const squad = g.sides[side];
    const team = series.teams?.[squad] ?? presets[squad];
    const preset = Object.values(teamBook).find((entry) => entry.name === team.name) ?? presets[squad];
    // Series entries follow the squad across games. Game overrides refer to the map side.
    s.teams[side] = {
      ...structuredClone(team),
      coach: g.coaches?.[side] ?? series.coaches?.[squad] ?? team.coach ?? preset.coach,
      score: earlier.filter(
        (v) => (v.winningSquad ?? (v.winnerMapSide && v.sides[v.winnerMapSide])) === squad,
      ).length,
    };
    s.assignments[side] = lanes.map((_, i) => {
      const a = g.draft.assignments[seat(side, i)];
      if (!a) throw Error('缺少最终分路 ' + seat(side, i));
      return { champion: a.championId, spells: a.summonerSpells };
    });
  }
  // History is in pick order. Only previous assignments describe the actual lanes.
  const historicalPicks =
    g.draft.history ??
    ((g.draft.fearlessDraft ?? series.fearlessDraft ?? true)
      ? earlier.map((prev) => ({
          gameNumber: prev.gameNumber,
          picks: {
            blue: prev.draft.selections
              .filter((v) => v.side === 'blue' && v.action === 'pick')
              .flatMap((v) => (v.championId ? [v.championId] : [])),
            red: prev.draft.selections
              .filter((v) => v.side === 'red' && v.action === 'pick')
              .flatMap((v) => (v.championId ? [v.championId] : [])),
          },
        }))
      : []);
  for (const pastGame of [...historicalPicks].sort((a, b) => a.gameNumber - b.gameNumber)) {
    if (pastGame.gameNumber >= n) throw Error('全局 BP 历史含当前局或未来局');
    const prev = earlier.find((v) => v.gameNumber === pastGame.gameNumber);
    for (const side of sides) {
      for (const slug of pastGame.picks[side]) {
        const position = prev
          ? lanes.findIndex((_, i) => prev.draft.assignments[seat(side, i)]?.championId === slug)
          : -1;
        if (prev && position < 0) throw Error('历史英雄缺少分路归属：' + slug);
        const lane = position >= 0 ? lanes[position] : lanes.find((v) => v === catalog.get(slug)?.lanes[0]);
        if (!lane) throw Error('无法识别历史英雄分路：' + slug);
        if (!s.seriesBans[lane].includes(slug)) s.seriesBans[lane].push(slug);
      }
    }
  }
  const sorted = [...g.draft.selections].sort((a, b) => a.step - b.step);
  if (sorted.some((v, i) => v.step !== i + 1)) throw Error('禁选步骤编号必须是 1–20');
  s.steps = sorted.map((v) => ({
    side: v.side,
    action: v.action,
    champion: v.championId,
    skip: !v.championId,
  }));
  s.firstPick = s.steps.find((v) => v.action === 'pick')!.side;
  for (const side of sides) {
    const picks = s.steps.filter((v) => v.side === side && v.action === 'pick').map((v) => v.champion);
    if (
      s.assignments[side].some((a) => !picks.includes(a.champion)) ||
      new Set(s.assignments[side].map((a) => a.champion)).size !== 5
    )
      throw Error('最终分路与该队实际选人不一致');
  }
  const globallyBanned = new Set(Object.values(s.seriesBans).flat());
  s.source = {
    id: series.seriesId ?? series.id ?? 'uploaded-series',
    games: series.games.map((v) => v.gameNumber),
    recordedBans: s.steps.flatMap((v, index) =>
      v.action === 'ban' && v.champion && globallyBanned.has(v.champion)
        ? [{ index, champion: v.champion }]
        : [],
    ),
  };
  populateStats(s, historyData, g.sides);
  s.transport.mode = 'script';
  return sessionSchema.parse(s);
}
async function jsonFile(file: string) {
  const p = await realpath(path.resolve(root, file));
  const norm = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
  if (!p.endsWith('.json') || ![root, showcase].some((dir) => norm(p).startsWith(norm(dir + path.sep))))
    throw Error('请选择工作目录或 showcase 内的 JSON，其他文件可从导播台上传');
  return JSON.parse(await readFile(p, 'utf8'));
}
export const importRequest = z.strictObject({
  seriesPath: z.string().optional(),
  historyPath: z.string().optional(),
  series: z.unknown().optional(),
  history: z.unknown().optional(),
  gameNumber: z.number().int().min(1).max(5).default(1),
});
export async function loadSeries(body: unknown, previous?: Session) {
  const b = importRequest.parse(body);
  const resolved = b.seriesPath ? await resolveBuiltInSeries(b.seriesPath) : null;
  const file = resolved ? resolved.file : b.seriesPath;
  if (!b.series && !file) throw Error('需要 seriesPath 或上传的 series 对象');
  // A custom path may identify a campaign, but must never inherit an unrelated preset's history.
  const inferredHistory = resolved ? resolved.history
    : file ? inferHistoryPath(path.basename(path.dirname(path.resolve(root, file))), false) : null;
  const [series, history] = await Promise.all([
    b.series ?? jsonFile(file!),
    b.history ?? (b.historyPath ? jsonFile(b.historyPath) : inferredHistory ? jsonFile(inferredHistory) : null),
  ]);
  return importData(series, history, b.gameNumber, previous);
}
