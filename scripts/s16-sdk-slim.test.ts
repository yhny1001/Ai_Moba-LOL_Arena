import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LOL_CATALOG } from '../packages/hero-catalog/src/index.js';
import { SEAT_IDS } from '../packages/protocol/src/index.js';
import type { SeatId, TickAction, TickContext } from '../packages/protocol/src/index.js';
import { createBenchmarkSeatController, createRiftSimulator } from '../packages/rift-sim/src/index.js';
import type { SynchronousSeatController } from '../packages/rift-sim/src/index.js';
import { createMatchSeatController } from '../packages/sandbox/src/index.js';
import type { WorkspaceFiles } from '../packages/sandbox/src/index.js';
import { StubEvolutionProvider, draftGame } from '../packages/scrim-runner/src/index.js';
import { DECISION_MODULE } from '../packages/scrim-runner/src/seat-editor.js';
import { bySeat } from '../packages/scrim-runner/src/common.js';
import { staticCheckWorkspace } from './seat-preflight-gates.js';
import {
  parseRecordedOrdersJsonl,
  replaySeatAnomalyClip,
  slimSeatWorkspaceToSdk,
  workspaceByteLength,
} from './s16-sdk-slim.js';

const GEN28_SNAPSHOT_ROOT = resolve(
  process.cwd(),
  'data/base-strategies/worlds-s16-s1/snapshots/gen-28',
);

const GEN28_SEAT_DIRS: Record<SeatId, string> = {
  B1: 'B1-gemini/latest',
  B2: 'B2-grok/latest',
  B3: 'B3-claude/latest',
  B4: 'B4-gpt/latest',
  B5: 'B5-muse/latest',
  R1: 'R1-glm/latest',
  R2: 'R2-qwen/latest',
  R3: 'R3-dpsk/latest',
  R4: 'R4-kimi/latest',
  R5: 'R5-seed/latest',
};

function loadSeatWorkspaceFiles(seatDir: string, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(seatDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (rel === 'meta.json') continue;
    const full = join(seatDir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, loadSeatWorkspaceFiles(full, rel));
    } else if (entry.isFile()) {
      out[rel] = readFileSync(full, 'utf8');
    }
  }
  return out;
}

function assertZeroJsSyntaxErrors(files: WorkspaceFiles) {
  for (const [path, src] of Object.entries(files)) {
    if (!path.endsWith('.js')) continue;
    const sf = ts.createSourceFile(path, src, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const diags = (sf as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
    expect(diags, `Syntax diagnostics in ${path}`).toHaveLength(0);
  }
}

describe('slimSeatWorkspaceToSdk on Generation 28 real 10-seat workspaces', () => {
  const rawBySeat = bySeat((seat) => loadSeatWorkspaceFiles(join(GEN28_SNAPSHOT_ROOT, GEN28_SEAT_DIRS[seat])));

  it('slims all 10 real Gen 28 seats with zero syntax/ESLint issues, full idempotency, and >48KB saved per seat', () => {
    const rows: Array<{
      seat: SeatId;
      beforeBytes: number;
      afterBytes: number;
      savedBytes: number;
      pct: string;
    }> = [];

    for (const seat of SEAT_IDS) {
      const raw = rawBySeat[seat];
      const res = slimSeatWorkspaceToSdk(raw);

      expect(res.beforeBytes).toBe(workspaceByteLength(raw));
      expect(res.afterBytes).toBe(workspaceByteLength(res.files));
      expect(res.savedBytes).toBe(res.beforeBytes - res.afterBytes);
      expect(res.savedBytes).toBeGreaterThan(48_000);
      expect(res.hotfixesApplied).toEqual([]);

      // Action A whole-file removals
      expect(res.files['tower-safety.js']).toBeUndefined();
      expect(res.files['grapple-clearance.js']).toBeUndefined();
      expect(res.files['roles.js']).toBeUndefined();

      for (const [path, src] of Object.entries(res.files)) {
        if (!path.endsWith('.js')) continue;
        expect(src).not.toContain("require('./tower-safety')");
        expect(src).not.toContain("require('./grapple-clearance')");
        expect(src).not.toContain("require('./roles')");
      }

      expect(res.files['lane-safety.js']).toContain("require('@arena/sdk/tower-safety')");
      expect(res.files['vision.js']).toContain("require('@arena/sdk/tower-safety')");
      expect(res.files['teamfight.js']).toContain("require('@arena/sdk/tower-safety')");
      expect(res.files['teamfight.js']).toContain("require('@arena/sdk/grapple-clearance')");
      expect(res.files['index.js']).toContain("require('@arena/sdk/roles')");
      expect(res.files['shop.js']).toContain("require('@arena/sdk/roles')");

      // Syntax & Gate-1 ESLint scope validation
      assertZeroJsSyntaxErrors(res.files);
      const lintRes = staticCheckWorkspace(res.files);
      expect(lintRes.issues, `${seat} staticCheckWorkspace issues`).toEqual([]);
      expect(lintRes.ok).toBe(true);

      // Idempotency check
      const second = slimSeatWorkspaceToSdk(res.files);
      expect(second.savedBytes).toBe(0);
      expect(second.extracted).toEqual([]);
      expect(second.files).toEqual(res.files);

      rows.push({
        seat,
        beforeBytes: res.beforeBytes,
        afterBytes: res.afterBytes,
        savedBytes: res.savedBytes,
        pct: `${((res.savedBytes / res.beforeBytes) * 100).toFixed(1)}%`,
      });
    }

    // B1 has standard closing.js and standard clearCamp, yielding >70KB reduction
    const b1Row = rows.find((r) => r.seat === 'B1')!;
    expect(b1Row.savedBytes).toBeGreaterThan(70_000);
  }, 30_000);

  it('produces bit-exact identical finalStateHash across a 3,600-tick 5v5 match on all 10 Gen 28 seats before vs after SDK slimming', async () => {
    const slimmedBySeat = bySeat((seat) => slimSeatWorkspaceToSdk(rawBySeat[seat], { applyInFaceFoeHotfix: false }).files);
    const stub = new StubEvolutionProvider();
    const trainingSeats = bySeat((s) => s);
    const participants = bySeat(() => ({
      family: 'gpt' as const,
      modelId: 'stub-gpt',
    }));
    const { draft, playbooks } = await draftGame(
      LOL_CATALOG,
      { blue: stub, red: stub },
      { gameNumber: 1, seed: 20261228, reports: [], diagnostics: [], trainingSeats, participants },
      [],
      true,
    );
    const runWith = (filesMap: Record<SeatId, WorkspaceFiles>) => {
      const ctl = createMatchSeatController(filesMap);
      try {
        const res = createRiftSimulator().runMatch({
          matchId: 'sdk-slim-equivalence-3600',
          campaignId: 'worlds-s16-s1',
          generation: 28,
          seed: 20261228,
          maxTicks: 3600,
          catalog: LOL_CATALOG,
          draft,
          playbooks,
          seatMeta: bySeat((s) => ({ trainingSeat: s, version: 'v28' })),
          seats: ctl,
          recordReplay: false,
        });
        for (const s of SEAT_IDS) {
          expect(res.telemetry.seats[s].faults, `${s} runtime faults`).toEqual([]);
        }
        return res.telemetry.finalStateHash;
      } finally {
        void ctl.close();
      }
    };
    const hashBefore = runWith(rawBySeat);
    const hashAfter = runWith(slimmedBySeat);
    expect(hashAfter).toBe(hashBefore);
  }, 120_000);

  it('preserves every seat-specific customization verbatim (closing.js, clearCamp, mobilityBlocked, custom helpers)', () => {
    const slimmed = bySeat((seat) => slimSeatWorkspaceToSdk(rawBySeat[seat]));

    // Action B: B1 closing.js becomes the 53-byte thin SDK entry; B2..R5 keep custom bodies & extract static tables
    expect(slimmed.B1.files['closing.js']).toBe("module.exports = require('@arena/sdk/closing-core');\n");
    expect(Buffer.byteLength(slimmed.B1.files['closing.js']!)).toBe(53);

    for (const customClosingSeat of ['B2', 'B3', 'B4', 'B5', 'R1', 'R2', 'R3', 'R4', 'R5'] as const) {
      const closingSrc = slimmed[customClosingSeat].files['closing.js']!;
      expect(closingSrc).toContain(
        "const { SITES, DURABILITY, LANES, ROUTES, KEEP } = require('@arena/sdk/closing-core');",
      );
      expect(closingSrc).not.toContain('const SITES =');
      expect(closingSrc).toContain('module.exports.wrap =');
    }
    expect(slimmed.B4.files['closing.js']).toContain('const COMMIT_MARGIN = 3 * HZ;');
    expect(slimmed.R2.files['closing.js']).toContain('if (defense?.urgent)');

    // Action C: B1,B3,B4,B5,R3 extract all 12 wave-hazard symbols; B2,R1,R2,R4,R5 keep customized clearCamp
    for (const stdSeat of ['B1', 'B3', 'B4', 'B5', 'R3'] as const) {
      const idxSrc = slimmed[stdSeat].files['index.js']!;
      expect(idxSrc).toContain("require('@arena/sdk/wave-hazard')");
      expect(idxSrc).not.toContain('function clearCamp(');
      expect(idxSrc).not.toContain('function waveClear(');
    }
    for (const customCampSeat of ['B2', 'R1', 'R2', 'R4', 'R5'] as const) {
      const idxSrc = slimmed[customCampSeat].files['index.js']!;
      expect(idxSrc).toContain("require('@arena/sdk/wave-hazard')");
      expect(idxSrc).toContain('function clearCamp(');
      expect(idxSrc).not.toContain('function waveClear(');
    }
    // R4 custom top-level helpers between retainLaneAction and crossesHazard stay untouched
    expect(slimmed.R4.files['index.js']).toContain('function jsonCopy(');
    expect(slimmed.R4.files['index.js']).toContain('function syncAction(');

    // Action D: B4 keeps customized mobilityBlocked in teamfight.js while other 9 seats extract all 11 combat-geom helpers
    expect(slimmed.B4.files['teamfight.js']).toContain("require('@arena/sdk/combat-geom')");
    expect(slimmed.B4.files['teamfight.js']).toContain('function mobilityBlocked(');
    expect(slimmed.B4.files['teamfight.js']).toContain("['dash_to_mark','swap'].includes(p.followup?.kind)");
    expect(slimmed.B1.files['teamfight.js']).not.toContain('function mobilityBlocked(');

    // macro.js, vision.js, shop.js map-data extractions
    for (const seat of SEAT_IDS) {
      expect(slimmed[seat].files['macro.js']).toContain(
        "const { lanes, sites } = require('@arena/sdk/map-data');",
      );
      expect(slimmed[seat].files['vision.js']).toContain(
        "const { wardSites } = require('@arena/sdk/map-data');",
      );
      expect(slimmed[seat].files['shop.js']).toContain(
        "const { shopBuilds: __sdk_builds, createKitProfile: kitProfile } = require('@arena/sdk/map-data');",
      );
    }
  });

  it('supports closing.js createClosing(overrides), unmodified/custom decision.js, and AST dependency-closure protection', () => {
    const tunedClosing = rawBySeat.B1['closing.js']!
      .replace('const COMMIT_MARGIN = 5 * HZ;', 'const COMMIT_MARGIN = 3 * HZ;')
      .replace('const FIT_SHARE = 0.4;', 'const FIT_SHARE = 0.5;');

    const withDecisionAndTunedClosing: WorkspaceFiles = {
      ...rawBySeat.B1,
      'closing.js': tunedClosing,
      'decision.js': DECISION_MODULE,
      'heroes/aatrox.js': "const d = require('../decision');\n" + rawBySeat.B1['heroes/aatrox.js']!,
    };

    const res = slimSeatWorkspaceToSdk(withDecisionAndTunedClosing);
    expect(res.files['decision.js']).toBeUndefined();
    expect(res.files['heroes/aatrox.js']).toContain("require('@arena/sdk/decision')");
    expect(res.files['closing.js']).toBe(
      "module.exports = require('@arena/sdk/closing-core').createClosing({ FIT_SHARE: 0.5, COMMIT_MARGIN: 60 });\n",
    );
    assertZeroJsSyntaxErrors(res.files);
    expect(staticCheckWorkspace(res.files).ok).toBe(true);

    // Custom decision.js and custom waveShape (which waveClear depends on) must both stay local
    const customDecisionAndWaveShape: WorkspaceFiles = {
      ...rawBySeat.B1,
      'decision.js': DECISION_MODULE + '\nexports.myCustomRule = () => true;\n',
      'index.js': rawBySeat.B1['index.js']!.replace(
        "if (p.id === 'P06') return {shape:'cone',range:p.range,angleDeg:p.angleDeg};",
        "if (p.id === 'P06') return {shape:'cone',range:p.range+25,angleDeg:p.angleDeg};",
      ),
    };
    const customRes = slimSeatWorkspaceToSdk(customDecisionAndWaveShape);
    expect(customRes.files['decision.js']).toContain('exports.myCustomRule');
    expect(customRes.files['index.js']).toContain('function waveShape(');
    // Because waveClear calls waveShape, dependency closure must keep waveClear local too!
    expect(customRes.files['index.js']).toContain('function waveClear(');
    expect(customRes.files['index.js']).not.toContain('function minionEscape(');
    assertZeroJsSyntaxErrors(customRes.files);
    expect(staticCheckWorkspace(customRes.files).ok).toBe(true);
  });

  it('applies applyInFaceFoeHotfix only to seats retaining the unfixed template guard and skips customized B4 & R3', () => {
    for (const seat of SEAT_IDS) {
      const res = slimSeatWorkspaceToSdk(rawBySeat[seat], { applyInFaceFoeHotfix: true });
      assertZeroJsSyntaxErrors(res.files);
      expect(staticCheckWorkspace(res.files).ok).toBe(true);

      if (seat === 'B4' || seat === 'R3') {
        expect(res.hotfixesApplied, `${seat} already customized holdForFarm guard`).toEqual([]);
      } else {
        expect(res.hotfixesApplied, `${seat} should receive inFaceFoe hotfix`).toEqual([
          'index.js:inFaceFoe-lanePhase-farmThreat',
        ]);
        const idx = res.files['index.js']!;
        expect(idx).toContain('mem.prevFarmHp = h.hp');
        expect(idx).toContain('gapTo(e) <= (e.attackRange || 450) + 65');
        expect(idx).toContain("action.move?.mode === 'stop' || farmDamaged");
        expect(idx).toContain('order.lanePhase && ');

        // Idempotent when run again with applyInFaceFoeHotfix: true
        const again = slimSeatWorkspaceToSdk(res.files, { applyInFaceFoeHotfix: true });
        expect(again.hotfixesApplied).toEqual([]);
        expect(again.files['index.js']).toBe(idx);
      }
    }
  }, 30_000);
});

describe('replaySeatAnomalyClip 200-tick fork replay accuracy & fog isolation', () => {
  it('fast-forwards recorded history identically to startTick, forks candidate SeatRuntime, and leaks zero fog data', async () => {
    const stub = new StubEvolutionProvider();
    const trainingSeats = bySeat((s) => s);
    const participants = bySeat(() => ({
      family: 'gpt' as const,
      modelId: 'stub-gpt',
    }));

    const { draft, playbooks } = await draftGame(
      LOL_CATALOG,
      { blue: stub, red: stub },
      { gameNumber: 1, seed: 20261213, reports: [], diagnostics: [], trainingSeats, participants },
      [],
      true,
    );

    const bench = createBenchmarkSeatController();
    const recordedOrdersByTick: Array<Partial<Record<SeatId, TickAction>>> = [];
    let jsonlLines = '';

    // Record a 200-tick match where B1 enters a 1-tick back-and-forth oscillation from tick 80..159
    const recordingController: SynchronousSeatController = {
      contextLifetime: 'callback',
      onMatchStart: (seat, init, cat) => bench.onMatchStart!(seat, init, cat),
      onTick(seat: SeatId, ctx: TickContext) {
        let action: TickAction;
        if (seat === 'B1' && ctx.tick >= 80 && ctx.tick < 160) {
          const even = ctx.tick % 2 === 0;
          action = {
            move: {
              mode: 'step_dir',
              dir: even ? { x: 100, y: 100 } : { x: -100, y: -100 },
            },
            intentTag: even ? '前进试探' : '后撤拉扯',
          };
        } else {
          action = bench.onTick(seat, ctx).action;
        }
        const row = (recordedOrdersByTick[ctx.tick] ??= {});
        row[seat] = action;
        if (Object.keys(row).length === SEAT_IDS.length) {
          jsonlLines +=
            JSON.stringify([ctx.tick + 1, SEAT_IDS.map((id) => [row[id] ?? {}, 10])]) + '\n';
        }
        return { action, elapsedMs: 0 };
      },
    };

    createRiftSimulator().runMatch({
      matchId: 'clip-test-200',
      campaignId: 'test',
      generation: 0,
      seed: 20261213,
      maxTicks: 200,
      catalog: LOL_CATALOG,
      draft,
      playbooks,
      seatMeta: bySeat((s) => ({ trainingSeat: s, version: 'v0' })),
      seats: recordingController,
      recordReplay: false,
    });

    expect(recordedOrdersByTick).toHaveLength(200);

    // Verify JSONL + gzipped JSONL parser parity
    const parsedFromGz = parseRecordedOrdersJsonl(gzipSync(jsonlLines), { upToTick: 165 });
    expect(parsedFromGz).toHaveLength(166);
    expect(parsedFromGz[80]?.B1).toEqual(recordedOrdersByTick[80]?.B1);

    // 1. Baseline clip [80, 160) replaying recorded history reproduces the oscillation
    const baselineClip = replaySeatAnomalyClip({
      seed: 20261213,
      draft,
      playbooks,
      catalog: LOL_CATALOG,
      recordedOrdersByTick,
      targetPhysicalSeat: 'B1',
      startTick: 80,
      durationTicks: 80,
    });

    expect(baselineClip.startTick).toBe(80);
    expect(baselineClip.endTick).toBe(160);
    expect(baselineClip.ticks).toBe(80);
    expect(baselineClip.gameTime).toBe('00:04.00-00:08.00');
    expect(baselineClip.turns).toBeGreaterThanOrEqual(70);
    expect(baselineClip.intentSwitches).toBe(79);
    expect(baselineClip.netMove).toBeLessThan(80);
    expect(baselineClip.pathMove).toBeGreaterThan(400);
    expect(baselineClip.fault).toBeUndefined();

    // 2. Forked clip [80, 160) with a steady candidate SeatRuntime workspace eliminates reversals
    const steadyCandidateFiles: WorkspaceFiles = {
      'index.js': [
        'exports.createAgent = () => ({',
        '  onTick() {',
        "    return { move: { mode: 'path_to', target: { x: 1350, y: 11250 } }, intentTag: '稳定上线' };",
        '  },',
        '});',
      ].join('\n'),
    };

    const forkedClip = replaySeatAnomalyClip({
      seed: 20261213,
      draft,
      playbooks,
      catalog: LOL_CATALOG,
      recordedOrdersByTick: parsedFromGz,
      candidateFiles: steadyCandidateFiles,
      targetPhysicalSeat: 'B1',
      startTick: 80,
      durationTicks: 80,
    });

    // Must start from the exact same fast-forwarded state at tick 80
    expect(forkedClip.beginPos).toEqual(baselineClip.beginPos);
    expect(forkedClip.beginHp).toBe(baselineClip.beginHp);
    expect(forkedClip.turns).toBe(0);
    expect(forkedClip.intentSwitches).toBe(0);
    expect(forkedClip.netMove).toBeGreaterThan(800);
    expect(forkedClip.topIntents).toEqual([['稳定上线', 80]]);
    expect(forkedClip.moveModes).toEqual([['path_to', 80]]);
    expect(forkedClip.fault).toBeUndefined();

    // Strict zero-fog-leakage schema assertion
    expect(Object.keys(forkedClip).sort()).toEqual([
      'beginHp',
      'beginPos',
      'castSlots',
      'emptyTicks',
      'endHp',
      'endPos',
      'endTick',
      'gameTime',
      'hpLoss',
      'intentSwitches',
      'moveModes',
      'netMove',
      'pathMove',
      'startTick',
      'ticks',
      'topIntents',
      'turns',
    ]);

    // 3. Fault reporting for broken candidate code without crashing host
    const brokenClip = replaySeatAnomalyClip({
      seed: 20261213,
      draft,
      playbooks,
      catalog: LOL_CATALOG,
      recordedOrdersByTick: parsedFromGz,
      candidateFiles: {
        'index.js': 'exports.createAgent = () => ({ onTick() { throw new Error("boom"); } });',
      },
      targetPhysicalSeat: 'B1',
      startTick: 80,
      durationTicks: 10,
    });
    expect(brokenClip.ticks).toBe(10);
    expect(brokenClip.fault).toContain('tick 80');
  });
});
