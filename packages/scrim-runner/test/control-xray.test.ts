import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { WorkspaceFormatError, createLolBaselineWorkspace } from '@arena/sandbox';
import type { WorkspaceFiles } from '@arena/sandbox';
import {
  DeterministicMockRiftSimulator,
  aggregateBatchTelemetry,
  applyEvolutionReply,
  buildEvolutionPrompt,
  buildSeatControlXRay,
  scanSeatIntentMap,
} from '../src/index.js';
import type { ActionWindow } from '../src/index.js';
import { DECISION_MODULE, parseSeatQueries, seatSourceView } from '../src/seat-editor.js';
import { request } from './helpers.js';

function loadShowcaseR4OrBaseline(): WorkspaceFiles {
  const dir = join(process.cwd(), 'data/showcase/campaigns/worlds-s16-s1/generations/28/seats/R4');
  if (!existsSync(dir)) return createLolBaselineWorkspace().files;
  const files: Record<string, string> = {};
  const walk = (relDir: string) => {
    const absDir = relDir ? join(dir, relDir) : dir;
    for (const entry of readdirSync(absDir).sort()) {
      const relPath = relDir ? `${relDir}/${entry}` : entry;
      const absPath = join(dir, relPath);
      const st = statSync(absPath);
      if (st.isDirectory()) walk(relPath);
      else if (st.isFile() && (entry.endsWith('.js') || entry.endsWith('.md'))) {
        files[relPath] = readFileSync(absPath, 'utf8');
      }
    }
  };
  walk('');
  return files;
}

describe('control-xray & run_anomaly_clip draft self-test', () => {
  it('scans multi-file seat workspaces accurately for intentTag sites and short-circuit/move overrides while ignoring comments and condition literals', () => {
    const r4Files = loadShowcaseR4OrBaseline();
    const withCommentNoise: WorkspaceFiles = {
      ...r4Files,
      'custom-check.js': [
        "// action.intentTag = '注释废标';",
        '/* { intentTag: "块注释废标" } */',
        'function decide(ctx, action, order) {',
        "  const re = /intentTag='正则字面量'/;",
        "  if (order.mode === 'FAST_CRASH') {",
        "    action.intentTag = order.urgent ? '紧急推进' : '稳健控线';",
        '  }',
        '}',
        'module.exports = decide;',
      ].join('\n'),
    };

    const map = scanSeatIntentMap(withCommentNoise);

    // Commented-out tags, regex literals, and condition strings must never leak into byTag
    expect(map.byTag['注释废标']).toBeUndefined();
    expect(map.byTag['块注释废标']).toBeUndefined();
    expect(map.byTag['正则字面量']).toBeUndefined();
    expect(map.byTag['FAST_CRASH']).toBeUndefined();
    expect(map.byTag['BOUNCE_IN']).toBeUndefined();
    expect(map.byTag['voidgrubs']).toBeUndefined();

    // Custom multi-branch ternary in custom-check.js
    expect(map.byTag['紧急推进']).toEqual([
      expect.objectContaining({ file: 'custom-check.js', line: 6, tag: '紧急推进' }),
    ]);
    expect(map.byTag['稳健控线']).toEqual([
      expect.objectContaining({ file: 'custom-check.js', line: 6, tag: '稳健控线' }),
    ]);

    // Real multi-file patterns across index.js, base.js, lane-safety.js (direct, object property, alias `label`, helper calls)
    expect(map.byTag['推线']?.some((s) => s.file === 'base.js')).toBe(true);
    expect(map.byTag['补刀']?.some((s) => s.file === 'lane-safety.js' || s.file === 'base.js')).toBe(true);
    expect(map.byTag['等待补刀']?.some((s) => s.file === 'lane-safety.js')).toBe(true);
    expect(map.byTag['保持补刀距离']?.some((s) => s.file === 'lane-safety.js')).toBe(true);
    expect(map.byTag['集火英雄']?.some((s) => s.file === 'index.js' || s.file === 'base.js')).toBe(true);

    // Short-circuit returns (`return finishTick()`) and hold gates (`holdForFarm`) + move overrides (`action.move =`, `reinforce`)
    const indexShortCircuits = map.overrides.filter((o) => o.file === 'index.js' && o.kind === 'short_circuit');
    expect(indexShortCircuits.length).toBeGreaterThanOrEqual(3);
    expect(indexShortCircuits.some((o) => /return\s+finish(?:Tick)?\s*\(/.test(o.conditionSnippet))).toBe(true);

    const holdGates = map.overrides.filter(
      (o) => o.kind === 'short_circuit' && /holdForFarm/.test(o.conditionSnippet),
    );
    expect(holdGates.length).toBeGreaterThanOrEqual(1);

    const moveOverrides = map.overrides.filter((o) => o.kind === 'move_override');
    expect(moveOverrides.some((o) => /action\.move\s*=/.test(o.conditionSnippet))).toBe(true);
  });

  it('generates a 15-28 line Control-Flow X-Ray whose file.js:line anchors automatically slice competing branches into seatSourceView', () => {
    const r4Files = loadShowcaseR4OrBaseline();
    // Pad files so seatSourceView relies on evidence `file.js:line` anchors before generic full-file reads
    const filler = Array.from({ length: 900 }, (_, i) => `const padLine_${i} = ${i}; // ${'x'.repeat(110)}`).join('\n');
    const paddedFiles: WorkspaceFiles = {
      ...r4Files,
      'aaa_large_1.js': filler,
      'aaa_large_2.js': filler,
    };

    const reversalWindow: ActionWindow = {
      kind: 'reversal',
      from: 11401,
      to: 11520,
      turns: 58,
      switches: 59,
      distance: 1880,
      displacement: 36,
      hpLost: 0,
      casts: 0,
      sample: [
        '11401/10800/1420/920/保持补刀距离/10950,1480/-',
        '11402/10818/1412/920/等待补刀/10760,1390/-',
      ],
    };

    const xray = buildSeatControlXRay({
      files: paddedFiles,
      windows: [reversalWindow],
      observedTags: [
        ['保持补刀距离', 191],
        ['等待补刀', 14],
      ],
      orderFlipDiffs: [
        { tick: 11402, changedKeys: ['holdForFarm', 'laneDisengage'] },
        { tick: 11403, changedKeys: ['holdForFarm', 'laneDisengage'] },
      ],
    });

    const xrayLines = xray.split('\n');
    expect(xrayLines.length).toBeGreaterThanOrEqual(15);
    expect(xrayLines.length).toBeLessThanOrEqual(28);
    expect(xray).toContain('保持补刀距离');
    expect(xray).toContain('等待补刀');
    expect(xray).toContain('holdForFarm');
    expect(xray).toContain('laneDisengage');
    expect(xray).toContain("require('@arena/sdk/decision')");
    expect(xray).toContain('decision.choose');
    expect(xray).toContain('decision.latch');
    expect(xray).toContain('decision.deadband');
    expect(xray).toContain('"op":"run_anomaly_clip"');

    // Every emitted file.js:line anchor in X-Ray must be matched by seatSourceView and loaded into `selected`
    const anchorMatches = [...xray.matchAll(/([\w./-]+\.js):(\d{1,6})/g)];
    expect(anchorMatches.length).toBeGreaterThanOrEqual(3);

    const view = seatSourceView(paddedFiles, { allowDraft: true }, xray, []);
    for (const m of anchorMatches) {
      const file = m[1]!;
      const line = Number(m[2]);
      const selectedForFile = view.selected.get(file);
      expect(selectedForFile, `Expected ${file}:${line} to be selected in seatSourceView`).toBeDefined();
      expect(selectedForFile!.has(line), `Expected exact line ${file}:${line} in seatSourceView`).toBe(true);
    }
  });

  it('pinpoints stationary_damage intentTag lines and index.js return finishTick() interceptors, and returns empty string when clean', () => {
    const r4Files = loadShowcaseR4OrBaseline();
    expect(buildSeatControlXRay({ files: r4Files })).toBe('');
    expect(buildSeatControlXRay({ files: r4Files, windows: [], observedTags: [], orderFlipDiffs: [] })).toBe('');

    const stationaryWindow: ActionWindow = {
      kind: 'stationary_damage',
      from: 2401,
      to: 2530,
      turns: 0,
      switches: 1,
      distance: 0,
      displacement: 0,
      hpLost: 385,
      casts: 0,
      sample: ['2530/11120/1380/240/等待补刀/stop/-'],
    };

    const xray = buildSeatControlXRay({
      files: r4Files,
      windows: [stationaryWindow],
    });
    const lineCount = xray.split('\n').length;
    expect(lineCount).toBeGreaterThanOrEqual(15);
    expect(lineCount).toBeLessThanOrEqual(28);
    expect(xray).toContain('stationary_damage');
    expect(xray).toContain('等待补刀');
    expect(xray).toMatch(/lane-safety\.js:\d+/);
    expect(xray).toMatch(/index\.js:\d+ \[short_circuit\]/);
    expect(xray).toContain('finishTick');
  });

  it('validates run_anomaly_clip query parameters strictly in parseSeatQueries and applyEvolutionReply', async () => {
    expect(parseSeatQueries([{ op: 'run_anomaly_clip' }])).toEqual([{ op: 'run_anomaly_clip' }]);
    expect(
      parseSeatQueries([
        { op: 'run_anomaly_clip', game: 1 },
        { op: 'run_anomaly_clip', game: 5, tick: 1, durationTicks: 20 },
        { op: 'run_anomaly_clip', tick: 18400, durationTicks: 600 },
      ]),
    ).toHaveLength(3);

    const invalidQueries: unknown[] = [
      [{ op: 'run_anomaly_clip', game: 0 }],
      [{ op: 'run_anomaly_clip', game: 6 }],
      [{ op: 'run_anomaly_clip', game: -1 }],
      [{ op: 'run_anomaly_clip', game: 1.5 }],
      [{ op: 'run_anomaly_clip', game: '2' }],
      [{ op: 'run_anomaly_clip', game: null }],
      [{ op: 'run_anomaly_clip', tick: 0 }],
      [{ op: 'run_anomaly_clip', tick: -5 }],
      [{ op: 'run_anomaly_clip', tick: 10.2 }],
      [{ op: 'run_anomaly_clip', tick: '100' }],
      [{ op: 'run_anomaly_clip', durationTicks: 19 }],
      [{ op: 'run_anomaly_clip', durationTicks: 601 }],
      [{ op: 'run_anomaly_clip', durationTicks: 0 }],
      [{ op: 'run_anomaly_clip', durationTicks: -20 }],
      [{ op: 'run_anomaly_clip', durationTicks: 60.5 }],
      [{ op: 'run_anomaly_clip', durationTicks: '120' }],
    ];

    for (const bad of invalidQueries) {
      expect(() => parseSeatQueries(bad), `Expected rejection for ${JSON.stringify(bad)}`).toThrow(
        WorkspaceFormatError,
      );
    }

    const match = new DeterministicMockRiftSimulator().runMatch(await request()).telemetry;
    const telemetry = aggregateBatchTelemetry([match]).seats.B1;
    const files = createLolBaselineWorkspace().files;
    const input = {
      seatId: 'B1' as const,
      generation: 3,
      files,
      telemetry,
      faults: [],
      editor: { allowDraft: true },
    };

    const prompt = buildEvolutionPrompt(input);
    expect(prompt).toContain(
      'run_anomaly_clip (optional game 1-5, tick, durationTicks; replays your flagged match clip in <0.2s and reports turns/reversals, net vs path distance, hpLoss, and intentTags)',
    );
    for (const sdkMod of [
      "@arena/sdk/decision",
      "@arena/sdk/tower-safety",
      "@arena/sdk/closing-core",
      "@arena/sdk/wave-hazard",
      "@arena/sdk/combat-geom",
      "@arena/sdk/roles",
      "@arena/sdk/grapple-clearance",
      "@arena/sdk/map-data",
    ]) {
      expect(prompt).toContain(sdkMod);
    }

    // Install and overwrite decision.js via library:"decision" + parse run_anomaly_clip in draft
    const firstReply = applyEvolutionReply(
      input,
      JSON.stringify({
        edits: [{ path: 'decision.js', library: 'decision' }],
        draft: [{ op: 'run_anomaly_clip', game: 2, tick: 900, durationTicks: 120 }],
        summary: '安装迟滞仲裁模块并草稿回放异常片段。',
        expression: 'think',
      }),
    );
    expect(firstReply.files['decision.js']).toBe(DECISION_MODULE);
    expect(firstReply.draftQueries).toEqual([{ op: 'run_anomaly_clip', game: 2, tick: 900, durationTicks: 120 }]);

    // Backward-compatible overwrite when an older decision.js already exists in workspace
    const overwritten = applyEvolutionReply(
      { ...input, files: { ...files, 'decision.js': '// legacy local copy\nmodule.exports = {};\n' } },
      JSON.stringify({
        edits: [{ path: 'decision.js', library: 'decision' }],
        draft: [{ op: 'run_anomaly_clip' }],
        summary: '升级本地 decision.js 并重放首个待修片段。',
        expression: 'smug',
      }),
    );
    expect(overwritten.files['decision.js']).toBe(DECISION_MODULE);
    expect(overwritten.draftQueries).toEqual([{ op: 'run_anomaly_clip' }]);
  });

  it('implements pure deadband hysteresis in DECISION_MODULE matching @arena/sdk/decision semantics', () => {
    const mod = { exports: {} as Record<string, (...args: unknown[]) => unknown> };
    runInNewContext(DECISION_MODULE, { exports: mod.exports, module: mod });
    const deadband = mod.exports.deadband as (
      active: boolean,
      value: number,
      enterAtOrBelow: number,
      leaveAbove: number,
    ) => boolean;

    expect(typeof deadband).toBe('function');
    // Inactive: enters only at or below enterAtOrBelow (e.g. <= 360)
    expect(deadband(false, 420, 360, 540)).toBe(false);
    expect(deadband(false, 360, 360, 540)).toBe(true);
    expect(deadband(false, 200, 360, 540)).toBe(true);
    // Active: holds inside deadband (360 < value <= 540) and drops only above leaveAbove (> 540)
    expect(deadband(true, 450, 360, 540)).toBe(true);
    expect(deadband(true, 540, 360, 540)).toBe(true);
    expect(deadband(true, 541, 360, 540)).toBe(false);
  });

  it('covers all five ActionWindow anomaly kinds within the 15-28 line budget and resolves competing macro/base tags like 资源前集结 vs 推线', async () => {
    const r4Files = loadShowcaseR4OrBaseline();
    const kinds: ActionWindow['kind'][] = ['reversal', 'stationary_damage', 'blocked_move', 'repeated_cast', 'idle'];
    for (const kind of kinds) {
      const w: ActionWindow = {
        kind,
        from: 3001,
        to: 3120,
        turns: kind === 'reversal' ? 48 : 0,
        switches: 12,
        distance: kind === 'reversal' || kind === 'blocked_move' ? 840 : 0,
        displacement: 24,
        hpLost: kind === 'stationary_damage' ? 310 : 40,
        casts: kind === 'repeated_cast' ? 115 : 0,
        sample: ['3060/9800/8200/740/推线/10200,8600/Q'],
      };
      const report = buildSeatControlXRay({
        files: r4Files,
        windows: [w],
        observedTags: [
          ['资源前集结', 60],
          ['推线', 60],
        ],
      });
      const count = report.split('\n').length;
      expect(count, `Line count for ${kind} should be >= 15`).toBeGreaterThanOrEqual(15);
      expect(count, `Line count for ${kind} should be <= 28`).toBeLessThanOrEqual(28);
      expect(report).toContain(kind);
      expect(report).toContain('推线');
      const view = seatSourceView(r4Files, { allowDraft: true }, report, []);
      expect((view.selected.get('base.js')?.size ?? 0) > 0).toBe(true);
    }

    // Reject invalid library edit targets
    const match = new DeterministicMockRiftSimulator().runMatch(await request()).telemetry;
    const telemetry = aggregateBatchTelemetry([match]).seats.B1;
    const input = {
      seatId: 'B1' as const,
      generation: 1,
      files: { 'index.js': 'exports.createAgent = () => ({ onTick() { return {}; } });' },
      telemetry,
      faults: [],
      editor: { allowDraft: true },
    };
    const nonLolDraftPrompt = buildEvolutionPrompt(input);
    expect(nonLolDraftPrompt).toContain('run_anomaly_clip');
    expect(nonLolDraftPrompt).toContain('@arena/sdk/decision');
    expect(() =>
      applyEvolutionReply(
        input,
        JSON.stringify({ edits: [{ path: 'wrong.js', library: 'decision' }], summary: 'bad' }),
      ),
    ).toThrow(/Library requires decision\.js/);
    expect(() =>
      applyEvolutionReply(
        { ...input, editor: { allowDraft: false } },
        JSON.stringify({ edits: [{ path: 'wrong.js', library: 'decision' }], summary: 'bad' }),
      ),
    ).toThrow(WorkspaceFormatError);
  });
});
