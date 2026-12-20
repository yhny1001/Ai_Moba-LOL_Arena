import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  DraftStateSchema,
  LockedDraftSchema,
  MatchReplayPackageSchema,
  SEAT_IDS,
  getFearlessLockedPool,
  unpackMatchReplay,
} from '@arena/protocol';
import type { MatchSimulationRequest, Side } from '@arena/protocol';
import { newMatchSeed, gameSeedFor, opponent } from '../src/common.js';
import { Bo5SeriesRunner, DeterministicMockRiftSimulator, StubEvolutionProvider } from '../src/index.js';
import type { DraftInput, PlaybookInput } from '../src/index.js';
import { fixedSeats } from './helpers.js';

it('runs all five Fearless games, feeds real previous reports to both coaches before tick zero and stores seekable replays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-bo5-')),
    log: string[] = [];
  class Coach extends StubEvolutionProvider {
    constructor(private squad: Side) { super(); }
    override async selectChampion(input: DraftInput) {
      const swapped = input.gameNumber % 2 === 0;
      expect(input.side).toBe(swapped ? (this.squad === 'red' ? 'blue' : 'red') : this.squad);
      expect(input.trainingSeats?.B1).toBe(swapped ? 'R1' : 'B1');
      expect(input.reports).toHaveLength(input.gameNumber - 1);
      expect(input.reports.at(-1)?.matchId ?? null).toBe(
        input.gameNumber > 1 ? 'final-game-' + (input.gameNumber - 1) : null,
      );
      expect(DraftStateSchema.safeParse(input.state).success).toBe(true);
      log.push('draft' + input.gameNumber);
      return super.selectChampion(input);
    }
    override async createPlaybook(input: PlaybookInput) {
      log.push('book' + input.gameNumber);
      return super.createPlaybook(input);
    }
  }
  const sim = new DeterministicMockRiftSimulator();
  const simulator = {
    runMatch(r: MatchSimulationRequest) {
      expect(r.seed).toBe(gameSeedFor(27,r.gameNumber!-1,true));
      log.push('start' + r.gameNumber);
      expect(r.maxTicks).toBeUndefined();
      const result = sim.runMatch({ ...r, maxTicks: 205 }), winner = 'blue' as const;
      return {
        ...result,
        winner,
        telemetry: { ...result.telemetry, winner },
        replay: { ...result.replay!, header: { ...result.replay!.header, winner } },
      };
    },
  };
  try {
    const runner = new Bo5SeriesRunner({ dataDir: dir, simulator, coaches: { blue: new Coach('blue'), red: new Coach('red') } });
    const reader = new Bo5SeriesRunner({dataDir:dir,simulator});
    expect(reader.replayPath('final-game-2-r2')).toBe(join(dir, 'series', 'final', 'replays', 'final-game-2-r2'));
    expect(() => reader.replayPath('final-game-2-r2/other')).toThrow(RangeError);
    const published: string[] = [];
    const record = await runner.runSeries({ id: 'final', seed: 27, interGameHotfix: false,
      participants: { R1: { family: 'dpsk', modelId: 'deepseek' }, B1: { family: 'gemini', modelId: 'gemini' } } },
      undefined, event => {
        if (event.type !== 'series_game_completed') return;
        const path = reader.replayPath(event.matchId);
        const replay = unpackMatchReplay(JSON.parse(readFileSync(join(path,'manifest.json'),'utf8')),readFileSync(join(path,'frames.bin')));
        expect(replay.header.matchId).toBe(event.matchId);
        published.push(event.matchId);
      });
    expect(published).toEqual(record.games.map(g => g.matchId));
    expect(record.score).toEqual({ blue: 3, red: 2 });
    expect(record.winner).toBe('blue');
    expect(record.games).toHaveLength(5);
    for (const g of record.games) {
      const draft = LockedDraftSchema.parse(g.draft),
        pool = getFearlessLockedPool(draft.history);
      expect(pool.size).toBe(10 * (g.gameNumber - 1));
      for (const s of Object.values(draft.assignments)) expect(pool.has(s.championId)).toBe(false);
      expect(log.indexOf('start' + g.gameNumber)).toBe(log.lastIndexOf('book' + g.gameNumber) + 1);
      expect(log.filter((s) => s === 'draft' + g.gameNumber)).toHaveLength(20);
      const root = runner.replayPath(g.matchId);
      const replay = unpackMatchReplay(
        JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')),
        new Uint8Array(await readFile(join(root, 'frames.bin'))),
      );
      expect(MatchReplayPackageSchema.safeParse(replay).success).toBe(true);
      expect(replay.header.draft).toEqual(g.draft);
      expect(replay.header.winner).toBe(g.winner);
      expect(g.telemetry.winner).toBe(g.winner);
      const swapped = g.gameNumber % 2 === 0;
      expect(g.sides).toEqual(swapped ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' });
      expect(g.winningSquad).toBe(g.sides[g.winner]);
      for (const id of SEAT_IDS) {
        expect(g.telemetry.seats[id].trainingSeat).toBe(swapped ? opponent(id) : id);
        const pro = g.telemetry.seats[id].trainingSeat[0] === 'B';
        expect(g.telemetry.seats[id].version).toBe(pro ? 'pro_tactician' : 'rookie_brawler');
        expect(replay.header.roster[id].workspaceVersion).toBe(g.telemetry.seats[id].version);
      }
      expect(replay.header.roster.B1).toMatchObject(swapped ? { family: 'dpsk', modelId: 'deepseek' } :
        { family: 'gemini', modelId: 'gemini' });
    }
    expect(await runner.listSeries()).toEqual([record]);
    expect(await runner.getSeries('final')).toEqual(record);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

it('keeps a published game readable if the remaining series is cancelled', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-series-cancel-'));
  const simulator = new DeterministicMockRiftSimulator();
  const runner = new Bo5SeriesRunner({ dataDir, simulator,
    playFixture: async fixture => simulator.runMatch({ ...fixture, seats: fixedSeats }) });
  const controller = new AbortController();
  const published: string[] = [];
  try {
    await expect(runner.runSeries({ id: 'cancel', seed: 3, maxTicks: 2 }, controller.signal, event => {
      if (event.type === 'series_game_completed') {
        published.push(event.matchId);
        controller.abort();
      }
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(published).toEqual(['cancel-game-1']);
    const reader = new Bo5SeriesRunner({ dataDir });
    const dir = reader.replayPath(published[0]!);
    const game = unpackMatchReplay(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')), await readFile(join(dir, 'frames.bin')));
    expect(game.header.matchId).toBe(published[0]);
    expect(await reader.listSeries()).toEqual([]);
  } finally { await rm(dataDir, { recursive: true, force: true }); }
}, 30000);

it('can reuse the ID after the process exits during its first fixture', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-series-interrupted-'));
  const options = { id: 'interrupted', seed: 8, maxTicks: 2 };
  try {
    const program = `import { Bo5SeriesRunner } from ${JSON.stringify(new URL('../src/series.ts', import.meta.url).href)};
      const runner = new Bo5SeriesRunner({ dataDir: ${JSON.stringify(dataDir)}, playFixture: () => process.exit(23) });
      await runner.runSeries(${JSON.stringify(options)});`;
    const child = spawnSync(process.execPath, ['--conditions=development', '--import', 'tsx', '--input-type=module', '-e', program],
      { encoding: 'utf8' });
    expect(child.status, child.stderr).toBe(23);
    await expect(stat(join(dataDir, 'series', options.id))).rejects.toMatchObject({ code: 'ENOENT' });
    const simulator = new DeterministicMockRiftSimulator();
    const runner = new Bo5SeriesRunner({ dataDir, simulator,
      playFixture: async fixture => simulator.runMatch({ ...fixture, seats: fixedSeats }) });
    const result = await runner.runSeries(options);
    expect(await runner.getSeries(options.id)).toEqual(result);
    await expect(runner.runSeries(options)).rejects.toMatchObject({ code: 'EEXIST' });
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

it('mixes explicit seeds reproducibly and allocates fresh defaults outside the sim', () => {
  const parent = newMatchSeed();
  expect(newMatchSeed()).not.toBe(parent);
  const children = Array.from({length:32},(_,i)=>gameSeedFor(parent,i,true));
  expect(new Set(children).size).toBe(32);
  expect(children).toEqual(children.map((_,i)=>gameSeedFor(parent,i,true)));
  expect(gameSeedFor(97,3,false)).toBe(100);
});

it.each(['loser', 'both'] as const)('executes %s hotfixes under stable seat identity and retains a failed seat', async mode => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-hotfix-'));
  const mock = new DeterministicMockRiftSimulator();
  const calls: import('../src/index.js').EvolutionInput[] = [];
  let peak = 0, active = 0;
  class Player extends StubEvolutionProvider {
    override async evolveSeat(input: import('../src/index.js').EvolutionInput) {
      calls.push(input);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return { summary: '更新反制动作。', expression: 'think' as const, files: { ...input.files, 'index.js':
        input.seatId === 'R5' ? 'throw new Error("bad patch")' :
          'exports.createAgent=()=>({onTick(){return {intentTag:"' + input.seatId + '-fix-' + input.generation + '"}}})' } };
    }
  }
  try {
    const runner = new Bo5SeriesRunner({ dataDir, evolutionConcurrency: 2, provider: new Player(),
      simulator: { runMatch(request) {
        const r = mock.runMatch(request), winner = 'blue' as const;
        return { ...r, winner, telemetry: { ...r.telemetry, winner },
          replay: { ...r.replay!, header: { ...r.replay!.header, winner } } };
      } } });
    const record = await runner.runSeries({ id: 'hotfix', seed: 4, maxTicks: 2, interGameHotfix: mode });
    expect(peak).toBe(2);
    expect(calls).toHaveLength((record.games.length - 1) * (mode === 'both' ? 10 : 5));
    expect(record.games[0]!.hotfixes).toBeUndefined();
    expect(await runner.getSeries('hotfix')).toEqual(record);
    for (const [i, g] of record.games.entries()) {
      if (!i) continue;
      const previous = record.games[i-1]!, fixes = g.hotfixes!;
      const inputs = calls.filter(c => c.generation === i);
      expect(Object.keys(fixes).sort()).toEqual(inputs.map(c => c.seatId).sort());
      const { events } = JSON.parse(await readFile(join(runner.replayPath(g.matchId), 'manifest.json'), 'utf8')) as
        import('@arena/protocol').ReplayManifest;
      for (const input of inputs) {
        const fix = fixes[input.seatId]!;
        const physical = input.matches![0]!.physicalSeat;
        expect(previous.telemetry.seats[physical].trainingSeat).toBe(input.seatId);
        expect(input.lastMatch).toEqual(previous.telemetry);
        expect(input.matches![0]!.opponentChampionId).toBe(previous.draft.assignments[opponent(physical)].championId);
        if (mode === 'loser') expect(input.matches![0]!.won).toBe(false);
        const next = opponent(physical);
        expect(g.telemetry.seats[next].version).toBe(fix.version);
        if (input.seatId === 'R5') {
          expect(fix.changedFiles).toEqual([]);
          expect(fix.version).toBe('rookie_brawler');
          expect(fix.expression).toBe('cry');
        } else {
          expect(fix.changedFiles.find(f => f.path === 'index.js')?.unifiedDiff).toContain('+exports.createAgent');
          expect(events).toContainEqual(expect.objectContaining({ kind: 'intent', seatId: next,
            intentTag: input.seatId + '-fix-' + i }));
        }
      }
    }
  } finally { await rm(dataDir, { recursive: true, force: true }); }
}, 30000);

it('discovers nested campaign BO5 series and resolves their replay paths without copying frames', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-nested-series-'));
  try {
    const simulator = new DeterministicMockRiftSimulator();
    const runner = new Bo5SeriesRunner({ dataDir, simulator,
      playFixture: async fixture => simulator.runMatch({ ...fixture, seats: fixedSeats }) });
    const built = await runner.runSeries({ id: 'camp-a-bo5-01', seed: 12, maxTicks: 2 });
    const nestedDir = join(dataDir, 'campaigns', 'camp-a', 'series', 'bo5-01');
    await rm(nestedDir, { recursive: true, force: true });
    const { mkdir, rename } = await import('node:fs/promises');
    await mkdir(join(dataDir, 'campaigns', 'camp-a', 'series'), { recursive: true });
    await rename(join(dataDir, 'series', 'camp-a-bo5-01'), nestedDir);

    expect(await runner.listSeriesIds()).toEqual(['camp-a-bo5-01']);
    expect((await runner.listSeries()).map(s => s.id)).toEqual(['camp-a-bo5-01']);
    expect(await runner.getSeries('camp-a-bo5-01')).toEqual(built);
    const g1Path = runner.replayPath('camp-a-bo5-01-game-1');
    expect(g1Path).toBe(join(nestedDir, 'replays', 'camp-a-bo5-01-game-1'));
    expect((await stat(join(g1Path, 'manifest.json'))).isFile()).toBe(true);
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

it('defaults interGameHotfix to both when omitted so winning and losing squads evolve together', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-hotfix-default-both-'));
  const mock = new DeterministicMockRiftSimulator();
  const seenSeats: string[] = [];
  class Player extends StubEvolutionProvider {
    override async evolveSeat(input: import('../src/index.js').EvolutionInput) {
      seenSeats.push(`${input.generation}:${input.seatId}`);
      expect(input.evolutionMode).toBe('quick');
      return {
        summary: '小规模热修测试',
        expression: 'think' as const,
        files: {
          ...input.files,
          'index.js': 'exports.createAgent=()=>({onTick(){return {intentTag:"' + input.seatId + '-both"}}})',
        },
      };
    }
  }
  try {
    const runner = new Bo5SeriesRunner({
      dataDir,
      provider: new Player(),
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
    const record = await runner.runSeries({ id: 'default-both', seed: 5, maxTicks: 2 });
    expect(record.games).toHaveLength(5);
    expect(Object.keys(record.games[1]!.hotfixes!).sort()).toEqual([...SEAT_IDS].sort());
    expect(seenSeats).toHaveLength(40);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}, 30000);
