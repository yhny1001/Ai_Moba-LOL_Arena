import { z } from 'zod';
import { catalog, lanes, opposite, sides, spells, type Side } from './catalog';

export const sideSchema = z.enum(sides);
export const slugSchema = z.string().refine((s) => catalog.has(s), '未知英雄 slug');
const text = z.string().trim().min(1).max(100);
const number = z.number().finite().nonnegative();
const score = z.number().int().min(0).max(3);
const media = z
  .string()
  .max(2048)
  .refine(
    (s) => !s || /^https?:\/\//i.test(s) || /^file:\/\//i.test(s) || !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(s),
    '请填入本地媒体路径或 HTTP(S) URL',
  );
export const teamSchema = z.strictObject({
  name: text,
  coach: z
    .string()
    .trim()
    .max(60)
    .overwrite((name) => name.replace(/^(?:coach\s*[:：]\s*)+/i, '')),
  players: z.array(text).length(5),
  logo: media,
  logoText: z.string().max(12),
  whiteLogo: z.boolean(),
  score,
});
export const teamBook = {
  CNL: {
    name: 'CNL',
    coach: 'LIANG',
    players: ['GLM', 'QWEN', 'DEEPSEEK', 'KIMI', 'SEED'],
    logo: '/assets/emblem_cn.png',
    logoText: '',
    whiteLogo: true,
    score: 0,
  },
  AML: {
    name: 'AML',
    coach: 'DARIO',
    players: ['GEMINI', 'GROK', 'CLAUDE', 'GPT', 'MUSE'],
    logo: '/assets/emblem_us.png',
    logoText: '',
    whiteLogo: true,
    score: 0,
  },
};
const shot = z.strictObject({
  atMs: number,
  kind: z.enum(['image', 'video']),
  src: media.refine(Boolean, '镜头缺少地址'),
});
export const backdropSchema = z.strictObject({
  mode: z.enum(['transparent', 'image', 'video', 'shots', 'chroma']),
  src: media,
  shots: z.array(shot).max(500),
  blurPx: number.max(50),
  dimOpacity: number.max(1),
  kenBurns: z.boolean(),
  showTopHeader: z.boolean(),
  chroma: z.enum(['#00FF00', '#0000FF']),
});
const groups = z.record(z.enum(lanes), z.array(slugSchema).max(20));
const stat = z
  .strictObject({
    games: number.int(),
    wins: number.int(),
    bans: number.int(),
    winRate: number.max(100).optional(),
  })
  .refine((v) => v.wins <= v.games, '胜场超过登场数');
const step = z.strictObject({
  side: sideSchema,
  action: z.enum(['ban', 'pick']),
  champion: slugSchema.nullable(),
  skip: z.boolean().default(false),
});
const assignment = z.strictObject({
  champion: slugSchema,
  spells: z.tuple([z.enum(spells), z.enum(spells)]),
});
const perSide = <T extends z.ZodType>(schema: T) => z.strictObject({ blue: schema, red: schema });
const order = z
  .array(z.number().int().min(0).max(4))
  .length(5)
  .refine((a) => new Set(a).size === 5, '位置必须是完整排列');
export const swapEventSchema = z
  .strictObject({
    atMs: number,
    side: sideSchema,
    from: z.number().int().min(0).max(4),
    to: z.number().int().min(0).max(4),
  })
  .refine((v) => v.from !== v.to, '交换槽位不能相同');
export type SwapEvent = z.infer<typeof swapEventSchema>;
export const sessionShape = z.strictObject({
  eventTitle: text,
  scene: z.enum(['bp', 'recap']),
  gameNumber: z.number().int().min(1).max(5),
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  firstPick: sideSchema,
  teams: perSide(teamSchema),
  stageBackdrop: backdropSchema,
  showChampionStats: z.boolean(),
  showSummonerSpells: z.boolean(),
  sound: z.boolean(),
  voice: z.boolean(),
  stepSeconds: number.min(0.15).max(180),
  countdownSeconds: number.min(1).max(300),
  lockShowcaseSeconds: number.min(0.1).max(30),
  swapSeconds: number.min(0.1).max(180),
  speed: number.min(0.1).max(16),
  seriesBans: groups,
  steps: z.array(step).length(20),
  championStats: z.record(slugSchema, stat),
  playerStats: z.record(z.string(), stat),
  assignments: perSide(z.array(assignment).max(5)),
  order: perSide(order).nullable(),
  source: z
    .strictObject({
      id: text,
      games: z.array(z.number().int().min(1).max(5)),
      recordedBans: z
        .array(z.strictObject({ index: z.number().int().min(0).max(19), champion: slugSchema }))
        .max(10),
    })
    .nullable(),
  transport: z.strictObject({
    mode: z.enum(['desk', 'script']),
    running: z.boolean(),
    atMs: number,
    anchorMs: number,
  }),
  desk: z.strictObject({
    started: z.boolean(),
    locks: z.array(number).max(20),
    hover: slugSchema.nullable(),
    revealAt: number.nullable(),
    swaps: z.array(swapEventSchema).max(20).optional(),
    prepEndAt: number.nullable().optional(),
  }),
});
export type Session = z.infer<typeof sessionShape>;
export type Team = Session['teams']['blue'];
export type Step = Session['steps'][number];
export const identityOrder = () => ({ blue: [0, 1, 2, 3, 4], red: [0, 1, 2, 3, 4] });
export function standardSteps(first: Side): Step[] {
  const other = opposite(first);
  return [
    ...[first, other, first, other, first, other].map((side) => ({ side, action: 'ban' as const })),
    ...[first, other, other, first, first, other].map((side) => ({ side, action: 'pick' as const })),
    ...[other, first, other, first].map((side) => ({ side, action: 'ban' as const })),
    ...[other, first, first, other].map((side) => ({ side, action: 'pick' as const })),
  ].map((s) => ({ ...s, champion: null, skip: false }));
}
export const sessionSchema = sessionShape.superRefine((s, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (s.gameNumber > s.bestOf) fail('当前局数不能超过 BO' + s.bestOf);
  const maxWins = Math.ceil(s.bestOf / 2);
  if (s.teams.blue.score > maxWins || s.teams.red.score > maxWins) fail('战队胜场超过当前赛制上限');
  for (const side of sides)
    for (const action of ['ban', 'pick']) {
      if (s.steps.filter((v) => v.side === side && v.action === action).length !== 5)
        fail('每队必须有 5 Ban / 5 Pick');
    }
  if (s.steps[0]?.side !== s.firstPick || s.steps.find((v) => v.action === 'pick')?.side !== s.firstPick)
    fail('先选方与剧本顺序不符');
  const banned = new Set(Object.values(s.seriesBans).flat()),
    used = new Set<string>();
  s.steps.forEach((v, i) => {
    if (v.skip && v.champion) fail('跳过步骤不能包含英雄');
    if (!v.champion) return;
    const recorded =
      v.action === 'ban' && s.source?.recordedBans.some((b) => b.index === i && b.champion === v.champion);
    if ((banned.has(v.champion) && !recorded) || used.has(v.champion)) fail('英雄已禁选：' + v.champion);
    used.add(v.champion);
  });
  if (
    s.desk.hover &&
    (banned.has(s.desk.hover) ||
      s.steps.slice(0, s.desk.locks.length).some((v) => v.champion === s.desk.hover))
  )
    fail('该英雄已禁选或已进入 SERIES BAN');
  if (!s.desk.started && (s.desk.hover || s.desk.locks.length)) fail('未开始的对局不能包含现场动作');
  if (s.desk.locks.some((v, i) => i > 0 && v < s.desk.locks[i - 1]!)) fail('锁定时间必须递增');
  if (s.steps.slice(0, s.desk.locks.length).some((v) => !v.champion && !v.skip)) fail('已执行步骤缺少结果');
  if (s.desk.revealAt !== null && (s.desk.locks.length !== 20 || s.desk.revealAt < s.desk.locks[19]!))
    fail('揭晓时间必须在第 20 步之后');
  if (s.desk.swaps?.some((v, i, a) => i > 0 && v.atMs < a[i - 1]!.atMs))
    fail('交换动作时间必须递增');
  if (
    s.desk.prepEndAt !== undefined &&
    s.desk.prepEndAt !== null &&
    (s.desk.locks.length !== 20 || s.desk.prepEndAt <= s.desk.locks[19]!)
  )
    fail('准备阶段结束时间必须在第 20 步之后');
  if (s.stageBackdrop.shots.some((v, i, a) => (i ? v.atMs <= a[i - 1]!.atMs : v.atMs !== 0)))
    fail('镜头时间轴须从 0 开始并递增');
  if (s.stageBackdrop.mode === 'shots' && !s.stageBackdrop.shots.length) fail('多镜头画面至少需要一个镜头');
  if (['image', 'video'].includes(s.stageBackdrop.mode) && !s.stageBackdrop.src) fail('主画面缺少素材地址');
});
export function freshSession(): Session {
  return sessionSchema.parse({
    eventTitle: '2026 全球总决赛',
    scene: 'bp',
    gameNumber: 1,
    bestOf: 5,
    firstPick: 'blue',
    teams: { blue: teamBook.CNL, red: teamBook.AML },
    stageBackdrop: {
      mode: 'transparent',
      src: '/assets/indigo_velvet_stage.png',
      shots: [],
      blurPx: 0,
      dimOpacity: 0,
      kenBurns: false,
      showTopHeader: false,
      chroma: '#00FF00',
    },
    showChampionStats: true,
    showSummonerSpells: false,
    sound: true,
    voice: true,
    stepSeconds: 4,
    countdownSeconds: 30,
    lockShowcaseSeconds: 2.8,
    swapSeconds: 2,
    speed: 1,
    seriesBans: { TOP: [], JUG: [], MID: [], ADC: [], SUP: [] },
    steps: standardSteps('blue'),
    championStats: {},
    playerStats: {},
    assignments: { blue: [], red: [] },
    order: null,
    source: null,
    transport: { mode: 'desk', running: false, atMs: 0, anchorMs: 0 },
    desk: { started: false, locks: [], hover: null, revealAt: null },
  });
}
export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isRecord(base) || !isRecord(patch)) return patch;
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(patch)])].map((k) => [
      k,
      Object.hasOwn(patch, k) ? deepMerge(base[k], patch[k]) : base[k],
    ]),
  );
}
export function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
export function applyPatch(s: Session, patch: unknown): Session {
  if (!isRecord(patch)) throw Error('补丁必须为 JSON 对象');
  if ('source' in patch) throw Error('来源由正赛导入生成');
  const payload = { ...patch };
  if (payload.firstPick && payload.firstPick !== s.firstPick && !payload.steps) {
    if (s.desk.locks.length || s.steps.some((v) => v.champion || v.skip))
      throw Error('已有禁选记录，修改先选方时请一起替换完整剧本');
    payload.steps = standardSteps(sideSchema.parse(payload.firstPick));
  }
  const merged = deepMerge(s, payload) as Record<string, unknown>;
  if ('bestOf' in payload) {
    const nextBestOf = sessionShape.shape.bestOf.parse(payload.bestOf);
    if (!('gameNumber' in payload) && typeof merged.gameNumber === 'number' && merged.gameNumber > nextBestOf)
      merged.gameNumber = nextBestOf;
    if (isRecord(merged.teams)) {
      const cap = nextBestOf === 1 ? 0 : Math.ceil(nextBestOf / 2);
      for (const side of sides) {
        const teamPatch = isRecord(payload.teams) ? payload.teams[side] : undefined;
        const explicitScore = isRecord(teamPatch) && 'score' in teamPatch;
        const team = merged.teams[side];
        if (!explicitScore && isRecord(team) && typeof team.score === 'number')
          team.score = nextBestOf === 1 ? 0 : Math.min(team.score, cap);
      }
    }
    if (nextBestOf === 1 && !('seriesBans' in payload))
      merged.seriesBans = { TOP: [], JUG: [], MID: [], ADC: [], SUP: [] };
    if (isRecord(merged.source) && Array.isArray(merged.source.games) && merged.source.games.some((g) => Number(g) > nextBestOf))
      merged.source = null;
  }
  return sessionSchema.parse(merged);
}
