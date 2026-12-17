import { SEAT_IDS, sideOf } from '@arena/protocol';
import type { BatchScrimTelemetry, Expression, ScrimGenerationRecord, SeatId } from '@arena/protocol';
import { bySeat, CATALOG, seatName } from './catalog.js';
import { finalDraft } from './draft.js';
import type { Campaign } from '../services/arenaClient.js';

export const chapters = [
  '初始工作区',
  '尾刀校准',
  '交换血量',
  '兵线遮挡采样',
  '河道视野',
  '回城窗口',
  '弹道树超时',
  '剪枝反超',
  '外塔镀层',
  '野辅双游契约',
  '龙坑博弈',
  '高地决策',
  '决赛定版',
];
const notes = [
  '六个模块已经接好。先记住第一波兵的攻击间隔。',
  '把己方弹道飞行时间算进尾刀窗口，这一刀可以再等一帧。',
  '退半步让对手先交技能，我还有足够的血量回头换血。',
  '敌方钩手抬臂前，先采样我与它之间的小兵。卡住兵线就有第二次出手机会。',
  '河口最后一枚眼刚熄灭。下一次经过时提前为队友留下视野。',
  '清掉炮车再回城，装备差才不会变成两波兵的经验差。',
  '我把每条弹道都往下展开，峰值跑到了 11.6 ms。超时那一帧，指令被熔断了。',
  '先按命中上界剪枝，只保留前两条分支。4.2 ms，终于赶上了这一钩。',
  '炮车还活着，我会等它吸引火力，再取最后一层镀层。',
  '收到野区集合点。先回 ACK，再等队友控制命中，同时交爆发。',
  '盯住龙坑血线和敌方惩戒窗口，惩戒只留给最后一次结算。',
  '敌方复活还有八秒。放弃侧翼追击，给超级兵让出进塔路线。',
  '对线、换线、控龙的版本都已封存。这次把同一套契约带进决胜局。',
];
export type Files = Readonly<Record<string, string>>;
export type SeatSnapshot = ScrimGenerationRecord['seats'][SeatId] & { files: Files };
const debrief: Record<SeatId, readonly [string, string]> = {
  B1: ['上路兵线在我手里。', '这波线可以晚交一拍。'],
  B2: ['把河口交给我。', '下一次出钩，我想再快一点。'],
  B3: ['先把兵线排好。', '我给控线窗口多留了一帧。'],
  B4: ['我重新算过射程。', '等前排接住，我再交火力。'],
  B5: ['我一直在看队友的血条。', '先留一层护盾给后排。'],
  R1: ['边线还有推塔空间。', '该收线时我会回头。'],
  R2: ['河道入口已经标记。', '队友回信，再进野区。'],
  R3: ['这次先核对落点。', '把交换窗口写进了策略。'],
  R4: ['我会等射程重叠。', '侧翼清空，才是我的出手时机。'],
  R5: ['我留着河口的一枚眼。', '等确认信号，我就跟上。'],
};
const expressions: Expression[] = [
  'normal',
  'think',
  'smug',
  'think',
  'shock',
  'normal',
  'angry',
  'smug',
  'think',
  'smug',
  'shock',
  'cry',
  'smug',
];
const partner: Record<SeatId, SeatId> = {
  B1: 'B2',
  B2: 'B3',
  B3: 'B2',
  B4: 'B5',
  B5: 'B2',
  R1: 'R2',
  R2: 'R3',
  R3: 'R2',
  R4: 'R5',
  R5: 'R2',
};
const campaignId = 'rift-invitational';
const join = (...lines: string[]) => lines.join('\n') + '\n';
function source(g: number, id: SeatId): Files {
  const slug = finalDraft.assignments[id].championId,
    depth = g < 6 ? 1 : g === 6 && id === 'B2' ? 7 : 3;
  return {
    'index.js': join(
      "const farm = require('./base.js');",
      "const orders = require('./coach.js');",
      "const signal = require('./comms.js');",
      "const threat = require('./matchups/index.js');",
      "const fight = require('./heroes/" + slug + ".js');",
      '',
      'exports.createAgent = () => ({',
      '  onTick(ctx) {',
      '    const action = farm(ctx, orders(ctx));',
      '    const enemy = ctx.sense.visibleEnemies.find(e => threat(ctx, e));',
      '    if (enemy) fight(ctx, enemy, action);',
      '    const message = signal(ctx);',
      '    if (message) action.commsOp = message;',
      '    return action;',
      '  }',
      '});',
    ),
    'base.js': join(
      'module.exports = (ctx, posture) => {',
      '  const wave = ctx.sense.minions.filter(m => m.side !== (ctx.self.seatId[0] === "B" ? "blue" : "red"));',
      '  const target = wave.find(m => m.hp <= ctx.math.estimateDamage("AA", m.id) + ' + (g === 0 ? 0 : g * 2) + ');',
      '  if (target) return { cast: { slot: "AA", targetUnitId: target.id }, intentTag: "LAST_HIT" };',
      '  return { intentTag: posture };',
      '};',
    ),
    'coach.js': join(
      'module.exports = ctx => {',
      '  const hp = ctx.self.hp / ctx.self.maxHp;',
      '  if (hp < ' + (0.22 + Math.min(g, 6) * 0.015).toFixed(2) + ') return "RESET_WAVE";',
      g >= 8
        ? '  if (ctx.sense.minions.some(m => m.kind === "siege")) return "TAKE_PLATE";'
        : '  if (ctx.tick < 900) return "HOLD_RIVER";',
      '  return "' + (g >= 11 ? 'ESCORT_SUPER' : 'CONTROL_WAVE') + '";',
      '};',
    ),
    'matchups/index.js': join(
      'module.exports = (ctx, enemy) => {',
      '  const from = ctx.self.position;',
      '  const to = enemy.position;',
      ...(g >= 3
        ? [
            '  // Let the first allied minion intercept a hook.',
            '  if (ctx.math.isBlockedByMinion(from, to, 75)) return false;',
          ]
        : []),
      '  return Math.hypot(to.x - from.x, to.y - from.y) < ' + (470 + g * 8) + ';',
      '};',
    ),
    ['heroes/' + slug + '.js']: join(
      'const MAX_DEPTH = ' + depth + ';',
      'function search(target, depth) {',
      '  if (!depth) return target.hp;',
      g >= 7
        ? '  const angles = [-0.15, 0.15]; // prune low-confidence paths'
        : '  const angles = [-0.4, -0.2, 0, 0.2, 0.4];',
      '  return Math.min(...angles.map(a =>',
      '    search(target, depth - 1) + Math.abs(a * target.velocity.x)));',
      '}',
      'module.exports = (ctx, target, action) => {',
      '  if (ctx.self.skills.Q.cooldownTicks || !Number.isFinite(search(target, MAX_DEPTH))) return;',
      '  action.cast = { slot: "Q", targetUnitId: target.id, targetPos: target.position };',
      '  action.intentTag = "TRADE_WINDOW";',
      '};',
    ),
    'comms.js': join(
      'module.exports = ctx => {',
      ...(g >= 9
        ? [
            '  const invite = ctx.comms.inbox.find(m => m.operation.kind === "PROPOSE");',
            '  if (invite) return ctx.self.hp > ctx.self.maxHp * 0.4',
            '    ? { kind: "ACK", proposalId: invite.proposalId, readyInTicks: 4 }',
            '    : { kind: "REJECT", proposalId: invite.proposalId, reason: "LOW_HP_MP" };',
            '  if (ctx.tick >= ctx.comms.nextInitiationTick && ctx.sense.visibleEnemies.length)',
            '    return { kind: "PROPOSE", intent: "GANK", etaTicks: 16,',
            '      rallyPos: ctx.sense.visibleEnemies[0].position, invitedSeats: ["' +
              partner[id] +
              (id === 'R2' || id === 'R3' ? '", "R5' : '') +
              '"] };',
          ]
        : ['  // Stay silent until the rendezvous protocol is trained.']),
      '  return undefined;',
      '};',
    ),
  };
}
export function unifiedDiff(path: string, previous: string | undefined, current: string) {
  const a = previous?.trimEnd().split('\n') ?? [],
    b = current.trimEnd().split('\n');
  let prefix = 0,
    suffix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  const middle = (arr: string[]) => arr.slice(prefix, arr.length - suffix);
  return (
    [
      '--- ' + (previous ? 'a/' + path : '/dev/null'),
      '+++ b/' + path,
      '@@ -' + (a.length ? 1 : 0) + ',' + a.length + ' +1,' + b.length + ' @@',
      ...a.slice(0, prefix).map((l) => ' ' + l),
      ...middle(a).map((l) => '-' + l),
      ...middle(b).map((l) => '+' + l),
      ...b.slice(b.length - suffix).map((l) => ' ' + l),
    ].join('\n') + '\n'
  );
}
export const workspaces = chapters.map((_, g) => bySeat((id) => source(g, id)));
function batch(g: number): BatchScrimTelemetry {
  const matchIds = Array.from({ length: 32 }, (_, i) => 's' + g + '-m' + (i + 1));
  return {
    scope: 'batch',
    campaignId,
    generation: g,
    batchId: 'round-' + g,
    matchIds,
    seats: bySeat((id, i) => {
      let wins = 15 + Math.floor(g * 0.64) + (((i % 5) + g) % 4) - 1;
      if (i % 5 === 1 && g === 6) wins = 9;
      if (i % 5 === 1 && g === 7) wins = 24;
      if (i % 5 === 2 && g === 12) wins = 24;
      if (sideOf(id) === 'red') wins = 32 - wins;
      const peakMs =
        g === 6 && id === 'B2'
          ? 11.6
          : g === 7 && id === 'B2'
            ? 4.2
            : Number((2.8 + ((g * 3 + i * 7) % 21) / 10).toFixed(1));
      const skill = { hits: 120 + g * 4 + i, attempts: 220 };
      const hero = finalDraft.assignments[id].championId;
      const alt = CATALOG.filter((c) => c.slug !== hero);
      const extras = [alt[(i * 3 + 1) % 63]!.slug, alt[(i * 3 + 9) % 63]!.slug];
      const first = Math.min(16, Math.ceil(wins / 2)),
        second = Math.min(8, Math.ceil((wins - first) / 2));
      return {
        wins,
        losses: 32 - wins,
        csAt10Min: { total: (42 + g * 2 + (i % 4)) * 32, samples: 32 },
        deaths: 118 - g * 4 + i,
        missedCs: {
          mistimedAttack: 90 - g * 4,
          outOfRange: 44 - g,
          alliedMinion: 36 - g,
          tower: 18,
          contested: 32,
          deadOrRecalled: 19,
        },
        laneTradeNetHp: 400 * g - 250 + i * 23,
        skillHitRateBySlot: { Q: skill, W: skill, E: skill, R: skill },
        hookExposure: { hits: Math.max(9, 61 - g * 4), attempts: 165 },
        redCircleExposure: { hits: 39 - g, attempts: 145 },
        comms: {
          proposalsSent: 24 + g,
          invitationsReceived: 45,
          acksSent: 16 + g,
          rejectsSent: {
            LOW_HP_MP: 3, SKILL_ON_CD: 2, WAVE_TRAPPED: 3, DANGER_FOG: 1,
            LANE_PRIORITY: 0, OBJECTIVE_CONFLICT: 0, BETTER_OPTION: 0,
          },
          sosSent: 4,
          acksReceived: 14 + g,
          rejectsReceived: 4,
          contractsLocked: 14 + g,
          proposalsTimedOut: 6,
          pingsSent: {
            ENEMY_MISSING: 2, SUMMONER_DOWN: 1, DANGER: 2, ON_MY_WAY: 3,
            RETREAT: 1, VISION_HERE: 1, PLAN: 2, ASSIST_ME: 0,
          },
          pingsDropped: 0,
          countersSent: 1,
        },
        cpu: { steps: 32 * 37200, averageMs: peakMs * 0.31, peakMs, timeoutCount: peakMs > 8 ? 17 : 0 },
        heroProficiency: [
          { championId: hero, games: 16, wins: first, csDiffAt10Total: 16 * (g + 2) },
          { championId: extras[0]!, games: 8, wins: second, csDiffAt10Total: 8 * (g - 2) },
          { championId: extras[1]!, games: 8, wins: wins - first - second, csDiffAt10Total: 8 * (g - 4) },
        ],
      };
    }),
  };
}
export const batches = chapters.map((_, g) => batch(g));
export const generations: readonly ScrimGenerationRecord[] = chapters.map((_, g) => ({
  campaignId,
  generation: g,
  previousGeneration: g ? g - 1 : null,
  provider: 'stub',
  evaluation: g ? batches[g - 1]! : null,
  seats: bySeat((id, i) => {
    const files = workspaces[g]![id],
      old = workspaces[g - 1]?.[id];
    const special =
      ((g === 6 || g === 7) && id === 'B2') || (g === 3 && id === 'B3') || (g === 9 && (id === 'R2' || id === 'R3'));
    const summary =
      special || (g !== 6 && g !== 7)
        ? notes[g]!
        : g === 6
          ? '对手搜索超时，我抓住空档先推中线。'
          : '对手的钩子又快了。等下一波兵进场再换血。';
    const expression: Expression =
      g === 6 && id === 'B2'
        ? 'shock'
        : g === 7 && id === 'B2'
          ? 'smug'
          : special
            ? expressions[g]!
            : expressions[(g + i) % expressions.length]!;
    return {
      previousVersion: g ? id + '-g' + (g - 1) : null,
      version: id + '-g' + g,
      summary: seatName(id) + '：' + (special ? summary : debrief[id][g % 2] + summary),
      expression,
      changedFiles: Object.entries(files)
        .filter(([p, f]) => f !== old?.[p])
        .map(([path, f]) => ({
          path,
          kind: old ? ('modify' as const) : ('add' as const),
          unifiedDiff: unifiedDiff(path, old?.[path], f),
        })),
    };
  }),
}));
export function snapshot(g: number, id: SeatId): SeatSnapshot {
  return { ...generations[g]!.seats[id], files: workspaces[g]![id] };
}
export function resolveCampaignWorkspaceSeat(campaign: Pick<Campaign, 'generations'>, workspaceVersion: string, preferred?: SeatId):
  { generation: number; seat: SeatId } | undefined {
  const sameSeat = preferred && campaign.generations.find(g => g.seats[preferred].version === workspaceVersion);
  if (sameSeat && preferred) return { seat: preferred, generation: sameSeat.generation };
  for (const g of campaign.generations) {
    const seat = SEAT_IDS.find(id => g.seats[id]?.version === workspaceVersion);
    if (seat) return { generation: g.generation, seat };
  }
}
export function resolveOfflineWorkspaceSnapshot(workspaceVersion: string, fallbackSeat: SeatId): SeatSnapshot {
  const match = resolveCampaignWorkspaceSeat({ generations }, workspaceVersion);
  if (match) return snapshot(match.generation, match.seat);
  const [prefix] = workspaceVersion.split('-');
  const seat = SEAT_IDS.find(id => id === prefix) ?? fallbackSeat;
  const generation = Number(/-g(\d+)$/.exec(workspaceVersion)?.[1] ?? 0);
  return snapshot(generations[generation] ? generation : 0, seat);
}
export const openingSeat: SeatId = SEAT_IDS[2];
