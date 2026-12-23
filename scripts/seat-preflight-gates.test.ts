import { describe, expect, it } from 'vitest';
import { LOL_CATALOG } from '../packages/hero-catalog/src/index.js';
import { RIFT_MAP_SPEC } from '../packages/protocol/src/index.js';
import {
  BUILTIN_SDK_MODULES,
  createLolBaselineWorkspace,
  withClosingModule,
} from '../packages/sandbox/src/index.js';
import {
  createRecallLoopAudit,
  formatStaticIssues,
  probeSeatWorkspaceLiveSim,
  staticCheckWorkspace,
} from './seat-preflight-gates.js';

it('reports only repeated completed returns after leaving shop, including after minute 35', () => {
  const audit = createRecallLoopAudit();
  let tick = 42000;
  const frames = (n: number, channel: boolean, shop = false) => {
    for (let i = 0; i < n; i++) audit.observe(tick++, channel, shop);
  };
  const visit = (duration: number, gap = 12) => {
    frames(duration, true);
    frames(1, false, true);
    frames(gap - 1, false);
  };
  visit(160);
  visit(80);
  visit(80);
  expect(audit.loops).toEqual([]);
  visit(160);
  visit(160, 21);
  expect(audit.loops).toEqual([{ startTick: 42172, endTick: 42688, returns: 4, channelTicks: 480 }]);
  visit(80);
  visit(80);
  frames(10, true);
  frames(1, false);
  visit(80);
  visit(80);
  tick += 100; // dead frames omitted by the replay reader
  visit(80);
  visit(80);
  expect(audit.loops).toHaveLength(1);
});

describe('Pre-match 3-gate seat preflight checks', () => {
  it('Gate 1 passes LOL baseline with zero false positives', () => {
    const baseline = createLolBaselineWorkspace(LOL_CATALOG).files;
    const res = staticCheckWorkspace(baseline);
    expect(res.ok).toBe(true);
    expect(res.checkedFiles).toBeGreaterThan(20);
    expect(res.issues).toEqual([]);
  });

  it('Gate 1 catches dormant ReferenceError (no-undef), forbidden sandbox globals, and Math.random', () => {
    const badFiles = {
      'index.js': [
        'exports.createAgent = () => ({',
        '  onTick(ctx) {',
        '    if (false && ctx.self.hp < 0) {',
        '      if (ctx.self.stats.attackRange > undefinedRange) return {};',
        '      const r = Math.random();',
        '      const now = Date.now();',
        '      console.log(r, now);',
        '    }',
        '    return {};',
        '  },',
        '});',
      ].join('\n'),
    };
    const res = staticCheckWorkspace(badFiles);
    expect(res.ok).toBe(false);
    const formatted = formatStaticIssues(res.issues, 10);
    expect(formatted).toContain('no-undef');
    expect(formatted).toContain('undefinedRange');
    expect(formatted).toContain('Math.random()');
      expect(formatted).toContain("Global 'Date' is disabled");
      expect(formatted).toContain("Global 'console' is disabled");
    });

  it('Gate 1 catches Temporal Dead Zone variable use-before-define in dormant low-HP branches', () => {
    const tdzFiles = {
      'lane-safety.js': [
        'module.exports = function laneAction(ctx) {',
        '  if (ctx.self.hp < ctx.self.maxHp * 0.22) {',
        '    if (threats.length > 0) return { move: { mode: "stop" } };',
        '  }',
        '  const threats = ctx.sense.visibleEnemies;',
        '  return {};',
        '};',
      ].join('\n'),
    };
    const res = staticCheckWorkspace(tdzFiles);
    expect(res.ok).toBe(false);
    expect(formatStaticIssues(res.issues, 5)).toContain('no-use-before-define');
    expect(formatStaticIssues(res.issues, 5)).toContain('threats');
  });


  it('distinguishes a delayed exported factory from a call during module initialization', () => {
    const wrap = 'const wrap = x => x;\n';
    const factory = 'exports.make = () => wrap(build());\n';
    const helper = 'const build = () => ({});';
    const check = (source: string) => staticCheckWorkspace({ 'module.js': wrap + source });
    expect(check(factory + helper).issues).toEqual([]);
    expect(check('module.exports.make = () => build();\nconst build = function () {};').ok).toBe(true);
    for (const src of [
      'exports.make = wrap(build());\n' + helper,
      'exports.make = (() => build())();\n' + helper,
      factory + 'exports.make();\n' + helper,
      factory + 'const build = exports.make();',
      'exports.make = () => { build(); const build = () => 1; };\n' + helper,
      'exports.make = () => wrap(build());\nconst build = getFactory();',
    ]) {
      expect(check(src).issues.some(issue => issue.rule === 'no-use-before-define')).toBe(true);
    }
    expect(check(factory.replace('wrap(', 'unknown(') + helper).issues.map(m => m.rule)).toEqual(['no-undef']);
  });

  it('Gate 2 catches fountain doorway oscillation livelock in real 20Hz physics', async () => {
    const rf = RIFT_MAP_SPEC.bases.red.fountain.center;
    const livelockFiles = {
      'index.js': `exports.createAgent = () => ({ onTick(ctx) {
        const f = { x: ${rf.x}, y: ${rf.y} };
        const d = Math.hypot(ctx.self.position.x - f.x, ctx.self.position.y - f.y);
        return { move: { mode: 'path_to', target: d <= 140 ? { x: 8000, y: 8000 } : f } };
      } });`,
    };
    const res = await probeSeatWorkspaceLiveSim({
      seatId: 'R1',
      files: livelockFiles,
      catalog: LOL_CATALOG,
      maxTicks: 2400,
    });
    expect(res.ok).toBe(false);
    expect(res.metrics.R1!.fountainDoorBounces).toBeGreaterThanOrEqual(30);
    expect(res.failures.some((f) => f.kind === 'livelock' && f.message.includes('fountain doorway'))).toBe(true);
  });

  it('Gate 2 catches recall-cancel stutter loop in real 20Hz physics', async () => {
    const recallSpamFiles = {
      'index.js': `exports.createAgent = () => ({ onTick(ctx) {
        if (ctx.tick < 400) return { move: { mode: 'path_to', target: { x: 8000, y: 8000 } } };
        if (ctx.tick % 20 < 10) return { move: { mode: 'recall' } };
        return { move: { mode: 'path_to', target: { x: 8000, y: 8000 } } };
      } });`,
    };
    const res = await probeSeatWorkspaceLiveSim({
      seatId: 'R1',
      files: recallSpamFiles,
      catalog: LOL_CATALOG,
      maxTicks: 2400,
    });
    expect(res.ok).toBe(false);
    expect(res.metrics.R1!.recallsBefore14m).toBeGreaterThanOrEqual(16);
    expect(res.failures.some((f) => f.kind === 'livelock' && f.message.includes('recall-cancel'))).toBe(true);
  });

  it('Gate 2 catches dynamic runtime throw that triggers only after tick 600', async () => {
    const delayedCrashFiles = {
      'index.js': `exports.createAgent = () => ({ onTick(ctx) {
        if (ctx.tick === 650) { const x = null; return x.boom(); }
        return {};
      } });`,
    };
    const res = await probeSeatWorkspaceLiveSim({
      seatId: 'R5',
      files: delayedCrashFiles,
      catalog: LOL_CATALOG,
      maxTicks: 1200,
    });
    expect(res.ok).toBe(false);
    expect(res.metrics.R5!.faultCount).toBeGreaterThan(0);
    expect(res.failures.some((f) => f.kind === 'runtime' && f.tick === 650)).toBe(true);
  });

  it('Gate 2 catches AFK-in-fountain center livelock (<=140u for >=60s) in real 20Hz physics', async () => {
    const afkFiles = {
      'index.js': `exports.createAgent = () => ({ onTick() { return { move: { mode: 'stop' } }; } });`,
    };
    const res = await probeSeatWorkspaceLiveSim({
      seatId: 'R5',
      files: afkFiles,
      catalog: LOL_CATALOG,
      maxTicks: 1600,
    });
    expect(res.ok).toBe(false);
    expect(res.metrics.R5!.maxFountainCenterSec).toBeGreaterThanOrEqual(60);
    expect(res.failures.some((f) => f.kind === 'livelock' && f.message.includes('AFK inside fountain center'))).toBe(true);
  });

  it('Gate 2 with real peerFilesBySeat catches teammate-comms runtime crashes and multi-seed extraSeeds catches secondary-seed faults', async () => {
    const baseline = createLolBaselineWorkspace(LOL_CATALOG).files;
    const peers = Object.fromEntries(['B1', 'B2', 'B3', 'B4', 'B5', 'R1', 'R2', 'R3', 'R4', 'R5'].map((s) => [s, baseline])) as Record<
      'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5',
      typeof baseline
    >;
    const commsCrash = {
      ...baseline,
      'comms.js': `module.exports = (ctx) => {
        if (ctx.tick >= 600 && ctx.comms.activeContract) { const p = undefined; return p.x; }
        return undefined;
      };`,
    };
    const peerRes = await probeSeatWorkspaceLiveSim({
      seatId: 'B4',
      files: commsCrash,
      catalog: LOL_CATALOG,
      peerFilesBySeat: peers,
      maxTicks: 4800,
    });
    expect(peerRes.ok).toBe(false);
    expect(peerRes.failures.some((f) => f.kind === 'runtime' && f.seatId === 'B4')).toBe(true);

    const secondSeedCrash = {
      'index.js': `let firstChamp; exports.createAgent = () => ({
        onMatchStart(init) { this.c = init.roster[init.seatId].championId; },
        onTick(ctx) { if (ctx.tick === 300 && this.c === 'aatrox') { const z = null; return z.boom(); } return {}; },
      });`,
    };
    const firstProbe = await probeSeatWorkspaceLiveSim({
      seatId: 'B1',
      files: { 'index.js': 'exports.createAgent = () => ({ onTick() { return {}; } });' },
      catalog: LOL_CATALOG,
      seed: 20269901,
      maxTicks: 400,
    });
    const firstChamp = firstProbe.metrics.B1!.championId;
    const secondSeedCrashDynamic = {
      'index.js': `exports.createAgent = () => ({
        onMatchStart(init) { this.c = init.roster[init.seatId].championId; },
        onTick(ctx) { if (ctx.tick === 300 && this.c !== ${JSON.stringify(firstChamp)}) { const z = null; return z.boom(); } return {}; },
      });`,
    };
    void secondSeedCrash;
    const multiSeedRes = await probeSeatWorkspaceLiveSim({
      seatId: 'B1',
      files: secondSeedCrashDynamic,
      catalog: LOL_CATALOG,
      seed: 20269901,
      extraSeeds: [20269907],
      maxTicks: 1000,
    });
    expect(multiSeedRes.ok).toBe(false);
    expect(multiSeedRes.failures.some((f) => f.kind === 'runtime')).toBe(true);
  }, 90_000);

  it('Gate 2 catches shop-rejection loops (out-of-range or exclusive-group spam)', async () => {
    const shopSpamFiles = {
      'index.js': `exports.createAgent = () => ({ onTick(ctx) {
        if (ctx.tick < 200) return { move: { mode: 'path_to', target: { x: 8000, y: 8000 } } };
        return { move: { mode: 'path_to', target: { x: 8000, y: 8000 } }, shopOp: { op: 'buy', itemId: 'infinity_edge' } };
      } });`,
    };
    const res = await probeSeatWorkspaceLiveSim({
      seatId: 'B1',
      files: shopSpamFiles,
      catalog: LOL_CATALOG,
      maxTicks: 1200,
    });
    expect(res.ok).toBe(false);
    expect(res.metrics.B1!.shopRejections).toBeGreaterThanOrEqual(16);
    expect(res.failures.some((f) => f.kind === 'livelock' && f.message.includes('shop-rejection loop'))).toBe(true);
  });

  it('passes Gate 1 and Gate 2 for slimmed workspaces using @arena/sdk/* and relative fallbacks', async () => {
    // All built-in SDK sources themselves must satisfy sandbox static invariants
    const sdkAsFiles = Object.fromEntries(
      Object.entries(BUILTIN_SDK_MODULES).map(([spec, src]) => [`${spec.replace('@arena/sdk/', 'sdk-')}.js`, src]),
    );
    const sdkStatic = staticCheckWorkspace({
      ...sdkAsFiles,
      'index.js': `exports.createAgent = () => ({ onTick() { return {}; } });`,
      'teamfight.js': `module.exports = () => ({});`,
      'survival.js': `exports.ccLocked = () => false;`,
      'jungle.js': `exports.pits = {}; exports.home = (c) => c.position;`,
    });
    expect(sdkStatic.ok, formatStaticIssues(sdkStatic.issues)).toBe(true);

    const baseline = withClosingModule(createLolBaselineWorkspace(LOL_CATALOG).files);
    const slimmed: Record<string, string> = { ...baseline };
    delete slimmed['tower-safety.js'];
    delete slimmed['roles.js'];
    delete slimmed['grapple-clearance.js'];
    delete slimmed['closing.js'];
    slimmed['index.js'] =
      `const _sdkDecision = require('@arena/sdk/decision');\n` +
      `const _sdkGeom = require('@arena/sdk/combat-geom');\n` +
      `const _sdkMap = require('@arena/sdk/map-data');\n` +
      `void _sdkDecision; void _sdkGeom; void _sdkMap;\n` +
      slimmed['index.js']!;

    const staticRes = staticCheckWorkspace(slimmed);
    expect(staticRes.ok, formatStaticIssues(staticRes.issues)).toBe(true);

    const liveRes = await probeSeatWorkspaceLiveSim({
      seatId: 'B1',
      files: slimmed,
      catalog: LOL_CATALOG,
      maxTicks: 2400,
    });
    expect(liveRes.ok, JSON.stringify(liveRes.failures)).toBe(true);
  });

  it('Gate 1 rejects illegal bare/parent require() and unresolved workspace relative imports in dormant branches', () => {
    const badRequires = {
      'index.js': [
        `const roles = require('@arena/sdk/roles');`,
        `exports.createAgent = () => ({`,
        `  onTick(ctx) {`,
        `    if (ctx.tick < 0) {`,
        `      require('fs');`,
        `      require('../escape');`,
        `      require('@arena/sdk/not-a-module');`,
        `      require('./deleted-local-helper');`,
        `    }`,
        `    return { intentTag: roles.darius };`,
        `  }`,
        `});`,
      ].join('\n'),
    };
    const res = staticCheckWorkspace(badRequires);
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.rule)).toEqual([
      'sandbox-require',
      'sandbox-require',
      'sandbox-require',
      'unresolved-require',
    ]);
  });
});
