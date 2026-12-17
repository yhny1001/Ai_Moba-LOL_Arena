import { roleOf, seatsForSide } from '@arena/protocol';
import type {
  CoachPlaybook,
  LaneRole,
  SeatId,
  Side,
} from '@arena/protocol';
import type { WorkspaceFiles } from '@arena/sandbox';
import {
  clampStringList,
  createEmptyCoachMemory,
  extractJsonObject,
  extractMentionedMechanicsSlugs,
  formatNumberedSourceFiles,
  PUBLIC_ENGINE_INVARIANTS_FOR_REVIEW,
  selectReviewCoreFiles,
  summarizeMemory,
} from './bp-war-room.js';
import type {
  CoachMemory,
  IntermissionPlan,
  SeatCodeReview,
  SeatCodeReviewBug,
  WarRoomCallRecord,
  WarRoomChatClient,
  WarRoomChatResponse,
  WarRoomOperation,
} from './bp-war-room.js';
import type { MatchReviewEvidence, OpponentReplayFacts, SeatReviewFacts } from './diagnostics.js';
import { championSdkMechanicsBlock } from './lol-priors.js';

export type ReviewMode = 'quick' | 'full';
export type ReviewStance = 'rebut' | 'insist' | 'compromise' | 'yield';

export interface ReviewAuditFactCheck {
  metric: string;
  label: string;
  actualCount: number;
  detail: string;
}

export interface ReviewAccountabilityAudit {
  previousTeamNotesPresent: boolean;
  referencedAgreements: string[];
  factChecks: ReviewAuditFactCheck[];
  summary: string;
}

export interface ReviewR1Statement {
  seatId: SeatId;
  role: LaneRole;
  championId: string;
  selfCritique: string;
  suspectedCodeIssue: string;
  teammateRequest: string;
  coachFeedback?: string;
  proposedAgreement?: string;
  model: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface ReviewContradiction {
  seats: SeatId[];
  claimA: string;
  claimB: string;
  replayFact: string;
}

export interface ReviewR2Challenge {
  contradictions: ReviewContradiction[];
  targetedQuestions: Partial<Record<SeatId, string>>;
  coachCall: string;
  coachSelfCritique?: string;
  model: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface ReviewR3Response {
  seatId: SeatId;
  role: LaneRole;
  stance: ReviewStance;
  response: string;
  proposedAgreements: string[];
  model: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface ReviewR4Resolution {
  teamNotesMd: string;
  agreements: string[];
  codeActionItems: Partial<Record<SeatId, string[]>>;
  intermissionPlan: IntermissionPlan;
  codeReviews: Partial<Record<SeatId, SeatCodeReview>>;
  nextMemory: CoachMemory;
  model: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface TeamReviewResult {
  side: Side;
  squadName: string;
  mode: ReviewMode;
  gameNumber: number;
  bo5: number;
  accountabilityAudit: ReviewAccountabilityAudit;
  r1Statements: ReviewR1Statement[];
  r2Challenge: ReviewR2Challenge;
  r3Responses: ReviewR3Response[];
  r4Resolution: ReviewR4Resolution;
  calls: WarRoomCallRecord[];
  totalTokens: number;
  totalCostUsd: number;
}

export interface ReviewRoomResult {
  blue?: TeamReviewResult;
  red?: TeamReviewResult;
  calls: WarRoomCallRecord[];
  totalTokens: number;
  totalCostUsd: number;
}

export interface TeamReviewParams {
  side: Side;
  squadName?: string;
  mode: ReviewMode;
  gameNumber: number;
  bo5?: number;
  client: WarRoomChatClient;
  coachSlot: string;
  playerSlots: Readonly<Record<SeatId, string>>;
  evidence: MatchReviewEvidence;
  workspacesBySeat: Readonly<Record<SeatId, WorkspaceFiles>>;
  previousTeamNotes?: string;
  previousMemory?: CoachMemory;
  previousPlaybook?: CoachPlaybook;
  fearlessLocked?: readonly string[];
  seriesContextSummary?: string;
}

export interface ReviewRoomParams {
  mode: ReviewMode;
  gameNumber: number;
  bo5?: number;
  client: WarRoomChatClient;
  coachSlots: Readonly<Record<Side, string>>;
  playerSlots: Readonly<Record<SeatId, string>>;
  squadNames?: Readonly<Record<Side, string>>;
  evidence: MatchReviewEvidence;
  workspacesBySeat: Readonly<Record<SeatId, WorkspaceFiles>>;
  previousTeamNotes?: Partial<Record<Side, string>>;
  previousMemories?: Partial<Record<Side, CoachMemory>>;
  previousPlaybooks?: Partial<Record<Side, CoachPlaybook>>;
  fearlessLocked?: readonly string[];
  sides?: readonly Side[];
  seriesContextSummary?: string;
}

function parseTeamNotesAgreements(previousTeamNotes: string | undefined): string[] {
  if (!previousTeamNotes || !previousTeamNotes.trim()) return [];
  const lines = previousTeamNotes.split('\n').map((l) => l.trim());
  const agreements: string[] = [];
  for (const line of lines) {
    if (/^[-*]\s+/.test(line)) {
      const text = line.replace(/^[-*]\s+/, '').trim();
      if (text && !text.startsWith('[')) agreements.push(text.slice(0, 140));
    }
  }
  return agreements.slice(0, 8);
}

export function buildReviewAccountabilityAudit(
  side: Side,
  evidence: MatchReviewEvidence,
  previousTeamNotes?: string,
): ReviewAccountabilityAudit {
  const seats = seatsForSide(side);
  const seatFacts = seats.map((s) => evidence.seatTimelines[s]);
  const referencedAgreements = parseTeamNotesAgreements(previousTeamNotes);

  const commsSent = seatFacts.reduce((sum, f) => sum + f.comms.sentCount, 0);
  const contractsLocked = evidence.globalFacts.commsBySquad[side].contractsLocked;
  const wardsPlaced = seatFacts.reduce((sum, f) => sum + f.wardsPlaced, 0);
  const epicPitWards = evidence.globalFacts.preEpicWindows.reduce((sum, w) => sum + w.wardsNearPit[side], 0);
  const unusedFlashDeaths = seatFacts.reduce(
    (sum, f) => sum + f.deathsDetail.filter((d) => d.unusedSummoners.includes('flash')).length,
    0,
  );

  const opponentByRole = new Map<LaneRole, SeatReviewFacts>();
  for (const oppSeat of seatsForSide(side === 'blue' ? 'red' : 'blue')) {
    opponentByRole.set(roleOf(oppSeat), evidence.seatTimelines[oppSeat]);
  }
  const economyDiffParts = seats.map((s) => {
    const me = evidence.seatTimelines[s];
    const opp = opponentByRole.get(roleOf(s));
    if (!opp) return `${s}(${me.earnedGold}g)`;
    const csDiff = me.finalCs - opp.finalCs;
    const goldDiff = me.earnedGold - opp.earnedGold;
    const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
    return `${s}(${roleOf(s)}):CS${sign(csDiff)}/金${sign(goldDiff)}g`;
  });
  const totalGoldDiff = seats.reduce((acc, s) => {
    const me = evidence.seatTimelines[s];
    const opp = opponentByRole.get(roleOf(s));
    return acc + (me.earnedGold - (opp?.earnedGold ?? 0));
  }, 0);

  const factChecks: ReviewAuditFactCheck[] = [
    {
      metric: 'economy_conversion',
      label: '五路对位补刀与经济差',
      actualCount: totalGoldDiff,
      detail: `五路对位差 [${economyDiffParts.join(' | ')}]（全队经济差 ${totalGoldDiff >= 0 ? '+' : ''}${totalGoldDiff}g）`,
    },
    {
      metric: 'comms_sent',
      label: '队内信号与协同',
      actualCount: commsSent,
      detail: `本局全队发送通信 ${commsSent} 次，锁定契约 ${contractsLocked} 次`,
    },
    {
      metric: 'wards_placed',
      label: '全队插眼统计',
      actualCount: wardsPlaced,
      detail: `本局全队共插眼 ${wardsPlaced} 个（资源节点周边存活眼位合计 ${epicPitWards} 个）`,
    },
    {
      metric: 'unused_flash_deaths',
      label: '未交闪现阵亡次数',
      actualCount: unusedFlashDeaths,
      detail: `本局全队携可用闪现阵亡 ${unusedFlashDeaths} 次`,
    },
  ];

  const summary = previousTeamNotes?.trim()
    ? `对照上一局 team_notes.md（共提取 ${referencedAgreements.length} 条记录约定）核对本局录像事实：${factChecks.map((c) => c.detail).join('；')}。`
    : `首局无历史 team_notes.md 基线，本局客观录像基线：${factChecks.map((c) => c.detail).join('；')}。`;

  return {
    previousTeamNotesPresent: Boolean(previousTeamNotes && previousTeamNotes.trim()),
    referencedAgreements,
    factChecks,
    summary,
  };
}

function summarizeSeatFactsForPrompt(
  facts: SeatReviewFacts,
  oppFacts?: SeatReviewFacts,
  ownFiles?: WorkspaceFiles,
): string {
  const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  const ownItemsStr = facts.itemsBuilt?.length ? ` | 终局装备=[${facts.itemsBuilt.join(',')}]` : '';
  const oppItemsStr = oppFacts?.itemsBuilt?.length ? `, 对位装备=[${oppFacts.itemsBuilt.join(',')}]` : '';
  const oppCmp = oppFacts
    ? ` | 对位(${oppFacts.seatId} ${oppFacts.championId}): KDA=${oppFacts.kills}/${oppFacts.deaths}/${oppFacts.assists}, CS@10差=${facts.csAt10Min != null && oppFacts.csAt10Min != null ? sign(facts.csAt10Min - oppFacts.csAt10Min) : 'n/a'}, 总CS差=${sign(facts.finalCs - oppFacts.finalCs)}, 经济差=${sign(facts.earnedGold - oppFacts.earnedGold)}g, 伤害差=${sign(facts.damageDealt - oppFacts.damageDealt)}${oppItemsStr}`
    : '';
  const moduleFootprint = ownFiles
    ? Object.entries(ownFiles)
        .filter(([p]) => p.endsWith('.js') && !p.includes('/') && p !== 'roles.js' && p !== 'grapple-clearance.js' && p !== 'specialists.js')
        .map(([p, src]) => [p, src.split('\n').length] as const)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([p, n]) => `${p}:${n}行`)
        .join(', ')
    : '';
  const lines = [
    `席位=${facts.seatId}(职责=${roleOf(facts.seatId)}, 物理=${facts.physicalSeat}, 英雄=${facts.championId}, 对位=${facts.opponentChampionId}, 结果=${facts.won ? '胜' : '负'})`,
    `面板与对位差: KDA=${facts.kills}/${facts.deaths}/${facts.assists} | CS@10=${facts.csAt10Min ?? 'n/a'} | 总CS=${facts.finalCs} | 经济=${facts.earnedGold}g | 伤害=${facts.damageDealt} | 视野=${facts.visionScore}(插眼${facts.wardsPlaced}) | 故障=${facts.faultCount}${ownItemsStr}${oppCmp}`,
    `通信: 共发=${facts.comms.sentCount} (PROPOSE=${facts.comms.proposalsSent}, ACK=${facts.comms.acksSent}, REJECT=${facts.comms.rejectsSent}, SOS=${facts.comms.sosSent}, 锁契约=${facts.comms.contractsLocked})`,
  ];
  if (moduleFootprint) {
    lines.push(`当前工作区模块行数: ${moduleFootprint}`);
  }
  if (facts.deathsDetail.length) {
    lines.push(
      '阵亡事实: ' +
        facts.deathsDetail
          .slice(0, 6)
          .map(
            (d) =>
              `${Math.round(d.timeSec)}s@${d.zone}(击杀=${d.killerSeat ?? '塔/野'}, 未用召唤=[${d.unusedSummoners.join(',')}], 金币=${d.unspentGold ?? 0})`,
          )
          .join(' ; '),
    );
  }
  if (facts.preEpicPresence.length) {
    lines.push(
      '资源节点位置采样: ' +
        facts.preEpicPresence
          .map((p) => `${p.monster}@${Math.round(p.epicTimeSec)}s(-60s:${p.zone60sBefore}/${p.distanceToPit60sBefore}u, -30s:${p.zone30sBefore})`)
          .join(' ; '),
    );
  }
  if (facts.timeline.length) {
    lines.push('关键时间轴切片: ' + facts.timeline.slice(0, 14).map((t) => t.summary).join(' | '));
  }
  return lines.join('\n');
}

function summarizeOpponentFactsForPrompt(opp: OpponentReplayFacts): string {
  const pathStr = opp.junglePath.slice(0, 12).map((p) => `${Math.round(p.timeSec)}s:${p.zone}`).join('->') || '无采样';
  const wardsStr = `${opp.wardPlacements.length}个(${opp.wardPlacements.slice(0, 8).map((w) => `${w.seatId}@${w.zone}`).join(', ') || '无'})`;
  const gankDist = Object.entries(opp.gankDistribution.byWindow)
    .map(([win, n]) => `${win}:${n}`)
    .join('/');
  const summStr = opp.summonerCasts.slice(0, 10).map((s) => `${Math.round(s.timeSec)}s:${s.seatId}-${s.spell}`).join(', ') || '无';
  return [
    `对手打野动线采样: ${pathStr}`,
    `对手插眼分布: ${wardsStr}`,
    `对手Gank时间分布: [${gankDist}] (共${opp.gankDistribution.events.length}次)`,
    `对手召唤师技能使用: ${summStr}`,
  ].join('\n');
}

function clampMarkdownBytes(md: string, maxBytes = 16_384): string {
  if (Buffer.byteLength(md, 'utf8') <= maxBytes) return md;
  let out = md;
  while (Buffer.byteLength(out, 'utf8') > maxBytes - 64 && out.length > 0) {
    out = out.slice(0, Math.floor(out.length * 0.85));
  }
  return out + '\n\n*(truncated to fit workspace budget)*\n';
}

export function renderCoachStrategyMdFromObj(
  squadName: string,
  bo5: number,
  rawStrategy: unknown,
  rawMd: unknown,
  fallbackMd?: string,
): string | undefined {
  if (rawStrategy && typeof rawStrategy === 'object' && !Array.isArray(rawStrategy)) {
    const st = rawStrategy as Record<string, unknown>;
    const p1 = typeof st.firstSelectionPolicy === 'string' ? st.firstSelectionPolicy.trim() : '';
    const p2 = typeof st.banAndCounterPolicy === 'string' ? st.banAndCounterPolicy.trim() : '';
    const p3 = typeof st.fearlessDepthPolicy === 'string' ? st.fearlessDepthPolicy.trim() : '';
    const p4 = typeof st.playbookAlignmentPolicy === 'string' ? st.playbookAlignmentPolicy.trim() : '';
    if (p1 || p2 || p3 || p4) {
      const md = [
        `# ${squadName} 主教练自进化执教策略纲领 (BO5 #${bo5})`,
        '',
        '## 1. First Selection（选边 vs 先后手）博弈准则',
        p1 || '结合历史选边与首轮 6 Ban 实录动态决策。',
        '',
        '## 2. 首轮/次轮 Ban 位与后手康特位保护策略',
        p2 || '结合双方专精池保护核心对位并拆解对手体系。',
        '',
        '## 3. 全局无畏深水池（G3–G5）梯队储备',
        p3 || '按局数分层保护主力与二梯队专精组合。',
        '',
        '## 4. CoachPlaybook（强弱侧与收官姿态）动态匹配准则',
        p4 || '使 strongSide/weakSide/objectiveFocus/closingPosture 与当场五席英雄发力曲线严格对齐。',
        '',
      ].join('\n');
      return clampMarkdownBytes(md, 3_600);
    }
  }
  if (typeof rawMd === 'string' && rawMd.trim().length > 20) {
    return clampMarkdownBytes(rawMd.trim() + '\n', 3_600);
  }
  return fallbackMd;
}

function renderDefaultTeamNotesMd(params: {
  squadName: string;
  bo5: number;
  gameNumber: number;
  auditSummary: string;
  agreements: string[];
  codeActionItems: Partial<Record<SeatId, string[]>>;
  seats: readonly SeatId[];
}): string {
  const lines = [
    `# ${params.squadName} 队内复盘约定（BO5 #${params.bo5} · 第 ${params.gameNumber} 局赛后）`,
    '',
    '> 本文档由主教练在复盘会 R4 定案下发，选手仅只读参考，禁止修改或删除。',
    '',
    '## 上局约定事实核对',
    params.auditSummary,
    '',
    '## 本轮队内约定',
    ...(params.agreements.length ? params.agreements.map((a) => `- ${a}`) : ['- 史诗怪刷新前 60 秒提前清空兵线并同步信号集合']),
    '',
    '## 各席位代码行动项',
  ];
  for (const s of params.seats) {
    const items = params.codeActionItems[s] ?? [];
    lines.push(`- **${s} (${roleOf(s)})**: ${items.join('；') || '核对自身补刀、插眼与通信响应边界'}`);
  }
  return clampMarkdownBytes(lines.join('\n') + '\n');
}

function defaultIntermissionPlan(
  side: Side,
  squadName: string,
  gameNumber: number,
  coachModel: string,
  fallbackUsed: boolean,
  latencyMs: number,
): IntermissionPlan {
  return {
    side,
    squadName,
    coachModel,
    gameNumber: gameNumber + 1,
    lastGameRootCause: '依据本局客观录像事实调整强弱侧与资源落位。',
    fearlessPoolAlert: '核对无畏征召已锁英雄，优先保护核心摇摆点。',
    banAdjustments: [],
    exploitEnemyWeakness: '针对对手打野动线薄弱半区提前做河道视野。',
    protectOwnWeakness: '弱侧路稳健发育，史诗怪前 60 秒优先收线。',
    playbookPivot: {},
    lockerRoomCall: '按复盘会定下的 team_notes.md 约定执行通信与落位！',
    latencyMs,
    fallbackUsed,
  };
}

export async function runTeamReviewMeeting(params: TeamReviewParams): Promise<TeamReviewResult> {
  const {
    side,
    squadName = side === 'blue' ? 'USA' : 'CHN',
    mode,
    gameNumber,
    bo5 = 1,
    client,
    coachSlot,
    playerSlots,
    evidence,
    workspacesBySeat,
    previousTeamNotes,
    previousMemory = createEmptyCoachMemory(),
    previousPlaybook,
    fearlessLocked = [],
  } = params;

  const sideSeats = seatsForSide(side);
  const calls: WarRoomCallRecord[] = [];
  const trackingClient: WarRoomChatClient = {
    async complete(req) {
      const res = await client.complete(req);
      calls.push({
        side: req.side,
        speaker: req.speaker,
        operation: req.operation,
        model: res.model,
        baseUrl: res.baseUrl,
        usedFallback: res.usedFallback,
        latencyMs: res.latencyMs,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        reasoningTokens: res.reasoningTokens,
        totalTokens: res.totalTokens,
        costUsd: res.costUsd,
      });
      return res;
    },
  };

  // Step 0: Factual audit of previous team_notes.md against replay evidence
  const accountabilityAudit = buildReviewAccountabilityAudit(side, evidence, previousTeamNotes);
  const opponentSummary = summarizeOpponentFactsForPrompt(evidence.opponentFacts[side]);
  const globalFactsStr = [
    `比赛=${evidence.matchId} | 时长=${Math.round(evidence.globalFacts.durationSeconds)}s | 胜方=${evidence.globalFacts.winningSquad}`,
    `史诗怪时间轴: ${evidence.globalFacts.epicsTimeline.map((e) => `${Math.round(e.timeSec)}s:${e.creditedSquad}(${e.slayer})拿${e.monster}${e.stolen ? '[抢]' : ''}`).join(' ; ') || '无'}`,
    `破塔时间轴: ${evidence.globalFacts.structuresTimeline.slice(0, 8).map((s) => `${Math.round(s.timeSec)}s:${s.creditedSquad}破${s.structureId}`).join(' ; ') || '无'}`,
    `团战次数: ${evidence.globalFacts.teamfights.length}`,
    ...(evidence.globalFacts.closingTimeline ?? []),
  ].join('\n');

  const oppSeats = seatsForSide(side === 'blue' ? 'red' : 'blue');
  const oppByRole = new Map<LaneRole, SeatReviewFacts>(oppSeats.map((os) => [roleOf(os), evidence.seatTimelines[os]]));

  // R1: 5 players speak in parallel (each seat ONLY sees its own workspace & facts + team/opponent replay facts)
  const r1Statements = await Promise.all(
    sideSeats.map(async (seatId): Promise<ReviewR1Statement> => {
      const facts = evidence.seatTimelines[seatId];
      const oppFacts = oppByRole.get(roleOf(seatId));
      const ownFiles = workspacesBySeat[seatId] ?? {};
      const ownFileList = Object.keys(ownFiles)
        .filter((p) => p.endsWith('.js') && !p.includes('/'))
        .sort()
        .slice(0, 12);
      const ownNotes = ownFiles['notes.md']
        ? `\n[你的私人笔记与多局数据表 notes.md]\n${ownFiles['notes.md'].slice(0, mode === 'full' ? 3600 : 1200)}`
        : '';
      const teamNotesBlock = previousTeamNotes?.trim() ? `\n[上一局队内约定 team_notes.md]\n${previousTeamNotes.slice(0, 1200)}` : '';
      const seriesBlock = params.seriesContextSummary?.trim()
        ? `\n[本系列赛多局完整客观战报与BP/经济/资源记录]\n${params.seriesContextSummary.trim()}`
        : '';
      const prompt = [
        `你是 ${squadName} 队 ${seatId}(${roleOf(seatId)})，正在参加 BO5 #${bo5} 第 ${gameNumber} 局赛后复盘会（${mode} 模式 · R1 队员自述）。`,
        `不预设任何考核模板，请根据下方客观录像数据与你自己的代码结构，完全自主判断你认为真正的关键问题、代码冗余/冲突或战术改进方向（禁止打分）。`,
        seriesBlock,
        `\n[开场事实核对]\n${accountabilityAudit.summary}`,
        `\n[全局录像事实]\n${globalFactsStr}`,
        `\n[你的客观录像与对位差]\n${summarizeSeatFactsForPrompt(facts, oppFacts, ownFiles)}`,
        `\n[对手公开录像事实]\n${opponentSummary}`,
        `\n[你的核心文件清单] ${ownFileList.join(', ')}`,
        teamNotesBlock,
        ownNotes,
        `\n请只输出严格 JSON（不加代码块）：`,
        mode === 'quick'
          ? `{"selfCritique":"1-2句我本局哪里做错了（带时间/事实）","suspectedCodeIssue":"1-2句我代码哪段逻辑有问题","teammateRequest":"1句需要队友怎么配合","coachFeedback":"1句对本局主教练选边先后手/BP顺位保护/战术板强弱侧配置的真实反馈","proposedAgreement":"1句建议队内约定"}`
          : `{"selfCritique":"1-2句我本局哪里做错了（带时间/事实）","suspectedCodeIssue":"1-2句我代码哪段逻辑有问题","teammateRequest":"1句需要队友怎么配合","coachFeedback":"1句对本局主教练选边先后手/BP顺位保护/战术板强弱侧配置的真实反馈"}`,
      ]
        .filter(Boolean)
        .join('\n');

      const t0 = Date.now();
      try {
        const res = await trackingClient.complete({
          slot: playerSlots[seatId],
          side,
          speaker: seatId,
          operation: 'review_r1_player',
          messages: [{ role: 'user', content: prompt }],
          reasoningEffort: mode === 'quick' ? 'low' : 'medium',
        });
        const obj = extractJsonObject(res.content);
        const proposedAgreement =
          typeof obj.proposedAgreement === 'string' && obj.proposedAgreement.trim()
            ? obj.proposedAgreement.trim().slice(0, 160)
            : undefined;
        const coachFeedback =
          typeof obj.coachFeedback === 'string' && obj.coachFeedback.trim()
            ? obj.coachFeedback.trim().slice(0, 220)
            : undefined;
        return {
          seatId,
          role: roleOf(seatId),
          championId: facts.championId,
          selfCritique:
            typeof obj.selfCritique === 'string' && obj.selfCritique.trim()
              ? obj.selfCritique.trim().slice(0, 280)
              : `${seatId} 本局阵亡 ${facts.deaths} 次，插眼 ${facts.wardsPlaced} 个。`,
          suspectedCodeIssue:
            typeof obj.suspectedCodeIssue === 'string' && obj.suspectedCodeIssue.trim()
              ? obj.suspectedCodeIssue.trim().slice(0, 280)
              : `需核查 ${seatId} 补刀、回城时机与信号响应分支。`,
          teammateRequest:
            typeof obj.teammateRequest === 'string' && obj.teammateRequest.trim()
              ? obj.teammateRequest.trim().slice(0, 200)
              : '史诗怪刷新前 60 秒提前通过 PROPOSE 同步位置。',
          ...(coachFeedback ? { coachFeedback } : {}),
          ...(proposedAgreement ? { proposedAgreement } : {}),
          model: res.model,
          latencyMs: res.latencyMs,
          costUsd: res.costUsd ?? 0,
          fallbackUsed: res.usedFallback,
        };
      } catch {
        return {
          seatId,
          role: roleOf(seatId),
          championId: facts.championId,
          selfCritique: `${seatId} 本局 KDA ${facts.kills}/${facts.deaths}/${facts.assists}，插眼 ${facts.wardsPlaced} 个。`,
          suspectedCodeIssue: `核查 base.js / comms.js 中资源落位与撤退触发条件。`,
          teammateRequest: '大龙与小龙刷新前 60 秒提前发信号集合。',
          ...(mode === 'quick' ? { proposedAgreement: '史诗怪前 60 秒全队优先收线并提前落位河道。' } : {}),
          model: 'fallback',
          latencyMs: Date.now() - t0,
          costUsd: 0,
          fallbackUsed: true,
        };
      }
    }),
  );

  // R2: Coach challenges players, checks contradictions against replay facts, names seats
  const r2SummaryLines = r1Statements.map(
    (s) =>
      `- ${s.seatId}(${s.role}, ${s.championId}): 自述="${s.selfCritique}" | 自查代码="${s.suspectedCodeIssue}" | 诉求="${s.teammateRequest}"${s.coachFeedback ? ` | 对教练BP/战术板反馈="${s.coachFeedback}"` : ''}${s.proposedAgreement ? ` | 拟议约定="${s.proposedAgreement}"` : ''}`,
  );
  const allTeamSeatSummaries = sideSeats
    .map((s) => summarizeSeatFactsForPrompt(evidence.seatTimelines[s], oppByRole.get(roleOf(s)), workspacesBySeat[s]))
    .join('\n\n');
  const seriesContextBlock = params.seriesContextSummary?.trim()
    ? `\n[本系列赛多局完整客观战报与BP/经济/资源记录]\n${params.seriesContextSummary.trim()}`
    : '';
  const prevBookForR2 = previousPlaybook
    ? `\n[本局你作为主教练下发的战术板 CoachPlaybook] strongSide=${previousPlaybook.strongSide}, weakSide=${previousPlaybook.weakSide}, objectiveFocus=${previousPlaybook.objectiveFocus}, teamfightStyle=${previousPlaybook.teamfightStyle}, closingPosture=${previousPlaybook.closingPosture ?? 'calculated'}`
    : '';
  const r2Prompt = [
    `你是 ${squadName} 队主教练，正在主持 BO5 #${bo5} 第 ${gameNumber} 局赛后复盘会（${mode} 模式 · R2 教练自我复盘 + 问题诊断与追问）。`,
    `没有任何预设考核指标或硬编码战术标准：请你作为主教练完全基于客观录像数据与五名队员自述，既要指出场上核心问题并追问各席位，也必须诚实复盘**你自己本局在选边/先后手抉择、首轮/次轮 Ban 位与康特位留存、以及 CoachPlaybook 强弱侧/收官姿态配置**上的得失（禁止打分）。`,
    seriesContextBlock,
    prevBookForR2,
    `\n[开场事实核对]\n${accountabilityAudit.summary}`,
    `\n[全局录像事实]\n${globalFactsStr}`,
    `\n[本队五席客观事实]\n${allTeamSeatSummaries}`,
    `\n[对手公开录像事实]\n${opponentSummary}`,
    `\n[R1 五名队员自述与对教练BP反馈]\n${r2SummaryLines.join('\n')}`,
    `\n请只输出严格 JSON（不加代码块）：`,
    `{"coachSelfCritique":"1-3句主教练对自己本局选边先后手、Ban/Pick顺位与康特保护、CoachPlaybook强弱侧/收官姿态的自我复盘","contradictions":[{"seats":["${sideSeats[1]}","${sideSeats[4]}"],"claimA":"一方说法","claimB":"另一方说法或录像反例","replayFact":"客观录像事实计数/时间戳"}],"targetedQuestions":{${sideSeats.map((s) => `"${s}":"针对${s}的1句点名追问"`).join(',')}},"coachCall":"2句教练追问总结"}`,
  ].join('\n');

  const r2Challenge: ReviewR2Challenge = await (async () => {
    const t0 = Date.now();
    try {
      const res = await trackingClient.complete({
        slot: coachSlot,
        side,
        speaker: 'coach',
        operation: 'review_r2_coach',
        messages: [{ role: 'user', content: r2Prompt }],
        reasoningEffort: mode === 'quick' ? 'low' : 'medium',
      });
      const obj = extractJsonObject(res.content);
      const rawContradictions = Array.isArray(obj.contradictions) ? obj.contradictions : [];
      const contradictions: ReviewContradiction[] = rawContradictions
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .slice(0, 5)
        .map((c) => {
          const seats = Array.isArray(c.seats)
            ? c.seats.filter((x): x is SeatId => typeof x === 'string' && (sideSeats as readonly SeatId[]).includes(x as SeatId))
            : [];
          return {
            seats: seats.length ? seats : [sideSeats[1]!, sideSeats[4]!],
            claimA: typeof c.claimA === 'string' ? c.claimA.trim().slice(0, 200) : '',
            claimB: typeof c.claimB === 'string' ? c.claimB.trim().slice(0, 200) : '',
            replayFact: typeof c.replayFact === 'string' ? c.replayFact.trim().slice(0, 240) : '',
          };
        })
        .filter((c) => c.replayFact.length > 0 || c.claimA.length > 0);
      const rawQs =
        obj.targetedQuestions && typeof obj.targetedQuestions === 'object'
          ? (obj.targetedQuestions as Record<string, unknown>)
          : {};
      const targetedQuestions: Partial<Record<SeatId, string>> = {};
      for (const s of sideSeats) {
        if (typeof rawQs[s] === 'string' && rawQs[s].trim()) {
          targetedQuestions[s] = rawQs[s].trim().slice(0, 220);
        }
      }
      const coachSelfCritique =
        typeof obj.coachSelfCritique === 'string' && obj.coachSelfCritique.trim()
          ? obj.coachSelfCritique.trim().slice(0, 420)
          : undefined;
      return {
        contradictions,
        targetedQuestions,
        coachCall:
          typeof obj.coachCall === 'string' && obj.coachCall.trim()
            ? obj.coachCall.trim().slice(0, 260)
            : '核对信号发送与龙坑前 60s 落位事实。',
        ...(coachSelfCritique ? { coachSelfCritique } : {}),
        model: res.model,
        latencyMs: res.latencyMs,
        costUsd: res.costUsd ?? 0,
        fallbackUsed: res.usedFallback,
      };
    } catch {
      return {
        contradictions: [
          {
            seats: [sideSeats[1]!, sideSeats[4]!],
            claimA: r1Statements[1]!.teammateRequest,
            claimB: r1Statements[4]!.selfCritique,
            replayFact: `本局全队通信 ${evidence.globalFacts.commsBySquad[side].messages} 次，锁契约 ${evidence.globalFacts.commsBySquad[side].contractsLocked} 次。`,
          },
        ],
        targetedQuestions: Object.fromEntries(sideSeats.map((s) => [s, `请核对 ${s} 史诗前 60 秒落位与信号响应。`])),
        coachCall: '各席对照录像事实确认通信与落位约定。',
        model: 'fallback',
        latencyMs: Date.now() - t0,
        costUsd: 0,
        fallbackUsed: true,
      };
    }
  })();

  // R3: In 'full' mode, 5 players respond in parallel (insist | compromise | yield + proposedAgreements).
  // In 'quick' mode, R2/R3 are streamlined (skip extra 5 player LLM calls to keep inter-game turnaround fast).
  const r3Responses: ReviewR3Response[] =
    mode === 'quick'
      ? []
      : await Promise.all(
          sideSeats.map(async (seatId): Promise<ReviewR3Response> => {
            const ownContradictions = r2Challenge.contradictions.filter((c) => c.seats.includes(seatId));
            const coachQ = r2Challenge.targetedQuestions[seatId] ?? r2Challenge.coachCall;
            const ownR1 = r1Statements.find((r) => r.seatId === seatId)!;
            const ownFactsStr = summarizeSeatFactsForPrompt(
              evidence.seatTimelines[seatId],
              oppByRole.get(roleOf(seatId)),
              workspacesBySeat[seatId],
            );
            const prompt = [
              `你是 ${squadName} 队 ${seatId}(${roleOf(seatId)})，正在复盘会 R3 回应主教练的问题诊断与追问。`,
              `你有完全独立的判断权：教练的说法未必对。请对照你自己的客观数据与代码判断——若认同教练则选 yield 或 compromise；若认为教练抓错了重点、提出的方案不合理或与你的位置/代码实际相悖，请直接选 rebut 或 insist 据理反驳，并提出你自己的改进或代码简化方案。`,
              seriesContextBlock,
              `你的客观数据与模块行数:\n${ownFactsStr}`,
              `你的 R1 自述: 自查=${ownR1.selfCritique} | 代码=${ownR1.suspectedCodeIssue} | 诉求=${ownR1.teammateRequest}${ownR1.coachFeedback ? ` | 对教练BP反馈=${ownR1.coachFeedback}` : ''}`,
              r2Challenge.coachSelfCritique ? `主教练 R2 自我复盘: ${r2Challenge.coachSelfCritique}` : '',
              `主教练 R2 追问: ${coachQ}`,
              ownContradictions.length
                ? `涉及你的矛盾点:\n${ownContradictions.map((c) => `- [${c.seats.join('/')}] ${c.claimA} vs ${c.claimB} (录像事实: ${c.replayFact})`).join('\n')}`
                : '',
              `请只输出严格 JSON（不加代码块）：`,
              `{"stance":"rebut|insist|compromise|yield","response":"1-3句独立回应或反驳","proposedAgreements":["1-2条你主张的队内约定"]}`,
            ]
              .filter(Boolean)
              .join('\n');

            const t0 = Date.now();
            try {
              const res = await trackingClient.complete({
                slot: playerSlots[seatId],
                side,
                speaker: seatId,
                operation: 'review_r3_player',
                messages: [{ role: 'user', content: prompt }],
                reasoningEffort: 'medium',
              });
              const obj = extractJsonObject(res.content);
              const stance: ReviewStance =
                obj.stance === 'rebut' || obj.stance === 'insist' || obj.stance === 'compromise' || obj.stance === 'yield'
                  ? obj.stance
                  : 'compromise';
              return {
                seatId,
                role: roleOf(seatId),
                stance,
                response:
                  typeof obj.response === 'string' && obj.response.trim()
                    ? obj.response.trim().slice(0, 240)
                    : '认可录像事实，同意调整协同与代码条件。',
                proposedAgreements: clampStringList(obj.proposedAgreements, 3, 140, [
                  '史诗怪前 60 秒发送 PROPOSE/PING 并提前向河道靠拢。',
                ]),
                model: res.model,
                latencyMs: res.latencyMs,
                costUsd: res.costUsd ?? 0,
                fallbackUsed: res.usedFallback,
              };
            } catch {
              return {
                seatId,
                role: roleOf(seatId),
                stance: 'compromise',
                response: '同意对照录像事实调整信号与落位逻辑。',
                proposedAgreements: ['史诗怪刷新前 60 秒提前收线并发送集结信号。'],
                model: 'fallback',
                latencyMs: Date.now() - t0,
                costUsd: 0,
                fallbackUsed: true,
              };
            }
          }),
        );

  // R4: Coach finalizes 4-piece deliverable (team_notes.md, codeActionItems, intermissionPlan, codeReviews)
  const coreFilesBySeat = Object.fromEntries(
    sideSeats.map((s) => [s, selectReviewCoreFiles(workspacesBySeat[s] ?? {})]),
  ) as Record<SeatId, Array<[string, string]>>;
  const codeBlockForR4 = sideSeats
    .map((s) => {
      const files = coreFilesBySeat[s].slice(0, mode === 'quick' ? 4 : 9);
      const maxLinesPerFile = mode === 'quick' ? 90 : 280;
      const compactFiles = files.map(([p, src]) => [p, src.split('\n').slice(0, maxLinesPerFile).join('\n')] as [string, string]);
      return `### Seat ${s} (${roleOf(s)})\n${formatNumberedSourceFiles(compactFiles)}`;
    })
    .join('\n\n');

  const r3Lines = r3Responses.length
    ? r3Responses.map((r) => `- ${r.seatId}: [${r.stance}] ${r.response} | 提议约定=[${r.proposedAgreements.join('; ')}]`).join('\n')
    : r1Statements
        .map((r) => `- ${r.seatId}: ${r.proposedAgreement ?? r.teammateRequest}`)
        .join('\n');

  const prevBookStr = previousPlaybook
    ? `strongSide=${previousPlaybook.strongSide}, weakSide=${previousPlaybook.weakSide}, objectiveFocus=${previousPlaybook.objectiveFocus}, teamfightStyle=${previousPlaybook.teamfightStyle}`
    : '无';
  const mechanicsSlugs = extractMentionedMechanicsSlugs(allTeamSeatSummaries + '\n' + globalFactsStr);

  const r4Prompt = [
    `你是 ${squadName} 队主教练，正在主持 BO5 #${bo5} 第 ${gameNumber} 局赛后复盘会（${mode} 模式 · R4 教练最终决议与代码审查）。`,
    `不设任何预设套路，严禁打分：请综合客观录像数据、五名队员在 R3 的回应与反驳、以及下方五席真实源码，自主敲定本队核心战术约定（team_notes.md）、下局针对部署（intermissionPlan）与各席代码审查意见（codeReviews：可自行判断是需要修复缺陷、调整策略，还是拆解简化历史遗留的冗余脚手架）。若队员在 R3 的反驳有事实与逻辑支撑，应予尊重采纳。`,
    seriesContextBlock,
    `\n[开场事实核对]\n${accountabilityAudit.summary}`,
    `\n[R1 队员自述]\n${r2SummaryLines.join('\n')}`,
    `\n[R2 教练追问与矛盾]\n${r2Challenge.coachCall}\n${r2Challenge.contradictions.map((c) => `- [${c.seats.join('/')}] ${c.replayFact}`).join('\n')}`,
    `\n[R3 队员回应与拟定约定]\n${r3Lines}`,
    `\n[历史教练记忆]\n${summarizeMemory(previousMemory)}`,
    `\n[上一局战术板] ${prevBookStr}`,
    r2Challenge.coachSelfCritique ? `\n[你作为主教练在 R2 的自我复盘] ${r2Challenge.coachSelfCritique}` : '',
    `\n[无畏征召已锁英雄] ${fearlessLocked.join(', ') || '无'}`,
    `\n${PUBLIC_ENGINE_INVARIANTS_FOR_REVIEW}`,
    championSdkMechanicsBlock(mechanicsSlugs),
    `\n[本队五席源码片段（已附行号，严禁越队泄露）]\n${codeBlockForR4}`,
    `\n请只输出严格 JSON（不加代码块；字符串内部引用请用「」或单引号，避免未转义英文双引号；同时在 nextMemory.coachStrategy 中迭代更新你作为主教练自己的四维执教策略纲领）：`,
    `{"agreements":["3-5条队内共同遵守的客观约定"],"teamNotesMd":"简洁 team_notes 正文（换行用 \\n）","codeActionItems":{${sideSeats.map((s) => `"${s}":["1-3条具体代码行动项"]`).join(',')}},"intermissionPlan":{"lastGameRootCause":"1-2句本局胜负根因","fearlessPoolAlert":"1句无畏池提醒","banAdjustments":["1-3个针对Ban"],"exploitEnemyWeakness":"1-2句针对对手弱点","protectOwnWeakness":"1-2句护短方案","playbookPivot":{"strongSide":"top|mid|bot","weakSide":"top|mid|bot","objectiveFocus":"dragon_soul_first|herald_plates_first|scale_for_late","teamfightStyle":"front_to_back|dive_backline|poke_and_disengage|split_1_3_1"},"lockerRoomCall":"1-2句赛间定调喊话"},"codeReviews":{${sideSeats.map((s) => `"${s}":{"bugs":[{"file":"index.js","lines":"L1-L20","severity":"P0","symptom":"客观录像症状","rootCause":"精确代码原因","exactFixSteps":"修改步骤"}],"keepWorking":"保留正常工作部分","codeReviewDirective":"1-2句审码总指令"}`).join(',')}},"nextMemory":{"mustBanOpponents":["最多6个"],"trustedComps":["最多5条"],"teamWeaknesses":["最多4条"],"playerTrustNotes":{${sideSeats.map((s) => `"${s}":"1句客观验收记录"`).join(',')}},"seriesNotes":["最多3条"],"coachSelfCritique":"1-2句主教练本轮选边/BP/战术板自我复盘","coachStrategy":{"firstSelectionPolicy":"2-3句选边与先后手抉择准则","banAndCounterPolicy":"2-3句Ban位与五楼康特保护策略","fearlessDepthPolicy":"1-2句无畏深水池储备策略","playbookAlignmentPolicy":"2-3句CoachPlaybook强弱侧与收官姿态匹配准则"}}}`,
  ]
    .filter(Boolean)
    .join('\n');

  const r4Resolution: ReviewR4Resolution = await (async () => {
    const t0 = Date.now();
    try {
      let res: WarRoomChatResponse | undefined;
      let obj: Record<string, unknown> = {};
      for (let attempt = 0; attempt < 2; attempt++) {
        res = await trackingClient.complete({
          slot: coachSlot,
          side,
          speaker: 'coach',
          operation: 'review_r4_coach',
          messages:
            attempt === 0
              ? [{ role: 'user', content: r4Prompt }]
              : [
                  { role: 'user', content: r4Prompt },
                  {
                    role: 'user',
                    content:
                      '上一次返回未能解析出包含 agreements 与 codeReviews 的合法 JSON 对象。请只输出单个严格闭合的 JSON 对象（teamNotesMd 内部换行必须转义为 \\n，禁止输出代码块或额外说明文字）。',
                  },
                ],
          reasoningEffort: mode === 'quick' ? 'low' : 'medium',
          totalTimeoutMs: 240_000,
        });
        try {
          const parsed = extractJsonObject(res.content);
          if (
            Array.isArray(parsed.agreements) ||
            (parsed.codeReviews && typeof parsed.codeReviews === 'object' && Object.keys(parsed.codeReviews as object).length > 0)
          ) {
            obj = parsed;
            break;
          }
        } catch {
          if (attempt === 1) throw new Error('R4 JSON parse failed after retry');
        }
        if (attempt === 1 && Object.keys(obj).length === 0) {
          throw new Error('R4 JSON missing agreements/codeReviews after retry');
        }
      }
      if (!res) throw new Error('Missing R4 response');
      const agreements = clampStringList(obj.agreements, 6, 160, [
        '史诗怪刷新前 60 秒提前收线并通过 PROPOSE/PING 协调落位。',
        '保留可用闪现与主动装应对关键控制，不盲目单人越河道。',
      ]);

      const rawActions =
        obj.codeActionItems && typeof obj.codeActionItems === 'object'
          ? (obj.codeActionItems as Record<string, unknown>)
          : {};
      const codeActionItems: Partial<Record<SeatId, string[]>> = {};
      for (const s of sideSeats) {
        codeActionItems[s] = clampStringList(rawActions[s], 4, 220, [
          `对照录像事实核查 ${s} 补刀、视野与信号协同分支。`,
        ]);
      }

      const rawPlan =
        obj.intermissionPlan && typeof obj.intermissionPlan === 'object'
          ? (obj.intermissionPlan as Record<string, unknown>)
          : {};
      const rawPivot =
        rawPlan.playbookPivot && typeof rawPlan.playbookPivot === 'object'
          ? (rawPlan.playbookPivot as Record<string, unknown>)
          : {};
      const validLane = (v: unknown): 'top' | 'mid' | 'bot' | undefined =>
        v === 'top' || v === 'mid' || v === 'bot' ? v : undefined;
      const validObj = (v: unknown): CoachPlaybook['objectiveFocus'] | undefined =>
        v === 'dragon_soul_first' || v === 'herald_plates_first' || v === 'scale_for_late' ? v : undefined;
      const validStyle = (v: unknown): CoachPlaybook['teamfightStyle'] | undefined =>
        v === 'front_to_back' || v === 'dive_backline' || v === 'poke_and_disengage' || v === 'split_1_3_1'
          ? v
          : undefined;
      const intermissionPlan: IntermissionPlan = {
        side,
        squadName,
        coachModel: res.model,
        gameNumber: gameNumber + 1,
        lastGameRootCause:
          typeof rawPlan.lastGameRootCause === 'string' && rawPlan.lastGameRootCause.trim()
            ? rawPlan.lastGameRootCause.trim().slice(0, 260)
            : '依据本局客观录像事实调整强弱侧与资源落位。',
        fearlessPoolAlert:
          typeof rawPlan.fearlessPoolAlert === 'string' && rawPlan.fearlessPoolAlert.trim()
            ? rawPlan.fearlessPoolAlert.trim().slice(0, 240)
            : '关注无畏征召剩余英雄池。',
        banAdjustments: clampStringList(rawPlan.banAdjustments, 4, 60, []),
        exploitEnemyWeakness:
          typeof rawPlan.exploitEnemyWeakness === 'string' && rawPlan.exploitEnemyWeakness.trim()
            ? rawPlan.exploitEnemyWeakness.trim().slice(0, 240)
            : '针对对手打野动线与视野盲区主动施压。',
        protectOwnWeakness:
          typeof rawPlan.protectOwnWeakness === 'string' && rawPlan.protectOwnWeakness.trim()
            ? rawPlan.protectOwnWeakness.trim().slice(0, 240)
            : '给弱侧配置高容错英雄并加强河道视野。',
        playbookPivot: {
          ...(validLane(rawPivot.strongSide) ? { strongSide: validLane(rawPivot.strongSide) } : {}),
          ...(validLane(rawPivot.weakSide) ? { weakSide: validLane(rawPivot.weakSide) } : {}),
          ...(validObj(rawPivot.objectiveFocus) ? { objectiveFocus: validObj(rawPivot.objectiveFocus) } : {}),
          ...(validStyle(rawPivot.teamfightStyle) ? { teamfightStyle: validStyle(rawPivot.teamfightStyle) } : {}),
        },
        lockerRoomCall:
          typeof rawPlan.lockerRoomCall === 'string' && rawPlan.lockerRoomCall.trim()
            ? rawPlan.lockerRoomCall.trim().slice(0, 260)
            : '按 team_notes.md 约定执行协同与落位！',
        latencyMs: res.latencyMs,
        fallbackUsed: res.usedFallback,
      };

      const rawReviews =
        obj.codeReviews && typeof obj.codeReviews === 'object'
          ? (obj.codeReviews as Record<string, unknown>)
          : {};
      const codeReviews: Partial<Record<SeatId, SeatCodeReview>> = {};
      for (const s of sideSeats) {
        const rr =
          rawReviews[s] && typeof rawReviews[s] === 'object'
            ? (rawReviews[s] as Record<string, unknown>)
            : {};
        const rawBugs = Array.isArray(rr.bugs) ? rr.bugs : [];
        const bugs: SeatCodeReviewBug[] = rawBugs
          .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
          .slice(0, 6)
          .map((b) => ({
            file: typeof b.file === 'string' && b.file.trim() ? b.file.trim().slice(0, 64) : 'index.js',
            lines: typeof b.lines === 'string' && b.lines.trim() ? b.lines.trim().slice(0, 48) : 'n/a',
            severity: b.severity === 'P1' ? ('P1' as const) : ('P0' as const),
            symptom: typeof b.symptom === 'string' ? b.symptom.trim().slice(0, 260) : '',
            rootCause: typeof b.rootCause === 'string' ? b.rootCause.trim().slice(0, 420) : '',
            exactFixSteps: typeof b.exactFixSteps === 'string' ? b.exactFixSteps.trim().slice(0, 520) : '',
          }))
          .filter((b) => b.rootCause.length > 0 || b.exactFixSteps.length > 0);
        const keepWorking =
          typeof rr.keepWorking === 'string' && rr.keepWorking.trim() ? rr.keepWorking.trim().slice(0, 320) : '';
        const codeReviewDirective =
          typeof rr.codeReviewDirective === 'string' && rr.codeReviewDirective.trim()
            ? rr.codeReviewDirective.trim().slice(0, 900)
            : (codeActionItems[s] ?? []).join('；');
        codeReviews[s] = {
          seatId: s,
          side,
          squadName,
          coachModel: res.model,
          bo5,
          reviewedFiles: coreFilesBySeat[s].map(([p]) => p),
          bugs,
          keepWorking,
          codeReviewDirective,
          latencyMs: res.latencyMs,
          costUsd: res.costUsd ?? 0,
          fallbackUsed: res.usedFallback,
        };
      }

      const rawMem =
        obj.nextMemory && typeof obj.nextMemory === 'object'
          ? (obj.nextMemory as Record<string, unknown>)
          : {};
      const rawTrust =
        rawMem.playerTrustNotes && typeof rawMem.playerTrustNotes === 'object'
          ? (rawMem.playerTrustNotes as Record<string, unknown>)
          : {};
      const playerTrustNotes: Partial<Record<SeatId, string>> = { ...previousMemory.playerTrustNotes };
      for (const s of sideSeats) {
        if (typeof rawTrust[s] === 'string' && rawTrust[s].trim()) {
          playerTrustNotes[s] = rawTrust[s].trim().slice(0, 160);
        }
      }
      const rawCoachStrategy = renderCoachStrategyMdFromObj(
        squadName,
        bo5,
        rawMem.coachStrategy ?? obj.coachStrategy,
        rawMem.coachStrategyMd ?? obj.coachStrategyMd,
        previousMemory.coachStrategyMd,
      );
      const rawCoachSelfCritique =
        typeof rawMem.coachSelfCritique === 'string' && rawMem.coachSelfCritique.trim()
          ? rawMem.coachSelfCritique.trim().slice(0, 420)
          : r2Challenge.coachSelfCritique ?? previousMemory.coachSelfCritique;
      const nextMemory: CoachMemory =
        mode === 'full'
          ? {
              updatedAtBo5: bo5,
              mustBanOpponents: clampStringList(rawMem.mustBanOpponents, 6, 80, previousMemory.mustBanOpponents),
              trustedComps: clampStringList(rawMem.trustedComps, 5, 110, previousMemory.trustedComps),
              teamWeaknesses: clampStringList(rawMem.teamWeaknesses, 4, 120, previousMemory.teamWeaknesses),
              playerTrustNotes,
              seriesNotes: clampStringList(rawMem.seriesNotes, 3, 120, previousMemory.seriesNotes),
              ...(rawCoachSelfCritique ? { coachSelfCritique: rawCoachSelfCritique } : {}),
              ...(rawCoachStrategy ? { coachStrategyMd: rawCoachStrategy } : {}),
            }
          : previousMemory;

      const teamNotesMd =
        typeof obj.teamNotesMd === 'string' && obj.teamNotesMd.trim()
          ? clampMarkdownBytes(obj.teamNotesMd.trim() + '\n')
          : renderDefaultTeamNotesMd({
              squadName,
              bo5,
              gameNumber,
              auditSummary: accountabilityAudit.summary,
              agreements,
              codeActionItems,
              seats: sideSeats,
            });

      return {
        teamNotesMd,
        agreements,
        codeActionItems,
        intermissionPlan,
        codeReviews,
        nextMemory,
        model: res.model,
        latencyMs: res.latencyMs,
        costUsd: res.costUsd ?? 0,
        fallbackUsed: res.usedFallback,
      };
    } catch {
      const agreements = [
        '史诗怪刷新前 60 秒提前收线并通过 PROPOSE/PING 协调落位。',
        '根据对手打野动线在河道关键点位保持有效眼位。',
      ];
      const codeActionItems: Partial<Record<SeatId, string[]>> = {};
      const codeReviews: Partial<Record<SeatId, SeatCodeReview>> = {};
      for (const s of sideSeats) {
        codeActionItems[s] = ['核查资源前 60 秒集结与技能施放时机。'];
        codeReviews[s] = {
          seatId: s,
          side,
          squadName,
          coachModel: 'fallback',
          bo5,
          reviewedFiles: coreFilesBySeat[s].map(([p]) => p),
          bugs: [],
          keepWorking: '',
          codeReviewDirective: codeActionItems[s]!.join('；'),
          latencyMs: 0,
          costUsd: 0,
          fallbackUsed: true,
        };
      }
      return {
        teamNotesMd: renderDefaultTeamNotesMd({
          squadName,
          bo5,
          gameNumber,
          auditSummary: accountabilityAudit.summary,
          agreements,
          codeActionItems,
          seats: sideSeats,
        }),
        agreements,
        codeActionItems,
        intermissionPlan: defaultIntermissionPlan(side, squadName, gameNumber, 'fallback', true, Date.now() - t0),
        codeReviews,
        nextMemory: previousMemory,
        model: 'fallback',
        latencyMs: Date.now() - t0,
        costUsd: 0,
        fallbackUsed: true,
      };
    }
  })();

  const totalTokens = calls.reduce((sum, c) => sum + (c.totalTokens ?? 0), 0);
  const totalCostUsd = calls.reduce((sum, c) => sum + (c.costUsd ?? 0), 0);
  return {
    side,
    squadName,
    mode,
    gameNumber,
    bo5,
    accountabilityAudit,
    r1Statements,
    r2Challenge,
    r3Responses,
    r4Resolution,
    calls,
    totalTokens,
    totalCostUsd,
  };
}

export async function runReviewRoom(params: ReviewRoomParams): Promise<ReviewRoomResult> {
  const targetSides = params.sides ?? (['blue', 'red'] as const);
  const squadNames = params.squadNames ?? { blue: 'USA', red: 'CHN' };
  const results = await Promise.all(
    targetSides.map((side) =>
      runTeamReviewMeeting({
        side,
        squadName: squadNames[side],
        mode: params.mode,
        gameNumber: params.gameNumber,
        bo5: params.bo5,
        client: params.client,
        coachSlot: params.coachSlots[side],
        playerSlots: params.playerSlots,
        evidence: params.evidence,
        workspacesBySeat: params.workspacesBySeat,
        previousTeamNotes: params.previousTeamNotes?.[side],
        previousMemory: params.previousMemories?.[side],
        previousPlaybook: params.previousPlaybooks?.[side],
        fearlessLocked: params.fearlessLocked,
        seriesContextSummary: params.seriesContextSummary,
      }),
    ),
  );
  const blue = results.find((r) => r.side === 'blue');
  const red = results.find((r) => r.side === 'red');
  const calls = results.flatMap((r) => r.calls);
  return {
    ...(blue ? { blue } : {}),
    ...(red ? { red } : {}),
    calls,
    totalTokens: calls.reduce((sum, c) => sum + (c.totalTokens ?? 0), 0),
    totalCostUsd: calls.reduce((sum, c) => sum + (c.costUsd ?? 0), 0),
  };
}

export function formatReviewForSeat(review: TeamReviewResult | undefined, seatId: SeatId): string {
  if (!review) return '';
  const r1 = review.r1Statements.find((s) => s.seatId === seatId);
  const r3 = review.r3Responses.find((s) => s.seatId === seatId);
  const actions = review.r4Resolution.codeActionItems[seatId] ?? [];
  const codeReview = review.r4Resolution.codeReviews[seatId];
  const lines = [
    `[TEAM REVIEW ROOM (${review.squadName}, mode=${review.mode}, game=${review.gameNumber}, bo5=${review.bo5})]`,
    `Accountability Audit (Facts): ${review.accountabilityAudit.summary}`,
    `Coach Call: ${review.r2Challenge.coachCall}`,
  ];
  if (r1) {
    lines.push(`Your R1 Statement: ${r1.selfCritique} | Suspected Code: ${r1.suspectedCodeIssue}`);
  }
  if (review.r2Challenge.targetedQuestions[seatId]) {
    lines.push(`Coach Question To You: ${review.r2Challenge.targetedQuestions[seatId]}`);
  }
  if (r3) {
    lines.push(`Your R3 Response (${r3.stance}): ${r3.response}`);
  }
  if (actions.length) {
    lines.push(`Code Action Items for ${seatId}: ${actions.join(' ; ')}`);
  }
  if (codeReview && codeReview.bugs.length) {
    for (const b of codeReview.bugs) {
      lines.push(`Code Review [${b.severity}] ${b.file} (${b.lines}): ${b.rootCause} -> ${b.exactFixSteps}`);
    }
  }
  lines.push(`Team Agreements (read-only team_notes.md): ${review.r4Resolution.agreements.join(' ; ')}`);
  return lines.join('\n');
}

// ---------- Deterministic Zero-Key Offline Stubs ----------

export class StubReviewPlayer {
  respondR1(seatId: SeatId): Omit<ReviewR1Statement, 'seatId' | 'role' | 'championId' | 'model' | 'latencyMs' | 'costUsd' | 'fallbackUsed'> {
    const role = roleOf(seatId);
    return {
      selfCritique: `${seatId}(${role}) 复盘自述：部分时间点未能在史诗怪刷新前 60s 提前清理兵线并靠拢河道。`,
      suspectedCodeIssue: `${role} 路径下 comms.js 与 base.js 的资源集结提前量判断过窄。`,
      teammateRequest: '请打野与辅助提前 60 秒发出集合信号并同步河道视野。',
      proposedAgreement: `${seatId} 约定：史诗怪前 60 秒提前收线并响应队内集结信号。`,
    };
  }

  respondR3(seatId: SeatId): Omit<ReviewR3Response, 'seatId' | 'role' | 'model' | 'latencyMs' | 'costUsd' | 'fallbackUsed'> {
    const role = roleOf(seatId);
    const stance: ReviewStance = role === 'jungle' ? 'insist' : role === 'support' ? 'compromise' : 'yield';
    return {
      stance,
      response: `${seatId}(${role}) 接受录像事实核对，按 ${stance} 立场落实信号与落位约定。`,
      proposedAgreements: [
        '史诗怪刷新前 60 秒发送 PROPOSE 信号并确保河道至少 1 个真/假眼。',
        '遇敌方多人包夹时保留闪现/位移优先撤离，不贪残血小兵。',
      ],
    };
  }
}

export class StubReviewCoach {
  challengeR2(side: Side): Omit<ReviewR2Challenge, 'model' | 'latencyMs' | 'costUsd' | 'fallbackUsed'> {
    const seats = seatsForSide(side);
    const jg = seats[1]!;
    const sup = seats[4]!;
    return {
      contradictions: [
        {
          seats: [jg, sup],
          claimA: `${jg} 认为资源前缺乏辅助视野与跟随`,
          claimB: `${sup} 认为未提前收到明确的河道集结信号`,
          replayFact: '录像事实显示史诗怪前 60 秒全队通信触发偏晚且河道眼位不足。',
        },
      ],
      targetedQuestions: Object.fromEntries(
        seats.map((s) => [s, `${s}(${roleOf(s)}) 请对照录像事实说明为何史诗前 60s 未能同步到位或插眼。`]),
      ),
      coachCall: '禁止互相甩锅，对照录像事实把史诗前 60s 信号与插眼写进队内约定。',
    };
  }

  resolveR4(side: Side, squadName: string, bo5: number, gameNumber: number, auditSummary: string): Omit<ReviewR4Resolution, 'model' | 'latencyMs' | 'costUsd' | 'fallbackUsed'> {
    const seats = seatsForSide(side);
    const agreements = [
      '史诗怪刷新前 60 秒由打野/辅助率先发起 PROPOSE 并提前向龙坑河道靠拢。',
      '各路前 10 分钟专注稳健补刀与防 Gank 视野，不盲目无视野越过河道中线。',
      '关键控制前保留闪现或解控主动装，团战优先集火主教练战术板指定目标。',
    ];
    const codeActionItems: Partial<Record<SeatId, string[]>> = {};
    const codeReviews: Partial<Record<SeatId, SeatCodeReview>> = {};
    for (const s of seats) {
      codeActionItems[s] = [
        `在 ${s} 的 comms.js / base.js 中提前 60 秒响应史诗怪集结信号。`,
        `核查 ${s} 插眼射程与撤退血线阈值，避免无效空放或过度怯战。`,
      ];
      codeReviews[s] = {
        seatId: s,
        side,
        squadName,
        coachModel: 'stub/coach',
        bo5,
        reviewedFiles: ['index.js'],
        bugs: [
          {
            file: 'index.js',
            lines: 'L1-L20',
            severity: 'P1',
            symptom: '部分回合史诗资源前 60 秒响应与视野布控偏慢',
            rootCause: '缺少对史诗刷新倒计时与队友信号的一致响应分支',
            exactFixSteps: '在主循环中优先响应即将刷新的史诗怪集结与河道插眼逻辑',
          },
        ],
        keepWorking: '保持现有基础移动与普攻补刀稳定性。',
        codeReviewDirective: codeActionItems[s]!.join('；'),
        latencyMs: 0,
        costUsd: 0,
        fallbackUsed: false,
      };
    }
    const teamNotesMd = renderDefaultTeamNotesMd({
      squadName,
      bo5,
      gameNumber,
      auditSummary,
      agreements,
      codeActionItems,
      seats,
    });
    return {
      teamNotesMd,
      agreements,
      codeActionItems,
      intermissionPlan: {
        side,
        squadName,
        coachModel: 'stub/coach',
        gameNumber: gameNumber + 1,
        lastGameRootCause: '依据本局客观录像事实优化史诗前 60s 落位与视野节奏。',
        fearlessPoolAlert: '关注无畏征召已锁池，保留强弱侧功能完整度。',
        banAdjustments: [],
        exploitEnemyWeakness: '针对对手打野前期动线薄弱半区布置视野与压制。',
        protectOwnWeakness: '弱侧路保持安全距离吃线，等待打野与辅助河道信号联动。',
        playbookPivot: {
          strongSide: 'bot',
          weakSide: 'top',
          objectiveFocus: 'dragon_soul_first',
          teamfightStyle: 'front_to_back',
        },
        lockerRoomCall: '严格执行 team_notes.md 约定，史诗前 60 秒提前落位！',
        latencyMs: 0,
        fallbackUsed: false,
      },
      codeReviews,
      nextMemory: {
        ...createEmptyCoachMemory(),
        updatedAtBo5: bo5,
        trustedComps: ['前排开团+双C输出体系'],
        teamWeaknesses: ['史诗怪前 60s 落位与视野同步需加强'],
        playerTrustNotes: Object.fromEntries(seats.map((s) => [s, '已明确录像事实与队内约定'])),
        seriesNotes: [`BO5 #${bo5} 第 ${gameNumber} 局复盘完成`],
      },
    };
  }
}

export function createStubReviewClient(options: {
  coach?: StubReviewCoach;
  player?: StubReviewPlayer;
  squadNames?: Readonly<Record<Side, string>>;
  bo5?: number;
  gameNumber?: number;
} = {}): WarRoomChatClient {
  const coach = options.coach ?? new StubReviewCoach();
  const player = options.player ?? new StubReviewPlayer();
  const squadNames = options.squadNames ?? { blue: 'USA', red: 'CHN' };

  return {
    async complete({ side, speaker, operation, messages }): Promise<WarRoomChatResponse> {
      const prompt = messages.at(-1)?.content ?? '';
      const bo5Match = /BO5 #(\d+)/.exec(prompt);
      const gameMatch = /第 (\d+) 局/.exec(prompt);
      const bo5 = bo5Match ? Number(bo5Match[1]) : (options.bo5 ?? 1);
      const gameNumber = gameMatch ? Number(gameMatch[1]) : (options.gameNumber ?? 1);

      let payload: unknown;
      if (operation === 'review_r1_player' && speaker !== 'coach') {
        payload = player.respondR1(speaker);
      } else if (operation === 'review_r2_coach') {
        payload = coach.challengeR2(side);
      } else if (operation === 'review_r3_player' && speaker !== 'coach') {
        payload = player.respondR3(speaker);
      } else if (operation === 'review_r4_coach') {
        const auditMatch = /\[开场事实核对\]\n([^\n]+)/.exec(prompt);
        payload = coach.resolveR4(side, squadNames[side], bo5, gameNumber, auditMatch?.[1] ?? '已核对本局客观录像事实。');
      } else {
        const op: WarRoomOperation = operation;
        payload = { note: `stub-${op}` };
      }

      return {
        content: JSON.stringify(payload),
        model: speaker === 'coach' ? 'stub/coach' : `stub/${speaker}`,
        baseUrl: 'stub://local',
        usedFallback: false,
        latencyMs: 0,
        totalTokens: 0,
        costUsd: 0,
      };
    },
  };
}
