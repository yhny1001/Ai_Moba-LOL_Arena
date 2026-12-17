import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOL_CATALOG, appendCompletedGameToFearlessHistory } from '@arena/hero-catalog';
import {
  MatchReplayPackageSchema,
  MatchScrimTelemetrySchema,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  WORKSPACE_FILE_LIMIT_BYTES,
  encodeReplayChunk,
  roleOf,
  seatsForSide,
} from '@arena/protocol';
import type { ReplayEvent, SeatId, Side } from '@arena/protocol';
import { SeatRuntime, SeatWorkspace, WORKSPACE_TEMPLATES, smokeTestWorkspace } from '@arena/sandbox';
import {
  Bo5SeriesRunner,
  DeterministicMockRiftSimulator,
  StubEvolutionProvider,
  StubReviewCoach,
  StubReviewPlayer,
  aggregateBatchTelemetry,
  applyEvolutionReply,
  buildEvolutionPrompt,
  createEmptyCoachMemory,
  createStubReviewClient,
  draftGame,
  extractReviewEvidence,
  formatReviewForSeat,
  measureCodeHotfixScope,
  runReviewRoom,
  runWarRoomDraft,
  workspaceDiagnostics,
} from '../src/index.js';
import type { SeatDraftDossier, WarRoomChatClient } from '../src/index.js';
import { bySeat, opponent } from '../src/common.js';
import { request } from './helpers.js';

function assertNoScoreKeys(value: unknown, path = 'root'): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoScoreKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    // visionScore is an existing LoL scoreboard stat from telemetry; forbid any review/quality score/rating/grade fields
    if (/^(score|rating|grade|qualityScore|reviewScore|performanceScore)$/i.test(k)) {
      throw new Error(`Unexpected score/rating field "${k}" at ${path}.${k}`);
    }
    assertNoScoreKeys(v, `${path}.${k}`);
  }
}

describe('Post-match Review Room, Factual Evidence, Dual Notes & Both-Team Evolution', () => {
  it('extractReviewEvidence produces pure factual per-seat timelines and opponent replay facts without any scores', async () => {
    const req = await request();
    const sim = new DeterministicMockRiftSimulator();
    const { replay, telemetry } = sim.runMatch({ ...req, maxTicks: 10, recordReplay: true });
    const parsedMatch = MatchScrimTelemetrySchema.parse(telemetry);
    const parsedReplay = MatchReplayPackageSchema.parse(replay);

    // Remap trainingSeat as if sides were swapped (physical B2 -> training R2, etc.)
    const swappedSeats = Object.fromEntries(
      SEAT_IDS.map((phys) => [
        phys,
        {
          ...parsedMatch.seats[phys],
          trainingSeat: opponent(phys),
          deathTraces:
            phys === 'B1'
              ? [
                  {
                    deathTick: 9,
                    killer: 'R1' as const,
                    trajectory: [
                      { tick: 7, position: { x: 2000, y: 12000 }, hp: 300 },
                      { tick: 9, position: { x: 2100, y: 12100 }, hp: 0 },
                    ],
                    unusedSummoners: ['flash' as const],
                    unusedActiveItems: [],
                    lastCast: 'Q' as const,
                    unspentGold: 950,
                  },
                ]
              : parsedMatch.seats[phys].deathTraces,
        },
      ]),
    ) as typeof parsedMatch.seats;

    const customEvents: ReplayEvent[] = [
      ...parsedReplay.events.filter((e) => e.tick <= 8),
      { kind: 'cast', tick: 5, seatId: 'R2', slot: 'SUMMONER_1', position: { x: 8000, y: 8000 } },
      { kind: 'cast', tick: 6, seatId: 'B2', slot: 'WARD', position: { x: 4300, y: 12200 } },
      { kind: 'kill', tick: 9, killer: 'R1', victim: 'B1', assists: ['R2'], streak: 1, position: { x: 2100, y: 12100 } },
      {
        kind: 'epic_objective',
        tick: 10,
        monster: 'baron',
        creditedSide: 'red',
        slayer: 'R2',
        stolen: false,
        position: RIFT_MAP_SPEC.pits.baron.center,
      },
    ];
    customEvents.sort((a, b) => a.tick - b.tick);

    const wardEntityIdx = parsedReplay.entities.length;
    const baseHeroStates = parsedReplay.entities.map((_, i) => ({
      kind: 'spawn' as const,
      entity: i,
      state: { x: 4200, y: 12300, hp: 500, mana: 200, shield: 0, headingDeg: 0, pose: 'idle' as const },
    }));
    const chunk0 = encodeReplayChunk(0, [
      [
        ...baseHeroStates,
        {
          kind: 'spawn',
          entity: wardEntityIdx,
          state: { x: 4300, y: 12200, hp: 3, mana: 0, shield: 0, headingDeg: 0, pose: 'idle' },
        },
      ],
      ...Array.from({ length: 10 }, () => []),
    ]);

    const syntheticReplay = MatchReplayPackageSchema.parse({
      ...parsedReplay,
      entities: [...parsedReplay.entities, { id: 'ward-b2-1', kind: 'ward', owner: 'B2' }],
      events: customEvents,
      frames: { encoding: chunk0 ? 'arena-delta-varint-v1' : parsedReplay.frames.encoding, chunks: [chunk0] },
    });

    const evidence = extractReviewEvidence(
      { ...parsedMatch, durationTicks: 10, seats: swappedSeats },
      syntheticReplay,
    );

    assertNoScoreKeys(evidence);
    expect(evidence.globalFacts.winningSquad).toBe(parsedMatch.winner === 'blue' ? 'red' : 'blue');
    expect(evidence.globalFacts.preEpicWindows).toHaveLength(1);
    expect(evidence.globalFacts.preEpicWindows[0]!.monster).toBe('baron');
    expect(evidence.globalFacts.preEpicWindows[0]!.slayer).toBe('B2'); // physical R2 mapped to training B2

    // Training seat R1 (= physical B1) owns its death detail and timeline
    expect(evidence.seatTimelines.R1.physicalSeat).toBe('B1');
    expect(evidence.seatTimelines.R1.deathsDetail).toHaveLength(1);
    expect(evidence.seatTimelines.R1.deathsDetail[0]!.killerSeat).toBe('B1');
    expect(evidence.seatTimelines.R1.deathsDetail[0]!.unusedSummoners).toEqual(['flash']);
    expect(evidence.seatTimelines.R1.preEpicPresence).toHaveLength(1);
    expect(evidence.seatTimelines.R1.timeline.some((t) => t.category === 'death')).toBe(true);
    expect(evidence.seatTimelines.R1.timeline.some((t) => t.category === 'pre_epic')).toBe(true);

    // Blue squad's opponent facts reflect Red squad (physical B* mapped to training R*)
    expect(evidence.opponentFacts.blue.opponentSquad).toBe('red');
    expect(evidence.opponentFacts.blue.wardPlacements).toHaveLength(1);
    expect(evidence.opponentFacts.blue.wardPlacements[0]!.seatId).toBe('R2');
    expect(evidence.opponentFacts.blue.junglePath.some((p) => p.seatId === 'R2')).toBe(true);

    // Red squad's opponent facts reflect Blue squad (physical R2 -> training B2 summoner cast & gank assist)
    expect(evidence.opponentFacts.red.summonerCasts).toHaveLength(1);
    expect(evidence.opponentFacts.red.summonerCasts[0]!.seatId).toBe('B2');
    expect(evidence.opponentFacts.red.gankDistribution.events.some((e) => e.seatId === 'B2' && e.hadKillOrAssist)).toBe(true);
  });

  it('runs full (4-round) vs quick (streamlined) review room offline with stubs, accountabilityAudit, and strict isolation', async () => {
    const req = await request();
    const { replay, telemetry } = new DeterministicMockRiftSimulator().runMatch({ ...req, maxTicks: 10, recordReplay: true });
    const evidence = extractReviewEvidence(telemetry, replay!);
    evidence.globalFacts.closingTimeline = ['USA 首座敌方水晶 28:18，未能终结'];
    const workspaces = bySeat((s) => ({
      ...WORKSPACE_TEMPLATES.v0_starter,
      'index.js': `// PRIVATE_CODE_MARKER_${s}\n` + WORKSPACE_TEMPLATES.v0_starter['index.js']!,
      'notes.md': `# PRIVATE_NOTE_MARKER_${s}\n- keep farming\n`,
    }));

    const seenPrompts: Array<{ side: Side; speaker: string; op: string; content: string; totalMs?: number }> = [];
    const baseStubClient = createStubReviewClient({
      coach: new StubReviewCoach(),
      player: new StubReviewPlayer(),
    });
    const spyClient: WarRoomChatClient = {
      async complete(params) {
        seenPrompts.push({
          side: params.side,
          speaker: params.speaker,
          op: params.operation,
          totalMs: params.totalTimeoutMs,
          content: params.messages.map((m) => m.content).join('\n'),
        });
        return baseStubClient.complete(params);
      },
    };

    const previousBlueNotes = [
      '# USA 队内复盘约定',
      '- 史诗怪刷新前 60 秒全员提前收线并发送信号集结',
      '- 辅助与打野每局合计至少布置 4 个有效眼位',
    ].join('\n');

    const quickRes = await runReviewRoom({
      mode: 'quick',
      gameNumber: 1,
      bo5: 1,
      client: spyClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      evidence,
      workspacesBySeat: workspaces,
      previousTeamNotes: { blue: previousBlueNotes },
    });

    // quick mode: 5 R1 + 1 R2 + 0 R3 + 1 R4 = 7 calls per side = 14 calls total
    expect(quickRes.calls).toHaveLength(14);
    expect(quickRes.blue!.r1Statements).toHaveLength(5);
    expect(quickRes.blue!.r2Challenge.contradictions.length).toBeGreaterThan(0);
    expect(quickRes.blue!.r3Responses).toHaveLength(0);
    expect(quickRes.blue!.accountabilityAudit.previousTeamNotesPresent).toBe(true);
    expect(quickRes.blue!.accountabilityAudit.referencedAgreements).toHaveLength(2);
    expect(quickRes.blue!.accountabilityAudit.factChecks.some((c) => c.metric === 'comms_sent')).toBe(true);
    expect(quickRes.blue!.r4Resolution.teamNotesMd).toContain('队内复盘约定');
    expect(quickRes.blue!.r4Resolution.intermissionPlan.gameNumber).toBe(2);
    expect(quickRes.blue!.r4Resolution.codeReviews.B1?.seatId).toBe('B1');
    assertNoScoreKeys(quickRes);

    // Seat isolation & side isolation check
    const b1Prompt = seenPrompts.find((p) => p.speaker === 'B1' && p.op === 'review_r1_player')!.content;
    expect(b1Prompt).toContain('首座敌方水晶 28:18');
    expect(seenPrompts.find((p) => p.side === 'red' && p.op === 'review_r2_coach')!.content).toContain('首座敌方水晶 28:18');
    expect(b1Prompt).toContain('PRIVATE_NOTE_MARKER_B1');
    expect(b1Prompt).not.toContain('PRIVATE_NOTE_MARKER_B2');
    expect(b1Prompt).not.toContain('PRIVATE_CODE_MARKER_B2');
    expect(b1Prompt).not.toContain('PRIVATE_NOTE_MARKER_R1');
    const redPrompts = seenPrompts.filter((p) => p.side === 'red');
    expect(redPrompts.some((p) => p.content.includes('PRIVATE_CODE_MARKER_B1'))).toBe(false);
    expect(redPrompts.some((p) => p.content.includes('PRIVATE_NOTE_MARKER_B1'))).toBe(false);

    // full mode: 5 R1 + 1 R2 + 5 R3 + 1 R4 = 12 calls per side = 24 calls total
    const fullRes = await runReviewRoom({
      mode: 'full',
      gameNumber: 3,
      bo5: 1,
      client: spyClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      evidence,
      workspacesBySeat: workspaces,
      previousTeamNotes: {
        blue: quickRes.blue!.r4Resolution.teamNotesMd,
        red: quickRes.red!.r4Resolution.teamNotesMd,
      },
      previousMemories: { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() },
    });

    expect(fullRes.calls).toHaveLength(24);
    expect(seenPrompts.filter(p => p.op === 'review_r4_coach').map(p => p.totalMs)).toEqual(Array(4).fill(240_000));
    expect(fullRes.blue!.r3Responses).toHaveLength(5);
    expect(fullRes.blue!.r3Responses.map((r) => r.stance)).toEqual(['yield', 'insist', 'yield', 'yield', 'compromise']);
    expect(fullRes.blue!.r4Resolution.nextMemory.updatedAtBo5).toBe(1);
    expect(formatReviewForSeat(fullRes.blue, 'B1')).toContain('TEAM REVIEW ROOM');
    expect(formatReviewForSeat(fullRes.blue, 'B1')).toContain('Accountability Audit (Facts)');
  });

  it('removes the old "no player code changes between games" prompt constraint and reuses precomputed intermission plans', async () => {
    const stub = new StubEvolutionProvider({ catalog: LOL_CATALOG });
    const g1 = await draftGame(LOL_CATALOG, { blue: stub, red: stub }, { gameNumber: 1, seed: 17, reports: [] });
    const history = appendCompletedGameToFearlessHistory([], g1.draft);
    const expected = await draftGame(LOL_CATALOG, { blue: stub, red: stub }, { gameNumber: 2, seed: 29, reports: [] }, history);
    const prompts: string[] = [];
    const client: WarRoomChatClient = {
      async complete({ side, operation, messages }) {
        prompts.push(`${operation}:${messages.map((m) => m.content).join('\n')}`);
        if (operation === 'bp_decide') {
          const stepIdx = prompts.filter((p) => p.startsWith('bp_decide:')).length - 1;
          return {
            content: JSON.stringify({ championId: expected.draft.selections[stepIdx]!.championId }),
            model: 'local', baseUrl: '', usedFallback: false, latencyMs: 0,
          };
        }
        if (operation === 'bp_lock') {
          const seats = seatsForSide(side);
          return {
            content: JSON.stringify({
              seatAssignments: Object.fromEntries(seats.map((s) => [s, expected.draft.assignments[s].championId])),
              loadouts: Object.fromEntries(seats.map((s) => [s, expected.draft.assignments[s]])),
              playbook: expected.playbooks[side],
            }),
            model: 'local', baseUrl: '', usedFallback: false, latencyMs: 0,
          };
        }
        return { content: '{}', model: 'local', baseUrl: '', usedFallback: false, latencyMs: 0 };
      },
    };
    const makeDossiers = (side: Side): SeatDraftDossier[] =>
      seatsForSide(side).map((seatId) => ({
        seatId,
        role: roleOf(seatId),
        displayName: seatId,
        modelId: 'stub',
        specialists: [],
        topChampions: [],
      }));

    // 1. Without precomputed plans, bp_intermission runs and does NOT say "局间不改选手代码"
    await runWarRoomDraft({
      mode: 'coach_only',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 2, seed: 29, reports: [] },
      history,
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      squadNames: { blue: 'USA', red: 'CHN' },
      coachSlots: { blue: 'c:b', red: 'c:r' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      priorSeriesSummary: 'G1 done',
    });
    const intermissionPrompts = prompts.filter((p) => p.startsWith('bp_intermission:'));
    expect(intermissionPrompts).toHaveLength(2);
    expect(intermissionPrompts.some((p) => p.includes('局间不改选手代码'))).toBe(false);

    // 2. With precomputedIntermissionPlans, bp_intermission is skipped and reused
    prompts.length = 0;
    const precomputedPlan = {
      squadName: 'USA',
      coachModel: 'stub',
      gameNumber: 2,
      lastGameRootCause: 'precomputed',
      fearlessPoolAlert: 'ok',
      banAdjustments: [],
      exploitEnemyWeakness: 'bot',
      protectOwnWeakness: 'top',
      playbookPivot: {},
      lockerRoomCall: 'go',
      latencyMs: 0,
      fallbackUsed: false,
    };
    const res = await runWarRoomDraft({
      mode: 'coach_only',
      catalog: LOL_CATALOG,
      client,
      fallbackCoaches: { blue: stub, red: stub },
      input: { gameNumber: 2, seed: 29, reports: [] },
      history,
      dossiers: { blue: makeDossiers('blue'), red: makeDossiers('red') },
      squadNames: { blue: 'USA', red: 'CHN' },
      coachSlots: { blue: 'c:b', red: 'c:r' },
      playerSlots: Object.fromEntries(SEAT_IDS.map((s) => [s, s])) as Record<SeatId, string>,
      priorSeriesSummary: 'G1 done',
      precomputedIntermissionPlans: {
        blue: { ...precomputedPlan, side: 'blue' },
        red: { ...precomputedPlan, side: 'red', squadName: 'CHN' },
      },
    });
    expect(prompts.filter((p) => p.startsWith('bp_intermission:'))).toHaveLength(0);
    expect(res.voiceRoomLog.intermissionPlans?.blue.lastGameRootCause).toBe('precomputed');
  });

  it('protects team_notes.md as read-only, persists notes.md across games/disk/diagnostics, and passes sandbox execution', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'arena-dual-notes-'));
    try {
      const sim = new DeterministicMockRiftSimulator();
      const match = sim.runMatch(await request()).telemetry;
      const telemetry = aggregateBatchTelemetry([match]).seats.B1;
      const teamNotes = '# Read-Only Team Notes\n- Secure Baron vision 60s early\n';
      const initialNotes = '# B1 Notes\n- Initial insight\n';
      const baseFiles = {
        ...WORKSPACE_TEMPLATES.v0_starter,
        'team_notes.md': teamNotes,
        'notes.md': initialNotes,
      };

      // Workspace, disk round-trip, VM runtime, smoke test, and workspaceDiagnostics handle .md files cleanly
      const ws = SeatWorkspace.fromFiles(baseFiles);
      await ws.saveToDisk(dir);
      const reloaded = await SeatWorkspace.fromDisk(dir);
      expect(reloaded.files['team_notes.md']).toBe(teamNotes);
      expect(reloaded.files['notes.md']).toBe(initialNotes);
      expect(workspaceDiagnostics(reloaded.files).unreachableFiles).toEqual([]);
      expect(smokeTestWorkspace(reloaded, 10).ok).toBe(true);
      const rt = new SeatRuntime(reloaded);
      await rt.close();

      // Oversized .md still respects WORKSPACE_FILE_LIMIT_BYTES
      expect(() => ws.withFile('notes.md', 'x'.repeat(WORKSPACE_FILE_LIMIT_BYTES + 1))).toThrow(/quota/);

      const input = {
        seatId: 'B1' as const,
        generation: 1,
        files: baseFiles,
        telemetry,
        faults: [],
        teamNotes,
        evolutionMode: 'quick' as const,
      };
      const prompt = buildEvolutionPrompt(input);
      expect(prompt).toContain('team_notes.md');
      expect(prompt).toContain('notes.md');
      expect(prompt).toContain('INTER-GAME QUICK HOTFIX LIMIT');

      // Attempt to tamper with and delete team_notes.md via edits -> MUST be ignored/reverted
      const edited = applyEvolutionReply(
        input,
        JSON.stringify({
          edits: [
            { path: 'team_notes.md', source: 'PLAYER_OVERWRITE' },
            { path: 'notes.md', source: '# B1 Notes\n- Updated insight\n' },
          ],
          summary: '尝试修改笔记',
          expression: 'think',
        }),
      );
      expect(edited.files['team_notes.md']).toBe(teamNotes);
      expect(edited.files['notes.md']).toBe('# B1 Notes\n- Updated insight\n');

      // Attempt to delete team_notes.md via delete:true and omit notes.md in full files map
      const deletedTeam = applyEvolutionReply(
        input,
        JSON.stringify({
          edits: [{ path: 'team_notes.md', delete: true }],
          summary: '尝试删除队内笔记',
          expression: 'think',
        }),
      );
      expect(deletedTeam.files['team_notes.md']).toBe(teamNotes);
      expect(deletedTeam.files['notes.md']).toBe(initialNotes);

      const fullMapOmitted = applyEvolutionReply(
        input,
        JSON.stringify({
          files: { ...WORKSPACE_TEMPLATES.v0_starter },
          summary: '全量返回遗漏笔记',
          expression: 'think',
        }),
      );
      expect(fullMapOmitted.files['team_notes.md']).toBe(teamNotes);
      expect(fullMapOmitted.files['notes.md']).toBe(initialNotes);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces quick hotfix file/line budgets (excluding notes.md), rolls back over-budget seats, and injects team_notes.md across both teams', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'arena-series-review-hotfix-'));
    const mock = new DeterministicMockRiftSimulator();

    class MixedHotfixProvider extends StubEvolutionProvider {
      override async evolveSeat(input: import('../src/index.js').EvolutionInput) {
        // Verify team_notes.md & review debrief were injected after quick review room
        expect(input.files['team_notes.md']).toContain('队内复盘约定');
        expect(input.coachDebrief).toContain('TEAM REVIEW ROOM');

        // B1 exceeds code file limit (changes 3 code files: index.js, base.js, coach.js) -> MUST roll back
        if (input.seatId === 'B1') {
          return {
            summary: 'B1 试图改 3 个代码文件',
            expression: 'think' as const,
            files: {
              ...input.files,
              'index.js': input.files['index.js'] + '\n// edit 1\n',
              'base.js': input.files['base.js'] + '\n// edit 2\n',
              'coach.js': input.files['coach.js'] + '\n// edit 3\n',
            },
          };
        }
        // R1 exceeds changed-line limit (> 120 lines) -> MUST roll back
        if (input.seatId === 'R1') {
          const manyLines = Array.from({ length: 130 }, (_, i) => `// extra line ${i}`).join('\n');
          return {
            summary: 'R1 试图改 130 行',
            expression: 'think' as const,
            files: {
              ...input.files,
              'index.js': input.files['index.js'] + '\n' + manyLines + '\n',
            },
          };
        }
        // B2 updates 1 code file + massive notes.md (> 130 lines in notes.md) + tries to tamper team_notes.md
        // -> code budget excludes notes.md so B2 SUCCEEDS, notes.md updates, team_notes.md is restored!
        if (input.seatId === 'B2') {
          const longNotes = Array.from({ length: 140 }, (_, i) => `- Note line ${i} g${input.generation}`).join('\n');
          return {
            summary: 'B2 小修 1 文件并更新私人笔记',
            expression: 'smug' as const,
            files: {
              ...input.files,
              'index.js': 'exports.createAgent=()=>({onTick(){return {intentTag:"b2-ok-' + input.generation + '"}}})',
              'notes.md': longNotes,
              'team_notes.md': 'TAMPERED',
            },
          };
        }
        return super.evolveSeat(input);
      }
    }

    try {
      const runner = new Bo5SeriesRunner({
        dataDir,
        provider: new MixedHotfixProvider(),
        reviewClient: createStubReviewClient(),
        simulator: {
          runMatch(request) {
            const r = mock.runMatch(request);
            const winner = 'blue' as const;
            return {
              ...r,
              winner,
              telemetry: { ...r.telemetry, winner },
              replay: { ...r.replay!, header: { ...r.replay!.header, winner } },
            };
          },
        },
      });
      // Omit interGameHotfix -> defaults to 'both'
      const record = await runner.runSeries({ id: 'review-hotfix', seed: 11, maxTicks: 4 });
      const g2Fixes = record.games[1]!.hotfixes!;
      expect(Object.keys(g2Fixes).sort()).toEqual([...SEAT_IDS].sort());

      // B1 & R1 rolled back with clear reason
      expect(g2Fixes.B1!.changedFiles).toEqual([]);
      expect(g2Fixes.B1!.summary).toContain('超限');
      expect(g2Fixes.R1!.changedFiles).toEqual([]);
      expect(g2Fixes.R1!.summary).toContain('超限');

      // B2 succeeded despite 140-line notes.md, notes.md persisted to G3, and team_notes.md remained read-only
      expect(g2Fixes.B2!.changedFiles.some((f) => f.path === 'index.js')).toBe(true);
      expect(g2Fixes.B2!.changedFiles.some((f) => f.path === 'notes.md')).toBe(true);
      expect(g2Fixes.B2!.files['notes.md']).toContain('Note line 139 g1');
      expect(g2Fixes.B2!.files['team_notes.md']).toContain('队内复盘约定');
      expect(g2Fixes.B2!.files['team_notes.md']).not.toBe('TAMPERED');

      // Scope helper check
      const scope = measureCodeHotfixScope(
        { 'index.js': 'a\n', 'notes.md': 'old\n', 'team_notes.md': 'ro\n' },
        { 'index.js': 'b\n', 'notes.md': 'new\n'.repeat(200), 'team_notes.md': 'ro\n' },
      );
      expect(scope).toEqual({ changedCodeFiles: 1, changedCodeLines: 2, codePaths: ['index.js'] });
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 30000);
});
