import { beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MatchReplayPackageSchema, MatchScrimTelemetrySchema, PlayerObservationSchema, SEAT_IDS, packMatchReplay, readReplaySnapshot, unpackMatchReplay } from '@arena/protocol';
import { EMERGENCY_MAX_TICKS, RiftWorld, SplitMix64, createBenchmarkSeatController } from '../src/index.js';
import { benchmarkRequest } from './fixtures.js';

interface Measurement { tick: number; winner: string | null; hash: string; elapsed: number; nexus: boolean; decisions: number; kills: number; cs: number;
  epic: boolean; objectives: string[]; castSlots: string[]; smites: number; structure: boolean; contract: boolean; errors: number; shopping: boolean; retainedWorld: boolean; heapMiB: number }
const strictTiming = process.env.ARENA_STRICT_BENCH === '1';
let warmup: Measurement, regulation: Measurement, samples: Measurement[];
beforeAll(() => {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const requireModule = createRequire(import.meta.url);
  execFileSync(process.execPath, [requireModule.resolve('typescript/bin/tsc'), '-b'], { cwd });
  // Run the workload against production ESM. Discard the first match to warm V8 and the navigation grid.
  const program = `
    import { RiftWorld, createBenchmarkSeatController } from '@arena/rift-sim';
    import { readFileSync } from 'node:fs';
    import { ITEM_CATALOG } from '@arena/protocol';
    const input = JSON.parse(readFileSync(process.argv[1], 'utf8'));
    let lastWorld;
    function play(extended) {
      const req = { ...input, seats: createBenchmarkSeatController(), maxTicks: extended ? 36000 : undefined };
      const start = performance.now(), w = new RiftWorld(req);
      // Reserve the last objective in the stress fixture; every other rule and every seat still runs.
      if (extended) for (const s of w.structures) if (s.kind === 'nexus') s.hp = s.maxHp = 1000000;
      while (w.step()) {}
      const output = w.output(), elapsed = performance.now() - start;
      lastWorld = new WeakRef(w);
      const has = kind => w.events.some(e => e.kind === kind);
      return { elapsed, tick: output.durationTicks, winner: output.winner, hash: output.finalStateHash, nexus: w.structures.some(s => s.kind === 'nexus' && !s.hp),
        decisions: w.heroList.reduce((n,h) => n + h.bill.cpu.steps,0), kills: w.events.filter(e => e.kind === 'kill').length,
        cs: w.heroList.reduce((n,h) => n + h.cs,0), errors: w.heroList.reduce((n,h) => n + h.bill.faults.length,0),
        epic: has('epic_objective'), objectives: w.events.filter(e => e.kind === 'epic_objective').map(e => e.monster),
        castSlots: [...new Set(w.events.filter(e => e.kind === 'cast').map(e => e.slot))],
        smites: w.events.filter(e => e.kind === 'cast' && e.slot.startsWith('SUMMONER_') && w.heroes[e.seatId].summoners[e.slot.endsWith('1') ? 0 : 1].spell === 'smite').length,
        structure: has('structure_destroyed'), contract: has('contract_locked'),
        shopping: w.heroList.some(h => h.inventory.some(i => i && ITEM_CATALOG[i.itemId].tier === 'finished')) };
    }
    async function sample(extended) {
      const metrics = play(extended);
      // Dereferencing keeps the target alive for the current job. Check it only after both GC turns.
      for (let turn = 0; turn < 2; turn++) {
        await new Promise(resolve => setImmediate(resolve));
        await globalThis.gc({ type: 'major', execution: 'async' });
      }
      return { ...metrics, heapMiB: process.memoryUsage().heapUsed / 2**20, retainedWorld: lastWorld.deref() !== undefined };
    }
    const warmup = await sample(true), regulation = await sample(false), samples = [];
    for (let i = 0; i < ${strictTiming ? 3 : 1}; i++) samples.push(await sample(true));
    console.log(JSON.stringify([warmup, regulation, samples]));
  `;
  const dir = mkdtempSync(join(tmpdir(), 'arena-bench-'));
  try {
    const fixture = join(dir, 'request.json');
    writeFileSync(fixture, JSON.stringify(benchmarkRequest()));
    const output = execFileSync(process.execPath, ['--expose-gc','--input-type=module','-e',program,fixture],
      { cwd, encoding:'utf8', timeout:60000 });
    [warmup, regulation, samples] = JSON.parse(output) as [Measurement, Measurement, Measurement[]];
  } finally {
    rmSync(dir, { recursive:true, force:true });
  }
}, 60000);

it('finishes a regulation match by taking the nexus, farming, fighting for epics, shopping and contracting', () => {
  expect(regulation).toMatchObject({ nexus:true, epic:true, contract:true, shopping:true, errors:0 });
  expect(regulation.tick).toBeLessThan(EMERGENCY_MAX_TICKS);
  expect(regulation.objectives).toEqual(expect.arrayContaining(['elemental_dragon','herald','baron']));
  expect(regulation.castSlots).toEqual(expect.arrayContaining(['Q','W','E','R','WARD','ITEM_ACTIVE']));
  expect(regulation.smites).toBeGreaterThan(0);
  process.stdout.write('Regulation nexus finish: ' + regulation.winner + ', tick ' + regulation.tick + ', ' + regulation.elapsed.toFixed(2) + ' ms\n');
});

it('executes 360,000 seat decisions in a contested 36,000-tick headless match', () => {
  for (const [i, run] of samples.entries()) {
    expect(run).toMatchObject({ tick: 36000, decisions: 360000, structure: true, epic: true, errors: 0, retainedWorld: false });
    expect(run.kills).toBeGreaterThan(5);
    expect(run.cs).toBeGreaterThan(50);
    expect(run.hash).toBe(warmup.hash);
    const seconds = run.elapsed / 1000;
    process.stdout.write([
      '36,000 ticks / 5v5, run ' + (i + 1),
      run.elapsed.toFixed(2) + ' ms (warm-up ' + warmup.elapsed.toFixed(2) + ' ms)',
      Math.round(run.tick / seconds) + ' ticks/s',
      Math.round(run.decisions / seconds) + ' decisions/s',
      Math.round(run.tick / 20 / seconds) + 'x real time',
      run.kills + ' kills', run.cs + ' CS', run.heapMiB.toFixed(2) + ' MiB heap after GC', 'hash ' + run.hash,
    ].join(' | ') + '\n');
    if (strictTiming) expect(run.elapsed).toBeLessThan(800);
  }
});

it('records a whole regulation match, round-trips its binary payload and validates sampled observations', () => {
  const w = new RiftWorld(benchmarkRequest({ recordReplay: true, seats: createBenchmarkSeatController() }));
  const sample = new Set([0, 599, 600, 1987, 6583, 12000, 16799, 19147, 24001, 28313, 32019]);
  const sampling = new SplitMix64(987);
  for (let i=0;i<32;i++) sample.add(sampling.int('tiebreak',regulation.tick));
  do {
    if (sample.has(w.tick)) for (const seat of SEAT_IDS) PlayerObservationSchema.parse(w.observation(seat));
  } while (w.step());
  const output = w.output(), telemetry = MatchScrimTelemetrySchema.parse(output.telemetry);
  expect(w.events.some(e => e.kind === 'structure_destroyed' && e.structureId.endsWith('nexus'))).toBe(true);
  expect(w.tick).toBeLessThan(EMERGENCY_MAX_TICKS);
  expect(output).toMatchObject({ finalStateHash: regulation.hash, winner: regulation.winner, durationTicks: regulation.tick });
  expect(telemetry.seats.B1.csAt10Min).not.toBeNull();
  expect(telemetry.durationTicks).toBe(w.tick);
  const replay = MatchReplayPackageSchema.parse(output.replay);
  expect(replay.entities.slice(0,10).map(e => e.id)).toEqual(SEAT_IDS);
  const packed = packMatchReplay(replay), unpacked = unpackMatchReplay(packed.manifest, packed.frameData);
  expect(unpacked.header).toEqual(replay.header);
  expect(unpacked.events).toEqual(replay.events);
  expect(unpacked.economySamples.map(e => e.tick)).toEqual(Array.from({length: Math.floor(w.tick / 200) + 1}, (_,i) => i * 200));
  const end = readReplaySnapshot(unpacked.frames.chunks,w.tick);
  for (const h of w.heroList) expect(end.get(h.index)).toMatchObject({ x:h.position.x,y:h.position.y,hp:h.hp });
  const losingNexus = w.units.get(output.winner === 'blue' ? 'red-nexus' : 'blue-nexus')!;
  expect(end.get(losingNexus.index)).toMatchObject({ hp: 0 });
  const death = unpacked.events.find(e => e.kind === 'kill')!;
  const snapshot = readReplaySnapshot(unpacked.frames.chunks,death.tick);
  expect(snapshot.get(SEAT_IDS.indexOf(death.victim))).toMatchObject({ hp:0,pose:'dead' });
  expect(unpacked.highlights.some(m => m.kind === 'first_blood' && m.tick === death.tick)).toBe(true);
}, 90000);

