import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  CoachPlaybookSchema,
  ExpressionSchema,
  FAMILIES,
  FAMILY_IDS,
  ITEM_IDS,
  ItemExclusiveGroupSchema,
  KEYSTONE_CATALOG,
  KEYSTONE_IDS,
  KEYSTONE_TREES,
  LOL_RUNES_PATCH,
  POTION_ITEM_IDS,
  ELIXIR_ITEM_IDS,
  LOL_S16_ITEM_IDS,
  LOL_S16_CONSTANTS,
  TICK_RATE_HZ,
  SEAT_FUEL_STEPS,
  SEAT_IDS,
  WORKSPACE_FILE_LIMIT_BYTES,
  WORKSPACE_LIMIT_BYTES,
  exclusiveGroupsForItem,
  isQuestUpgradeItem,
  resolveItemSpec,
  roleOf,
  seatsForSide,
  sideOf,
} from '@arena/protocol';
import type {
  BatchScrimTelemetry,
  LolChampionSpec,
  CoachPlaybook,
  DraftState,
  DraftStep,
  FamilyId,
  LockedDraft,
  MatchScrimTelemetry,
  MatchSimulationRequest,
  SeatId,
  Side,
} from '@arena/protocol';
import { LOL_SPECIALIST_LIMIT, SeatWorkspace, WORKSPACE_TEMPLATES, buildTacticianModules, championRoleTable, grappleClearanceRows, createDefaultPlaybook, createLolBaselineWorkspace, specialistManifest } from '@arena/sandbox';
import type { WorkspaceFiles } from '@arena/sandbox';
import { LOL_CATALOG, LOL_FLEX_ROLES, LOL_POCKET_ROLES, lolLaneAffinity, selectLocalRuleChampion } from '@arena/hero-catalog';
import { computeWorkspaceDiffs } from './generation.js';
import type { ProviderName, Revision } from './generation.js';
import { matchDiagnostics, workspaceDiagnostics } from './diagnostics.js';
import type { MatchDiagnostics, SeatDiagnostics } from './diagnostics.js';
import { bySeat, integer, otherSide } from './common.js';
import { lolPrior } from './lol-priors.js';
import { assertLiveModelCallsAllowed } from './offline-guard.js';
import { WorkspaceFormatError } from '@arena/sandbox';
import { DECISION_MODULE, parseSeatQueries, replaceSeatLines, seatSourceView } from './seat-editor.js';
import type { SeatEditor, SeatQuery } from './seat-editor.js';

// Long trajectories use one absolute sample and consecutive deltas. Keep sparse
// and short traces in their original form; no observations are discarded.
function promptTrajectory(points: MatchScrimTelemetry['seats'][SeatId]['deathTraces'][number]['trajectory']) {
  if (points.length < 8) return points;
  const first = points[0]!;
  const consecutive = points.every((p,i) => p.tick === first.tick+i);
  const columns = consecutive ? ['x','y','hp'] : ['tick','x','y','hp'];
  const deltas = points.slice(1).map((p, i) => {
    const prev = points[i]!;
    const delta = [p.position.x-prev.position.x, p.position.y-prev.position.y, p.hp-prev.hp];
    return consecutive ? delta : [p.tick-prev.tick,...delta];
  });
  // Compress each column independently; walking at a steady speed and idle HP
  // both produce long runs. A number is one delta, [value,count] repeats it.
  const series = Object.fromEntries(columns.map((key, col) => {
    const runs: (number | [number,number])[] = [];
    for (let i = 0; i < deltas.length;) {
      const value = deltas[i]![col]!;
      let j = i+1;
      while (j < deltas.length && deltas[j]![col] === value) j++;
      if (j-i >= 4) runs.push([value,j-i]);
      else for (let k=i; k<j; k++) runs.push(value);
      i = j;
    }
    // Alternating movement and regeneration frequently cycle through a few
    // distinct deltas. Keep their exact order with a one-character index per row.
    const values = [...new Set(deltas.map(row => row[col]!))];
    if (values.length <= 36) {
      const base36Indices = deltas.map(row => values.indexOf(row[col]!).toString(36)).join('');
      const indexed = { values, base36Indices };
      if (JSON.stringify(indexed).length < JSON.stringify(runs).length) return [key,indexed];
    }
    return [key,runs];
  }));
  return {
    first: {tick:first.tick,x:first.position.x,y:first.position.y,hp:first.hp},
    ...(consecutive && { ticksPerRow: 1 }),
    deltaSeries: series,
    pairFormat: '[delta,repetitions]',
  };
}
function promptKit(kit: LolChampionSpec['kit']) {
  return Object.fromEntries(Object.entries(kit).map(([slot, skill]) => {
    if (!('primitives' in skill) || skill.primitives.length < 2) return [slot, skill];
    const primitives = skill.primitives;
    const shapes = primitives.map(({ castDelayTicks, ...shape }) => ({ shape, castDelayTicks }));
    const first = shapes[0]!.shape;
    const signature = JSON.stringify(first);
    if (!shapes.every(p => typeof p.castDelayTicks === 'number' && JSON.stringify(p.shape) === signature)) return [slot, skill];
    return [slot, { ...skill, primitives: { repeatedPrimitive: first, castDelayTicksByOccurrence: shapes.map(p => p.castDelayTicks) } }];
  }));
}

function hotfixMatchSummary(match: MatchScrimTelemetry, seatId: SeatId, replayDiagnostics?: MatchDiagnostics, compact = false) {
  const diagnostics = replayDiagnostics ?? matchDiagnostics(match);
  const ownDiag = diagnostics[seatId];
  const own = match.seats[ownDiag.physicalSeat];
  const seats = bySeat(trainingSeat => {
      const { physicalSeat, kills, deaths, assists, finalCs, itemsBuilt, keystone, junglePet } = diagnostics[trainingSeat];
      const seat = match.seats[physicalSeat];
      return { championId: seat.championId, kills, deaths, assists, cs: finalCs, gold: seat.earned, faultCount: seat.faults.length,
        ...(keystone !== undefined && { keystone }), ...(junglePet !== undefined && { junglePet }),
        ...(itemsBuilt.length > 0 && { itemsBuilt }) };
    });
  // All ten scoreboard rows share a schema. Omit unpopulated optional columns
  // and mark missing values in heterogeneous rows with null.
  const seatColumns = [...new Set(Object.values(seats).flatMap(Object.keys))] as (keyof typeof seats[SeatId])[];
  return {
    matchId: match.matchId, winner: winningSquad(match), durationTicks: match.durationTicks,
    ...(compact ? { seatColumns, seats: bySeat(id => seatColumns.map(key => seats[id][key] ?? null)) } : {seats}),
    ...(replayDiagnostics && {
      teamEpics: ownDiag.teamEpics,
      ...(ownDiag.riftElement && { riftElement: ownDiag.riftElement }),
      ...(ownDiag.dragonSoul && { dragonSoul: ownDiag.dragonSoul }),
      ...(ownDiag.combatActiveItemCasts && Object.keys(ownDiag.combatActiveItemCasts).length > 0 && {
        combatActiveItemCasts: ownDiag.combatActiveItemCasts,
      }),
    }),
    deathTraces: own.deathTraces.slice(0, 4).map(trace => ({
      ...trace, trajectory: compact ? promptTrajectory(trace.trajectory) : trace.trajectory, killer: trace.killer && match.seats[trace.killer].trainingSeat,
    })),
    faults: own.faults.slice(0, 4),
    ...(own.rejectedShopOps?.length && { rejectedShopOps: own.rejectedShopOps.slice(0, 8) }),
  };
}

export interface HotfixBudget {
  maxCodeFiles: number;
  maxChangedLines: number;
}

export const DEFAULT_QUICK_HOTFIX_BUDGET: HotfixBudget = {
  maxCodeFiles: 2,
  maxChangedLines: 120,
};

export function isNoteFilePath(path: string): boolean {
  return path === 'notes.md' || path === 'team_notes.md';
}

export function enforceWorkspaceNotesPolicy(
  before: WorkspaceFiles,
  after: WorkspaceFiles,
  authoritativeTeamNotes?: string,
): WorkspaceFiles {
  const next: Record<string, string> = Object.assign(Object.create(null), after);
  if (!Object.hasOwn(next, 'notes.md') && Object.hasOwn(before, 'notes.md')) {
    next['notes.md'] = before['notes.md']!;
  }
  const expectedTeamNotes = authoritativeTeamNotes ?? before['team_notes.md'];
  if (expectedTeamNotes !== undefined) {
    next['team_notes.md'] = expectedTeamNotes;
  } else {
    delete next['team_notes.md'];
  }
  return next;
}

export function measureCodeHotfixScope(
  before: WorkspaceFiles,
  after: WorkspaceFiles,
): { changedCodeFiles: number; changedCodeLines: number; codePaths: string[] } {
  // Exclude auto-regenerated 1-line hero specialist manifest (`specialists.js`) from manual JS file budget.
  const diffs = computeWorkspaceDiffs(before, after).filter((d) => !isNoteFilePath(d.path) && d.path !== 'specialists.js');
  let changedCodeLines = 0;
  for (const diff of diffs) {
    for (const line of diff.unifiedDiff.split('\n')) {
      if ((line.startsWith('+') && !line.startsWith('+++ ')) || (line.startsWith('-') && !line.startsWith('--- '))) {
        changedCodeLines++;
      }
    }
  }
  return {
    changedCodeFiles: diffs.length,
    changedCodeLines,
    codePaths: diffs.map((d) => d.path),
  };
}

export interface EvolutionInput {
  seatId: SeatId;
  editor?: SeatEditor;
  generation: number;
  files: WorkspaceFiles;
  catalog?: readonly LolChampionSpec[];
  telemetry: BatchScrimTelemetry['seats'][SeatId];
  faults: MatchScrimTelemetry['seats'][SeatId]['faults'];
  matches?: readonly SeatDiagnostics[];
  unreachableFiles?: readonly string[];
  topChampions?: readonly (BatchScrimTelemetry['seats'][SeatId]['heroProficiency'][number] & {
    kit?: LolChampionSpec['kit'];
  })[];
  lastMatch?: MatchScrimTelemetry;
  lastMatchDiagnostics?: MatchDiagnostics;
  repairFeedback?: string;
  coachDebrief?: string;
  evolutionMode?: 'quick' | 'full';
  hotfixBudget?: HotfixBudget;
  teamNotes?: string;
}
export interface CoachInput {
  catalog?: readonly LolChampionSpec[];
  side: Side;
  gameNumber: number;
  seed: number;
  reports: readonly MatchScrimTelemetry[];
  diagnostics?: readonly MatchDiagnostics[];
  proficiency?: Partial<BatchScrimTelemetry['seats']>;
  trainingSeats?: Partial<Record<SeatId, SeatId>>;
  participants?: MatchSimulationRequest['participants'];
}
export interface DraftInput extends CoachInput {
  state: DraftState;
  step: DraftStep;
  available: readonly LolChampionSpec[];
}
export interface PlaybookInput extends CoachInput {
  draft: LockedDraft;
}
export function createDraftPlaybook({ side, draft }: PlaybookInput): CoachPlaybook {
  const book = createDefaultPlaybook(side);
  const seatDirectives = Object.fromEntries(seatsForSide(side).map(seat => {
    const { keystone, junglePet, runes } = draft.assignments[seat];
    return [seat, { ...book.seatDirectives[seat], ...(keystone !== undefined && { keystone }),
      ...(junglePet !== undefined && { junglePet }), ...(runes !== undefined && runes.keystone === keystone && { runes }) }];
  }));
  return CoachPlaybookSchema.parse({ ...book, seatDirectives });
}

export interface EvolutionProvider {
  readonly name: ProviderName;
  readonly participants?: MatchSimulationRequest['participants'];
  evolveSeat(input: EvolutionInput): Promise<Revision>;
  selectChampion(input: DraftInput): Promise<string>;
  createPlaybook(input: PlaybookInput): Promise<CoachPlaybook>;
}
const ROLE_RESPONSIBILITIES: Record<ReturnType<typeof roleOf>, string> = {
  top: 'Top lane (solo side lane): manage side-lane wave economy, XP, and 1v1 matchups; leverage lane priority, Teleport, or flanks to contest Herald/Dragon/Baron and teamfights; apply side-lane structure pressure or anchor the frontline as your champion kit fits.',
  jungle: 'Jungle (roaming objective controller): optimize camp clear tempo using Smite and the jungle companion; track lane states and vision; create numerical advantages via ganks, counter-ganks, or invades; control Scuttle, Dragon, Herald, and Baron.',
  mid: 'Mid lane (central map pivot): contest central wave priority, solo XP, and gold; convert lane control into vision, river skirmishes, side-lane roams, or sustained teamfight carry impact.',
  bot: 'Bot lane carry (primary sustained DPS & siege): maximize safe gold and CS scaling in the 2v2 lane and mid-game waves; position cleanly to deliver consistent teamfight damage; accelerate turret, inhibitor, and epic objective takedowns.',
  support: 'Support (vision, utility & playmaking): protect and enable your bot carry (including yielding last hits when sharing waves); establish river and objective vision; initiate, counter-engage, or peel in 2v2s and teamfights; roam when wave states permit.',
};
const FAMILY_DOCTRINES: Record<FamilyId, string> = {
  gemini: 'Time side waves for turret plates and split pushes. Draw a defender before regrouping or teleporting.',
  grok: 'Path from a completed camp into Herald tempo. Synchronize Smite and the Herald charge with a crashing wave.',
  claude: 'Set up river picks from mid priority. Confirm allied follow-up and a visible escape route before committing burst.',
  gpt: 'Play front to back at maximum attack range. Orb-walk through cooldowns and switch to the nearest safe target.',
  muse: 'Scout river entrances ahead of the carry. Peel divers and time Locket or Redemption for the second damage wave.',
  glm: 'Build a slow side wave and absorb pressure. Time the frontline flank with allied area control at the next objective.',
  qwen: 'Track Dragon and Baron windows, establish river control and reserve Smite for a coordinated secure or steal.',
  dpsk: 'Chain mid-lane area damage with confirmed allied crowd control. Measure overlapping casts and release burst together.',
  kimi: 'Track enemy engage ranges, farm for item spikes and switch from poke to sustained siege behind the wave.',
  seed: 'Counter-engage from vision. Screen jungle entrances, interrupt dives and escort the damage dealer onto structures.',
};
const familyForSeat = (seat: SeatId) => FAMILY_IDS.find(id => FAMILIES[id].defaultSeat === seat)!;
function squadOn(input: CoachInput, side: Side) {
  const first = seatsForSide(side)[0];
  return sideOf(input.trainingSeats?.[first] ?? first);
}
function winningSquad(report: MatchScrimTelemetry) {
  return sideOf(report.seats[seatsForSide(report.winner)[0]].trainingSeat);
}
function previousSeats(input: CoachInput, report: MatchScrimTelemetry) {
  const historical = new Map(SEAT_IDS.map(id => [report.seats[id].trainingSeat, id]));
  return bySeat(id => historical.get(input.trainingSeats?.[id] ?? id)!);
}
function specialistFinisher(slot: string, spell: LolChampionSpec['kit']['Q']['primitives'][number]) {
  return `module.exports = (ctx, action) => {
  const skill = ctx.self.skills.${slot};
  if (!skill.rank || skill.cooldownTicks || ctx.self.attackWindupTicks) return false;
  if (ctx.self.mana < (ctx.myHeroSpec.${slot}.manaCostByRank[skill.rank - 1] ?? 0)) return false;
  const origin = ctx.self.position;
  for (const enemy of ctx.sense.visibleEnemies) {
    if (!enemy.hp || Math.hypot(enemy.position.x - origin.x, enemy.position.y - origin.y) > ${spell.range || spell.radius}) continue;
    if (enemy.hp + enemy.shield > ctx.math.estimateDamage('${slot}', enemy.id)) continue;
    const aim = ${spell.projectileSpeed ? 'ctx.math.predictIntercept(origin, enemy.position, enemy.velocity, ' + spell.projectileSpeed + ') || enemy.position' : 'enemy.position'};
    ${spell.blockedByMinions ? 'if (ctx.math.isBlockedByMinion(origin, aim, ' + spell.width + ')) continue;' : ''}
    action.cast = { slot: '${slot}', targetUnitId: enemy.id, targetPos: aim };
    return true;
  }
  return false;
};`;
}
export interface StubProviderOptions {
  draftStrategy?: 'proficiency' | 'explore';
  /** Full champion catalog so exploratory draft can evaluate Wiki role affinity, comp balance and matchups. */
  catalog?: readonly LolChampionSpec[];
  /** Historical campaign-wide pick counts keyed by champion slug, updated as games progress. */
  historicalChampionCounts?: Readonly<Record<string, number>>;
  /** Historical per-seat pick counts keyed by `${trainingSeat}:${championSlug}`. */
  historicalSeatChampionCounts?: Readonly<Record<string, number>>;
}
export function s16SelectionPolicy(setting: string | undefined) {
  const enabled = setting === '1';
  return { enabled, summary: enabled
    ? 'Paired same-seed hill-climbing selection compares candidates and parents against lol_baseline at commit.'
    : 'Revisions that pass workspace and runtime smoke checks advance without a performance selection gate.' };
}
export class StubEvolutionProvider implements EvolutionProvider {
  readonly name = 'stub' as const;
  private readonly draftStrategy: 'proficiency' | 'explore';
  private readonly catalogBySlug: ReadonlyMap<string, LolChampionSpec>;
  private readonly historicalChampionCounts: Readonly<Record<string, number>>;
  private readonly historicalSeatChampionCounts: Readonly<Record<string, number>>;
  constructor(options: StubProviderOptions = {}) {
    this.draftStrategy = options.draftStrategy ?? 'proficiency';
    this.catalogBySlug = new Map((options.catalog ?? []).map((h) => [h.slug, h]));
    this.historicalChampionCounts = options.historicalChampionCounts ?? {};
    this.historicalSeatChampionCounts = options.historicalSeatChampionCounts ?? {};
  }
  async evolveSeat(input: EvolutionInput): Promise<Revision> {
    const { files, generation, telemetry: t, faults, topChampions } = input;
    const misses = Object.values(t.missedCs).reduce((a, b) => a + b, 0);
    if (isLolWorkspace(input)) {
      // S16 seats own their macro and its lane-safety hooks. Only rotate their specialist modules.
      const next = enforceWorkspaceNotesPolicy(files, manageLolSpecialists(input, files), input.teamNotes);
      return { files: next, expression: faults.length ? 'cry' : 'think',
        summary: `本轮漏刀 ${misses} 次，按最近出场顺序整理英雄模块。` };
    }
    if (input.evolutionMode === 'quick') {
      const targetPath = Object.hasOwn(files, 'base.js') ? 'base.js' : 'index.js';
      const baseSrc = files[targetPath] ?? '';
      const marker = `// hotfix-gen-${generation}-misses-${misses}`;
      const patched = baseSrc.replace(/\n\/\/ hotfix-gen-.*$/m, '') + `\n${marker}\n`;
      const next = enforceWorkspaceNotesPolicy(files, { ...files, [targetPath]: patched }, input.teamNotes);
      return {
        files: next,
        expression: faults.length ? 'cry' : 'think',
        summary: `局间小规模热修（${targetPath}）：漏刀 ${misses} 次，微调参数标记。`,
      };
    }
    const hook = t.hookExposure.hits / Math.max(1, t.hookExposure.attempts);
    const blast = t.redCircleExposure.hits / Math.max(1, t.redCircleExposure.attempts);
    const age = 1 - 1 / (generation + 1);
    const round = (v: number) => Number(v.toFixed(6));
    const rejected = Object.values(t.comms.rejectsSent).reduce((n, v) => n + v, 0);
    const ready = round(
      0.4 +
        (0.1 * t.comms.proposalsTimedOut) / Math.max(1, t.comms.proposalsSent) +
        (0.04 * rejected) / Math.max(1, t.comms.invitationsReceived) +
        age * 0.04,
    );
    const depth = round(0.4 - 0.08 * hook - age * 0.035);
    const modules = buildTacticianModules({
        weakDepth: depth,
        engageHealth: ready,
        readyTicks: Math.round(16 + 6 * age),
        recallHealth: round(0.19 + 0.01 * age + 0.01 * blast),
        windupFactor: round(1 + Math.min(0.15, misses / 1000) * age),
        castRange: round(0.9 + 0.09 * age),
        scanUltimate: t.cpu.averageMs <= 4,
        hookMargin: Math.round(44 + 40 * hook + age * 10),
        circleMargin: Math.round(44 + 40 * blast + age * 10),
    });
    const next = { ...files, ...modules };
    if (faults.some((f) => f.kind === 'syntax' && f.stack.includes('index.js')))
      next['index.js'] = WORKSPACE_TEMPLATES.v0_starter['index.js']!;
    // Only extend the built-in template's combat hook. Custom entrypoints keep their dispatch.
    const hookCall = 'fight(ctx, action, order);';
    const specialistGuard = 'if (order.secure || !specialists[ctx.self.championId]?.(ctx, action)) ';
    const entry = next['index.js']!.replace(/const specialists = .*;\n/, '')
      .replace(specialistGuard, '').replace('if (!specialists[ctx.self.championId]?.(ctx, action)) ', '');
    if (topChampions?.length && entry.includes(hookCall)) {
      const dispatch: string[] = [];
      for (const hero of topChampions) {
        const slot = (['Q', 'E', 'W', 'R'] as const).find(key => hero.kit?.[key].primitives.some(p => 'damage' in p));
        if (!slot || !hero.kit) continue;
        const spell = hero.kit[slot].primitives.find(p => 'damage' in p)!;
        next['heroes/' + hero.championId + '.js'] = specialistFinisher(slot, spell);
        dispatch.push(JSON.stringify(hero.championId) + ": require('./heroes/" + hero.championId + "')");
      }
      next['index.js'] = 'const specialists = {' + dispatch.join(', ') + '};\n' +
        entry.replace(hookCall, specialistGuard + hookCall);
    }
    for (const path of workspaceDiagnostics(next).unreachableFiles) delete next[path];
    const expression = faults.length
      ? t.cpu.timeoutCount
        ? 'angry'
        : 'cry'
      : hook > 0.45
        ? 'shock'
        : t.wins > t.losses
          ? 'smug'
          : 'think';
    const fault = faults[0];
    const detail = fault
      ? `首个故障在第 ${fault.tick} 帧，类型 ${fault.kind}。`
      : `漏刀 ${misses} 次，抓钩命中 ${t.hookExposure.hits}/${t.hookExposure.attempts}，红圈命中 ${t.redCircleExposure.hits}/${t.redCircleExposure.attempts}。`;
    return {
      files: enforceWorkspaceNotesPolicy(files, next, input.teamNotes),
      expression,
      summary: `本轮 ${t.wins} 胜 ${t.losses} 负。${detail}弱侧推进比例调到 ${Math.round(depth * 100)}%，接团血量阈值调到 ${Math.round(ready * 100)}%。`,
    };
  }
  async selectChampion(input: DraftInput) {
    const { available, step, seed, reports, side, proficiency, state } = input;
    const targetSide = step.action === 'pick' ? side : otherSide(side);
    if (this.draftStrategy === 'explore') {
      const targetSeats = seatsForSide(targetSide);
      const trainingSeats = targetSeats.map((s) => input.trainingSeats?.[s] ?? s);
      const campUsage = (slug: string) => {
        const hist = this.historicalChampionCounts[slug] ?? 0;
        const prof = targetSeats.reduce(
          (n, id) => n + (proficiency?.[id]?.heroProficiency.find((p) => p.championId === slug)?.games ?? 0),
          0,
        );
        return hist + prof;
      };
      const seatUsage = (slug: string) =>
        trainingSeats.reduce((n, ts) => n + (this.historicalSeatChampionCounts[`${ts}:${slug}`] ?? 0), 0);

      const catalogMap = this.catalogBySlug.size > 0
        ? this.catalogBySlug
        : new Map((input.catalog ?? available).map((h) => [h.slug, h]));
      return selectLocalRuleChampion({
        side,
        step,
        state,
        seed,
        available,
        catalogBySlug: catalogMap,
        jitterRange: 31,
        extraBanBonus: (cand) => campUsage(cand.slug) * 20 + seatUsage(cand.slug) * 25,
        pickPenalty: (cand) => campUsage(cand.slug) * 28 + seatUsage(cand.slug) * 40,
      });
    }
    const last = reports.at(-1);
    const history = last && previousSeats(input, last);
    const won = last && winningSquad(last) === squadOn(input, targetSide);
    const score = (h: LolChampionSpec) =>
      seatsForSide(targetSide).reduce((n, id) => {
        const hero = proficiency?.[id]?.heroProficiency.find((p) => p.championId === h.slug);
        const seen = last && history && last.seats[history[id]];
        return (
          n +
          (hero ? hero.wins * 2 + hero.games : 0) +
          (seen?.championId === h.slug && won ? 10 : 0)
        );
      }, 0);
    const rotation = (Math.abs(seed) + step.step * 7) % available.length;
    let choice = available[rotation]!, best = score(choice);
    for (let i = 1; i < available.length; i++) {
      const candidate = available[(rotation + i) % available.length]!, value = score(candidate);
      if (value > best) { choice = candidate; best = value; }
    }
    return choice.slug;
  }
  async createPlaybook(input: PlaybookInput) {
    const { side, reports } = input;
    const book = createDraftPlaybook(input),
      last = reports.at(-1);
    if (!last) return book;
    const history = previousSeats(input, last);
    const lane = seatsForSide(side).reduce((a, b) =>
      last.seats[history[a]].laneTradeNetHp > last.seats[history[b]].laneTradeNetHp ? a : b,
    );
    const strongSide = lane[1] === '1' ? 'top' : lane[1] === '4' || lane[1] === '5' ? 'bot' : 'mid';
    return CoachPlaybookSchema.parse({
      ...book,
      strongSide,
      weakSide: strongSide === 'top' ? 'bot' : 'top',
      objectiveFocus: winningSquad(last) === squadOn(input, side) ? 'herald_plates_first' : 'scale_for_late',
    });
  }
}

const legacyKillRewards = 'First Blood gives the killer an extra 150g. S16 assists split floor(baseKill / 2) (150/137/110/88/70/50g by death streak, +75g on first blood). Legacy S3 gives each assist 150g on first blood and 100g thereafter. Triumph restores 14% of missing HP and 15% of max mana on a living takedown, with 10% movement speed for 35 ticks. Blood-Hunt gives +8% walking speed toward a visible enemy at or below 30% HP within 1100 units. Before 14:00 each S16 outer turret has five plates, each splitting 125g among allies within 1200 (legacy S3: 165g). Fortification reduces damage by 50% before 5:00. Plating takes 17% less damage from ranged champions and minions. Each broken plate adds 40 armor and MR while plating remains. Each break grants 20 seconds of Bulwark, adding 45 armor and MR per additional attacking champion within 1000. Turrets split 300g locally, or 450g for first tower, on top of 80g teamwide per ally.';
const s16KillRewards = 'First Blood +100g killer; assists split floor(baseKill/2), no FB bonus. No takedown HP/MP/MS. Blood-Hunt +8% MS toward visible ≤30% HP enemies within 1100. Turret team gold per ally: outer/nexus 50g, inner/inhibitor 25g; first tower +300g local. Lane turrets: five permanent plates at 90/75/55/30/0% HP, each splits 120g within 1200. Outer only: −15 resists and −10g/plate each minute 11–14; pre-5m fortification halves damage. Bulwarks overlap for 20s. Melee +20%, minions 60%, cannons 84%. Attack an exposed lane turret with a wave to trigger Crystalline Overgrowth. Inhibitor crystal 50g/ally.';
const legacyEpicRewards = ' Baron and Elder splash both teams in 560 range, shred 15–30% armor and apply grievous wounds. Each pays 220g and 280 XP per ally.';
export const S16_PIT_RULES = [
  'voidgrubs: one wave 8:00 (tick 9600). voidgrub-1, voidgrub-2 and voidgrub-3 separate HP/aggro/credit/Smite. Lv7: 2269 HP, 73 armor, 51 MR. From 8:00: 30 AD +2.5/min, AA 40t, range/leash 500/700. Retire 14:45 (17700), in combat 14:55 (17900). Sibling death heals 25% missing +12% max HP. Each kill: one permanent team stack (cap 3), 2 CS, killer 20g + 10g/ally incl. killer, 75 XP +2%/level above 4; third grants bounty. Stacks: ctx.self.voidgrubStacks, ctx.sense.voidgrubs {blue,red}. Turret AA: 8 * stacks true per attacker/turret/40t.',
  'Killer gold/XP: elemental dragon 25g/150 XP, Herald 100g/240 XP. Herald: 100g pool split by killer/living allies ≤1200. Four team dragons = soul. Stack / soul (bAD=bonus AD, bHP=bonus HP):',
  'Infernal +3% AD/AP / hit: 100 +22.5% bAD +13.5% AP +2.75% bHP adaptive, radius 250, 3s CD. Mountain +5% armor/MR / 5s out of combat: shield 220 +16% bAD +13% AP +13% bHP. Ocean +0.4% missing HP/s / hit: regain 150 +25% bAD +15% AP +7% bHP health and 100 +3.5% max mana over 4s, 4s CD, 30% vs minions/monsters.',
  'Cloud +5% slow resist (50% cap), +5% MS after 5s out of combat / permanent +15% MS, +50% MS for 6s on R (30s CD). Hextech +5 haste/+5% AS / hit: 25–50 true damage by level, chain up to 3 extra targets within 400. Slow 2s: 45% melee or 35% ranged + (0.03*bAD + 0.01*AP + 0.001*bHP) percentage points, cap 99%, 8s CD. Chemtech +6% tenacity/heal-shield power / below 50% HP deal 13% more damage, take 13% less non-true damage. Hex fields: +12% MS/+12 haste. Chem zones: +10% tenacity/heal-shield power.',
  'Pit defenses use LoL level growth. Herald 15:00 (18000), min Lv9 (11718 HP, 88 armor, 59 MR). Retires 19:55, in combat 20:00.',
  'Baron 20:00 (24000), respawn 7200t; scales with mean champion level. Lv11–18: 17792–19190 HP, 104–170 armor, 67–100 MR, 351–515 AD. Every 32 ticks: closest champion within 955 takes 100% AD physical; sixth adds 100% AD magic within 220. Gaze halves last AA target’s physical/magic for 15s or until switch. Corrosion: -0.5 armor/MR per second, cap 50, expires 8s after combat. No combat regen; targetless 3s: +8% max HP/s. Killer 100g + 150g and 650 XP/ally (+25% XP per level below average, cap 2x). Living allies gain 3m AD/AP fixed at kill time: 12/20 at 20:00, 30/50 at 30:00 and 48/80 at 40:00 (cap), +1.8 AD/+3 AP per minute, rounded.',
] as const;
const { turrets } = LOL_S16_CONSTANTS;
const s16TurretRules = `S16 turret range is 800 center-to-center. Shots land instantly every ${turrets.attackIntervalTicks} ticks, idle response ≤3t. Nexus turrets 608 apart overlap.
Call requires attacker within 800 and the defender within 850 of one living turret. Ignite/burn/bleed or other positive HP damage redirects idle/minion focus immediately; 0 HP damage or deferred damage creates no call. Lock persists in range; exit 800 clears lock/call; hitting from outside 800 stores no call.
Shots penetrate 30% armor and bypass Steelcaps. Each champion shot adds +${turrets.championDamage.rampPerShotBps / 100}% damage, cap +${turrets.championDamage.maxRampBps / 100}%. Heat persists across targets and minion shots for ${turrets.heatDecayTicks} ticks (${turrets.heatDecayTicks / TICK_RATE_HZ} seconds) after the last champion shot. Fog hides turrets. Champion sight 1250, sites public.
Structure AAs deal total AD + 60% AP. The entire hit is magic if 60% AP exceeds bonus AD, otherwise physical. Penetration applies to turrets only. Turrets take ${turrets.backdoorDamageBps / 100}% damage without allied minions or Herald within 900.
Champion AA/unit-targeted spells require positive HP damage to call defending minions within 550 of either champion and within 700 of the attacker. Fully shielded/AoE/non-targeted hits make no call. Call lasts 40t while attacker visible within 700; ordinary champion acquisition is 500. Sieging minions ignore calls. Both pursuer/target (hero/minion/summon) must remain within 850 of lane, no farther than its first living enemy turret or inhibitor. Defenders ahead draw fire; displaced waves return to front structure. Nexus turrets require a downed inhibitor. The Nexus also requires both nexus turrets down. Recall 160t; lane XP within 1400, two S16 sharers each receive 65%.`;
const STAT_ABBR: Record<string, string> = {
  attackDamage: 'AD', abilityPower: 'AP', health: 'HP', mana: 'MP', armor: 'AR', magicResist: 'MR',
  attackSpeedBps: 'AS%', critChanceBps: 'CRIT%', lifeStealBps: 'LS%', moveSpeed: 'MS', moveSpeedBps: 'MS%',
  abilityHaste: 'AH', armorPen: 'LTH', magicPen: 'MPen', armorPenBps: 'APen%', magicPenBps: 'MPen%',
  healShieldPowerBps: 'HSP%', healthRegen: 'HP5', manaRegen: 'MP5',
};
const KEY_EARLY_ITEMS = new Set([
  'dorans_blade', 'dorans_ring', 'dorans_shield', 'world_atlas', 'runic_compass', 'control_ward',
  ...POTION_ITEM_IDS, ...ELIXIR_ITEM_IDS,
  'dark_seal', 'cull', 'tear_of_the_goddess',
  'sheen', 'tiamat', 'bami_cinder', 'lost_chapter', 'hexdrinker', 'blighting_jewel',
  'executioners_calling', 'oblivion_orb', 'bramble_vest', 'quicksilver_sash',
]);
let cachedS16ItemRef: string | undefined;
export function buildS16ItemReference(): string {
  if (cachedS16ItemRef) return cachedS16ItemRef;
  const lines = [
    '[S16 SHOP, VISION & SUPPORT COMPACT REFERENCE — starters/vision/key components, boots, and all finished legendaries; use ctx.shop.listItems() and ctx.shop.getItem(id) for the full catalog and item stats; ctx.shop.exclusiveGroups/canBuy at runtime]',
    S16_TACTICS_SDK_GUIDE,
    'S16 Vision & Support: self exposes trinket (stealth_ward|oracle_lens|farsight_alteration), sweeperTicksRemaining, supportQuestGold, supportWardCharges; swap trinket 0g in fountain via shopOp:{op:"swap_trinket",trinket} (stealth_ward 90s/2chg cap 3; oracle_lens 75s sweeps 6s/750r revealing & disabling stealth wards; farsight_alteration Lv9 90s/4000r permanent 1-hit blue ward). control_ward(75g, ITEM_ACTIVE) places permanent 4-hit pink ward (cap 1, reveals & disables stealth wards, 30g clear). world_atlas(400g bot support starter) shares full minion gold with nearest ally ≤1050 (both +1 CS); per charge earn 18g with Atlas or 21g with Compass and auto-upgrades at 400g/800g to runic_compass (3 wards) / bounty_of_worlds (4 wards, ITEM_ACTIVE, refilled in fountain).',
    'Shop: ' + LOL_S16_ITEM_IDS.length + ' S16 items & ' + ItemExclusiveGroupSchema.options.length +
      ' exclusive groups (' + ItemExclusiveGroupSchema.options.join(',') + '). The two potions share the potion group.',
    'Potions use ITEM_ACTIVE. health_potion (50g, consume_health_potion) is consumed to heal 120 HP over 15s/300 ticks. refillable_potion (150g, consume_refillable_potion) heals 100 HP over 12s/240 ticks per charge. ctx.self.refillableCharges refills to 2 in fountain. ctx.self.potionTicksRemaining shows remaining healing time.',
    'Elixirs cost 500g each. From Lv9 they are drunk on purchase even with all six slots full (earlier: level_locked). One elixir at a time for 180s/3600 ticks: ctx.self.elixir and ctx.self.elixirTicksRemaining. elixir_of_iron: +300 HP, 25% tenacity, moving grants allies within 450u +10% MS. elixir_of_sorcery: +50 AP, 15 mana/s for mana users, +25 true damage vs heroes/turrets (5s CD). elixir_of_wrath: +30 AD, heal for 12% of physical damage dealt to heroes.',
    'Keystones: init.roster[seat].keystone and init.roster[seat].secondaryTree are public. Read ctx.self.keystone, ctx.self.keystoneStacks and ctx.self.keystoneCooldownTicks. ' +
      'ctx.self.runePage is your full rune page {primaryTree,keystone,primary[3],secondaryTree,secondary[2],shards[offense,flex,defense]} and ctx.self.runeStates[runeId] = {stacks?,cooldownTicks?,activeTicks?,value?} tracks each rune (e.g. legend stacks, cooldowns, active windows). ' +
      KEYSTONE_IDS.length + ' keystones (V' + LOL_RUNES_PATCH + '). ' +
      KEYSTONE_TREES.map(tree => tree + ': ' + KEYSTONE_IDS.filter(id => KEYSTONE_CATALOG[id].tree === tree).join(', ')).join('. ') + '.',
    "unsealed_spellbook: from 6:00 (tick >= 7200), after 5s/100 ticks out of combat and with ctx.self.spellbookSwapCooldownTicks === 0, action.spellbookSwap = { slot: 'SUMMONER_1'|'SUMMONER_2', spell } replaces one spell for one use. Its original then returns. Choose a spell distinct from both equipped spells and the other slot's stored original. Different spells shorten the cooldown to max(2400, 4800 - 400 * distinct spells) ticks. smite requires smite in the original loadout.",
    'Jungle pets: init.roster[seat].junglePet / ctx.self.junglePet. scorchclaw: AA or spell vs a hero burns 4% max HP as true damage over 4s and slows 30% for 2s (20s CD, large camp kills refresh). gustwalker: entering brush or clearing a large camp grants +25% MS for 2s. mosstomper: a camp clear or 10s out of combat replenishes a 120 + 12*level shield.',
    ...S16_PIT_RULES,
    'ctx.sense.objectiveBounties {blueActive,redActive,turretBonus,epicBonus}: from 10:00 (tick >= 12000), trailing by >=3500 earned gold activates bounties until the deficit falls below 1500g. Turret/epic kills split an extra 250g/300g equally across the trailing team. Consecutive deaths lower base kill gold: 300/274/220/176/140/100g. Scoring a kill resets the killer’s death streak. A living killer takes the victim’s active red/blue buffs with at least 30s/600 ticks remaining.',
    'Ward clears: only AA deals damage (skills deal 0). stealth takes 3 hits, control 4 hits, beacon 1 hit. umbral_glaive (blackout) deals 3 hits per AA.',
    'ghost: 210s/4200 ticks CD, +24–48% MS by level for 10s/200 ticks. Each takedown while active extends it by 4s/80 ticks. teleport before 10:00 (tick < 12000) targets allied structures only. From tick 12000 allied wards, minions and summons also qualify; channeling teleport onto an allied minion freezes that minion in place and protects it from damage/displacement until landing or interruption. Baron buff shortens recall from 8s/160 ticks to 4s/80 ticks.',
    "action.levelUpSkill: 'Q'|'W'|'E'|'R' switches to manual leveling and spends ctx.self.skillPoints within rank limits. At level 1, through tick <= 20 before the first skill cast, choose Q/W/E as the opening skill.",
    'CC & Active-Item Priority: ctx.self & ctx.allies expose stunnedTicks, silencedTicks, rootedTicks, stasisTicks, tauntedTicks, blindedTicks, suppressedTicks, polymorphedTicks, charmedTicks (-65% MS walk toward caster), fearedTicks (-60% MS flee), berserkedTicks (+100% AS forced AA vs nearest ally), nearsightedTicks, airborneTicks. Silence blocks non-QSS/non-potion active items; hard CC blocks Zhonya/Flash/items except qss_cleanse (removes suppression too) and summoner cleanse (no suppression/airborne). Per tick, action.cast executes BEFORE action.instantCast—put QSS/Cleanse in action.cast and Zhonya/Flash in action.instantCast for same-tick cleanse→survival combos. Specify targetUnitId:"<itemId>" on ITEM_ACTIVE when holding multiple actives.',
  ];
  for (const id of LOL_S16_ITEM_IDS) {
    const spec = resolveItemSpec(id, true);
    if (spec.tier !== 'finished' && spec.tier !== 'boots' && !KEY_EARLY_ITEMS.has(id)) continue;
    const stats = Object.entries(spec.stats).map(([k, v]) => {
      const label = STAT_ABBR[k] ?? k;
      return k.endsWith('Bps') ? `${v / 100}${label}` : `${v}${label}`;
    }).join(' ');
    const passives = spec.uniquePassives.length ? ' | P:' + spec.uniquePassives.join(',') : '';
    const active = spec.active ? ` | ACT:${spec.active.kind}(${spec.active.cooldownTicks / 20}s)` : '';
    const groups = exclusiveGroupsForItem(id);
    const grp = groups.length ? ` [${groups.join(',')}]` : '';
    const questTag = isQuestUpgradeItem(id) ? ' (auto-quest-upgrade-only)' : '';
    lines.push(`${id}(${spec.gold}g): ${stats}${passives}${active}${grp}${questTag}`);
  }
  return (cachedS16ItemRef = lines.join('\n'));
}

const s16MacroSdk = 'baronBuffTicksRemaining 为男爵增益剩余 tick，observedCasts[].summonerSpell 标识目击的召唤师技能，towerHeatStacks 表示塔对英雄连续射击积热。选手可在工作区自行计算兵线推线 ETA、侧翼绕后角度、TP 落点与龙坑战术点位。';

export const S16_TACTICS_SDK_GUIDE = `init.roster[seat] 提供全部十个席位的公开 kit、powerSpike、archetype、secondaryTree 与 summoners（不含 CD），可用 ctx.tactics?.heroSpec(championId) 查询阵容英雄规格。协同逻辑请直接在选手自己的 JS 模块中从 init.roster[seat].kit 的技能原语、施法目标、射程与 ctx.playbook 推导，避免按英雄 slug 编写分支。ctx.sense.visibleEnemies 提供视野内的 stunnedTicks、rootedTicks、silencedTicks、suppressedTicks、tauntedTicks、charmedTicks、fearedTicks、polymorphedTicks、stasisTicks、nearsightedTicks、grounded 与 buffs。stasisTicks(targetId) > 0 时可暂缓爆发，ccLockTicks(targetId) > 0 时可按余下控制时间和技能前摇衔接下一段控制，alliedMarksOn(targetId) 提供队友印记的来源、剩余层数与有效期。
ctx.sense.public 提供全图公开信息（epics 史诗怪状态与计时[不含迷雾HP]、dragons、soul、teamBuffs、killFeed[无坐标]、enemyRespawnTicks、structureFeed、inhibitors）；ctx.sense.intel 提供队伍共享记忆（camps 四态 alive/respawning/empty/unknown 与 enemyCasts 最近 16 条已目击施法[含召唤师技能 spell，无 CD 推算]）。选手可根据 ctx.allies、ctx.sense.visibleEnemies、ctx.sense.companions 与 ctx.playbook（含 primaryEngageSeat、protectedCarrySeat 及 seatDirectives）自主识别冲阵先锋、换血主力、跨图打击、控制衔接与灯笼撤退窗口。通信 PROPOSE 可附带 tactic（CROSS_MAP_SYNC、WOMBO_ENGAGE、PEEL_CARRY、BAIT_TRAP）、needTag（BALL_OR_BUFF_DELIVERY、KNOCKUP_CHAIN、GLOBAL_ARRIVAL、STACK_MARK）与同队 anchorSeat 协同锚点。带 tactic 的非坑道合约维持至 executeTick+100，指定的 anchorSeat 或 targetId 对应单位阵亡时提前释放。教练的 level1Plan、jungleOpeningPlan、earlyObjectiveTrade、strongSide、weakSide、teamfightStyle、closingPosture（disciplined_reset|calculated|aggressive_finish）、primaryEngageSeat、protectedCarrySeat、objectiveFocus、priorityTargets 与 seatDirectives（含 laningPosture、recommendedCounterStat、comboRole、ultDiscipline）为完整赛前战术板；选手还可通过 require('@arena/sdk/closing-core').inspect(ctx) 读取客观攻城账单（zeroThreatTicks 团灭零威胁免费拆塔倒计时、onEnemyHighGround、baseWaveEscorted、canFreeChipGate、canRaceNexusBeforeThird、ticksToClearGates、ticksToDestroyNexus、recommendedPosture）协同高地收官，并通过 require('@arena/sdk/tower-safety').inspectPit(ctx, campOrKind) 读取以龙坑为圆心、同队五席 100% 同源无坐标偏置的史诗坑道账单（recommendedTeamState: 'COMMIT_FINISH'|'TURN_AND_FIGHT'|'BURN_WITH_ZONER'|'UNCONTESTED_BURN'|'STEAL_CONTEST'|'IDLE'、inCommitFinishWindow 爆发+惩戒瞬秒窗、shouldTurnAndFight 多敌压境或全职业 pitBreachers 突入内坑的全队同步停龙接团信号、canZoneWithOneFrontliner + zonerSeatId 单前排卡口信号、primaryFocusId 全队统一集火目标、ticksToFinish 预计秒龙帧数）做到五人同进同退；注意 projectileSpeed <= 200 的全图大招（如伊泽瑞尔/德莱文 R）为真实飞行弹道而非瞬发激光，超远距离 (>4000) 仅在残血斩杀、受控定身、龙坑抢龙或 CROSS_MAP_SYNC 时预判施放，避免对满血对线目标原地盲狙；大龙 Buff 推进高地塔（二塔已破）时应 5-0 抱团（或 split_1_3_1 下 4-1）集中破点而非 2-3 分散送头，且自家基地仅有敌方小兵/单路超级兵而无敌方英雄偷家、门牙塔健在时最多委派 1 名最近清线手回防（若己方已有 3+ 人攻上敌方破口高地则前线 0 人回抽，跨图选派留守清线手时必须保护 4 号位射手不被后排站位误判为“离家最近”抽走），严禁把 criticalBase 设为 true 或绕过 closer.length < needed 拉全队 5 人回家断送终结节奏；泉水补给逻辑须覆盖完整 nearFountain (560) 步入 atShop (140)，严禁设 shopRadius+80 死区或在进圈前提前置 leavingShop=true，且 atShop 出圈血蓝阈值必须高于外圈进圈阈值至少 10% 迟滞带以杜绝泉水门折返。${s16MacroSdk}`;

const legacySdkTurretRules = `S16 turret range is 800 center to center. Shots land instantly once per second, and an idle turret fires within 3 ticks. The two nexus turrets are 608 units apart with overlapping fire.
Call for help requires the attacker within 800 and the defender within 850 of the same living turret. Positive HP damage immediately draws its focus from a minion or an idle state, including Ignite, burn and bleed. A fully absorbed hit (0 HP damage) or a deferred damage settlement cannot trigger it. A valid champion lock persists while in range. Leaving 800 drops that turret's lock and call. Hitting from outside 800 stores no call for a later walk-in.
Turret shots penetrate 30% armor and bypass Plated Steelcaps' attack reduction. Successive champion shots gain +40% each up to +120% (2.2x). Heat carries across champion targets for 60 ticks (3 seconds) and resets on a minion shot or expiry. Enemy turrets outside allied vision are absent from ctx.sense.structures (champion sight 1250), but map turret coordinates are public.
Champion attacks and unit-targeted spells must deal positive HP damage to call defending minions within 550 of either champion and within 700 of the attacker. A fully shielded hit, AoE or non-targeted projectile makes no minion call. The call lasts 40 ticks (2 seconds) while the attacker remains visible and within 700; ordinary champion acquisition is 500. Minions already in siege range of their structure ignore the call. For champions, minions and summons, both pursuer and target must stay within 850 of their lane and at or before its first living enemy turret or inhibitor, measured along the lane. A defending wave in front of the turret can draw fire. A displaced wave returns to the front structure. A wave already sieging the base can keep attacking a vulnerable nexus turret or nexus after an inhibitor respawns. Base recall channels for 160 ticks (8 seconds). Lane XP range is 1400, and two sharing S16 champions each receive 65%.`;
const BUILTIN_SDK_MODULES_NOTE =
  "Sandbox natively provides read-only '@arena/sdk/*' modules: " +
  "require('@arena/sdk/decision') (choose, latch, deadband, progress, timerReady), " +
  "require('@arena/sdk/tower-safety'), require('@arena/sdk/closing-core') ({ wrap, convert, inspect, createClosing }), require('@arena/sdk/wave-hazard'), " +
  "require('@arena/sdk/combat-geom'), require('@arena/sdk/roles'), require('@arena/sdk/grapple-clearance'), require('@arena/sdk/map-data'). " +
  'Backward-compatible {path:"decision.js",library:"decision"} remains supported to install or overwrite a local ./decision.js copy.';
const legacySdkSummary = () => `20 Hz. CommonJS index.js exports createAgent() returning {onMatchStart?(init), onTick(ctx)}. Require only './child' or read-only '@arena/sdk/*' modules, no ../, timers, IO, async or external dependencies. Only JSON actions affect play. Each tick has ${SEAT_FUEL_STEPS} instrumented steps and 8 MiB of persistent memory.
${legacyKillRewards + legacyEpicRewards}
Physical seatId and side may swap. onMatchStart(init) provides matchId,seatId,championId,myHeroSpec,playbook, and init.roster[seatId]={seatId,championId,class,attackRange,damageType:'physical'|'magic'|'mixed',resourceType} for all 10 locked champions (use init.roster at tick 0 for matchup-aware starter and build planning). ctx.self has id,seatId,position:{x,y},hp,maxHp,mana,maxMana,stats:{attackRange,attackDamage,moveSpeed,attacksPerThousandTicks,...}, gold,inventory:(null|{itemId,cooldownTicks})[], skills[Q/W/E/R]:{rank,cooldownTicks}, summoners:[{spell,cooldownTicks},...], attackCooldownTicks,attackWindupTicks (remaining),castLockTicksRemaining,recallTicksRemaining. Stationary channeled skills/ultimates (e.g. Katarina/Karthus/Malzahar/MF/Xerath/Jhin/Vel'Koz/Caitlyn/Galio/Nunu/Fiddlesticks R, Aurelion Sol Q, Master Yi W) report remaining ticks in self.castLockTicksRemaining and are immediately cancelled by any move or cast order—hold position while channeling unless flashing lethal danger. Never mutate observations.
ctx.sense has visibleEnemies (id,seatId,championId,position,velocity,level,hp,maxHp,mana,maxMana,attackRange,shield,bountyGold,armor,magicResist,attackDamage,abilityPower,observedCasts; includes distant allies' sightings), lastSeenEnemies keyed by seat, enemyScoreboard (fog-compliant Tab scoreboard for all 5 opponents: seatId,championId,level,kills,deaths,assists,cs,lastKnownInventory,lastSeenTick — inventory/level/cs refresh only when sighted in vision), minions (id,side,lane,hp,position,incomingTowerDamagePerTick,incomingMinionDamagePerTick,nextHitTicks,nextHitDamage), structures (kind turret/inhibitor/nexus,side,hp,position; turret aggroTargetId,platesRemaining), monsters (kind,homeSide,position,hp:null outside vision), activeSkillshots (side,primitiveId,geometry,ticksToImpact). ctx.sense.riftElement and riftZones describe the public terrain change and its geometry. P17 heals or shields nearby allies. P18 SELF_EMPOWER_STEROID follows its caster, granting attack speed, move speed, lifesteal, tenacity and optional on-hit damage. P19 ZONE_CONTROL_FIELD pulses damage and slows enemies in a circle. Grounding blocks dash, vault and flash. ctx.allies excludes self. ctx.myHeroSpec[slot].primitives gives ranges, widths, projectileSpeed etc. ctx.playbook.seatDirectives[ctx.self.seatId] gives coach macro direction only (laningPosture, optional recommendedCounterStat); exact item choices, dynamic counter-building, recalls and active-item usage belong entirely to your own algorithm.
ctx.math.estimateDamage(slot,targetId), math.predictIntercept(from,pos,velocity,speed), math.isBlockedByMinion(from,to,width); ctx.nav.findPath(from,to),isWalkable(pos),isBrush(pos); ctx.shop provides getItem(id), goldNeeded(id), buildPath(id), listItems(tier?), exclusiveGroups(id), and canBuy(id,gold?). When self.lolRules is true, buying and fountain regeneration require distance <= 140 (fountain.radius / 4) from fountain center; leaving fountain out of combat grants Homeguard (+45%/+85% MS before/after 14:00 for 7s, cancelled on combat); ranged/siege minion attacks fly at 33/60 u/tick and nextHitTicks/nextHitDamage report the earliest incoming volley/turret hit; respawns use LoL BRW+TIF; shop enforces item exclusivity via ctx.shop.exclusiveGroups(id).
Return {} or {move?,cast?,instantCast?,shopOp?,commsOp?,intentTag?}; omit absent fields. Integer coordinates 0..16000. move:{mode:'path_to',target:{x,y}} or {mode:'step_dir',dir:{x,y}} or {mode:'stop'|'recall'}. Movement persists. cast:{slot:'AA'|'Q'|'W'|'E'|'R'|'SUMMONER_1'|'SUMMONER_2'|'ITEM_ACTIVE'|'WARD',targetUnitId?,targetPos?}. Walk speed per tick=self.stats.moveSpeed/10. Attack period=round(1000/self.stats.attacksPerThousandTicks) ticks with ~25% windup; self.attackWindupTicks reports remaining windup. Ranged AA (range>=400) travels 105 units/tick. Teleport channels for 60 ticks (3s, tracked via self.teleportTicksRemaining) locking movement/casts. ${legacySdkTurretRules} Lane waves spawn every 600 ticks (30s); last-hitting awards gold and lane minions grant XP within 1400 units. Jungle camps spawn at tick 600, dragon at 6000, baron at 24000. Heal restores 90+15*level HP to self and the lowest-HP living ally within 850, with 30% haste for 20 ticks (4800 CD). Barrier shields self for 115+20*level for 40 ticks (3600 CD). self.cleanseable flags current CC or exhaust. Smite range is 550. Under S16 rules self.smiteDamage is 600 / 900 / 1200 by upgrade tier. Carrying Smite adds a jungle companion strike on damaging attacks or basic/ultimate spells against monsters, at most once per second. Smite itself deals exactly its displayed damage. shopOp:{op:'buy',itemId} or {op:'sell',slotIndex} or {op:'swap_trinket',trinket}. intentTag <=32 characters.
ctx.comms has activeContract,nextInitiationTick,inbox. PROPOSE requires intent GANK/DIVE_TOWER/CONTEST_DRAGON/START_BARON/PUSH_TOWER/INVADE_BUFF, rallyPos,etaTicks,invitedSeats (1..4 living allied seatIds excluding self), optional targetId. ACK requires proposalId,readyInTicks; REJECT requires proposalId,reason LOW_HP_MP/SKILL_ON_CD/WAVE_TRAPPED/DANGER_FOG; SOS requires threatId. Use {kind:'PROPOSE'|'ACK'|..., ...}. Under S16 lolRules, LOCKED_CONTRACT persists until the objective dies or the squad disengages (instead of expiring at executeTick+36)—always respect base-defense/retreat exits so stale pit contracts do not pull you back. Honor pending invitations and locked contracts.`;
const s16SdkSummary = () => `20 Hz; CommonJS index.js exports createAgent() → {onMatchStart?(init),onTick(ctx)}. Only './child' or read-only '@arena/sdk/*' requires (@arena/sdk/decision [choose,latch,deadband,progress,timerReady], @arena/sdk/tower-safety, @arena/sdk/closing-core, @arena/sdk/wave-hazard, @arena/sdk/combat-geom, @arena/sdk/roles, @arena/sdk/grapple-clearance, @arena/sdk/map-data); no ../, timers, IO, async or external dependencies. Return JSON actions. Per tick: ${SEAT_FUEL_STEPS} steps; persistent memory: 8 MiB.
${s16KillRewards}
${s16MacroSdk}
Seats/sides may swap. init: matchId,seatId,championId,myHeroSpec,playbook,roster (all 10: seatId,championId,class,attackRange,damageType physical/magic/mixed,resourceType,summoners,secondaryTree,kit,powerSpike,archetype). Use rosters for matchup builds. Read-only self: id,seatId,position{x,y},hp,maxHp,mana,maxMana,stats{attackRange,attackDamage,moveSpeed,attacksPerThousandTicks,...},gold,inventory[null|{itemId,cooldownTicks}],skills[Q/W/E/R]{rank,cooldownTicks},summoners[{spell,cooldownTicks}],buffs[{kind,remainingTicks}],baronBuffTicksRemaining,runePage,runeStates,attackCooldownTicks,attackWindupTicks,castLockTicksRemaining,recallTicksRemaining. During stationary channels castLockTicksRemaining counts down; moving/casting cancels immediately.
ctx.sense: visibleEnemies (id,seatId,championId,position,velocity,level,hp,maxHp,mana,maxMana,attackRange,shield,bountyGold,armor,magicResist,attackDamage,abilityPower,observedCasts,buffs; allied vision included), lastSeenEnemies[seat], enemyScoreboard (all 5: seatId,championId,level,kills,deaths,assists,cs,lastKnownInventory,lastSeenTick; inventory/level/cs update on sight), minions (id,side,lane,hp,position,incomingTowerDamagePerTick,incomingMinionDamagePerTick,nextHitTicks,nextHitDamage), structures (turret/inhibitor/nexus,side,hp,position; turrets: aggroTargetId,platesRemaining,towerHeatStacks), monsters (kind,homeSide,position,hp:null in fog), activeSkillshots (side,primitiveId,geometry,ticksToImpact), riftElement,riftZones (public terrain), public (epics,dragons,soul,teamBuffs,killFeed,enemyRespawnTicks,structureFeed,inhibitors), intel (camps 4-state alive/respawning/empty/unknown,enemyCasts up to 16 seen casts). P17 ally heal/shield; P18 SELF_EMPOWER_STEROID follows caster (+AS/MS/lifesteal/tenacity, optional on-hit); P19 ZONE_CONTROL_FIELD pulses AoE damage/slow. Grounding blocks dash/vault/flash. ctx.allies excludes self. ctx.myHeroSpec[slot].primitives: range,width,projectileSpeed. ctx.playbook provides level1Plan,jungleOpeningPlan?,earlyObjectiveTrade?,strongSide,weakSide,objectiveFocus,teamfightStyle,primaryEngageSeat?,protectedCarrySeat?,priorityTargets,seatDirectives[ctx.self.seatId]:{laningPosture,recommendedCounterStat?,comboRole?,ultDiscipline?}; player controls items, recalls and actives.
ctx.math.estimateDamage(slot,targetId), math.predictIntercept(from,pos,velocity,speed), math.isBlockedByMinion(from,to,width); ctx.nav.findPath(from,to),isWalkable(pos),isBrush(pos); ctx.shop provides getItem(id), goldNeeded(id), buildPath(id), listItems(tier?), exclusiveGroups(id), and canBuy(id,gold?). Shop/regen within 140 (fountain.radius / 4) of fountain center. Out-of-combat fountain exit: 7s Homeguard (+45% MS before 14:00, +85% after; combat cancels). Ranged/siege bolts: 33/60u/t; nextHitTicks/nextHitDamage = first volley/tower hit. LoL BRW+TIF respawns. Cassiopeia cannot buy boots (passive MS/level).
Return {} or {move?,cast?,instantCast?,shopOp?,commsOp?,intentTag?}. Integer coords 0..16000. move:{mode:'path_to',target:{x,y}}|{mode:'step_dir',dir:{x,y}}|{mode:'stop'|'recall'}; persists. cast:{slot:'AA'|'Q'|'W'|'E'|'R'|'SUMMONER_1'|'SUMMONER_2'|'ITEM_ACTIVE'|'WARD',targetUnitId?,targetPos?}. Speed/tick=moveSpeed/10; AA period=round(1000/attacksPerThousandTicks), ~25% windup (attackWindupTicks remaining); range>=400: 105u/tick. Teleport locks moves/casts for 60t (teleportTicksRemaining). ${s16TurretRules} Waves every 600t before 14:00, 500t from 14:00, 400t from 30:00. Melee/ranged 20g/14g; cannon/super gold fixed at spawn: 50g +1g per 90s. Camps spawn 600t, dragon 6000t, Baron 24000t. Heal: self + lowest-HP living ally within 850, 90+15*level HP, +30% MS for 20t, CD4800t. Barrier: 115+20*level shield for 40t, CD3600t. self.cleanseable: CC/exhaust. Smite range 550; S16 deals exactly self.smiteDamage (600/900/1200); AA/QWER damage to monsters triggers pet strike ≤1/s. shopOp:{op:'buy',itemId}|{op:'sell',slotIndex}|{op:'swap_trinket',trinket}. intentTag ≤32 chars.
ctx.comms: activeContract,nextInitiationTick,inbox. commsOp:{kind,...}. PROPOSE: intent GANK/DIVE_TOWER/CONTEST_DRAGON/START_BARON/PUSH_TOWER/INVADE_BUFF, optional tactic CROSS_MAP_SYNC/WOMBO_ENGAGE/PEEL_CARRY/BAIT_TRAP, optional needTag HARD_CC/TANK_TOWER/BURST_FOLLOW/VISION_SWEEP/BALL_OR_BUFF_DELIVERY/KNOCKUP_CHAIN/GLOBAL_ARRIVAL/STACK_MARK, optional anchorSeat, rallyPos,etaTicks,invitedSeats (1..4 living allies excluding self),targetId?. ACK: proposalId,readyInTicks. REJECT: proposalId,reason LOW_HP_MP/SKILL_ON_CD/WAVE_TRAPPED/DANGER_FOG. SOS: threatId. Honor invites/contracts. S16 pit and tower contracts end on objective death or disengagement, with a 900-tick cap after execution. Non-pit contracts with tactic expire at executeTick+100 (or earlier on anchorSeat/targetId death); other PROPOSE intents expire at executeTick+60 (legacy contracts: executeTick+36).`;
function coachEvidence(input: CoachInput) {
  return {
    side: input.side, squad: squadOn(input, input.side), trainingSeats: input.trainingSeats,
    seed: input.seed, gameNumber: input.gameNumber,
    roster: Object.fromEntries(seatsForSide(input.side).map(id => {
      const participant = input.participants?.[id];
      const family = participant?.family ?? familyForSeat(input.trainingSeats?.[id] ?? id);
      return [id, { family: FAMILIES[family].displayName, role: roleOf(id), doctrine: FAMILY_DOCTRINES[family] }];
    })),
    proficiency: SEAT_IDS.flatMap(id => input.proficiency?.[id] ? [[id, input.proficiency[id].heroProficiency]] : []),
    reports: input.reports.map((m, i) => {
      const history = previousSeats(input, m);
      return {
        matchId: m.matchId, winner: m.winner, winningSquad: winningSquad(m), ticks: m.durationTicks,
        seats: SEAT_IDS.map(currentSeat => {
          const physicalSeat = history[currentSeat], s = m.seats[physicalSeat];
          return { physicalSeat, currentSeat, trainingSeat: s.trainingSeat, championId: s.championId,
            csAt10Min: s.csAt10Min, visionScore: s.visionScore ?? 0, laneTradeNetHp: s.laneTradeNetHp, deaths: s.deathTraces.length,
            contractsLocked: s.comms.contractsLocked, ...input.diagnostics?.[i]?.[s.trainingSeat] };
        }),
      };
    }),
  };
}
type Operation = 'evolve' | 'draft' | 'playbook';
export type Slot = SeatId | Side;
function extractOuterJsonObject(text: string): string | null {
  let start = -1, depth = 0, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
export function jsonReply(text: string): Record<string, unknown> {
  const cleaned = text
    .trim()
    .replace(/^(?:<think>[\s\S]*?<\/think>\s*)+/i, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned);
  } catch (error) {
    const extracted = extractOuterJsonObject(cleaned);
    if (!extracted) throw error;
    raw = JSON.parse(extracted);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Provider must return one JSON object');
  return raw as Record<string, unknown>;
}
const heroFile = /^heroes\/([a-z0-9]+(?:_[a-z0-9]+)*)\.js$/;
const archetypeFile = /^archetypes\/[^/]+\.js$/;
function isLolWorkspace(input: EvolutionInput) {
  return Boolean(input.files['macro.js'] && input.files['lane-safety.js']) || Object.keys(input.files).some(path => archetypeFile.test(path)) ||
    input.catalog?.some(h => h.lolChampionKey || h.lolPatch);
}
function recentPicks(input: EvolutionInput) {
  const last = input.lastMatchDiagnostics?.[input.seatId] ??
    Object.values(input.lastMatch?.seats ?? {}).find(s => s.trainingSeat === input.seatId);
  return [...(last ? [last.championId] : []), ...(input.matches ?? []).map(m => m.championId).reverse()];
}
function isRoleCompatibleSpecialist(slug: string, role: ReturnType<typeof roleOf>): boolean {
  const aff = lolLaneAffinity(slug, role);
  if (aff === undefined) return true; // Preserve synthetic unit-test slugs outside LOL_CATALOG
  return aff >= 55 || (LOL_FLEX_ROLES[slug] ?? []).includes(role) || (LOL_POCKET_ROLES[slug] ?? []).includes(role);
}
function parseManifestList(raw: string | undefined): string[] | undefined {
  const m = /^module\.exports = (\[[^\n]*\]);\n?$/.exec((raw ?? '').trim());
  if (!m) return undefined;
  try {
    const list: unknown = JSON.parse(m[1]!);
    if (Array.isArray(list)) return list.filter((v): v is string => typeof v === 'string');
  } catch {
    /* A custom dispatcher is contestant code. */
  }
  return undefined;
}
function manageLolSpecialists(
  input: EvolutionInput,
  submitted: WorkspaceFiles,
  options: { purgeOffRole?: boolean } = {},
): WorkspaceFiles {
  const files = { ...submitted };
  const seatRole = roleOf(input.seatId);
  for (const [path,src] of Object.entries(input.files)) {
    if (archetypeFile.test(path) && !Object.hasOwn(files,path)) files[path] = src;
  }
  const prior = parseManifestList(input.files['specialists.js']) ?? [];
  const managed = input.files['specialists.js'] !== undefined && input.files['specialists.js'] === specialistManifest(prior);
  const subSpecChanged = files['specialists.js'] !== undefined && files['specialists.js'] !== input.files['specialists.js'];
  const subCurated = subSpecChanged ? parseManifestList(files['specialists.js']) : undefined;
  const subCuratedSet = subCurated ? new Set(subCurated) : undefined;
  const purgeOffRole = Boolean(options.purgeOffRole);

  if (purgeOffRole || subCuratedSet) {
    for (const path of Object.keys(files)) {
      const m = heroFile.exec(path);
      if (!m) continue;
      const id = m[1]!;
      const freshlyTouchedHero = !Object.hasOwn(input.files, path) || files[path] !== input.files[path];
      if (purgeOffRole && !freshlyTouchedHero && !isRoleCompatibleSpecialist(id, seatRole)) {
        delete files[path];
        continue;
      }
      if (subCuratedSet && !subCuratedSet.has(id) && !freshlyTouchedHero) {
        delete files[path];
      }
    }
  }

  const heroes = Object.keys(files).sort().flatMap(path => heroFile.exec(path)?.slice(1) ?? []);
  const ordered = new Set([
    ...(subCurated ?? []),
    ...recentPicks(input).filter(id => !purgeOffRole || isRoleCompatibleSpecialist(id, seatRole)),
    ...heroes.filter(id => !Object.hasOwn(input.files,'heroes/'+id+'.js')),
    ...prior.filter(id => !purgeOffRole || isRoleCompatibleSpecialist(id, seatRole)),
    ...(input.topChampions ?? []).map(h => h.championId).filter(id => !purgeOffRole || isRoleCompatibleSpecialist(id, seatRole)),
    ...heroes,
  ]);
  let bytes = Object.entries(files).reduce((total,[path,source]) =>
    total + (heroFile.test(path) || (managed || Boolean(subCurated)) && path === 'specialists.js' ? 0 : Buffer.byteLength(source)), 0);
  const kept: string[] = [];
  for (const id of ordered) {
    const path = 'heroes/'+id+'.js';
    if (!Object.hasOwn(files,path)) continue;
    const size = Buffer.byteLength(files[path]!);
    const manifestBytes = (managed || Boolean(subCurated)) ? Buffer.byteLength(specialistManifest([...kept,id])) : 0;
    if (kept.length >= LOL_SPECIALIST_LIMIT || bytes + size + manifestBytes > WORKSPACE_LIMIT_BYTES) delete files[path];
    else { kept.push(id); bytes += size; }
  }
  if (managed || Boolean(subCurated)) files['specialists.js'] = specialistManifest(kept);
  return files;
}
let fullCatalogRoles: string | undefined;
function stockRolesSource(source: string) {
  return source === WORKSPACE_TEMPLATES.lol_baseline['roles.js'] ||
    source === (fullCatalogRoles ??= createLolBaselineWorkspace(LOL_CATALOG).files['roles.js']!);
}
// The grouped view retains original entry indices as well as every map value.
// Only canonical generated sources take this path; contestant files remain literal.
function compactRoleTable(source: string) {
  const roles = championRoleTable(source === WORKSPACE_TEMPLATES.lol_baseline['roles.js'] ? [] : LOL_CATALOG);
  const groups: Record<string,string[]> = {};
  const lastIndex: Record<string, number> = {};
  Object.entries(roles).forEach(([champion, role], index) => {
    const consecutive = lastIndex[role] === index - 1;
    (groups[role] ??= []).push(consecutive ? champion : index+'='+champion);
    lastIndex[role] = index;
  });
  return Object.fromEntries(Object.entries(groups).map(([role,entries]) => [role,entries.join(' ')]));
}
export function buildPrunedEvolutionFiles(input: EvolutionInput) {
  const activeChampions = new Set([...recentPicks(input), ...(input.topChampions ?? []).map(h => h.championId)]);
  const managed = isLolWorkspace(input) ? manageLolSpecialists(input,input.files) : undefined;
  // Series submissions can contain thousands of tabs in edited modules.
  // Present these in the same literal source blocks as the stock modules.
  const seriesReview = !input.lastMatch && !!input.matches?.length && !!input.evolutionMode;
  const files: Record<string, string> = {};
  const omittedHeroFiles: Record<string, number> = {};
  const verbatimFiles: Record<string, string> = {};
  const generatedTables: Record<string, string | { format:string; groups:Record<string,string> } |
    { format:string; size:number; firstRows:number[][] }> = {};
  let usedBytes = 0;
  for (const [path, source] of Object.entries(input.files)) {
    const bytes = Buffer.byteLength(source, 'utf8');
    usedBytes += bytes;
    const hero = heroFile.exec(path);
    // Preserve custom code and the active champions. Unchanged stock specialists
    // for unrelated champions remain editable in the workspace via their paths.
    const inactiveStock = hero && managed && input.lastMatch && activeChampions.size > 0 &&
      !activeChampions.has(hero[1]!) && source === WORKSPACE_TEMPLATES.lol_baseline[path];
    if (managed && path === 'grapple-clearance.js' && source === WORKSPACE_TEMPLATES.lol_baseline[path]) {
      if (activeChampions.has('akshan')) {
        const rows = grappleClearanceRows;
        const size = rows.length;
        const mirrored = rows.every((row,y) => row.length === rows[size-1-y]!.length &&
          row.every((x,i) => size-1-x === rows[size-1-y]![row.length-1-i]));
        if (mirrored) generatedTables[path] = { size, firstRows:rows.slice(0,Math.ceil(size/2)),
          format:'module.exports is an array of x-columns by y. For other y, row = firstRows[size-1-y].map(x=>size-1-x).reverse().' };
        else files[path] = source;
      } else {
        generatedTables[path] = 'Unmodified Akshan E map table. Row y lists ascending x with !terrain.walkable[y*width+x] && !terrain.solid[y*width+x] in the baked Rift map. File remains editable.';
      }
    } else if (managed && path === 'roles.js' && stockRolesSource(source)) {
      generatedTables[path] = {format:'module.exports maps champion to group. index=champion starts a run; each following bare champion advances the original index by one.',groups:compactRoleTable(source)};
    } else if (hero && !input.coachDebrief?.includes(path) && (inactiveStock || (managed ? !Object.hasOwn(managed,path) : !activeChampions.has(hero[1]!)))) {
      omittedHeroFiles[path] = bytes;
    }
    else if (managed && source === managed[path] &&
      (bytes >= 6_000 || ['jungle.js','shop.js','recall.js','survival.js','vision.js','tower-safety.js'].includes(path)) &&
      (source === WORKSPACE_TEMPLATES.lol_baseline[path] || seriesReview && path.endsWith('.js') && !path.includes('/'))) {
      verbatimFiles[path] = source;
    } else files[path] = managed?.[path] ?? source;
  }
  return {
    files,
    omittedHeroFiles,
    verbatimFiles,
    generatedTables,
    workspaceQuota: {
      usedBytes,
      limitBytes: WORKSPACE_LIMIT_BYTES,
      remainingBytes: Math.max(0, WORKSPACE_LIMIT_BYTES - usedBytes),
      fileLimitBytes: WORKSPACE_FILE_LIMIT_BYTES,
    },
  };
}
function workspaceSourceBlock(path: string, source: string) {
  return `Workspace source: ${path} (${Buffer.byteLength(source)} UTF-8 bytes)\n${source}\n`;
}
export function buildEvolutionPrompt(input: EvolutionInput, options: { pruneHeroFiles?: boolean } = {}): string {
  const { editor, lastMatch, lastMatchDiagnostics, repairFeedback, coachDebrief, catalog, evolutionMode, hotfixBudget, teamNotes, ...seatInput } = input;
  const family = familyForSeat(input.seatId);
  const lol = isLolWorkspace(input);
  const effectiveFiles =
    teamNotes !== undefined && !Object.hasOwn(input.files, 'team_notes.md')
      ? { ...input.files, 'team_notes.md': teamNotes }
      : input.files;
  const effectiveInput = effectiveFiles === input.files ? input : { ...input, files: effectiveFiles };
  const pruned = options.pruneHeroFiles || lol ? buildPrunedEvolutionFiles(effectiveInput) : undefined;
  const view = editor && seatSourceView(effectiveFiles, editor, [repairFeedback,coachDebrief].join('\n'), recentPicks(input));
  let quotaWarning = '';
  if (pruned) {
    const used = pruned.workspaceQuota.usedBytes;
    const rem = pruned.workspaceQuota.remainingBytes;
    const criticalTotal = used >= WORKSPACE_LIMIT_BYTES * 0.90;
    const nearTotal = used >= (lol ? WORKSPACE_LIMIT_BYTES * 0.75 : Math.min(WORKSPACE_LIMIT_BYTES * 0.75, 220_000));
    const singleFileWarnBytes = lol ? 54_000 : 48_000;
    const largeFiles = Object.entries(input.files)
      .map(([path, src]) => [path, Buffer.byteLength(src, 'utf8')] as const)
      .filter(([, bytes]) => bytes >= singleFileWarnBytes)
      .sort((a, b) => b[1] - a[1]);
    if (criticalTotal) {
      const prunableHeroes = Object.entries(pruned.omittedHeroFiles)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([p, b]) => `${p}=${b}B`);
      const biggestFiles = Object.entries(input.files)
        .map(([p, src]) => [p, Buffer.byteLength(src, 'utf8')] as const)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([p, b]) => `${p}=${b}B`);
      quotaWarning =
        `CRITICAL WORKSPACE QUOTA EMERGENCY — total workspace is ${used}/${WORKSPACE_LIMIT_BYTES} bytes (ONLY ${rem} bytes left before hard WorkspaceQuotaError rejection!). ` +
        (prunableHeroes.length > 0
          ? `FAST SLIMMING TURN ONLY: DO NOT rewrite large core files in full this turn; simply delete 3–5 largest omitted heroes/*.js files with {path,delete:true} AND remove their require('./heroes/<slug>') lines from index.js via minimal patches (defer heavy tactical rewrites to next gen so this turn finishes fast under budget). Prime delete candidates: ${prunableHeroes.join(', ')}. `
          : `KEEP THIS TURN FAST & TARGETED: DO NOT emit full-file {path,source} rewrites of 30KB+ files in one turn (risks output timeout); use ONLY 1–3 concise {path,patches:[{search,replace}]} edits to trim dead/duplicate branches or hold size flat, aiming for gradual 5–10 KB trims per turn. `) +
        `Largest files overall: ${biggestFiles.join(', ')}.` +
        (largeFiles.length > 0
          ? ` Per-file 64 KB cap warning: ${largeFiles.map(([p, b]) => `${p}=${b}B`).join(', ')}.`
          : '') +
        '\n';
    } else if (nearTotal || largeFiles.length > 0) {
      const parts: string[] = [];
      if (nearTotal) {
        parts.push(
          `total workspace is ${used}/${WORKSPACE_LIMIT_BYTES} bytes (${rem} bytes remaining; eliminate conflicting legacy patches, dead branches, or stale helpers so workspace stays lean and maintainable)`,
        );
      }
      if (largeFiles.length > 0) {
        parts.push(
          lol ? `BLOAT REFACTOR TRIGGER — ≥54 KB (cap ${WORKSPACE_FILE_LIMIT_BYTES}): ${largeFiles.map(([p, b]) => `${p}=${b}B`).join(', ')}. Consolidate at most one file toward ≤45 KB; patch others` : `BLOAT REFACTOR TRIGGER — oversized files (>=48 KB toward the ${WORKSPACE_FILE_LIMIT_BYTES}-byte per-file cap): ${largeFiles.map(([p, b]) => `${p}=${b}B`).join(', ')} (DO NOT keep stacking band-aid patches on bloated modules; pick at most 1 oversized file this turn and issue a clean consolidated {path,source} full-file rewrite to delete redundant/conflicting conditions and shrink it toward <=40 KB while keeping other files minimal via {path,patches})`,
        );
      }
      quotaWarning = 'WORKSPACE QUOTA ALERT — ' + parts.join('; ') + '.\n';
    }
  }
  const relevant = new Set([...recentPicks(input), ...(input.topChampions ?? []).map(h => h.championId),
    ...input.telemetry.heroProficiency.map(h => h.championId),
    ...(lol && lastMatchDiagnostics ? [lastMatchDiagnostics[input.seatId].opponentChampionId] : []),
    ...Object.keys(pruned?.files ?? input.files).flatMap(path => heroFile.exec(path)?.slice(1) ?? [])]);
  const priors = catalog?.filter(h => !relevant.size || relevant.has(h.slug)).map(lolPrior).filter(Boolean);
  const payload = {
    ...seatInput,
    ...(lol && (input.lastMatch || view) && input.topChampions && { topChampions: input.topChampions.map(hero =>
      hero.kit ? { ...hero, kit: promptKit(hero.kit) } : hero) }),
    ...(priors?.length && { lolChampions: priors }),
    ...(pruned && {
      files: pruned.files,
      ...(Object.keys(pruned.generatedTables).length > 0 && { generatedTables: pruned.generatedTables }),
      ...(Object.keys(pruned.omittedHeroFiles).length > 0 && { omittedHeroFiles: pruned.omittedHeroFiles }),
      workspaceQuota: pruned.workspaceQuota,
    }),
    ...(view && { files: undefined, generatedTables: undefined, omittedHeroFiles: undefined,
      workspaceIndex: view.manifest, queryResults: view.status }),
    faults: input.faults.slice(0, 4),
    faultCount: input.faults.length,
    lastMatch: lastMatch && hotfixMatchSummary(lastMatch, input.seatId, lastMatchDiagnostics, Boolean(lol)),
    role: roleOf(input.seatId),
    family: FAMILIES[family].displayName,
    doctrine: FAMILY_DOCTRINES[family],
  };
  const budgetInfo = evolutionMode === 'quick'
    ? (hotfixBudget ?? DEFAULT_QUICK_HOTFIX_BUDGET)
    : undefined;
  const notesInstruction =
    'Dual-notes policy: `team_notes.md` (if present) is READ-ONLY coach/team agreement (any edit/delete to `team_notes.md` will be ignored and reverted); ' +
    '`notes.md` is YOUR private cross-game/cross-BO5 notebook — you are encouraged to update `notes.md` via edits with matchup lessons and next-step plans (if omitted, existing `notes.md` is preserved). ' +
    (budgetInfo
      ? `INTER-GAME QUICK HOTFIX LIMIT: modify at most ${budgetInfo.maxCodeFiles} code file(s) and at most ${budgetInfo.maxChangedLines} changed lines total (excluding notes.md); exceeding this rolls back your changes. `
      : '');
  const seatRoleForGap = roleOf(input.seatId);
  const playedMissingSpecs = lol
    ? [
        ...new Set([
          ...recentPicks(input),
          ...(input.topChampions ?? []).slice(0, 4).map((h) => h.championId),
        ]),
      ].filter((id) => !Object.hasOwn(input.files, `heroes/${id}.js`) && isRoleCompatibleSpecialist(id, seatRoleForGap))
    : [];
  const remBytesForGap = pruned?.workspaceQuota.remainingBytes ?? WORKSPACE_LIMIT_BYTES - 200_000;
  const specialistGapNotice =
    lol && playedMissingSpecs.length > 0 && remBytesForGap >= 14_000 && evolutionMode !== 'quick'
      ? `SPECIALIST COVERAGE GAP — Your drafted/core pool champions [${playedMissingSpecs.slice(0, 6).join(', ')}] currently run on generic fallback with NO dedicated heroes/<slug>.js module (${Math.round(remBytesForGap / 1024)} KiB free quota available; up to ${LOL_SPECIALIST_LIMIT} heroes/<slug>.js supported and specialists.js updates automatically). Dual-track 1+1 evolution budget: alongside fixing 1–2 proven core module bugs, create 1 concise heroes/<slug>.js module (~1.2–2.5 KiB, exporting (f, flow) => ...) for your highest-impact unspecialized champion using its exact kit primitives and lolChampions[].synergy rules!\n`
      : '';
  const prefix = (
    (repairFeedback
      ? (editor ? 'PRIVATE WORKSPACE FEEDBACK\n' : 'PREVIOUS SUBMISSION FAILED VALIDATION — fix this exact error and return valid JSON: ') + repairFeedback + '\n'
      : '') +
    quotaWarning +
    specialistGapNotice +
    notesInstruction +
    (coachDebrief
      ? '=== HEAD COACH & LOCKER-ROOM DEBRIEF ===\n' +
        coachDebrief.trim() +
        '\n=== END COACH DEBRIEF ===\n' +
        'Coach reviews and `team_notes.md` are hypotheses, not mandatory commands: independently verify them against your own source code and match telemetry, adopt what holds up, reject or override what does not, and freely refactor, simplify, or dismantle existing scaffolding in your workspace whenever a cleaner design works better.\n'
      : '') +
    (lol ? (
    (view
      ? 'Return JSON only {edits:[...],summary,expression}. Dual-track 1+1 budget: fix 1–2 high-evidence core module bugs/regressions AND, when a drafted/core champion lacks heroes/<slug>.js (or an existing heroes/<slug>.js has 0-hit / wrong-geometry casts), create or fix 1 heroes/<slug>.js module in the same turn. Keep working behavior intact. NEVER defer a code-path + telemetry proven high-death or 0-hit fault with "unverified causality" — verify via draft if needed and ship the code fix now. Verify variable scope, early returns and the last writer of move/cast. Check boundary crossings on consecutive ticks. Coach priorities are hypotheses. You choose your tactics. ' +
        'Your private files below have numbered labels. workspaceIndex entries are [path,totalLines,shownLines]. Prefer {path,ranges:[{from:"12@abcdef",to:"14@fedcba",replace:"complete replacement lines"}]}. Copy actual labels before |. Ranges are inclusive, disjoint, relative to the displayed revision. Omit to for a single line. Empty replacement deletes those lines. Preserve indentation, omit labels. Never span omitted lines. ' +
        'Also supported: {path,patches:[{search,replace}]} for unique literal text without labels, {path,source} for new files or intentional full rewrites, {path,delete:true}. Never replace a partial file from an excerpt. Unedited files stay. ' +
        (editor?.allowDraft
          ? 'Free private draft check available (does NOT consume your syntax/patch repair safety net!): add "draft":[{"op":"read_file","path":"base.js","start":20,"end":70}] to your JSON before final submit. Up to six requests. Other ops: search_code (literal text, optional path), diff_workspace, run_static_check, run_scenario (champion slug), run_scrim, get_action_trace (game number, tick starting at 1), run_anomaly_clip (optional game 1-5, tick, durationTicks; replays your flagged match clip in <0.2s and reports turns/reversals, net vs path distance, hpLoss, and intentTags). You can include edits in the draft. A draft is not published. On the next turn, submit your final edits (a full syntax/patch repair attempt still remains if needed). '
          : 'Submit turn. Ship your verified edits now. ') +
        BUILTIN_SDK_MODULES_NOTE + ' Require helpers explicitly from your own code. No automatic action override. '
      : pruned
      ? 'Return only JSON {edits:[...],summary,expression}. Prefer {path,patches:[{search,replace}]} with unique exact matches; {path,source} creates/rewrites; {path,delete:true} or {path,source:null} deletes. ' +
        `Quota: ${WORKSPACE_LIMIT_BYTES / 1024} KiB total, ${WORKSPACE_FILE_LIMIT_BYTES / 1024} KiB/file. `
      : 'You are the competing player. Return only JSON {edits:[{path,source}],summary,expression}. Use full source for additions/changes (or {path,patches:[{search,replace}]} for targeted edits). Delete or integrate unreachableFiles with {path,delete:true} or {path,source:null}. Omitted modules stay. ') +
    `Seat: ${FAMILIES[family].displayName} (${roleOf(input.seatId)}). ` +
    `Role responsibility — ${ROLE_RESPONSIBILITIES[roleOf(input.seatId)]} ` +
    'Optional style reference tag (non-binding inspiration only): see doctrine in JSON. ' +
    'Win by destroying the Nexus. Adapt to matchups, kits, telemetry and playbook. No fixed HP thresholds or preset playstyles are imposed; you may replace any module. ' +
    'missedCs.outOfRange = uncredited lane minion deaths outside AA range (roams/recalls/spacing included); castsTargetingEnemyHeroes = explicit hero targets including AAs; sense.deadEnemies = enemies dead; sense.alliedSiegeBuff = Baron/Herald siege pressure. ' +
    (`Cannon: every third wave pre-14m, odd waves 14–25m, all waves after. Cannon replaces a melee from 14m; one fewer ranged from 30m. Targets: 80–100 CS@10, 170–210 CS@20, 250–310 CS@30. Respawn small/buff/scuttle 2:15/5:00/2:30; gromp/wolves/raptors/buffs/krugs 80/85/85/90/100g (+4/3m from 6m, cap +24); scuttle 65g (+5/3m cap +30), 130–250 XP; pet treat +15g. Comp/TP/playbook: 1-3-1, 4-1, or 5-man; collect side waves. Use m.nextHitTicks/m.nextHitDamage (AA before minion bolts); prep tower CS, spell-clear after 12m, farm carry camps mid/late, allied-turret TP pre-10m. Vision: support/jungle Lv4+, free slot, no control ward held/deployed, ≥75g: buy control_ward if no goal or gold+75<next combine. ≤${LOL_SPECIALIST_LIMIT} heroes/<slug>.js via auto specialists.js. self.resourceType/resource/maxResource/stacks/marks/airborneTicks/transformedUntil; skill charges/maxCharges/rechargeTicks/recastUntil/recastReadyAt/stage/activeUntil; visibleEnemies[].attackRange/stacks/marks(with .payload)/airborneTicks; sense.companions({id,kind,owner,side,position,variant,radius,expiresTick,attachedTo}); lolChampions[].synergy documents exact champion-specific pickup/mark/stack/recast SDK keys; math.canExecute(slot,targetId). One instantCast alongside move+cast/tick. `) +
    (view ? 'Only use the JSON operations above. ' : 'Do not use tools or echo unchanged sources. ') +
    'Brief Chinese first-person reaction: one measured number + actual edit. Face: normal/think/smug/shock/angry/cry.\n'
    ) : (
    (view && editor?.allowDraft
      ? 'Optional ONE private draft check before final submit: add "draft":[...] (up to 6 ops: read_file, search_code, diff_workspace, run_static_check, run_scenario, run_scrim, get_action_trace, run_anomaly_clip (optional game 1-5, tick, durationTicks; replays your flagged match clip in <0.2s and reports turns/reversals, net vs path distance, hpLoss, and intentTags)). '
      : '') +
    (pruned
      ? 'You are the competing player. Return only JSON {edits:[...],summary,expression}. Each edit entry is: ' +
        '(1) {path,patches:[{search,replace}]} — STRONGLY PREFERRED for existing files: emit ONLY the exact unique search/replace hunks instead of re-echoing unchanged lines of large files; ' +
        '(2) {path,source} — for creating new files or genuine full-file overhauls; ' +
        '(3) {path,delete:true} or {path,source:null} — to remove unreachable or stale files. ' +
        `Stay within workspaceQuota (${WORKSPACE_LIMIT_BYTES / 1024} KiB total, ${WORKSPACE_FILE_LIMIT_BYTES / 1024} KiB per file). `
      : 'You are the competing player. Return only JSON {edits:[{path,source}],summary,expression}. Use full source for additions/changes (or {path,patches:[{search,replace}]} for targeted edits). Delete or integrate unreachableFiles with {path,delete:true} or {path,source:null}. Omitted modules stay. ') +
    `Your seat is ${FAMILIES[family].displayName} (${roleOf(input.seatId)}). ` +
    `Role responsibility — ${ROLE_RESPONSIBILITIES[roleOf(input.seatId)]} ` +
    `Optional style reference tag (non-binding inspiration only; feel free to ignore it and develop your own style): ${FAMILY_DOCTRINES[family]} ` +
    'Your sole goal is to win matches and destroy the enemy Nexus. Draw on your own knowledge of how elite players master this role and each champion\'s kit, combined with the exact game mechanics, SDK capabilities, BP matchups, and measured telemetry below. ' +
    'You have complete freedom over your strategy and algorithm design — laning, last-hitting (AA or spells), wave management, trading, recalls, itemization, vision, roaming, objective setups, teamfight positioning, and team coordination (PROPOSE/ACK/REJECT/SOS + playbook). No fixed HP thresholds or preset playstyles are imposed; refactor or replace any workspace module whenever a cleaner design performs better. ' +
    'Telemetry definitions: missedCs.outOfRange counts uncredited lane minion deaths while the assigned laner was outside AA range (including roams/recalls/spacing); castsTargetingEnemyHeroes counts explicit enemy-hero unit targets including AAs; sense.deadEnemies reports living-dead enemy count; sense.alliedSiegeBuff reports Baron/Herald siege pressure. ' +
    'You can evolve both generalized archetype/kit-driven logic (base.js, coach.js, jungle.js, comms.js, matchups/index.js, heroes/_archetypes.js) across the rotating Fearless pool and selective heroes/<slug>.js modules dispatched by ctx.self.championId in index.js with literal relative requires and a general fallback. ' +
    'Do not use tools or echo unchanged sources. ' +
    'Write a short, individual Chinese first-person postmatch reaction with one measured number and the actual code change. You may tease your own play. Choose the matching face from normal, think, smug, shock, angry, cry.\n'
    )) +
    (lol ? s16SdkSummary() : legacySdkSummary()) + '\n' +
    (view ? ('\n' + BUILTIN_SDK_MODULES_NOTE + '\n' + (Object.hasOwn(input.files,'decision.js') ? '' : 'Built-in @arena/sdk/decision reference (also installable locally via {path:"decision.js",library:"decision"}):\n' + DECISION_MODULE) +
      'PRIVATE WORKSPACE\n' + view.source + '\nEND PRIVATE WORKSPACE\n') :
    (pruned && input.matches?.length && !lastMatch && evolutionMode
      ? 'Workspace source blocks and the final JSON files map form one editable workspace. Copy patch anchors from the current file including enough nearby lines for exactly one match. Escape them once for the JSON response. Check initialization order through any helper you invoke on early returns.\n'
      : '') +
    Object.entries(pruned?.verbatimFiles ?? {}).map(([path,source]) =>
      workspaceSourceBlock(path,source)).join(''))
  );
  const json = JSON.stringify(payload);
  const reference = lol
    ? buildS16ItemReference()
    : 'Item IDs: ' + ITEM_IDS.join(',') + '.';
  return prefix + reference + '\n' + json;
}
function findTrimmedPatchSpan(current: string, search: string): { start: number; end: number; count: number; baseIndent: string } {
  const searchLines = search.replace(/\r\n/g, '\n').split('\n');
  if (searchLines.length > 1 && searchLines[searchLines.length - 1] === '') searchLines.pop();
  const trimmedSearch = searchLines.map(l => l.trim());
  if (!trimmedSearch.some(Boolean)) return { start: -1, end: -1, count: 0, baseIndent: '' };
  const rawLines = current.split('\n');
  const offsets: number[] = [];
  let pos = 0;
  for (const line of rawLines) {
    offsets.push(pos);
    pos += line.length + 1;
  }
  const m = trimmedSearch.length;
  let matchStart = -1, matchEnd = -1, count = 0, baseIndent = '';
  for (let i = 0; i <= rawLines.length - m; i++) {
    let ok = true;
    for (let j = 0; j < m; j++) {
      if (rawLines[i + j]!.trim() !== trimmedSearch[j]) { ok = false; break; }
    }
    if (ok) {
      count++;
      if (count === 1) {
        matchStart = offsets[i]!;
        const lastIdx = i + m - 1;
        matchEnd = offsets[lastIdx]! + rawLines[lastIdx]!.length;
        baseIndent = /^(\s*)/.exec(rawLines[i]!)?.[1] ?? '';
      }
    }
  }
  return { start: matchStart, end: matchEnd, count, baseIndent };
}
function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
}

function normalizeJsForPatchMatch(source: string): { norm: string; starts: number[]; ends: number[] } {
  let norm = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      norm += ch;
      starts.push(i);
      ends.push(i + 1);
      i++;
      while (i < n) {
        const c = source[i]!;
        norm += c;
        starts.push(i);
        ends.push(i + 1);
        i++;
        if (c === '\\' && i < n) {
          norm += source[i]!;
          starts.push(i);
          ends.push(i + 1);
          i++;
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }
    if (/\s/.test(ch)) {
      const wsStart = i;
      while (i < n && /\s/.test(source[i]!)) i++;
      const prev = norm.length > 0 ? norm[norm.length - 1] : undefined;
      const next = i < n ? source[i] : undefined;
      if (isIdentChar(prev) && isIdentChar(next)) {
        norm += ' ';
        starts.push(wsStart);
        ends.push(i);
      }
      continue;
    }
    norm += ch;
    starts.push(i);
    ends.push(i + 1);
    i++;
  }
  return { norm, starts, ends };
}

function findWhitespaceFlexiblePatchSpan(current: string, search: string): { start: number; end: number; count: number; baseIndent: string } {
  const sNorm = normalizeJsForPatchMatch(search);
  if (!sNorm.norm.length) return { start: -1, end: -1, count: 0, baseIndent: '' };
  const cNorm = normalizeJsForPatchMatch(current);
  const firstIsIdent = isIdentChar(sNorm.norm[0]);
  const lastIsIdent = isIdentChar(sNorm.norm[sNorm.norm.length - 1]);
  let count = 0;
  let matchStart = -1;
  let matchEnd = -1;
  let baseIndent = '';
  let from = 0;
  while (from <= cNorm.norm.length - sNorm.norm.length) {
    const hit = cNorm.norm.indexOf(sNorm.norm, from);
    if (hit < 0) break;
    from = hit + 1;
    const rawStart = cNorm.starts[hit]!;
    const rawEnd = cNorm.ends[hit + sNorm.norm.length - 1]!;
    if (firstIsIdent && rawStart > 0 && isIdentChar(current[rawStart - 1])) continue;
    if (lastIsIdent && rawEnd < current.length && isIdentChar(current[rawEnd])) continue;
    count++;
    if (count === 1) {
      const lineStart = current.lastIndexOf('\n', rawStart - 1) + 1;
      const prefix = current.slice(lineStart, rawStart);
      if (/^[ \t]*$/.test(prefix)) {
        baseIndent = prefix;
        matchStart = /^\s/.test(search) ? lineStart : rawStart;
      } else {
        matchStart = rawStart;
      }
      matchEnd = rawEnd;
    }
  }
  return { start: matchStart, end: matchEnd, count, baseIndent };
}

function reindentPatchReplacement(search: string, replace: string, targetBaseIndent: string): string {
  const sLines = search.replace(/\r\n/g, '\n').split('\n');
  const searchBase = /^(\s*)/.exec(sLines.find(l => l.trim().length > 0) ?? '')?.[1] ?? '';
  if (searchBase === targetBaseIndent) return replace;
  return replace.replace(/\r\n/g, '\n').split('\n').map(line => {
    if (!line.trim()) return line;
    const stripped = line.startsWith(searchBase) ? line.slice(searchBase.length) : line.trimStart();
    return targetBaseIndent + stripped;
  }).join('\n');
}
/** Keep code excerpts out of the ledger. Only the submitting seat receives retryHint. */
export class PatchSearchError extends Error {
  readonly retryHint: string;
  constructor(path: string, index: number, search: string, original: string, ambiguous: boolean) {
    super(`Patch search snippet ${ambiguous ? 'matched multiple locations' : 'not found'} in ${path}: patch ${index + 1}`);
    const message = [
      'No edits from the failed response were saved. Resubmit all intended edits against your original workspace. Patches in the same file run in order.',
      'Failed search (excerpt): ' + JSON.stringify(search.slice(0, 320)),
    ];
    if (ambiguous) message.push('Include enough surrounding lines to distinguish the occurrences.');
    else if (original.includes(search)) message.push('This matched the original file. Check whether your preceding edits replaced the same text.');
    else {
      const lines = original.split('\n');
      // Show a nearby line only when the player supplied a unique anchor.
      // Matching for actual writes stays strict.
      for (const line of search.split('\n').slice(0, 8)) {
        const anchor = line.trim().slice(0, 72);
        if (anchor.length < 12) continue;
        const i = lines.findIndex(l => l.includes(anchor));
        if (i < 0 || lines.some((l, j) => j !== i && l.includes(anchor))) continue;
        message.push(`Original ${path} near line ${i + 1}: ` + JSON.stringify(lines.slice(Math.max(0, i - 1), i + 2).join('\n').slice(0, 620)));
        break;
      }
    }
    this.retryHint = message.join('\n');
  }
}

export class SeatDraftError extends Error {
  constructor(readonly files: WorkspaceFiles, readonly rejected: string[], readonly feedback: string, first: Error) {
    super(first.message, { cause: first });
  }
}

export interface SeatRevision extends Revision {
  draftQueries?: SeatQuery[];
  submittedPaths?: string[];
}

export function applyEvolutionReply(input: EvolutionInput, rawText: string): SeatRevision {
  const result = jsonReply(rawText);
  if (result.draft !== undefined && !input.editor?.allowDraft) throw new WorkspaceFormatError('No draft turn available');
  const isDraftOnly = result.draft !== undefined && Boolean(input.editor?.allowDraft) && result.edits === undefined;
  if (isDraftOnly) {
    result.edits = [];
    if (typeof result.summary !== 'string' || !result.summary.trim()) result.summary = 'Draft replay query';
  }
  if (input.editor && !Array.isArray(result.edits)) throw new WorkspaceFormatError('Expected edits against the private workspace');
  const draftQueries = result.draft === undefined ? undefined : parseSeatQueries(result.draft);
  let submittedPaths: string[] | undefined;
  if (Array.isArray(result.edits)) {
    const files: Record<string, string> = Object.assign(Object.create(null), input.files);
    const rejected = new Map<string, Error>();
    const shown = input.editor && result.edits.some(e => e?.ranges) ? seatSourceView(
      input.teamNotes !== undefined && !Object.hasOwn(input.files,'team_notes.md')
        ? { ...input.files, 'team_notes.md': input.teamNotes } : input.files,
      input.editor, [input.repairFeedback,input.coachDebrief].join('\n'),recentPicks(input)).selected : undefined;
    const apply = (edit: (typeof result.edits)[number]) => {
      if (!edit || typeof edit.path !== 'string') throw new Error('Invalid workspace edit');
      if (input.editor && [edit.library !== undefined,edit.ranges !== undefined,edit.patches !== undefined,
        edit.delete === true || edit.source === null,typeof edit.source === 'string'].filter(Boolean).length !== 1)
        throw new WorkspaceFormatError('Expected one edit mode for ' + edit.path);
      if (edit.library !== undefined) {
        if (edit.library !== 'decision' || edit.path !== 'decision.js')
          throw new WorkspaceFormatError('Library requires decision.js with library "decision"');
        files[edit.path] = DECISION_MODULE;
      } else if (input.editor && edit.ranges !== undefined) {
        const current = files[edit.path];
        if (typeof current !== 'string') throw new WorkspaceFormatError('Cannot edit missing file ' + edit.path);
        files[edit.path] = replaceSeatLines(edit.path, current, edit.ranges, shown?.get(edit.path) ?? new Set());
      } else if (edit.delete === true || edit.source === null) {
        delete files[edit.path];
      } else if (typeof edit.source === 'string') {
        files[edit.path] = edit.source;
      } else if (Array.isArray(edit.patches)) {
        let current = files[edit.path];
        if (typeof current !== 'string') {
          throw new Error(`Cannot patch missing file ${edit.path}; use source to create it`);
        }
        if (edit.path === 'specialists.js' && isLolWorkspace(input)) {
          const shown = manageLolSpecialists(input, input.files)['specialists.js'];
          if (
            typeof shown === 'string' &&
            edit.patches.some(
              (p: { search?: unknown }) => typeof p?.search === 'string' && !current!.includes(p.search) && shown.includes(p.search),
            )
          ) {
            current = shown;
          }
        }
        for (const [index, patch] of edit.patches.entries()) {
          if (!patch || typeof patch.search !== 'string' || !patch.search.length || typeof patch.replace !== 'string') {
            throw new Error(`Invalid patch entry for ${edit.path}`);
          }
          const idx = current.indexOf(patch.search);
          if (idx < 0) {
            let fuzzy = findTrimmedPatchSpan(current, patch.search);
            if (fuzzy.count === 0) fuzzy = findWhitespaceFlexiblePatchSpan(current, patch.search);
            if (fuzzy.count === 1) {
              const trailingNl: boolean = patch.search.endsWith('\n') && current[fuzzy.end] === '\n';
              const spanEnd: number = trailingNl ? fuzzy.end + 1 : fuzzy.end;
              const body: string = trailingNl && patch.replace.endsWith('\n')
                ? reindentPatchReplacement(patch.search, patch.replace.slice(0, -1), fuzzy.baseIndent) + '\n'
                : reindentPatchReplacement(patch.search, patch.replace, fuzzy.baseIndent);
              current = current.slice(0, fuzzy.start) + body + current.slice(spanEnd);
              continue;
            }
            throw new PatchSearchError(edit.path, index, patch.search, input.files[edit.path] ?? '', fuzzy.count > 1);
          }
          if (current.indexOf(patch.search, idx + 1) >= 0) {
            throw new PatchSearchError(edit.path, index, patch.search, input.files[edit.path] ?? '', true);
          }
          current = current.slice(0, idx) + patch.replace + current.slice(idx + patch.search.length);
        }
        files[edit.path] = current;
      } else {
        throw new Error('Invalid workspace edit');
      }
    };
    for (const edit of result.edits) {
      if (rejected.has(edit?.path)) continue;
      try { apply(edit); }
      catch (error) {
        if (!input.editor?.allowDraft || !(error instanceof PatchSearchError || error instanceof WorkspaceFormatError)) throw error;
        // Keep independent files in a private draft only. A failed file
        // returns to its original state, including any preceding hunks.
        rejected.set(edit.path,error);
        if (Object.hasOwn(input.files,edit.path)) files[edit.path] = input.files[edit.path]!;
        else delete files[edit.path];
      }
    }
    if (rejected.size) {
      const preview = SeatWorkspace.fromFiles(enforceWorkspaceNotesPolicy(input.files,files,input.teamNotes));
      const failures = [...rejected.values()];
      throw new SeatDraftError(preview.files,[...rejected.keys()],failures.map(e => e.message +
        (e instanceof PatchSearchError ? '\n' + e.retryHint.split('\n').slice(1).join('\n') : '')).join('\n'),failures[0]!);
    }
    if (input.editor) submittedPaths = [...new Set<string>(result.edits.map(e => e.path))];
    result.files = files;
  }
  if (
    typeof result.summary !== 'string' ||
    !result.summary.trim() ||
    !result.files ||
    typeof result.files !== 'object' ||
    Array.isArray(result.files)
  )
    throw new Error('Invalid evolution revision');
  let submitted = result.files as WorkspaceFiles;
  if (!Array.isArray(result.edits) && isLolWorkspace(input)) {
    // A full-files reply may echo only the JSON file map. Restore all
    // modules supplied separately; explicit edits still handle deletions.
    const view = buildPrunedEvolutionFiles(input);
    const stockHeroes = input.lastMatch ? Object.keys(view.omittedHeroFiles)
      .filter(path => input.files[path] === WORKSPACE_TEMPLATES.lol_baseline[path]) : [];
    const hidden = [...Object.keys(view.generatedTables), ...Object.keys(view.verbatimFiles), ...stockHeroes].filter(path => !Object.hasOwn(submitted,path));
    submitted = { ...Object.fromEntries(hidden.map(path => [path,input.files[path]!])), ...submitted };
  }
  const manage = isLolWorkspace(input) || Object.keys(submitted).some(path => archetypeFile.test(path));
  const managedFiles = manage ? manageLolSpecialists(input, submitted, { purgeOffRole: Boolean(input.coachDebrief) }) : submitted;
  const workspace = SeatWorkspace.fromFiles(enforceWorkspaceNotesPolicy(input.files, managedFiles, input.teamNotes));
  const parsedExpr = ExpressionSchema.safeParse(result.expression);
  return {
    files: workspace.files,
    ...(draftQueries && { draftQueries }),
    ...(submittedPaths && { submittedPaths }),
    summary: result.summary,
    expression: parsedExpr.success ? parsedExpr.data : 'think',
  };
}
abstract class JsonProvider implements EvolutionProvider {
  abstract readonly name: ProviderName;
  protected readonly pruneHeroFiles: boolean;
  constructor(pruneHeroFiles = false) {
    this.pruneHeroFiles = pruneHeroFiles;
  }
  protected abstract request(slot: Slot, operation: Operation, prompt: string): Promise<string>;
  async evolveSeat(input: EvolutionInput): Promise<SeatRevision> {
    const prompt = buildEvolutionPrompt(input, { pruneHeroFiles: this.pruneHeroFiles });
    const send = () => this.request(input.seatId, 'evolve', prompt);
    const reply = input.editor?.exchange ? await input.editor.exchange(prompt,send) : await send();
    return applyEvolutionReply(input, reply);
  }
  async selectChampion(input: DraftInput): Promise<string> {
    const reserveBan = input.step.action === 'ban' && !input.available.some(h => h.lolPatch || h.lolChampionKey);
    const selected = new Set(input.state.selections.map(s => s.championId));
    const prompt =
      'Act as pregame draft coach. Return JSON {championId} with exactly one available slug for this turn. Consider your five family doctrines, composition, matchup, prior results and Fearless locks. Draft an initiation and follow-up damage plan that can contest an enemy siege. Do not use tools.\n' +
      JSON.stringify({
        ...coachEvidence(input), step: input.step, state: input.state,
        lolChampions: input.catalog?.filter(h => (h.lolPatch || h.lolChampionKey) && (reserveBan || selected.has(h.slug)))
          .map(lolPrior),
        available: input.available.map((h) => ({ slug: h.slug, class: h.class, powerSpike: h.powerSpike,
          Q: h.kit.Q.primitives[0]?.id, R: h.kit.R.primitives[0]?.id, lol: lolPrior(h) })),
      });
    const { championId } = jsonReply(await this.request(squadOn(input, input.side), 'draft', prompt));
    if (typeof championId !== 'string' || !input.available.some((h) => h.slug === championId))
      throw new Error('Coach chose an unavailable champion');
    return championId;
  }
  async createPlaybook(input: PlaybookInput): Promise<CoachPlaybook> {
    const lol = input.catalog?.some(h => h.lolPatch || h.lolChampionKey) || seatsForSide(input.side).some(s => input.draft.assignments[s].keystone);
    const prompt =
      'Return a JSON CoachPlaybook for the five allied seats after this draft. Output only the object. level1Plan=standard_guard/invade_top_jungle/invade_bot_jungle/late_ward_river; strongSide and weakSide are distinct top/mid/bot; objectiveFocus=dragon_soul_first/herald_plates_first/scale_for_late; teamfightStyle=front_to_back/dive_backline/poke_and_disengage/split_1_3_1. priorityTargets are enemy seatIds, seatDirectives use exactly five allied seatIds, laningPosture=aggressive_trade/freeze_near_tower/fast_push_roam/safe_farm (weigh early CS/wave stability for scaling or weak-side lanes and river/objective vision timing for jungle/support), optional recommendedCounterStat=anti_heal/armor_pen/magic_pen/zhonya_rush/qss_tenacity/anti_shield/armor_defense/mr_defense (macro strategic direction only; players decide exact items themselves). Do not use tools. Example: ' +
      JSON.stringify(createDraftPlaybook(input)) +
      (lol
        ? ' S16 seatDirectives may include keystone (one of the ' + KEYSTONE_IDS.length + ' V' + LOL_RUNES_PATCH + ' keystones: ' + KEYSTONE_IDS.join('/') + '), a full rune page runes {primaryTree,keystone,primary[3],secondaryTree,secondary[2],shards[3]} matching that keystone, and, for jungle, junglePet (scorchclaw/gustwalker/mosstomper). Prior reports include loadouts and individual allied/enemy voidgrub kills in teamEpics.' : '') +
      ' Fit the directives to the drafted kits and the family doctrines in roster. ' + (lol ? s16KillRewards + '\n' + S16_PIT_RULES.join('\n') : legacyKillRewards + legacyEpicRewards) +
      '\n' +
      JSON.stringify({ ...coachEvidence(input), draft: input.draft, lolChampions: input.catalog?.filter(h =>
        SEAT_IDS.some(seat => input.draft.assignments[seat].championId === h.slug)).map(lolPrior).filter(Boolean) });
    const result = jsonReply(await this.request(squadOn(input, input.side), 'playbook', prompt));
    const book = CoachPlaybookSchema.parse(result.playbook ?? result);
    if (!book.seatDirectives[seatsForSide(input.side)[0]]) throw new Error('Coach supplied the opposing playbook');
    return book;
  }
}

const bundledCodex = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
export async function resolveCodexBin() {
  for (const file of [
    process.env.CODEX_BIN,
    bundledCodex,
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((p) => join(p, 'codex')),
  ]) {
    if (
      file &&
      (await access(file, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      return file;
  }
  throw new Error('Cannot locate codex; configure CODEX_BIN');
}
export type CodexRunner = (
  bin: string,
  args: readonly string[],
  stdin: string,
  options?: { timeoutMs?: number; idleTimeoutMs?: number },
) => Promise<string>;
const runCodex: CodexRunner = async (bin, args, stdin, options) => {
  assertLiveModelCallsAllowed('Codex CLI');
  const cwd = await mkdtemp(join(tmpdir(), 'arena-codex-'));
  const idleMs = options?.idleTimeoutMs ?? 300_000;
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(bin, ['-a', 'never', ...args], {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '',
        bytes = 0;
      let diagnostic = '';
      let idleKilled = false;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (idleMs > 0) {
          idleTimer = setTimeout(() => {
            idleKilled = true;
            child.kill('SIGKILL');
          }, idleMs);
        }
      };
      resetIdle();
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (part: string) => {
        resetIdle();
        diagnostic = (diagnostic + part).slice(-1600);
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (part: string) => {
        resetIdle();
        bytes += Buffer.byteLength(part);
        if (bytes > 4 * 1024 * 1024) child.kill('SIGKILL');
        else output += part;
      });
      child.once('error', (err) => {
        if (idleTimer) clearTimeout(idleTimer);
        reject(err);
      });
      child.stdin.on('error', reject);
      child.once('close', (code, signal) => {
        if (idleTimer) clearTimeout(idleTimer);
        if (code !== 0) {
          const event = output.split('\n').reverse().find(line => line.includes('"turn.failed"'));
          const reason = idleKilled ? `stream idle >${idleMs}ms` : String(signal ?? code);
          reject(new Error('codex exec failed (' + reason + '): ' + (event ?? diagnostic.trim())));
        } else resolve(output);
      });
      child.stdin.end(stdin);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export class CodexCliEvolutionProvider extends JsonProvider {
  readonly name = 'codex_cli' as const;
  constructor(private options: { bin?: string; model?: string; runner?: CodexRunner;
    pruneHeroFiles?: boolean;
    timeoutMs?: number;
    retries?: number;
    reasoningEffort?: ReasoningEffort | Partial<Record<Operation, ReasoningEffort>>;
    onCompletion?: (call: { slot: Slot; operation: Operation; model: string; threadId: string | undefined }) => void;
  } = {}) {
    super(options.pruneHeroFiles ?? false);
  }
  protected async request(slot: Slot, operation: Operation, prompt: string) {
    const effort = this.options.reasoningEffort;
    const baseEffort: ReasoningEffort = typeof effort === 'string' ? effort : effort?.[operation] ?? 'medium';
    const maxRetries = Math.max(0, this.options.retries ?? 0);
    const bin = this.options.bin ?? (await resolveCodexBin());
    let raw = '';
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const curEffort: ReasoningEffort = attempt > 0 && baseEffort !== 'low' ? 'low' : baseEffort;
      try {
        raw = await (this.options.runner ?? runCodex)(
          bin,
          [
            'exec',
            '--model',
            this.options.model ?? 'gpt-6.2-astra',
            '-c', 'model_reasoning_effort=' + JSON.stringify(curEffort),
            '--ignore-user-config',
            '--sandbox',
            'read-only',
            '--ephemeral',
            '--skip-git-repo-check',
            '--json',
            '-',
          ],
          prompt,
          this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : undefined,
        );
        break;
      } catch (err) {
        if (attempt >= maxRetries) throw err;
      }
    }
    let last: string | undefined, threadId: string | undefined;
    for (const line of raw.trim().split('\n')) {
      try {
        const event = JSON.parse(line);
        if (event.type === 'thread.started') threadId = event.thread_id;
        if (event.type === 'item.completed' && event.item?.type === 'agent_message') last = event.item.text;
      } catch {
        /* A runner may provide the final, pretty-printed JSON document directly. */
      }
    }
    const reply = last ?? raw;
    jsonReply(reply);
    this.options.onCompletion?.({ slot, operation, model: this.options.model ?? 'gpt-6.2-astra', threadId });
    return reply;
  }
}

export async function resolveCursorAgentBin() {
  for (const file of [
    process.env.CURSOR_AGENT_BIN,
    join(homedir(), '.local', 'bin', 'cursor-agent'),
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((p) => join(p, 'cursor-agent')),
  ]) {
    if (
      file &&
      (await access(file, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      return file;
  }
  throw new Error('Cannot locate cursor-agent; configure CURSOR_AGENT_BIN');
}

export type CursorCliRunner = (
  bin: string,
  args: readonly string[],
  stdin: string,
  options?: { timeoutMs?: number; idleTimeoutMs?: number },
) => Promise<string>;

export const runCursorAgent: CursorCliRunner = async (bin, args, stdin, options) => {
  assertLiveModelCallsAllowed('Cursor CLI');
  const cwd = await mkdtemp(join(tmpdir(), 'arena-cursor-'));
  // Never enforce a fixed total wall-clock cap while tokens are actively streaming;
  // only abort if stdout/stderr stalls completely with 0 bytes for idleMs.
  const idleMs = options?.idleTimeoutMs ?? 120_000;
  try {
    return await new Promise<string>((resolve, reject) => {
      const fullArgs = [...args, '--workspace', cwd];
      const child = spawn(bin, fullArgs, {
        cwd,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '',
        bytes = 0;
      let diagnostic = '';
      let settled = false;
      let idleKilled = false;
      let sawFinalResultEvent = false;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      const clearTimers = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (drainTimer) clearTimeout(drainTimer);
      };
      const killTree = (sig: NodeJS.Signals) => {
        if (process.platform !== 'win32' && child.pid) {
          try {
            process.kill(-child.pid, sig);
          } catch {
            /* already exited */
          }
        }
        try {
          child.kill(sig);
        } catch {
          /* already exited */
        }
      };
      const destroyPipes = () => {
        child.stdout.destroy();
        child.stderr.destroy();
      };
      const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (idleMs > 0 && !sawFinalResultEvent) {
          idleTimer = setTimeout(() => {
            idleKilled = true;
            killTree('SIGKILL');
            destroyPipes();
          }, idleMs);
        }
      };
      resetIdle();
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (part: string) => {
        // Do NOT resetIdle on stderr: background MCP sidecars (e.g. context7-mcp) emit periodic stderr logs.
        diagnostic = (diagnostic + part).slice(-2000);
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (part: string) => {
        resetIdle();
        bytes += Buffer.byteLength(part);
        if (bytes > 16 * 1024 * 1024) {
          killTree('SIGKILL');
          destroyPipes();
          return;
        }
        output += part;
        if (!sawFinalResultEvent && output.includes('"type":"result"')) {
          const lines = output.split('\n');
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i]!.trim();
            if (!line.includes('"type":"result"')) continue;
            try {
              const ev = JSON.parse(line) as { type?: string };
              if (ev && ev.type === 'result') {
                sawFinalResultEvent = true;
                if (idleTimer) clearTimeout(idleTimer);
                drainTimer = setTimeout(() => {
                  if (!settled) {
                    settled = true;
                    clearTimers();
                    killTree('SIGKILL');
                    destroyPipes();
                    resolve(output);
                  }
                }, 400);
                break;
              }
            } catch {
              /* partial chunk, wait for remaining bytes */
            }
          }
        }
      });
      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimers();
          reject(err);
        }
      });
      child.stdin.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimers();
          reject(err);
        }
      });
      child.once('close', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimers();
        killTree('SIGKILL');
        if (code !== 0 && !sawFinalResultEvent) {
          const reason = idleKilled ? `stream idle >${idleMs}ms` : String(signal ?? code);
          reject(
            new Error(
              'cursor-agent failed (' +
                reason +
                '): ' +
                (diagnostic.trim() || output.trim().slice(-600)),
            ),
          );
        } else resolve(output);
      });
      child.stdin.end(stdin);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

function extractAllOuterJsonObjects(text: string): string[] {
  const cleaned = text
    .trim()
    .replace(/^(?:<think>[\s\S]*?<\/think>\s*)+/i, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const out: string[] = [];
  let start = -1,
    depth = 0,
    inString = false,
    escaped = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(cleaned.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

function repairLooseJsonString(input: string): string {
  let step1 = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inStr) {
      if (esc) {
        step1 += ch;
        esc = false;
      } else if (ch === '\\') {
        step1 += ch;
        esc = true;
      } else if (ch === '"') {
        let j = i + 1;
        while (j < input.length && (input[j] === ' ' || input[j] === '\t' || input[j] === '\r' || input[j] === '\n')) j++;
        const nextCh = j < input.length ? input[j] : '';
        if (nextCh === '' || nextCh === ',' || nextCh === '}' || nextCh === ']' || nextCh === ':') {
          step1 += '"';
          inStr = false;
        } else {
          step1 += '\\"';
        }
      } else if (ch === '\n') {
        step1 += '\\n';
      } else if (ch === '\r') {
        step1 += '\\r';
      } else if (ch === '\t') {
        step1 += '\\t';
      } else {
        step1 += ch;
      }
    } else {
      if (ch === '"') inStr = true;
      step1 += ch;
    }
  }
  return step1;
}

function pickLastValidJsonObjectString(candidate: string): string | undefined {
  const trimmed = candidate
    .trim()
    .replace(/^(?:<think>[\s\S]*?<\/think>\s*)+/i, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!trimmed) return undefined;
  for (const variant of [trimmed, repairLooseJsonString(trimmed)]) {
    try {
      const parsed: unknown = JSON.parse(variant);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return variant;
    } catch {
      /* continue */
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const outerSlice = trimmed.slice(first, last + 1);
    for (const variant of [outerSlice, repairLooseJsonString(outerSlice)]) {
      try {
        const parsed: unknown = JSON.parse(variant);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return variant;
      } catch {
        /* continue */
      }
    }
  }
  const objects = [...extractAllOuterJsonObjects(trimmed)].sort((a, b) => b.length - a.length);
  for (const slice of objects) {
    for (const variant of [slice, repairLooseJsonString(slice)]) {
      try {
        const parsed: unknown = JSON.parse(variant);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return variant;
      } catch {
        /* keep scanning */
      }
    }
  }
  return undefined;
}

export interface ParsedCursorStreamReply {
  reply: string;
  sessionId?: string;
  durationMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export function parseCursorStreamJsonReply(raw: string): ParsedCursorStreamReply {
  const buckets: string[] = [''];
  let sawStreamEvent = false;
  let sessionId: string | undefined;
  let durationMs: number | undefined;
  let resultText: string | undefined;
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let event: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      event = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof event.type !== 'string') continue;
    if (
      ['system', 'user', 'thinking', 'assistant', 'connection', 'retry', 'result'].includes(
        event.type,
      )
    ) {
      sawStreamEvent = true;
    }
    if (typeof event.session_id === 'string') sessionId = event.session_id;
    if (event.type === 'retry') {
      buckets.push('');
      continue;
    }
    if (event.type === 'assistant') {
      const msg = event.message as { content?: Array<{ type?: string; text?: string }> } | undefined;
      if (Array.isArray(msg?.content)) {
        const piece = msg.content
          .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text!)
          .join('');
        // With --stream-partial-output, delta chunks carry numeric timestamp_ms and a final full message follows without timestamp_ms.
        if (typeof event.timestamp_ms === 'number') {
          buckets[buckets.length - 1] += piece;
        } else {
          buckets.push(piece);
        }
      }
      continue;
    }
    if (event.type === 'result') {
      if (event.is_error === true) {
        throw new Error('cursor-agent result error: ' + String(event.result ?? 'unknown error'));
      }
      if (typeof event.duration_ms === 'number') durationMs = event.duration_ms;
      if (typeof event.result === 'string') resultText = event.result;
      const usage = event.usage as
        | {
            inputTokens?: number;
            outputTokens?: number;
            cacheReadTokens?: number;
            cacheWriteTokens?: number;
          }
        | undefined;
      if (usage && typeof usage === 'object') {
        const inTok =
          (typeof usage.inputTokens === 'number' ? usage.inputTokens : 0) +
          (typeof usage.cacheReadTokens === 'number' ? usage.cacheReadTokens : 0) +
          (typeof usage.cacheWriteTokens === 'number' ? usage.cacheWriteTokens : 0);
        if (inTok > 0 || typeof usage.inputTokens === 'number') promptTokens = inTok;
        if (typeof usage.outputTokens === 'number') completionTokens = usage.outputTokens;
      }
    }
  }

  let selected: string | undefined;
  if (sawStreamEvent) {
    for (let i = buckets.length - 1; i >= 0; i--) {
      selected = pickLastValidJsonObjectString(buckets[i]!);
      if (selected) break;
    }
    if (!selected && resultText !== undefined) {
      selected = pickLastValidJsonObjectString(resultText);
    }
    if (!selected) {
      selected = pickLastValidJsonObjectString(buckets.join(''));
    }
    if (!selected && resultText === undefined) {
      throw new Error('cursor-agent stream ended prematurely before assistant/result message');
    }
  } else {
    selected = pickLastValidJsonObjectString(raw);
  }

  const reply = selected ?? (resultText ?? '');
  jsonReply(reply);
  const totalTokens =
    promptTokens !== undefined || completionTokens !== undefined
      ? (promptTokens ?? 0) + (completionTokens ?? 0)
      : undefined;
  return {
    reply,
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

export interface CursorCliCallRecord {
  slot: Slot;
  operation: Operation;
  model: string;
  sessionId?: string;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export class CursorCliEvolutionProvider extends JsonProvider {
  readonly name = 'codex_cli' as const;
  constructor(
    private options: {
      bin?: string;
      model?: string;
      runner?: CursorCliRunner;
      timeoutMs?: number;
      idleTimeoutMs?: number;
      retries?: number;
      pruneHeroFiles?: boolean;
      onCompletion?: (call: CursorCliCallRecord) => void;
    } = {},
  ) {
    super(options.pruneHeroFiles ?? false);
  }
  protected async request(slot: Slot, operation: Operation, prompt: string) {
    const model = this.options.model ?? 'claude-opus-5-5-high';
    const maxRetries = this.options.retries ?? 2;
    const bin = this.options.bin ?? (this.options.runner ? 'cursor-agent' : await resolveCursorAgentBin());
    const runner = this.options.runner ?? runCursorAgent;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const startedAt = Date.now();
      try {
        const raw = await runner(
          bin,
          ['-p', '--output-format', 'stream-json', '--stream-partial-output', '--mode', 'ask', '--trust', '--model', model],
          prompt,
          {
            ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
            idleTimeoutMs: this.options.idleTimeoutMs ?? 150_000,
          },
        );
        const parsed = parseCursorStreamJsonReply(raw);
        this.options.onCompletion?.({
          slot,
          operation,
          model,
          ...(parsed.sessionId !== undefined ? { sessionId: parsed.sessionId } : {}),
          latencyMs: parsed.durationMs ?? Date.now() - startedAt,
          ...(parsed.promptTokens !== undefined ? { promptTokens: parsed.promptTokens } : {}),
          ...(parsed.completionTokens !== undefined ? { completionTokens: parsed.completionTokens } : {}),
          ...(parsed.totalTokens !== undefined ? { totalTokens: parsed.totalTokens } : {}),
        });
        return parsed.reply;
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
          continue;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}

export interface ModelBinding {
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
  protocol?: 'openai_chat' | 'anthropic_messages';
  headers?: Record<string, string>;
  useJsonObjectFormat?: boolean;
  stream?: boolean;
  timeoutMs?: number;
  reasoningEffort?: ReasoningEffort;
  extraBody?: Record<string, unknown>;
  fallbacks?: readonly ModelBinding[];
}
export interface ExternalApiCallRecord {
  slot: Slot;
  operation: Operation;
  model: string;
  baseUrl: string;
  usedFallback: boolean;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}
export interface ExternalApiOptions {
  allowLiveApi?: boolean;
  defaultBinding?: ModelBinding;
  bindings?: Partial<Record<Slot, ModelBinding>>;
  concurrency?: number;
  retries?: number;
  /** Extra backed-off retries on fast upstream blips (402/408/429/502/503/504 or quick socket errors, never slow timeouts). */
  fastTransientRetries?: number;
  fastRetryBaseDelayMs?: number;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  maxRequests?: number;
  maxTokens?: number;
  maxOutputTokens?: number;
  pruneHeroFiles?: boolean;
  onCompletion?: (call: ExternalApiCallRecord) => void;
  fetch?: typeof fetch;
}
export class ExternalApiEvolutionProvider extends JsonProvider {
  readonly name = 'external_api' as const;
  get participants(): MatchSimulationRequest['participants'] {
    return Object.fromEntries(SEAT_IDS.flatMap(seat => {
      const cfg = this.options.bindings?.[seat] ?? this.options.defaultBinding;
      return cfg ? [[seat, { family: familyForSeat(seat), modelId: cfg.model }]] : [];
    }));
  }
  private active = 0;
  private waiting: (() => void)[] = [];
  private requests = 0;
  private tokens = 0;
  private unsettledTokens = 0;
  private settlementWaiters = new Set<() => void>();
  private slots: Partial<Record<Slot, { requests: number; tokens: number }>> = {};
  get usageBySlot() {
    return structuredClone(this.slots);
  }
  private readonly capacity: number;
  constructor(private options: ExternalApiOptions = {}) {
    super(options.pruneHeroFiles ?? false);
    this.capacity = integer(options.concurrency ?? 2, 'provider concurrency', 1);
    for (const key of ['retries', 'fastTransientRetries', 'fastRetryBaseDelayMs', 'maxRequests', 'maxTokens', 'maxOutputTokens', 'timeoutMs', 'idleTimeoutMs'] as const)
      if (options[key] !== undefined)
        integer(options[key], key, key === 'maxOutputTokens' ? 1 : 0);
  }
  private requireLive() {
    if (this.options.allowLiveApi !== true) throw new Error('External model calls require allowLiveApi: true');
    if (!this.options.fetch) assertLiveModelCallsAllowed('external model API');
  }
  override async evolveSeat(input: EvolutionInput) {
    this.requireLive();
    return super.evolveSeat(input);
  }
  override async selectChampion(input: DraftInput) {
    this.requireLive();
    return super.selectChampion(input);
  }
  override async createPlaybook(input: PlaybookInput) {
    this.requireLive();
    return super.createPlaybook(input);
  }
  get usage() {
    return { requests: this.requests, tokens: this.tokens };
  }
  private prepareCandidate(cfg: ModelBinding) {
    if (!cfg || !cfg.model || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(cfg.apiKeyEnv))
      throw new Error('Missing external model binding');
    const key = process.env[cfg.apiKeyEnv];
    if (!key) throw new Error('Missing configured API key environment variable');
    const endpoint = new URL(cfg.baseUrl);
    if (
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !['https:', 'http:'].includes(endpoint.protocol)
    )
      throw new Error('Invalid model endpoint');
    const anthropic = cfg.protocol === 'anthropic_messages';
    const base = endpoint.pathname.replace(/\/$/, '');
    endpoint.pathname = anthropic ? base.replace(/\/v1$/, '') + '/v1/messages' : base + '/chat/completions';
    const headers = new Headers(cfg.headers);
    headers.set('Content-Type', 'application/json');
    if (anthropic) {
      headers.set('x-api-key', key);
      if (!headers.has('anthropic-version')) headers.set('anthropic-version', '2023-06-01');
    } else headers.set('Authorization', 'Bearer ' + key);
    return { cfg, endpoint, anthropic, headers };
  }
  protected async request(slot: Slot, operation: Operation, prompt: string) {
    this.requireLive();
    const primary = this.options.bindings?.[slot] ?? this.options.defaultBinding;
    if (!primary) throw new Error('Missing external model binding');
    const candidates = [primary, ...(primary.fallbacks ?? [])].map((c) => this.prepareCandidate(c));
    if (this.active >= this.capacity) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      const reserveOutput = this.options.maxOutputTokens ?? 16384;
      // UTF-8 bytes conservatively bound input tokens. Reserve before each physical request
      // so simultaneous seats and failed requests cannot overspend the shared budget.
      const reserve = Buffer.byteLength(prompt) + 32 + reserveOutput;
      let lastError: unknown;
      const candidateErrors: string[] = [];
      for (let candIdx = 0; candIdx < candidates.length; candIdx++) {
        const { cfg, endpoint, anthropic, headers } = candidates[candIdx]!;
        let useJsonFormat = !anthropic && cfg.useJsonObjectFormat !== false;
        let downgradedFormat = false;
        let maxTokens: number | undefined = this.options.maxOutputTokens ?? 64_000;
        const useStream = !anthropic && cfg.stream === true;
        let includeStreamUsage = useStream;
        let fastRetriesUsed = 0;
        const maxFastRetries = this.options.fastTransientRetries ?? 0;
        const fastBaseDelayMs = this.options.fastRetryBaseDelayMs ?? 2000;
        for (let attempt = 0; ; attempt++) {
          const tokenLimit = this.options.maxTokens ?? 10_000_000;
          const requestLimit = this.options.maxRequests ?? 1000;
          while (this.tokens + reserve > tokenLimit) {
            // A waiter has no reservation of its own. Only a physical request
            // that is already running can lower the amount charged on settlement.
            if (this.requests >= requestLimit || this.tokens - this.unsettledTokens + reserve > tokenLimit)
              throw new Error('External model request/token budget exhausted');
            await new Promise<void>(resolve => this.settlementWaiters.add(resolve));
          }
          if (this.requests >= requestLimit) throw new Error('External model request/token budget exhausted');
          this.unsettledTokens += reserve;
          const bill = this.slots[slot] ??= { requests: 0, tokens: 0 };
          bill.requests++;
          bill.tokens += reserve;
          this.requests++;
          this.tokens += reserve;
          let unsettled = true;
          const settle = (charged = reserve) => {
            if (!unsettled) return;
            unsettled = false;
            this.tokens += charged - reserve;
            bill.tokens += charged - reserve;
            this.unsettledTokens -= reserve;
            for (const wake of this.settlementWaiters) wake();
            this.settlementWaiters.clear();
          };
          const abort = new AbortController();
          const attemptTimeoutMs = cfg.timeoutMs ?? this.options.timeoutMs ?? 30000;
          const timer = attemptTimeoutMs > 0 ? setTimeout(() => abort.abort(), attemptTimeoutMs) : undefined;
          const startedAt = Date.now();
          try {
            const reqHeaders = new Headers(headers);
            if (useStream) reqHeaders.set('Accept', 'text/event-stream');
            const requestBody: Record<string, unknown> = {
              model: cfg.model,
              messages: [{ role: 'user', content: prompt }],
              ...(maxTokens !== undefined && { max_tokens: maxTokens }),
              ...(useStream && { stream: true }),
              ...(includeStreamUsage && { stream_options: { include_usage: true } }),
              ...(useJsonFormat && { response_format: { type: 'json_object' } }),
              ...(!anthropic && cfg.reasoningEffort && { reasoning_effort: cfg.reasoningEffort }),
              ...(!anthropic && cfg.extraBody),
            };
            const response = await (this.options.fetch ?? fetch)(endpoint, {
              method: 'POST',
              signal: abort.signal,
              redirect: 'error',
              headers: reqHeaders,
              body: JSON.stringify(requestBody),
            });
            if (!response.ok) {
              const errText = await response.text().catch(() => '');
              const errSnippet = errText.replace(/\s+/g, ' ').trim().slice(0, 220);
              if (
                response.status === 400 &&
                includeStreamUsage &&
                /stream_options/i.test(errText)
              ) {
                includeStreamUsage = false;
                attempt--;
                continue;
              }
              if (
                response.status === 400 &&
                maxTokens !== undefined &&
                /max_tokens|max_completion_tokens/i.test(errText)
              ) {
                maxTokens = undefined;
                attempt--;
                continue;
              }
              if (
                response.status === 400 &&
                useJsonFormat &&
                !downgradedFormat &&
                /response_format|json_object|unsupported/i.test(errText)
              ) {
                useJsonFormat = false;
                downgradedFormat = true;
                attempt--;
                continue;
              }
              if (response.status === 402 || response.status === 408 || response.status === 429 || response.status >= 500) {
                const fast = response.status !== 524 && (Date.now() - startedAt) < 30_000;
                throw new Retryable('Transient model HTTP ' + response.status + (errSnippet ? ': ' + errSnippet : ''), fast);
              }
              throw new Error('Model HTTP ' + response.status + (errSnippet ? ': ' + errSnippet : ''));
            }
            type UsagePayload = {
              total_tokens?: number;
              prompt_tokens?: number;
              completion_tokens?: number;
              input_tokens?: number;
              output_tokens?: number;
              cache_read_input_tokens?: number;
              cache_creation_input_tokens?: number;
              completion_tokens_details?: { reasoning_tokens?: number };
              cost?: number;
            };
            let usage: UsagePayload | undefined;
            let content: unknown;
            if (useStream && response.headers.get('content-type')?.includes('text/event-stream')) {
              const idleMs = this.options.idleTimeoutMs ?? 60_000;
              let assembled = '';
              let lineBuf = '';
              let lastDataEventAt = Date.now();
              const processLine = (rawLine: string) => {
                const line = rawLine.trim();
                if (!line.startsWith('data:')) return;
                const payload = line.slice(5).trim();
                if (!payload || payload === '[DONE]') return;
                try {
                  const chunk = JSON.parse(payload) as {
                    choices?: { delta?: Record<string, unknown>; message?: { content?: unknown } }[];
                    usage?: UsagePayload;
                  };
                  lastDataEventAt = Date.now();
                  if (chunk.usage) usage = chunk.usage;
                  const piece = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
                  if (typeof piece === 'string') assembled += piece;
                } catch {
                  /* ignore non-JSON SSE comments or keep-alive frames */
                }
              };
              const reader = response.body?.getReader();
              if (reader) {
                const decoder = new TextDecoder();
                const abortPromise = new Promise<never>((_, reject) => {
                  if (abort.signal.aborted) reject(new Retryable('Request total timeout exceeded'));
                  else abort.signal.addEventListener('abort', () => reject(new Retryable('Request total timeout exceeded')), { once: true });
                });
                try {
                  while (true) {
                    if (abort.signal.aborted) throw new Retryable('Request total timeout exceeded');
                    let idleTimer: ReturnType<typeof setTimeout> | undefined;
                    const readPromise = reader.read();
                    const remainIdleMs = Math.max(500, idleMs - (Date.now() - lastDataEventAt));
                    const chunkRes = await (idleMs > 0
                      ? Promise.race([
                          readPromise,
                          abortPromise,
                          new Promise<never>((_, reject) => {
                            idleTimer = setTimeout(() => {
                              reject(new Retryable(`SSE stream idle timeout after ${idleMs}ms`));
                              abort.abort();
                            }, remainIdleMs);
                          }),
                        ])
                      : Promise.race([readPromise, abortPromise])
                    ).finally(() => {
                      if (idleTimer) clearTimeout(idleTimer);
                    });
                    if (chunkRes.done) break;
                    lineBuf += decoder.decode(chunkRes.value, { stream: true });
                    let nl = lineBuf.indexOf('\n');
                    while (nl >= 0) {
                      processLine(lineBuf.slice(0, nl));
                      lineBuf = lineBuf.slice(nl + 1);
                      nl = lineBuf.indexOf('\n');
                    }
                  }
                  lineBuf += decoder.decode();
                  if (lineBuf.trim()) processLine(lineBuf);
                } finally {
                  void reader.cancel().catch(() => undefined);
                  try { reader.releaseLock(); } catch { /* already released */ }
                }
              } else {
                const rawSse = await response.text();
                for (const rawLine of rawSse.split('\n')) processLine(rawLine);
              }
              content = assembled.length > 0 ? assembled : undefined;
            } else {
              const data = (await response.json()) as {
                choices?: { message?: { content?: unknown } }[];
                content?: { type: string; text?: string }[];
                usage?: UsagePayload;
              };
              usage = data.usage;
              content = anthropic
                ? data.content?.filter(block => block.type === 'text').map(block => block.text).join('')
                : data.choices?.[0]?.message?.content;
            }
            const used = anthropic && usage?.input_tokens !== undefined && usage.output_tokens !== undefined
              ? usage.input_tokens + usage.output_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
              : usage?.total_tokens;
            settle(typeof used === 'number' && Number.isSafeInteger(used) && used >= 0 ? used : reserve);
            if (typeof content !== 'string') throw new Retryable('Missing model message content');
            this.options.onCompletion?.({
              slot,
              operation,
              model: cfg.model,
              baseUrl: cfg.baseUrl,
              usedFallback: candIdx > 0,
              latencyMs: Date.now() - startedAt,
              promptTokens: anthropic ? usage?.input_tokens : usage?.prompt_tokens,
              completionTokens: anthropic ? usage?.output_tokens : usage?.completion_tokens,
              reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens,
              totalTokens: typeof used === 'number' ? used : undefined,
              costUsd: typeof usage?.cost === 'number' ? usage.cost : undefined,
            });
            return content;
          } catch (e) {
            settle();
            const transient = e instanceof Retryable || e instanceof TypeError || abort.signal.aborted;
            const isFastBlip =
              ((e instanceof Retryable && e.fast) || (e instanceof TypeError && !abort.signal.aborted)) &&
              (Date.now() - startedAt) < 30_000;
            if (isFastBlip && fastRetriesUsed < maxFastRetries) {
              fastRetriesUsed++;
              const delayMs = fastBaseDelayMs * fastRetriesUsed;
              if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
              attempt--;
              continue;
            }
            if (attempt < (this.options.retries ?? 1) && transient) continue;
            const errMsg = e instanceof Error ? e.message : String(e);
            candidateErrors.push(`${cfg.model}: ${errMsg}`);
            lastError = e;
            const fallbackEligible = transient || /\b(400|403|404|422|5\d\d)\b/.test(errMsg);
            if (candIdx + 1 < candidates.length && fallbackEligible) break;
            if (candidateErrors.length > 1) {
              throw new Error(`${errMsg} [all candidates: ${candidateErrors.join(' | ')}]`, { cause: e });
            }
            throw e;
          } finally {
            if (timer) clearTimeout(timer);
          }
        }
      }
      throw lastError ?? new Error('All model candidates failed');
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
export class CompositeEvolutionProvider implements EvolutionProvider {
  readonly name: ProviderName;
  readonly participants?: MatchSimulationRequest['participants'];
  constructor(private options: {
    name?: ProviderName;
    slots: Partial<Record<Slot, EvolutionProvider>>;
    defaultProvider?: EvolutionProvider;
    participants?: MatchSimulationRequest['participants'];
  }) {
    this.name = options.name ?? 'external_api';
    if (options.participants) {
      this.participants = options.participants;
    } else {
      const merged: Partial<Record<SeatId, NonNullable<MatchSimulationRequest['participants']>[SeatId]>> = {};
      for (const seat of SEAT_IDS) {
        const sub = options.slots[seat] ?? options.defaultProvider;
        const entry = sub?.participants?.[seat];
        if (entry) merged[seat] = entry;
      }
      if (Object.keys(merged).length > 0) this.participants = merged as MatchSimulationRequest['participants'];
    }
  }
  private resolve(slot: Slot): EvolutionProvider {
    const target = this.options.slots[slot] ?? this.options.defaultProvider;
    if (!target) throw new Error('No provider configured for slot ' + slot);
    return target;
  }
  evolveSeat(input: EvolutionInput): Promise<Revision> {
    return this.resolve(input.seatId).evolveSeat(input);
  }
  selectChampion(input: DraftInput): Promise<string> {
    return this.resolve(squadOn(input, input.side)).selectChampion(input);
  }
  createPlaybook(input: PlaybookInput): Promise<CoachPlaybook> {
    return this.resolve(squadOn(input, input.side)).createPlaybook(input);
  }
}
class Retryable extends Error {
  constructor(message: string, readonly fast = false) {
    super(message);
  }
}
