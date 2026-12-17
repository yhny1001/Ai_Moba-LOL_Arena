import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { LOL_CATALOG } from '@arena/hero-catalog';
import { MatchScrimTelemetrySchema, SKILL_SLOTS } from '@arena/protocol';
import { createLolBaselineWorkspace, WORKSPACE_TEMPLATES } from '@arena/sandbox';
import { aggregateBatchTelemetry, applyEvolutionReply, buildEvolutionPrompt, buildS16ItemReference, CHAMPION_SDK_MECHANICS, championSdkMechanicsBlock, ExternalApiEvolutionProvider, DeterministicMockRiftSimulator, matchDiagnostics } from '../src/index.js';
import { request } from './helpers.js';

it('keeps 166-champion hotfix source editable, long death trajectories lossless, and repeated R waves in order', async () => {
  const match = MatchScrimTelemetrySchema.parse(new DeterministicMockRiftSimulator().runMatch(await request()).telemetry);
  match.durationTicks = Math.max(match.durationTicks, 280);
  const hero = LOL_CATALOG.find(h => h.slug === 'miss_fortune')!;
  const own = match.seats.B1;
  own.championId = hero.slug;
  const trajectory = Array.from({length:81}, (_,i) => ({tick:200+i,position:{x:1200+i,y:4300-Math.floor(i/2)},hp:80-i}));
  own.deathTraces = [{ deathTick:280, killer:'R1', trajectory, unusedSummoners:[], unusedActiveItems:[], lastCast:'R' }];
  const diag = matchDiagnostics(match);
  const telemetry = aggregateBatchTelemetry([match]).seats.B1;
  const files: Record<string,string> = { ...createLolBaselineWorkspace(LOL_CATALOG).files, 'heroes/lux.js':'module.exports = () => 42;' };
  const input = { seatId:'B1' as const, generation:1, files, catalog:LOL_CATALOG, telemetry, faults:[],
    matches:[diag.B1], lastMatch:match, lastMatchDiagnostics:diag, topChampions:telemetry.heroProficiency.map(h=>({...h,kit:hero.kit})) };
  const prompt = buildEvolutionPrompt(input);
  expect(prompt).toContain(buildS16ItemReference());
  expect(prompt).not.toContain('expand each $identifier');
  expect(prompt).toContain('600t before 14:00, 500t from 14:00, 400t from 30:00');
  expect(prompt).toContain('50g +1g per 90s');
  expect(prompt).toContain('support/jungle Lv4+');
  const legacy = buildEvolutionPrompt({ ...input, catalog: undefined, files: WORKSPACE_TEMPLATES.v0_starter });
  expect(legacy).toContain('Lane waves spawn every 600 ticks (30s)');
  expect(JSON.parse(legacy.split('\n').at(-1)!).lastMatch.deathTraces[0].trajectory).toEqual(trajectory);

  const cold = {seatId:input.seatId,generation:1,files,telemetry,faults:[]};
  const coldPayload = JSON.parse(buildEvolutionPrompt(cold).split('\n').at(-1)!);
  const [mapPath, rolesPath] = ['grapple-clearance.js','roles.js'] as const;
  expect(coldPayload.files[mapPath]).toBeUndefined();
  expect(coldPayload.generatedTables[mapPath]).toContain('!terrain.solid');
  const groups = coldPayload.generatedTables[rolesPath].groups as Record<string,string>;
  const entries: [string,string][] = [];
  for (const [role,list] of Object.entries(groups)) {
    let index = -1;
    for (const token of list.split(' ')) {
      const separator = token.indexOf('=');
      index = separator < 0 ? index + 1 : Number(token.slice(0,separator));
      entries[index] = [token.slice(separator+1),role];
    }
  }
  expect(JSON.stringify(Object.fromEntries(entries))).toBe(runInNewContext('const module={exports:{}};'+files[rolesPath]+';JSON.stringify(module.exports)'));
  const coldSaved = applyEvolutionReply(cold,JSON.stringify({files:coldPayload.files,summary:'保存',expression:'think'})).files;
  expect(coldSaved[mapPath]).toBe(files[mapPath]);
  expect(coldSaved[rolesPath]).toBe(files[rolesPath]);
  const akshan = buildEvolutionPrompt({...cold,matches:[{...diag.B1,championId:'akshan'}]});
  const map = JSON.parse(akshan.split('\n').at(-1)!).generatedTables[mapPath];
  const rows = Array.from({length:map.size}, (_,y) => map.firstRows[y] ??
    map.firstRows[map.size-1-y].map((x:number)=>map.size-1-x).reverse());
  expect(JSON.stringify(rows)).toBe(runInNewContext('const module={exports:{}};'+files[mapPath]+';JSON.stringify(module.exports)'));
  const customFiles = {...files,[mapPath]:'module.exports = [[0]];',[rolesPath]:'module.exports = {"lux":"custom"};'};
  const coldCustom = JSON.parse(buildEvolutionPrompt({...cold,files:customFiles}).split('\n').at(-1)!);
  for (const path of [mapPath,rolesPath]) expect(coldCustom.files[path]).toBe(customFiles[path]);
  const customMap = 'module.exports = [[42]];';
  const custom = buildEvolutionPrompt({...input, files:{...files,'grapple-clearance.js':customMap}});
  expect(JSON.parse(custom.split('\n').at(-1)!).files['grapple-clearance.js']).toBe(customMap);
  const payload = JSON.parse(prompt.split('\n').at(-1)!);
  for (const [seat,values] of Object.entries(payload.lastMatch.seats)) {
    const row = Object.fromEntries((values as unknown[]).map((value,i)=>[payload.lastMatch.seatColumns[i],value]));
    const diagnostic = diag[seat as keyof typeof diag];
    expect(row).toMatchObject({championId:match.seats[diagnostic.physicalSeat].championId,
      kills:diagnostic.kills,deaths:diagnostic.deaths,assists:diagnostic.assists,cs:diagnostic.finalCs});
  }
  expect(payload.files['heroes/lux.js']).toBe(files['heroes/lux.js']);
  expect(payload.omittedHeroFiles['heroes/orianna.js']).toBeGreaterThan(0);
  const saved = applyEvolutionReply(input,JSON.stringify({files:payload.files,summary:'保存',expression:'think'})).files;
  for (const path of ['index.js','teamfight.js','base.js','shop.js','recall.js','lane-safety.js','tower-safety.js','survival.js','vision.js','macro.js','jungle.js']) {
    const source = files[path]!;
    const block = `Workspace source: ${path} (${Buffer.byteLength(source)} UTF-8 bytes)\n${source}\n`;
    expect(prompt).toContain(block);
    if (path === 'macro.js') for (const name of ['waveState','nextWaveEta','reinforcementEta','BOUNCE_IN','FAST_CRASH','SLOW_PUSH','EVEN'])
      expect(source).toContain(name);
    expect(payload.files[path]).toBeUndefined();
    expect(saved[path]).toBe(source);
    const modified = source+'\n// custom edit preserved in JSON payload';
    const customPrompt = buildEvolutionPrompt({...input,files:{...files,[path]:modified}});
    expect(JSON.parse(customPrompt.split('\n').at(-1)!).files[path]).toBe(modified);
  }
  expect(saved['heroes/orianna.js']).toBe(files['heroes/orianna.js']);
  expect(saved['grapple-clearance.js']).toBe(files['grapple-clearance.js']);
  const series = payload.lastMatch.deathTraces[0].trajectory;
  expect(series.deltaSeries.y.base36Indices).toHaveLength(trajectory.length-1);
  const updates = (key:string): number[] => {
    const column = series.deltaSeries[key];
    if (!Array.isArray(column)) return Array.from(column.base36Indices as string, i => column.values[parseInt(i,36)] as number);
    return column.flatMap((run:number|[number,number]) =>
      Array.isArray(run) ? Array<number>(run[1]).fill(run[0]) : [run]);
  };
  const xs = updates('x'), ys = updates('y'), hs = updates('hp');
  let { tick, x, y, hp } = series.first;
  const restored = [{tick,position:{x,y},hp}];
  xs.forEach((dx,i) => {
    tick += series.ticksPerRow; x += dx; y += ys[i]!; hp += hs[i]!;
    restored.push({tick,position:{x,y},hp});
  });
  expect(restored).toEqual(trajectory);
  const kit = payload.topChampions[0].kit;
  for (const slot of SKILL_SLOTS) {
    const p = kit[slot].primitives;
    const restored = Array.isArray(p) ? p : p.castDelayTicksByOccurrence.map((castDelayTicks:number) =>
      ({...p.repeatedPrimitive,castDelayTicks}));
    expect(restored).toEqual(hero.kit[slot].primitives);
  }
});

it('waits for refundable reservations and rejects impossible requests while another seat is in flight', async ({ onTestFinished }) => {
  const match = new DeterministicMockRiftSimulator().runMatch(await request()).telemetry;
  const input = { seatId:'B1' as const, generation:1, files:WORKSPACE_TEMPLATES.v0_starter,
    telemetry:aggregateBatchTelemetry([match]).seats.B1, faults:[] };
  const key = 'ARENA_RESERVATION_FIXTURE_KEY';
  vi.stubEnv(key,'fixture');
  onTestFinished(() => { vi.unstubAllEnvs(); });
  let releaseFirst!: () => void;
  const held = new Promise<void>(resolve => { releaseFirst = resolve; });
  let calls = 0;
  const provider = new ExternalApiEvolutionProvider({
    allowLiveApi:true, concurrency:3, retries:0, maxRequests:2, maxOutputTokens:32,
    maxTokens:Buffer.byteLength(buildEvolutionPrompt(input))+32+32+1,
    defaultBinding:{model:'fixture',baseUrl:'https://provider.invalid/v1',apiKeyEnv:key},
    fetch: async () => {
      if (++calls === 1) await held;
      return Response.json({choices:[{message:{content:JSON.stringify({edits:[],summary:'测试',expression:'think'})}}],usage:{total_tokens:1}});
    },
  });
  const first = provider.evolveSeat(input);
  const waiting = provider.evolveSeat(input);
  try {
    await expect(provider.evolveSeat({...input, coachDebrief:'x'.repeat(2000)})).rejects.toThrow(/budget/);
    expect(calls).toBe(1);
  } finally { releaseFirst(); }
  await Promise.all([first,waiting]);
  expect(provider.usage).toEqual({requests:2,tokens:2});
  await expect(provider.evolveSeat(input)).rejects.toThrow(/budget/);
  expect(calls).toBe(2);
});

it('preserves the editable source and exact patch anchors of a prior series submission', async () => {
  const match = MatchScrimTelemetrySchema.parse(new DeterministicMockRiftSimulator().runMatch(await request()).telemetry);
  const diagnostics = matchDiagnostics(match).B1;
  const stock = createLolBaselineWorkspace(LOL_CATALOG).files;
  const marker = 'function localGate() {\n\treturn missingThreshold;\n}';
  const source = stock['lane-safety.js'] + '\n' + marker;
  const input = {
    seatId: 'B1' as const, generation: 27, files: { ...stock, 'lane-safety.js': source }, faults: [],
    telemetry: aggregateBatchTelemetry([match]).seats.B1, matches: [diagnostics],
    evolutionMode: 'full' as const, repairFeedback: 'missingThreshold is not defined',
  };
  const prompt = buildEvolutionPrompt(input);
  const map = JSON.parse(prompt.split('\n').at(-1)!).files;
  expect(prompt.split(marker)).toHaveLength(2);
  expect(prompt).toContain('Workspace source: lane-safety.js');
  expect(map['lane-safety.js']).toBeUndefined();
  const copy = applyEvolutionReply(input, JSON.stringify({ files: map, summary: 'preserve the source' }));
  expect(copy.files['lane-safety.js']).toBe(source);
  const replace = marker.replace('missingThreshold', '1350');
  const repair = applyEvolutionReply(input, JSON.stringify({
    edits: [{ path: 'lane-safety.js', patches: [{ search: marker, replace }] }], summary: 'correct the scope',
  }));
  expect(repair.files['lane-safety.js']).toBe(source.replace(marker, replace));
  expect(input.files['lane-safety.js']).toBe(source);
});

it('injects on-demand champion SDK mechanics into evolution prompts and coach review blocks without bloating irrelevant heroes', async () => {
  const match = MatchScrimTelemetrySchema.parse(new DeterministicMockRiftSimulator().runMatch(await request()).telemetry);
  match.seats.B1.championId = 'fiora';
  match.seats.R1.championId = 'rumble';
  const diag = matchDiagnostics(match);
  const telemetry = aggregateBatchTelemetry([match]).seats.B1;
  const files = createLolBaselineWorkspace(LOL_CATALOG).files;
  const prompt = buildEvolutionPrompt({
    seatId: 'B1',
    generation: 2,
    files,
    catalog: LOL_CATALOG,
    telemetry,
    faults: [],
    matches: [diag.B1],
    lastMatch: match,
    lastMatchDiagnostics: diag,
  });
  expect(prompt).toContain('charmedTicks (-65% MS walk toward caster)');
  expect(prompt).toContain('berserkedTicks (+100% AS forced AA vs nearest ally)');
  const payload = JSON.parse(prompt.split('\n').at(-1)!);
  const fioraPrior = payload.lolChampions.find((c: { slug: string }) => c.slug === 'fiora');
  const rumblePrior = payload.lolChampions.find((c: { slug: string }) => c.slug === 'rumble');
  expect(fioraPrior?.synergy).toContain('fiora_vital');
  expect(fioraPrior?.synergy).toContain('.payload');
  expect(rumblePrior?.synergy).toContain('50..99');
  expect(payload.lolChampions.some((c: { slug: string }) => c.slug === 'draven')).toBe(false);

  const reviewBlock = championSdkMechanicsBlock(['draven', 'akali', 'renata_glasc']);
  expect(reviewBlock).toContain('spell_shard');
  expect(reviewBlock).toContain('akali_ring_x');
  expect(reviewBlock).toContain('berserkedTicks');
  expect(Object.keys(CHAMPION_SDK_MECHANICS).length).toBeGreaterThanOrEqual(50);
});
