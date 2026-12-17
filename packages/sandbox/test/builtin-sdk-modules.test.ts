import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import type { MatchInitContext, SeatId, TickContext } from '@arena/protocol';
import {
  BUILTIN_SDK_MODULES,
  BUILTIN_SDK_PROMPT_DOC,
  BUILTIN_SDK_RELATIVE_FALLBACKS,
  BUILTIN_SDK_SPECIFIERS,
  SeatRuntime,
  createLolBaselineWorkspace,
  createSdkHelpers,
  createSmokeObservation,
  grappleClearanceRows,
  smokeTestWorkspaceScenarios,
  withClosingModule,
} from '../src/index.js';

const GEN28_B1_DIR = resolve(
  import.meta.dirname,
  '../../../data/base-strategies/worlds-s16-s1/snapshots/gen-28/B1-gemini/latest',
);

function makeTickContext(seatId: SeatId = 'B1'): TickContext {
  const obs = createSmokeObservation(seatId, 0, true);
  return { ...obs, ...createSdkHelpers(obs, LOL_CATALOG) };
}

function makeInitContext(ctx: TickContext): MatchInitContext {
  return {
    seatId: ctx.self.seatId,
    championId: ctx.self.championId,
    matchId: 'builtin-sdk-test',
    myHeroSpec: ctx.myHeroSpec,
    playbook: ctx.playbook,
  };
}

function evalInSeat(files: Record<string, string>, seatId: SeatId = 'B1', ctx = makeTickContext(seatId)) {
  const runtime = new SeatRuntime(files);
  try {
    const start = runtime.onMatchStart(makeInitContext(ctx), LOL_CATALOG);
    if (start.faultKind) return start;
    return runtime.onTick(ctx);
  } finally {
    void runtime.close();
  }
}

describe('Built-in read-only sandbox SDK modules (@arena/sdk/*)', () => {
  it('exports exact module specifiers, relative fallbacks, and a 16-line prompt doc', () => {
    expect(BUILTIN_SDK_SPECIFIERS).toEqual([
      '@arena/sdk/tower-safety',
      '@arena/sdk/grapple-clearance',
      '@arena/sdk/roles',
      '@arena/sdk/decision',
      '@arena/sdk/closing-core',
      '@arena/sdk/wave-hazard',
      '@arena/sdk/combat-geom',
      '@arena/sdk/map-data',
    ]);
    expect(Object.isFrozen(BUILTIN_SDK_MODULES)).toBe(true);
    expect(Object.isFrozen(BUILTIN_SDK_RELATIVE_FALLBACKS)).toBe(true);
    expect(Object.isFrozen(BUILTIN_SDK_SPECIFIERS)).toBe(true);
    expect(BUILTIN_SDK_RELATIVE_FALLBACKS).toEqual({
      'tower-safety.js': '@arena/sdk/tower-safety',
      'grapple-clearance.js': '@arena/sdk/grapple-clearance',
      'roles.js': '@arena/sdk/roles',
      'decision.js': '@arena/sdk/decision',
      'closing.js': '@arena/sdk/closing-core',
    });
    const docLines = BUILTIN_SDK_PROMPT_DOC.split('\n');
    expect(docLines).toHaveLength(16);
    for (const spec of BUILTIN_SDK_SPECIFIERS) {
      expect(BUILTIN_SDK_PROMPT_DOC).toContain(spec);
    }
  });

  it('loads and executes all 8 @arena/sdk/* modules inside SeatRuntime with realm-local constructors', () => {
    const res = evalInSeat({
      'teamfight.js': `
        module.exports = (ctx, action, order) => ({
          here: ctx.self.position,
          kit: ctx.myHeroSpec,
          dist: order.dist,
          gapTo: (u) => order.dist(ctx.self.position, u.position),
          primitive: () => undefined,
          stage: () => undefined,
          ready: () => true,
          recast: () => false,
          reach: () => 600,
          safe: () => true,
          use: () => false,
          cast: (slot, target, pos) => {
            action.cast = { slot, ...(target && { targetUnitId: target.id }), ...(pos && { targetPos: pos }) };
            return true;
          },
        });
      `,
      'survival.js': `exports.ccLocked = () => false;`,
      'jungle.js': `exports.pits = { baron: 'baron', dragon: 'dragon' }; exports.home = (c) => c.position;`,
      'index.js': `
        const towerSafety = require('@arena/sdk/tower-safety');
        const grapple = require('@arena/sdk/grapple-clearance');
        const roles = require('@arena/sdk/roles');
        const decision = require('@arena/sdk/decision');
        const closingCore = require('@arena/sdk/closing-core');
        const waveHazard = require('@arena/sdk/wave-hazard');
        const combatGeom = require('@arena/sdk/combat-geom');
        const mapData = require('@arena/sdk/map-data');

        exports.createAgent = () => ({
          onTick(ctx) {
            const localFn = Object.getPrototypeOf(() => {}).constructor;
            for (const fn of [
              towerSafety.reset,
              towerSafety.towers,
              towerSafety.macroTactics,
              decision.choose,
              decision.deadband,
              closingCore.createClosing,
              closingCore.wrap,
              waveHazard.waveClear,
              combatGeom.threatens,
              mapData.createKitProfile,
            ]) {
              if (fn.constructor !== localFn) throw new Error('Foreign function leaked into seat realm');
            }

            // 1. tower-safety
            const pubTurrets = towerSafety.publicTurrets(mapData.sites);
            if (pubTurrets.length !== 22) throw new Error('bad publicTurrets count: ' + pubTurrets.length);
            const tactics = towerSafety.macroTactics(ctx);
            if (tactics.pitTacticalPoints('baron').pitCenter.x !== 4250) throw new Error('bad pitCenter');

            // 2. grapple-clearance
            if (!Array.isArray(grapple) || grapple.length !== 256 || !Object.isFrozen(grapple) || !Object.isFrozen(grapple[41]))
              throw new Error('bad grapple');

            // 3. roles
            if (Object.keys(roles).length !== 166 || roles.darius !== 'juggernaut' || roles.lulu !== 'enchanter' || !Object.isFrozen(roles))
              throw new Error('bad roles');

            // 4. decision (including deadband)
            const chosen = decision.choose(null, 10, [
              { key: 'farm', priority: 10, holdTicks: 5, action: 'A' },
              { key: 'trade', priority: 20, holdTicks: 8, action: 'B' },
            ]);
            const held = decision.choose(chosen.state, 14, [
              { key: 'farm', priority: 30, holdTicks: 5, action: 'A' },
              { key: 'trade', priority: 20, holdTicks: 8, action: 'B' },
            ]);
            if (chosen.action !== 'B' || held.action !== 'B' || held.deferred !== 'farm') throw new Error('bad choose');
            if (
              decision.deadband(false, 35, 30, 60) !== false ||
              decision.deadband(false, 30, 30, 60) !== true ||
              decision.deadband(true, 55, 30, 60) !== true ||
              decision.deadband(true, 60, 30, 60) !== true ||
              decision.deadband(true, 61, 30, 60) !== false ||
              decision.deadband(false, 65, 30, 60) !== false
            ) throw new Error('bad deadband');
            if (!decision.latch(false, true, false) || decision.latch(true, true, true)) throw new Error('bad latch');
            const p0 = decision.progress(null, 'tower', 10, 500, 30, 20);
            const p1 = decision.progress(p0, 'tower', 30, 490, 30, 20);
            if (p0.stalled || !p1.stalled) throw new Error('bad progress');
            if (!decision.timerReady({ rank: 1, cooldownTicks: 0, charges: 1, recastUntil: 0 }, 10)) throw new Error('bad timerReady');

            // 5. closing-core
            for (const k of ['SITES', 'DURABILITY', 'LANES', 'ROUTES', 'KEEP', 'createClosing', 'wrap']) {
              if (!(k in closingCore)) throw new Error('missing closingCore.' + k);
            }
            if (!Object.isFrozen(closingCore.SITES) || !Object.isFrozen(closingCore.KEEP)) throw new Error('closingCore not frozen');
            const customClosing = closingCore.createClosing({ COMMIT_MARGIN: 60, FIT_SHARE: 0.35 });
            if (typeof customClosing.convert !== 'function' || typeof customClosing.wrap !== 'function')
              throw new Error('bad createClosing');

            // 6. wave-hazard (including workspace callback to ./teamfight, ./survival, ./jungle)
            for (const k of ['campSpells', 'notForWaves', 'mobility', 'baseStructure', 'segmentGap', 'waveShape', 'shapeHits', 'clearCamp', 'waveClear', 'minionEscape', 'crossesHazard', 'skirtHazard']) {
              if (!(k in waveHazard)) throw new Error('missing waveHazard.' + k);
            }
            if (!waveHazard.baseStructure('red-mid-crystal') || waveHazard.baseStructure('red-mid-outer'))
              throw new Error('bad baseStructure');
            if (Math.round(waveHazard.segmentGap({ x: 5, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })) !== 4)
              throw new Error('bad segmentGap');

            // 7. combat-geom
            if (combatGeom.slots.join(',') !== 'Q,W,E,R' || !Object.isFrozen(combatGeom.slots)) throw new Error('bad slots');
            if (combatGeom.clip(19000) !== 16000 || !combatGeom.hitsLine({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 200, y: 20 }, 500, 30))
              throw new Error('bad combatGeom');

            // 8. map-data
            if (!Object.isFrozen(mapData.lanes) || !Object.isFrozen(mapData.sites) || !Object.isFrozen(mapData.wardSites) || !Object.isFrozen(mapData.shopBuilds))
              throw new Error('mapData not frozen');
            let frozeMutation = false;
            try { mapData.shopBuilds.mage.push('deathcap'); } catch (err) { frozeMutation = err instanceof TypeError; }
            if (!frozeMutation) throw new Error('shopBuilds mutation did not throw');
            const profA = mapData.createKitProfile(ctx.myHeroSpec);
            const profB = mapData.createKitProfile(['Q', 'W', 'E', 'R'].flatMap((k) => ctx.myHeroSpec[k].primitives));
            if (profA === profB || JSON.stringify(profA) !== JSON.stringify(profB)) throw new Error('bad createKitProfile');

            return { intentTag: 'all-8-ok' };
          }
        });
      `,
    });
    expect(res.faultKind, res.error).toBeUndefined();
    expect(res.action.intentTag).toBe('all-8-ok');
  });

  it('matches generation-28 B1 reference modules for grapple-clearance, roles, map-data, and closing-core', () => {
    const b1Grapple = readFileSync(resolve(GEN28_B1_DIR, 'grapple-clearance.js'), 'utf8');
    const b1Roles = readFileSync(resolve(GEN28_B1_DIR, 'roles.js'), 'utf8');
    const b1Closing = readFileSync(resolve(GEN28_B1_DIR, 'closing.js'), 'utf8');

    const res = evalInSeat({
      'ref-grapple.js': b1Grapple,
      'ref-roles.js': b1Roles,
      'ref-closing.js': b1Closing,
      'index.js': `
        const sdkGrapple = require('@arena/sdk/grapple-clearance');
        const refGrapple = require('./ref-grapple');
        const sdkRoles = require('@arena/sdk/roles');
        const refRoles = require('./ref-roles');
        const sdkClosing = require('@arena/sdk/closing-core');
        const refClosing = require('./ref-closing');
        const mapData = require('@arena/sdk/map-data');

        exports.createAgent = () => ({
          onTick(ctx) {
            if (JSON.stringify(sdkGrapple) !== JSON.stringify(refGrapple)) throw new Error('grapple mismatch');
            if (JSON.stringify(sdkRoles) !== JSON.stringify(refRoles)) throw new Error('roles mismatch');
            if (Object.keys(mapData.sites).length !== 30 || mapData.wardSites.length !== 24) throw new Error('mapData count mismatch');

            const makeDummy = () => ({ onTick: () => ({ move: { mode: 'path_to', target: { x: 5000, y: 5000 } }, intentTag: '推线' }) });
            const wrappedSdk = sdkClosing.wrap(makeDummy());
            const wrappedRef = refClosing.wrap(makeDummy());
            const siegeCtx = {
              ...ctx,
              tick: 20000,
              self: { ...ctx.self, position: { x: 11800, y: 11800 }, hp: ctx.self.maxHp },
              allies: ctx.allies.map((a) => ({ ...a, position: { x: 11700, y: 11700 }, hp: a.maxHp })),
              sense: {
                ...ctx.sense,
                visibleEnemies: [],
                minions: [{
                  id: 'm1', side: 'blue', lane: 'mid', kind: 'melee',
                  position: { x: 12000, y: 12000 }, hp: 500, maxHp: 500,
                  velocity: { x: 0, y: 0 }, targetId: null,
                  incomingMinionDamagePerTick: 0, incomingTowerDamagePerTick: 0,
                }],
                structures: [{
                  id: 'red-mid-inhibitor', kind: 'turret', tier: 'inhibitor', side: 'red', lane: 'mid',
                  position: { x: 12060, y: 12060 }, hp: 1800, maxHp: 4750,
                }],
                public: {
                  ...ctx.sense.public,
                  enemyRespawnTicks: { R1: 500, R2: 520, R3: 480, R4: 0, R5: 0 },
                  structureFeed: [
                    { id: 'red-mid-outer', side: 'red', tick: 9000 },
                    { id: 'red-mid-inner', side: 'red', tick: 15000 },
                  ],
                  inhibitors: [],
                },
              },
            };
            const outSdk = wrappedSdk.onTick(siegeCtx);
            const outRef = wrappedRef.onTick(siegeCtx);
            if (JSON.stringify(outSdk) !== JSON.stringify(outRef)) {
              throw new Error('closing mismatch: ' + JSON.stringify({ outSdk, outRef }));
            }

            // Custom override with huge COMMIT_MARGIN rejects the same tight window
            const strictClosing = sdkClosing.createClosing({ COMMIT_MARGIN: 9999 }).wrap(makeDummy());
            const outStrict = strictClosing.onTick(siegeCtx);
            if (outStrict.intentTag !== '推线') throw new Error('expected override COMMIT_MARGIN to block push');

            return { intentTag: outSdk.intentTag };
          }
        });
      `,
    });
    expect(res.faultKind, res.error).toBeUndefined();
    expect(res.action.intentTag).toBe('收官拆建筑');
    expect(grappleClearanceRows).toHaveLength(256);
  });

  it('physically isolates @arena/sdk/tower-safety and @arena/sdk/wave-hazard across separate SeatRuntimes', () => {
    const makeWorkspace = (tag: string, pendingTarget: string) => ({
      'teamfight.js': `module.exports = () => ({ tag: ${JSON.stringify(tag)} });`,
      'survival.js': `exports.ccLocked = () => ${tag === 'seat-B'};`,
      'jungle.js': `exports.pits = {}; exports.home = (c) => c.position;`,
      'index.js': `
        const tsDirect = require('@arena/sdk/tower-safety');
        const tsFallback = require('./tower-safety');
        const wh = require('@arena/sdk/wave-hazard');
        exports.createAgent = () => ({
          onTick(ctx) {
            if (tsDirect !== tsFallback) throw new Error('same-seat cache mismatch');
            const prev = tsDirect.state.pendingAa || 'none';
            tsDirect.state.pendingAa = ${JSON.stringify(pendingTarget)};
            tsDirect.state.flyingAttacks.push({ id: ${JSON.stringify(tag)} });
            const blockedBySurvival = !wh.waveClear(ctx, {}, { side: 'blue', dist: () => 100, lanePhase: true }, {});
            return { intentTag: [prev, tsDirect.state.flyingAttacks.length, blockedBySurvival].join(':') };
          }
        });
      `,
    });

    const seatA = new SeatRuntime(makeWorkspace('seat-A', 'minion-A'));
    const seatB = new SeatRuntime(makeWorkspace('seat-B', 'minion-B'));
    try {
      const ctxA = makeTickContext('B1');
      const ctxB = makeTickContext('R1');
      expect(seatA.onTick(ctxA).action.intentTag).toBe('none:1:true');
      // Seat B must see fresh state ('none' and length 1), completely unaffected by Seat A
      expect(seatB.onTick(ctxB).action.intentTag).toBe('none:1:true');
      // Second tick on each seat sees only its own mutated state
      expect(seatA.onTick({ ...ctxA, tick: 1 }).action.intentTag).toBe('minion-A:2:true');
      expect(seatB.onTick({ ...ctxB, tick: 1 }).action.intentTag).toBe('minion-B:2:true');
    } finally {
      void seatA.close();
      void seatB.close();
    }
  });

  it('resolves @arena/sdk/wave-hazard back into each seat workspace ./teamfight, ./survival, and ./jungle', () => {
    const filesFor = (intentSuffix: string) => ({
      'survival.js': `exports.ccLocked = () => false;`,
      'jungle.js': `exports.pits = { baron: 'baron' }; exports.home = (c) => ({ x: c.position.x + 1, y: c.position.y });`,
      'teamfight.js': `
        module.exports = (ctx, action, order) => ({
          here: ctx.self.position,
          kit: ctx.myHeroSpec,
          dist: order.dist,
          gapTo: () => 200,
          primitive: () => undefined,
          stage: () => ({ geometry: { shape: 'circle', radius: 300 } }),
          ready: (slot) => slot === 'Q',
          recast: () => false,
          reach: () => 600,
          safe: () => true,
          use: () => false,
          cast: (slot, target, pos) => {
            action.cast = { slot, ...(target && { targetUnitId: target.id }), ...(pos && { targetPos: pos }) };
            action.customMarker = ${JSON.stringify(intentSuffix)};
            return true;
          },
        });
      `,
      'index.js': `
        const { waveClear, clearCamp } = require('@arena/sdk/wave-hazard');
        exports.createAgent = () => ({
          onTick(ctx) {
            const side = ctx.self.seatId[0] === 'B' ? 'blue' : 'red';
            const foeSide = side === 'blue' ? 'red' : 'blue';
            const pos = ctx.self.position;
            const minions = [1, 2, 3].map((i) => ({
              id: 'm' + i, side: foeSide, lane: 'mid', kind: 'melee',
              position: { x: pos.x + i * 20, y: pos.y }, hp: 40, maxHp: 300,
              velocity: { x: 0, y: 0 }, targetId: null,
              incomingMinionDamagePerTick: 0, incomingTowerDamagePerTick: 0,
            }));
            const fakeCtx = {
              tick: 100,
              self: { ...ctx.self, attackWindupTicks: 0 },
              myHeroSpec: ctx.myHeroSpec,
              sense: { structures: [], minions, visibleEnemies: [] },
              math: { estimateDamage: () => 100 },
            };
            const action = {};
            const order = {
              side,
              role: 'jungle',
              lanePhase: false,
              waveState: 'FAST_CRASH',
              safeLanding: () => true,
              dist: (a, b) => Math.hypot(a.x - b.x, a.y - b.y),
            };
            const cleared = waveClear(fakeCtx, action, order, {});
            const campAction = { move: { mode: 'stop' }, intentTag: '清野' };
            clearCamp(
              { ...fakeCtx, math: { estimateDamage: () => 10 } },
              campAction,
              { ...order, obj: { id: 'gromp', kind: 'gromp', homeSide: side, position: { x: pos.x + 120, y: pos.y }, hp: 500, maxHp: 800 } },
              {},
            );
            const okCamp = campAction.customMarker === ${JSON.stringify(intentSuffix)};
            return { intentTag: cleared && okCamp ? action.intentTag + ':' + action.customMarker : 'skip' };
          }
        });
      `,
    });

    const seat1 = evalInSeat(filesFor('alpha'), 'B1');
    const seat2 = evalInSeat(filesFor('omega'), 'R1');
    expect(seat1.faultKind, seat1.error).toBeUndefined();
    expect(seat2.faultKind, seat2.error).toBeUndefined();
    expect(seat1.action.intentTag).toBe('技能清兵:alpha');
    expect(seat2.action.intentTag).toBe('技能清兵:omega');
  });

  it('falls back for omitted relative modules and prioritizes local workspace overrides when present', () => {
    const fallbackRes = evalInSeat({
      'index.js': `
        const ts = require('./tower-safety');
        const gc = require('./grapple-clearance');
        const roles = require('./roles');
        const dec = require('./decision');
        const closing = require('./closing');
        exports.createAgent = () => closing.wrap({
          onTick() {
            const ok = typeof ts.towers === 'function' &&
              gc.length === 256 &&
              roles.yasuo === 'skirmisher_wind' &&
              typeof dec.deadband === 'function';
            return { intentTag: ok ? 'fallback-ok' : 'fallback-bad' };
          }
        });
      `,
    });
    expect(fallbackRes.faultKind, fallbackRes.error).toBeUndefined();
    expect(fallbackRes.action.intentTag).toBe('fallback-ok');

    const overrideRes = evalInSeat({
      'roles.js': `module.exports = { yasuo: 'cw' };`,
      'tower-safety.js': `exports.custom = 'lt';`,
      'grapple-clearance.js': `module.exports = [[42]];`,
      'decision.js': `exports.custom = 'ld';`,
      'closing.js': `exports.wrap = (agent) => ({ onTick: (ctx) => ({ intentTag: 'w:' + agent.onTick(ctx).intentTag }) });`,
      'index.js': `
        const ts = require('./tower-safety');
        const gc = require('./grapple-clearance');
        const roles = require('./roles');
        const dec = require('./decision');
        const sdkRoles = require('@arena/sdk/roles');
        const closing = require('./closing');
        exports.createAgent = () => closing.wrap({
          onTick() {
            const sdkOk = sdkRoles.yasuo === 'skirmisher_wind' ? 'ok' : 'no';
            return {
              intentTag: [ts.custom, gc[0][0], roles.yasuo, sdkOk, dec.custom].join('|'),
            };
          }
        });
      `,
    });
    expect(overrideRes.faultKind, overrideRes.error).toBeUndefined();
    expect(overrideRes.action.intentTag).toBe('w:lt|42|cw|ok|ld');
  });

  it('runs a slimmed LOL baseline workspace after deleting tower-safety.js, roles.js, grapple-clearance.js, and closing.js', () => {
    const full = withClosingModule(createLolBaselineWorkspace(LOL_CATALOG).files);
    const slimmed: Record<string, string> = { ...full };
    delete slimmed['tower-safety.js'];
    delete slimmed['roles.js'];
    delete slimmed['grapple-clearance.js'];
    delete slimmed['closing.js'];

    const sampleChampions = LOL_CATALOG.slice(0, 6);
    const fullSmoke = smokeTestWorkspaceScenarios(full, sampleChampions);
    const slimSmoke = smokeTestWorkspaceScenarios(slimmed, sampleChampions);
    expect(fullSmoke.ok, fullSmoke.fault?.error).toBe(true);
    expect(slimSmoke.ok, slimSmoke.fault?.error).toBe(true);
  });

  it('preserves exact security error messages for invalid or nonexistent module specifiers', () => {
    for (const invalidSpec of ['fs', 'node:fs', '../x', './../x', '/etc/passwd', '@arena/sdk/nonexistent']) {
      const res = evalInSeat({
        'index.js': `exports.createAgent = () => ({ onTick() { require(${JSON.stringify(invalidSpec)}); return {}; } });`,
      });
      expect(res.faultKind).toBe('runtime');
      expect(res.error).toContain('Expected a workspace-relative module');
    }

    const missingRes = evalInSeat({
      'index.js': `exports.createAgent = () => ({ onTick() { require('./nonexistent'); return {}; } });`,
    });
    expect(missingRes.faultKind).toBe('runtime');
    expect(missingRes.error).toContain('Unknown workspace module: ./nonexistent');
  });

  it('produces identical pit-centric inspectPit ledgers across all 5 teammates regardless of self.position and covers TURN_AND_FIGHT, COMMIT_FINISH, and BURN_WITH_ZONER', () => {
    const baseObs = createSmokeObservation('B1', 25_000, true);
    const pitPos = { x: 4250, y: 12350 };
    const mkMember = (seatId: SeatId, pos: { x: number; y: number }, hasSmite = false) => ({
      ...baseObs.self,
      id: seatId,
      seatId,
      position: pos,
      hp: 1800,
      maxHp: 2200,
      level: 14,
      smiteDamage: hasSmite ? 1200 : undefined,
      stats: { ...baseObs.self.stats, attackDamage: 180, abilityPower: 0 },
      summoners: hasSmite
        ? ([
            { spell: 'flash', cooldownTicks: 0 },
            { spell: 'smite', cooldownTicks: 0 },
          ] as const)
        : ([
            { spell: 'flash', cooldownTicks: 0 },
            { spell: 'teleport', cooldownTicks: 0 },
          ] as const),
    });
    const teamMembers = [
      mkMember('B1', { x: 4750, y: 11850 }), // river choke outside pit
      mkMember('B2', { x: 4280, y: 12300 }, true), // inside pit with smite
      mkMember('B3', { x: 4400, y: 12200 }), // pit edge
      mkMember('B4', { x: 4180, y: 12420 }), // deep inside pit
      mkMember('B5', { x: 1400, y: 1400 }), // back in base
    ];
    const mkEnemy = (seatId: SeatId, championId: string, pos: { x: number; y: number }, range = 175) => ({
      id: seatId,
      seatId,
      championId,
      position: pos,
      hp: 2100,
      maxHp: 2400,
      mana: 500,
      maxMana: 500,
      shield: 0,
      level: 14,
      velocity: { x: 0, y: 0 },
      attackRange: range,
      observedCasts: [],
    });

    const evalForAllFive = (baronHp: number, enemies: ReturnType<typeof mkEnemy>[]) => {
      const baron = {
        id: 'epic-baron',
        kind: 'baron' as const,
        position: pitPos,
        hp: baronHp,
        maxHp: 12_000,
        homeSide: null,
        respawnTicksRemaining: null,
      };
      const snapshots: string[] = [];
      for (const me of teamMembers) {
        const obs = {
          ...baseObs,
          tick: 25_000,
          self: me,
          allies: teamMembers.filter((m) => m.seatId !== me.seatId),
          sense: {
            ...baseObs.sense,
            monsters: [baron],
            visibleEnemies: enemies,
          },
        };
        const ctx: TickContext = { ...obs, ...createSdkHelpers(obs, LOL_CATALOG) };
        const res = evalInSeat(
          {
            'index.js': `
              const ts = require('@arena/sdk/tower-safety');
              exports.createAgent = () => ({
                onTick(ctx) {
                  const a = ts.inspectPit(ctx, 'baron');
                  const b = ts.macroTactics(ctx).inspectPit('baron');
                  if (a !== b || !Object.isFrozen(a)) throw new Error('memo/freeze broken');
                  return {
                    intentTag: [
                      a.recommendedTeamState,
                      a.primaryFocusId || '-',
                      a.zonerSeatId || '-',
                      a.alliesInner,
                      a.alliesContest,
                      a.enemiesContest,
                      a.pitBreachers.join(','),
                    ].join('|'),
                  };
                }
              });
            `,
          },
          me.seatId,
          ctx,
        );
        expect(res.faultKind, res.error).toBeUndefined();
        snapshots.push(res.action.intentTag!);
      }
      // Every single teammate (deep in pit, at river choke, or back in base) MUST compute the exact same ledger!
      expect(new Set(snapshots).size).toBe(1);
      return snapshots[0]!;
    };

    // 1) High-HP Baron (9000 HP) + 2 enemies entering contest ring -> all 5 agree on TURN_AND_FIGHT
    const turnTwo = evalForAllFive(9000, [
      mkEnemy('R1', 'darius', { x: 4850, y: 11750 }, 175),
      mkEnemy('R4', 'ezreal', { x: 5050, y: 11600 }, 550),
    ]);
    expect(turnTwo.startsWith('TURN_AND_FIGHT|R4|')).toBe(true);

    // 2) High-HP Baron (8500 HP) + lone fighter (Darius, NOT jungler/carry) breaching inner pit <= 720 -> all 5 agree on TURN_AND_FIGHT focusing R1!
    const turnBreacher = evalForAllFive(8500, [mkEnemy('R1', 'darius', { x: 4320, y: 12260 }, 175)]);
    expect(turnBreacher.startsWith('TURN_AND_FIGHT|R1|')).toBe(true);
    expect(turnBreacher.endsWith('|R1')).toBe(true);

    // 3) High-HP Baron (8500 HP) + 1 lone outer scout at 1650 -> BURN_WITH_ZONER with deterministic zoner B1
    const zoneOne = evalForAllFive(8500, [mkEnemy('R5', 'thresh', { x: 5400, y: 11200 }, 450)]);
    expect(zoneOne.startsWith('BURN_WITH_ZONER|R5|B1|')).toBe(true);

    // 4) Low-HP Baron (2200 HP <= 1200 smite + 42t team DPS) even with 2 enemies contesting -> COMMIT_FINISH!
    const commitLow = evalForAllFive(2200, [
      mkEnemy('R1', 'darius', { x: 4320, y: 12260 }, 175),
      mkEnemy('R2', 'amumu', { x: 4600, y: 11950 }, 125),
    ]);
    expect(commitLow.startsWith('COMMIT_FINISH|')).toBe(true);
  });
});
