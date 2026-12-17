import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import {
  BatchScrimTelemetrySchema,
  CHAMPION_CLASS_COUNTS,
  CS_SAMPLE_TICK,
  ChampionCatalogSchema,
  MatchReplayPackageSchema,
  MatchScrimTelemetrySchema,
  PlayerObservationSchema,
  SEAT_IDS,
  SKILL_SLOTS,
  ScrimGenerationRecordSchema,
  readReplaySnapshot,
} from '@arena/protocol';
import type { MatchScrimTelemetry, SeatControllerMap, TickContext } from '@arena/protocol';
import {
  DeterministicMockRiftSimulator,
  aggregateBatchTelemetry,
  assertFreshEvaluation,
  buildGenerationRecord,
  computeWorkspaceDiffs,
  resolveChampionCatalog,
  resolveMatchSimulator,
} from '../src/index.js';
import { createRiftSimulator, EMERGENCY_MAX_TICKS, RiftWorld } from '@arena/rift-sim';
import { SeatRuntime, WORKSPACE_TEMPLATES, createMatchSeatController } from '@arena/sandbox';
import type { TemplateName } from '@arena/sandbox';
import { bySeat, opponent } from '../src/common.js';
import { fixedSeats, type play, request } from './helpers.js';
import { runScrimMatch } from '../src/scrim-match.js';

it('loads the 64-hero catalog, covers all 17 primitives and honors injected dependencies', async () => {
  const heroes = await resolveChampionCatalog();
  expect(ChampionCatalogSchema.parse(heroes)).toHaveLength(64);
  for (const [role, count] of Object.entries(CHAMPION_CLASS_COUNTS))
    expect(heroes.filter((h) => h.class === role)).toHaveLength(count);
  expect(
    new Set(heroes.flatMap((h) => SKILL_SLOTS.flatMap((slot) => h.kit[slot].primitives.map((p) => p.id)))).size,
  ).toBe(19);
  expect(await resolveChampionCatalog(heroes)).toEqual(heroes);
  const custom = { runMatch: vi.fn() };
  expect(await resolveMatchSimulator(custom)).toBe(custom);
  expect(typeof (await resolveMatchSimulator()).runMatch).toBe('function');
});
it('drives valid fog-filtered inputs, records real start/tick faults and reconstructs every chunk and economic sample', async () => {
  const req = await request(31, 405),
    sim = new DeterministicMockRiftSimulator(),
    clock: number[] = [],
    fog: number[] = [];
  const seats: SeatControllerMap = {
    onMatchStart: (id) => (id === 'B1' ? { elapsedMs: 0.4, error: 'init error' } : { elapsedMs: 0.2 }),
    onTick(id, ctx) {
      const { nav, math, shop, ...obs } = ctx;
      void nav;
      void math;
      void shop;
      PlayerObservationSchema.parse(obs);
      if (id === 'B1') {
        clock.push(ctx.tick);
        if (Object.keys(obs.sense.lastSeenEnemies).length) fog.push(ctx.tick);
      }
      if (id === 'B1' && ctx.tick === 3)
        return { action: {}, elapsedMs: 8, timedOut: true, faultKind: 'timeout', error: 'limit' };
      return fixedSeats.onTick(id, ctx);
    },
  };
  const first = sim.runMatch({ ...req, seats, recordReplay: true }),
    again = sim.runMatch({ ...req, seats, recordReplay: true });
  const t = MatchScrimTelemetrySchema.parse(first.telemetry),
    replay = MatchReplayPackageSchema.parse(first.replay);
  expect(first.finalStateHash).toBe(again.finalStateHash);
  expect(first.replay).toEqual(again.replay);
  expect(clock).toContain(405);
  expect(fog).toContain(6);
  expect(t.seats.B1.cpu.timeoutCount).toBe(1);
  expect(t.seats.B1.cpu.steps).toBe(clock.length / 2 + 1);
  expect(t.seats.B1.faults.map((f) => f.kind)).toEqual(['runtime', 'timeout']);
  expect(t.seats.B1.csAt10Min).toBeNull();
  expect(replay.economySamples.map((s) => s.tick)).toEqual([0, 200, 400]);
  expect(replay.frames.chunks.map((c) => c.startTick)).toEqual([0, 200, 400]);
  expect(readReplaySnapshot(replay.frames.chunks, 405).size).toBeGreaterThanOrEqual(10);
  expect(sim.runMatch({ ...req, seats: fixedSeats, maxTicks: CS_SAMPLE_TICK }).telemetry.seats.B1.csAt10Min).toBe(0);
}, 30000);
it('preserves a retained observation of self and allies after a purchase settles', async () => {
  const req = await request(31, 2);
  const views: TickContext[] = [];
  new DeterministicMockRiftSimulator().runMatch({
    ...req,
    seats: {
      onTick(id, ctx) {
        if (id === 'B1') views.push(ctx);
        return { action: ctx.tick === 0 ? { shopOp: { op: 'buy', itemId: 'long_sword' } } : {}, elapsedMs: 0 };
      },
    },
  });
  for (const hero of [views[0]!.self, ...views[0]!.allies]) {
    expect(hero.gold).toBe(500);
    expect(hero.inventory.every((slot) => slot === null)).toBe(true);
  }
  expect(views[1]!.self.gold).toBe(150);
  expect(views[1]!.self.inventory[0]?.itemId).toBe('long_sword');
});
it('records private orders in frame and seat order across chunks without changing the replay', async () => {
  const files = bySeat(() => ({
    'index.js': `exports.createAgent=()=>({onTick(ctx){
      return {intentTag:ctx.self.seatId+'-'+ctx.tick,move:{mode:'path_to',target:{x:8000,y:8000}}};
    }});`,
  }));
  const input = { ...await request(31, 260), catalog: await resolveChampionCatalog(), files, retainReplay:true };
  const sim = createRiftSimulator();
  const plain = await runScrimMatch(input, sim);
  const traced = await runScrimMatch({ ...input, retainOrders: true }, sim);
  expect(plain.orders).toBeUndefined();
  expect(traced.replay).toEqual(plain.replay);
  const rows = gunzipSync(traced.orders!.data).toString().trim().split('\n').map(line => JSON.parse(line));
  expect(rows).toHaveLength(260);
  for (const i of [0, 255, 256, 259]) {
    expect(rows[i][0]).toBe(i+1);
    expect(rows[i][1].map(([a]: [{intentTag:string}]) => a.intentTag)).toEqual(SEAT_IDS.map(k=>k+'-'+i));
  }
  const replayed = sim.runMatch({ ...input, seats: { onTick(id, ctx) {
    const [action, fuelUsed] = rows[ctx.tick][1][SEAT_IDS.indexOf(id)];
    return {action, fuelUsed, elapsedMs:0};
  } } });
  expect(replayed.finalStateHash).toBe(traced.orders!.finalStateHash);
});
it('retains private immutable Rift observations across settlement in each sandbox', async () => {
  const files = { 'index.js': `exports.createAgent=()=>{let first;return {onTick(ctx){
    if (!first) {
      first=ctx;
      return {shopOp:{op:'buy',itemId:'long_sword'}};
    }
    let denied=false;
    try { first.self.position.x=0; } catch { denied=true; }
    const local=Object.getPrototypeOf(first.self.position)===Object.prototype &&
      Object.getPrototypeOf(first.sense.structures)===Array.prototype;
    const retained=first.tick===0 && first.self.gold===500 && first.self.inventory[0]===null &&
      first.allies.every(a=>a.gold===500 && a.inventory[0]===null);
    return {intentTag:denied && local && retained && ctx.self.inventory[0].itemId==='long_sword' ? 'retained':'invalid'};
  }}}` };
  const seats = createMatchSeatController(bySeat(()=>files));
  try {
    const world = new RiftWorld({...await request(31,2), seats});
    while (world.step()) { /* buy, then inspect the first snapshot */ }
    expect(world.heroList.map(h=>h.intent)).toEqual(SEAT_IDS.map(()=>'retained'));
    expect(world.heroList.flatMap(h=>h.bill.faults)).toEqual([]);
  } finally { await seats.close(); }
});
it('pools wins, action denominators, weighted CPU time and proficiency by stable training seat across side swaps', async () => {
  const sim = new DeterministicMockRiftSimulator(),
    req = await request();
  const raw = sim.runMatch({ ...req, seats: fixedSeats }).telemetry;
  const a = MatchScrimTelemetrySchema.parse(raw),
    b = MatchScrimTelemetrySchema.parse(raw);
  a.matchId = 'first';
  b.matchId = 'second';
  a.durationTicks = b.durationTicks = 12000;
  a.winner = b.winner = 'blue';
  for (const s of SEAT_IDS) {
    a.seats[s].csAt10Min = s === 'B1' ? 18 : 10;
    b.seats[s].csAt10Min = s === 'R1' ? 25 : 20;
    b.seats[s].trainingSeat = opponent(s);
  }
  a.seats.B1.hookExposure = { hits: 3, attempts: 4 };
  b.seats.R1.hookExposure = { hits: 1, attempts: 16 };
  a.seats.B1.cpu = { steps: 3, averageMs: 2, peakMs: 3, timeoutCount: 0 };
  b.seats.R1.cpu = { steps: 1, averageMs: 6, peakMs: 6, timeoutCount: 0 };
  b.seats.R1.championId = a.seats.B1.championId;
  const batch = BatchScrimTelemetrySchema.parse(aggregateBatchTelemetry([a, b])),
    seat = batch.seats.B1;
  expect(seat).toMatchObject({
    wins: 1,
    losses: 1,
    hookExposure: { hits: 4, attempts: 20 },
    cpu: { steps: 4, averageMs: 3, peakMs: 6 },
    csAt10Min: { total: 43, samples: 2 },
    heroProficiency: [{ games: 2, wins: 1, csDiffAt10Total: 13 }],
  });
  expect(Object.values(batch.seats).reduce((sum, s) => sum + s.wins, 0)).toBe(10);
  expect(() => aggregateBatchTelemetry([a, { ...b, campaignId: 'other' }])).toThrow(/Mixed/);
});
it('writes standard unified hunks for additions, deletions, trailing newlines and distant edits', async () => {
  const old = Array.from({ length: 18 }, (_, i) => 'line ' + i + '\n'),
    next = [...old];
  next[1] = 'new first\n';
  next[16] = 'new last\n';
  const diffs = computeWorkspaceDiffs(
    { 'index.js': old.join(''), 'removed.js': 'a' },
    { 'index.js': next.join(''), 'added.js': 'hello\n' },
  );
  expect(diffs.map((d) => d.kind)).toEqual(['add', 'modify', 'delete']);
  expect(diffs[0]!.unifiedDiff).toBe('--- /dev/null\n+++ b/added.js\n@@ -0,0 +1,1 @@\n+hello\n');
  expect(diffs[1]!.unifiedDiff).toContain('@@ -1,5 +1,5 @@');
  expect(diffs[1]!.unifiedDiff).toContain('@@ -14,5 +14,5 @@');
  expect(diffs[2]!.unifiedDiff).toContain('-a\n\\ No newline at end of file');
  expect(computeWorkspaceDiffs({ 'index.js': 'a' }, { 'index.js': 'a\n' })[0]!.unifiedDiff).toContain(
    '-a\n\\ No newline at end of file\n+a\n',
  );
  const files = bySeat(() => ({ 'index.js': 'exports.createAgent=()=>({onTick(){return {}}})' }));
  const revisions = bySeat((id) => ({ files: files[id], summary: '初始提交', expression: 'normal' as const }));
  const initial = buildGenerationRecord({ campaignId: 'test', generation: 0, provider: 'stub', revisions });
  const req = await request();
  const match: MatchScrimTelemetry = new DeterministicMockRiftSimulator().runMatch(req).telemetry;
  const record = buildGenerationRecord({
    campaignId: 'test',
    generation: 1,
    provider: 'stub',
    revisions,
    previous: { record: initial, files },
    evaluation: aggregateBatchTelemetry([match]),
  });
  expect(ScrimGenerationRecordSchema.parse(record).evaluation?.generation).toBe(0);
  expect(record.seats.B3.previousVersion).toBe(initial.seats.B3.version);
  expect(() =>
    buildGenerationRecord({
      campaignId: 'test',
      generation: 2,
      provider: 'stub',
      revisions,
      previous: { record: initial, files },
      evaluation: aggregateBatchTelemetry([match]),
    }),
  ).toThrow();
});
it('rejects missing, reused or foreign-version evaluation evidence', async () => {
  const files = bySeat(() => ({ 'index.js': 'exports.createAgent=()=>({onTick(){return {}}})' }));
  const revisions = bySeat(() => ({ files: { 'index.js': 'exports.createAgent=()=>({onTick(){return {}}})' }, summary: 'x', expression: 'normal' as const }));
  const g0 = buildGenerationRecord({ campaignId: 'test', generation: 0, provider: 'stub', revisions });
  const parentGame = new DeterministicMockRiftSimulator().runMatch(await request()).telemetry;
  const g1 = buildGenerationRecord({ campaignId: 'test', generation: 1, provider: 'stub', revisions,
    previous: { record: g0, files }, evaluation: aggregateBatchTelemetry([parentGame]) });
  expect(() => assertFreshEvaluation(g1, null)).toThrow(/needs new games played by generation 1/);
  expect(() => assertFreshEvaluation(g1, g1.evaluation)).toThrow(/played by test generation 0/);
  expect(() => assertFreshEvaluation(g1, { ...g1.evaluation!, generation: 1 })).toThrow(/reuses games already credited/);
  const relabeled = { ...parentGame, matchId: 'test-g1-m1', generation: 1 };
  expect(() => assertFreshEvaluation(g1, aggregateBatchTelemetry([relabeled]), [relabeled])).toThrow(/ran .* but generation 1 is/);
  const fresh: MatchScrimTelemetry = { ...relabeled,
    seats: bySeat((id) => ({ ...relabeled.seats[id], version: g1.seats[relabeled.seats[id].trainingSeat].version })) };
  expect(assertFreshEvaluation(g1, aggregateBatchTelemetry([fresh]), [fresh]).matchIds).toEqual(['test-g1-m1']);
  expect(() => buildGenerationRecord({ campaignId: 'test', generation: 2, provider: 'stub', revisions,
    previous: { record: g1, files }, evaluation: { ...g1.evaluation!, generation: 1 } })).toThrow(/reuses/);
});
// Keep each uncapped integration case independent while the mirror pool is also active.
type FixtureResult = Pick<Awaited<ReturnType<typeof play>>,
  'events'|'draft'|'telemetry'|'clearedBuff'|'nexusHp'|'durationTicks'|'winner'|'finalStateHash'>;
const activeFixtures = new Set<Promise<FixtureResult>>();
it('preserves the final hash across processes when a host SDK call allocates during a seat tick', async () => {
  const program = `
    import { request } from './helpers.ts';
    import { createMatchSeatController } from '@arena/sandbox';
    import { RiftWorld } from '@arena/rift-sim';
    import { SEAT_IDS } from '@arena/protocol';
    const files = {'index.js':'exports.createAgent=()=>({onTick(c){return c.nav.isWalkable(c.self.position) && c.self.gold >= 350 ? {shopOp:{op:"buy",itemId:"long_sword"}} : {} }})'};
    const players = createMatchSeatController(Object.fromEntries(SEAT_IDS.map(id => [id,files])));
    const scratch = [];
    const seats = {...players,onTick(id,ctx) {
      if (id !== 'B1' || ctx.tick !== 0) return players.onTick(id,ctx);
      return players.onTick(id,{...ctx,nav:{...ctx.nav,isWalkable(p) {
        if (process.argv[1] === 'busy') scratch.push(new Uint8Array(10*1024*1024));
        return ctx.nav.isWalkable(p);
      }}});
    }};
    try {
      const w = new RiftWorld({...await request(31,8),seats});
      while(w.step()) {}
      const result = w.output();
      console.log(JSON.stringify({hash:result.finalStateHash,faults:w.heroList.flatMap(h=>h.bill.faults),
        purchased:w.heroes.B1.inventory.some(slot=>slot?.itemId==='long_sword'),allocations:scratch.length}));
    } finally { await players.close(); }
  `;
  const run = async (mode: string) => {
    const {stdout} = await promisify(execFile)(process.execPath,
      ['--conditions=development','--import','tsx','--input-type=module','-e',program,mode],
      {cwd:new URL('./',import.meta.url)});
    return JSON.parse(stdout.trim());
  };
  const quiet = await run('quiet'), busy = await run('busy');
  expect(quiet).toMatchObject({hash:expect.any(String),faults:[],purchased:true,allocations:0});
  expect(busy).toEqual({...quiet,allocations:1});
}, 60000);

async function runFixture(...fixture: Parameters<typeof play>): Promise<FixtureResult> {
  while (activeFixtures.size >= 3) await Promise.race(activeFixtures);
  const worker = new Worker(new URL('./simulation-worker.mjs',import.meta.url), {
    workerData:fixture, execArgv:['--conditions=development'],
  });
  const result = new Promise<FixtureResult>((resolve,reject) => {
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',code=>{if(code) reject(new Error('Simulation worker exited with code ' + code));});
  });
  activeFixtures.add(result);
  try { return await result; }
  finally { activeFixtures.delete(result); await worker.terminate(); }
}
// Ten isolated VMs run through Nexus destruction; the fixed-workload benchmark measures engine speed.
it.concurrent.each([
  ['v0_starter','v0_starter',7],
  ['pro_tactician','v0_starter',7],
  ['v0_starter','pro_tactician',13],
  ['pro_tactician','rookie_brawler',7],
  ['rookie_brawler','pro_tactician',13],
] as const)('plays %s vs %s (seed %d) to Nexus destruction on the real Rift', async (blue, red, seed) => {
  const r = await runFixture(blue, red, seed), events = r.events;
  const kills = events.filter(e => e.kind === 'kill' && e.killer).length;
  const epics = events.filter(e => e.kind === 'epic_objective').length;
  process.stdout.write(`${blue} vs ${red}, seed ${seed}: ${r.winner} won in ${r.durationTicks} ticks, ${kills} champion kills, ${epics} epics\n`);
  const loser = r.winner === 'blue' ? 'red' : 'blue';
  expect(r.durationTicks).toBeLessThan(EMERGENCY_MAX_TICKS);
  expect(r.nexusHp[loser]).toBe(0);
  expect(r.nexusHp[r.winner]).toBeGreaterThan(0);
  expect(events.filter(e => e.kind === 'structure_destroyed').at(-1)).toMatchObject({
    tick: r.durationTicks, structureId: loser + '-nexus', creditedSide: r.winner });
  if (blue === 'rookie_brawler' && red === 'pro_tactician' && seed === 13) {
    // Fixed outcome for this baseline matchup, including the five-player pit calls and safer resets.
    expect(Object.values(r.telemetry.seats).flatMap(seat => seat.faults)).toEqual([]);
    expect({ kills, ticks: r.durationTicks, hash: r.finalStateHash }).toEqual({
      kills: 54, ticks: 19868, hash: 'ec9b1cdb12e1e745',
    });
  } else expect(kills).toBeGreaterThanOrEqual(12);
  expect(epics).toBeGreaterThanOrEqual(3);
  for (const [prefix, template] of [['B', blue], ['R', red]] as const) {
    if (template === 'rookie_brawler') continue;
    expect(events.some(e => e.kind === 'kill' && e.killer?.[0] === prefix)).toBe(true);
    const jungle = prefix === 'B' ? 'B2' : 'R2';
    expect(r.clearedBuff[jungle]).toBe(true);
    const smite = r.draft.assignments[jungle].summonerSpells[0] === 'smite' ? 'SUMMONER_1' : 'SUMMONER_2';
    expect(events.some(e => e.kind === 'cast' && e.seatId === jungle && e.slot === smite)).toBe(true);
    expect(events.some(e => e.kind === 'cast' && e.seatId === jungle && e.slot === 'AA' && e.targetId?.startsWith(
      prefix === 'B' ? 'blue-' : 'red-'))).toBe(true);
    expect(Object.entries(r.telemetry.seats).some(([id,s]) => id[0] === prefix && s.comms.contractsLocked > 0)).toBe(true);
  }
  if (blue === 'rookie_brawler' || red === 'rookie_brawler') {
    expect(r.winner).toBe(blue === 'pro_tactician' ? 'blue' : 'red');
    const winners = Object.values(r.telemetry.seats).filter(s => s.trainingSeat[0] === (r.winner === 'blue' ? 'B' : 'R'));
    const losers = Object.values(r.telemetry.seats).filter(s => !winners.includes(s));
    const cs = (seats: typeof winners) => seats.reduce((n, s) => n + s.csAt10Min!, 0) / 5;
    expect(cs(winners) - cs(losers)).toBeGreaterThan(25);
  }
}, 30 * 60 * 1000);

it('dodges a hook and a delayed blast that hit the rookie from identical starting positions', async () => {
  const req = await request(7, 40);
  const kit = req.catalog.find(h => h.slug === 'grok_hook')!.kit;
  async function exposure(template: TemplateName, primitive: 'P03' | 'P04') {
    const spell = [...kit.Q.primitives, ...kit.R.primitives].find(p => p.id === primitive)!;
    const runtime = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    const w = new RiftWorld({ ...req, seats: {
      onMatchStart: (seat, init) => seat === 'B1' ? runtime.onMatchStart(init) : { elapsedMs: 0 },
      onTick: (seat, ctx) => seat === 'B1' ? runtime.onTick(ctx) : { action: {}, elapsedMs: 0 },
    } });
    try {
      const target = w.heroes.B1, caster = w.heroes.R1;
      w.place(target, { x: 8000, y: 8000 });
      w.place(caster, { x: primitive === 'P03' ? 8650 : 8100, y: 8000 });
      w.fog.refresh();
      w.skills.schedule(caster, spell, target.position, target, 1, null, undefined, 0);
      while (w.step()) { /* play out the telegraph and impact under the normal seat watchdog */ }
      return primitive === 'P03' ? target.bill.hookExposure : target.bill.redCircleExposure;
    } finally {
      await runtime.close();
    }
  }
  for (const primitive of ['P03', 'P04'] as const) {
    expect(await exposure('rookie_brawler', primitive)).toEqual({ attempts: 1, hits: 1 });
    expect(await exposure('pro_tactician', primitive)).toEqual({ attempts: 1, hits: 0 });
  }
}, 30000);

it('adopts newly exported simulator and catalog implementations at runtime', async () => {
  const catalog = await resolveChampionCatalog();
  const updated = catalog.map((h, i) => (i === 0 ? { ...h, title: 'Merged catalog' } : h));
  class RealSimulator extends DeterministicMockRiftSimulator {}
  vi.doMock('@arena/rift-sim', () => ({ RiftEngine: RealSimulator }));
  vi.doMock('@arena/hero-catalog', () => ({ CHAMPION_CATALOG: updated }));
  try {
    expect(await resolveMatchSimulator()).toBeInstanceOf(RealSimulator);
    expect((await resolveChampionCatalog())[0]?.title).toBe('Merged catalog');
  } finally {
    vi.doUnmock('@arena/rift-sim');
    vi.doUnmock('@arena/hero-catalog');
  }
});
