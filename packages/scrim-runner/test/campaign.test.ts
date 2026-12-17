import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { MatchScrimTelemetrySchema, SEAT_IDS, sideOf } from '@arena/protocol';
import { WORKSPACE_TEMPLATES } from '@arena/sandbox';
import { createRiftSimulator } from '@arena/rift-sim';
import type { MatchSimulationRequest, ReplayEvent } from '@arena/protocol';
import { ScrimCampaignEngine, StubEvolutionProvider, runScrimMatch } from '../src/index.js';
import type { EvolutionInput, EvolutionProvider } from '../src/index.js';

it('routes pre-drafted scrims to their coach and preserves fixture order for the ten evolving seats', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-scrim-coach-'));
  const coach = new StubEvolutionProvider(), provider = new StubEvolutionProvider();
  const selections = vi.spyOn(coach, 'selectChampion'), books = vi.spyOn(coach, 'createPlaybook');
  const evolve = vi.spyOn(provider, 'evolveSeat');
  const liveDraft = vi.spyOn(provider, 'selectChampion'), liveBook = vi.spyOn(provider, 'createPlaybook');
  let releaseFirst!: () => void;
  const second = new Promise<void>(resolve => { releaseFirst = resolve; });
  try {
    const engine = new ScrimCampaignEngine({ dataDir, provider, scrimCoachProvider: coach, evolutionConcurrency: 10,
      independentScrimRunner: async request => {
        if (request.matchId.endsWith('m1')) await second;
        const result = await runScrimMatch(request, createRiftSimulator());
        if (request.matchId.endsWith('m2')) releaseFirst();
        return result;
      } });
    await engine.createCampaign({ id: 'rotation', gamesPerGeneration: 2, maxTicks: 1 });
    await engine.runCampaign('rotation', 1);
    expect(selections).toHaveBeenCalledTimes(40);
    expect(books).toHaveBeenCalledTimes(4);
    expect(liveDraft).not.toHaveBeenCalled(); expect(liveBook).not.toHaveBeenCalled();
    expect(evolve.mock.calls.map(([input]) => input.seatId)).toEqual(SEAT_IDS);
    const generation = await engine.generation('rotation', 0);
    expect(generation.representativeReplayId).toBe('rotation-g0-m1');
    const replays = join(dataDir, 'campaigns/rotation/generations/0/replays');
    expect(await readdir(replays)).toEqual(['rotation-g0-m1']);
    expect((await readdir(join(replays, 'rotation-g0-m1'))).sort()).toEqual(['frames.bin', 'manifest.json']);
    const input = evolve.mock.calls[0]![0];
    expect(input.topChampions?.[0]?.kit?.Q).toBeDefined();
    expect(input.unreachableFiles).toEqual([]);
    const snapshot = await engine.seatSnapshot('rotation', 1, 'B1');
    const specialist = input.topChampions![0]!.championId;
    expect(snapshot.specialistChampions).toContain(specialist);
    expect(snapshot.files['heroes/' + specialist + '.js']).toContain('estimateDamage');
    expect(snapshot.files['index.js']).toContain('specialists[ctx.self.championId]');
    expect(evolve.mock.calls[0]![0].matches!.map(m => [m.matchId, m.physicalSeat]))
      .toEqual([['rotation-g0-m1','B1'],['rotation-g0-m2','R1']]);
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

it.each([undefined, 0])('passes uncapped games (%s) and compact player-relative evidence to evolution', async maxTicks => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-evidence-'));
  const inputs: EvolutionInput[] = [];
  class Observer extends StubEvolutionProvider {
    override async evolveSeat(input: EvolutionInput) {
      inputs.push(input);
      return { files: input.files, summary: '已复盘。', expression: 'think' as const };
    }
  }
  const simulator = {
    runMatch(r: MatchSimulationRequest) {
      expect(r.maxTicks).toBeUndefined();
      expect(r.recordReplay).toBe(true);
      const result = createRiftSimulator().runMatch({ ...r, maxTicks: 1 });
      const replay = result.replay!, position = { x: 8000, y: 8000 }, at = { position, tick: 1 };
      const stats = replay.events.find(e => e.kind === 'hero_stats' && e.seatId === 'B1')!;
      if (stats.kind !== 'hero_stats') throw new Error('Missing hero statistics');
      const events: ReplayEvent[] = [...replay.events, { ...stats, ...at, cs: 92, level: 11,
        inventory: [{ itemId: 'void_staff', cooldownTicks: 0 }, null, null, null, null, null] },
        { ...at, kind: 'cast', seatId: 'B1', slot: 'AA', targetId: 'R1' },
        { ...at, kind: 'cast', seatId: 'B1', slot: 'W', targetId: 'B2' },
        { ...at, kind: 'kill', killer: 'B1', victim: 'R1', assists: ['B2'], streak: 1 },
        { ...at, kind: 'kill', killer: 'B3', victim: 'R2', assists: ['B1'], streak: 1 },
        { ...at, kind: 'epic_objective', monster: 'elemental_dragon', element: 'cloud', creditedSide: 'blue', slayer: 'B2', stolen: false },
        { ...at, kind: 'epic_objective', monster: 'baron', creditedSide: 'red', slayer: 'R2', stolen: true },
        { ...at, kind: 'structure_destroyed', creditedSide: 'red', structureId: 'blue-mid-outer' },
      ];
      const seats = { ...result.telemetry.seats, R1: { ...result.telemetry.seats.R1, deathTraces: [{
        deathTick: 1, killer: 'B1' as const, unusedSummoners: ['flash' as const], unusedActiveItems: [],
        lastCast: null, trajectory: [{ tick: 1, position, hp: 0 }],
      }] } };
      return { ...result, winner: 'blue' as const, telemetry: { ...result.telemetry, winner: 'blue' as const, seats },
        replay: { ...replay, events, economySamples: [{ tick: 0, goldDiff: 531, experienceDiff: 0 }] } };
    },
  };
  try {
    const engine = new ScrimCampaignEngine({ dataDir: dir, provider: new Observer(), simulator });
    expect((await engine.createCampaign({ id: 'macro', gamesPerGeneration: 2, maxTicks, recordRepresentativeReplay: false })).maxTicks).toBe(0);
    await engine.runCampaign('macro', 1);
    expect((await engine.generation('macro', 0)).representativeReplayId).toBeUndefined();
    const matches = inputs.find(i => i.seatId === 'B1')!.matches!;
    const blue = { dragons: 1, herald: 0, barons: 0, elders: 0, voidgrubs: 0 }, red = { dragons: 0, herald: 0, barons: 1, elders: 0, voidgrubs: 0 };
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ matchId: 'macro-g0-m1', physicalSeat: 'B1', championId: expect.any(String),
      won: true, durationMinutes: 1/1200, kills: 1, deaths: 0, assists: 1, teamKills: { allied: 2, enemy: 0 },
      castsTargetingEnemyHeroes: 1, finalLevel: 11, finalCs: 92,
      itemsBuilt: ['void_staff'], teamEpics: { allied: blue, enemy: red }, teamStructuresDestroyed: { allied: 0, enemy: 1 },
      finalGoldDiff: 531, csAt10Min: null, contractsLocked: 0 });
    expect(matches[1]).toMatchObject({ physicalSeat: 'R1', won: false, kills: 0, deaths: 1, assists: 0, finalGoldDiff: -531,
      teamKills: { allied: 0, enemy: 2 },
      teamEpics: { allied: red, enemy: blue }, teamStructuresDestroyed: { allied: 1, enemy: 0 },
      lastDeath: { deathTick: 1, killer: 'B1', unusedSummoners: ['flash'], unusedActiveItems: [], lastCast: null } });
    expect(matches[1]!.lastDeath).not.toHaveProperty('trajectory');
    expect(matches[0]).not.toHaveProperty('frames');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('accepts a losing legal submission, records syntax faults, and evaluates the submitted snapshot after side swaps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-regression-')),
    id = 'decline';
  const idle = { 'index.js': 'exports.createAgent=()=>({onTick(){return {}}})' };
  const stub = new StubEvolutionProvider();
  const provider: EvolutionProvider = {
    name: 'stub',
    selectChampion: (i) => stub.selectChampion(i),
    createPlaybook: (i) => stub.createPlaybook(i),
    async evolveSeat(input: EvolutionInput) {
      const files = sideOf(input.seatId) === 'blue' ? idle : WORKSPACE_TEMPLATES.pro_tactician;
      return {
        files: input.seatId === 'B5' ? { 'index.js': 'return (' } : files,
        expression: 'think',
        summary: '保留本轮提交。',
      };
    },
  };
  try {
    const engine = new ScrimCampaignEngine({ dataDir: dir, provider });
    await engine.createCampaign({
      id,
      gamesPerGeneration: 2,
      // Evaluate the regression after a Nexus falls, including the longer outer-turret phase.
      seed: 7,
      maxTicks: 0,
      templates: { blue: 'pro_tactician', red: 'rookie_brawler' },
    });
    await engine.runCampaign(id, 2);
    const first = await engine.generation(id, 1),
      second = await engine.generation(id, 2);
    expect(first.evaluation!.seats.B1.wins).toBeGreaterThan(second.evaluation!.seats.B1.wins);
    expect(second.evaluation?.seats.B1.wins).toBe(0);
    const matches = MatchScrimTelemetrySchema.array().parse(JSON.parse(
      await readFile(join(dir, 'campaigns', id, 'generations', '2', 'matches.json'), 'utf8'),
    ));
    expect(matches.map(m => m.seats.B1.trainingSeat)).toEqual(['R1', 'B1']);
    for (const match of matches) {
      const idleSeat = Object.values(match.seats).find(s => s.trainingSeat === 'B1')!;
      const broken = Object.values(match.seats).find(s => s.trainingSeat === 'B5')!;
      expect(idleSeat.version).toBe(first.seats.B1.version);
      expect(idleSeat.faults.filter(f => f.kind !== 'timeout')).toEqual([]);
      expect(broken.faults.some(f => f.kind === 'syntax')).toBe(true);
    }
    expect((await engine.seatSnapshot(id, 2, 'B1')).files).toEqual(idle);
    expect((await engine.seatSnapshot(id, 1, 'B5')).files['index.js']).toBe('return (');
    expect(
      JSON.parse(await readFile(join(dir, 'campaigns', id, 'generations', '1', 'smoke-faults.json'), 'utf8')).B5.kind,
    ).toBe('syntax');
    expect((await readdir(join(dir, 'campaigns', id, 'generations'))).sort()).toEqual(['0', '1', '2']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30 * 60 * 1000);
