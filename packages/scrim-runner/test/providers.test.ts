import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { CoachPlaybookSchema, DRAFT_STEPS, ELIXIR_ITEM_IDS, JUNGLE_PET_IDS, KEYSTONE_IDS, POTION_ITEM_IDS, LockedDraftSchema, MatchScrimTelemetrySchema, PlayerObservationSchema, SEAT_IDS, WORKSPACE_LIMIT_BYTES } from '@arena/protocol';
import {
  WORKSPACE_TEMPLATES,
  createDefaultPlaybook,
  createLolBaselineWorkspace,
  createSdkHelpers,
  createTemplateWorkspace,
  createSmokeObservation,
  LOL_SPECIALIST_LIMIT,
  SeatRuntime,
  M1_ARCHETYPES,
  createScenarioObservations,
  smokeTestWorkspace,
  smokeTestWorkspaceScenarios,
} from '@arena/sandbox';
import {
  CodexCliEvolutionProvider,
  CompositeEvolutionProvider,
  DeterministicMockRiftSimulator,
  ExternalApiEvolutionProvider,
  StubEvolutionProvider,
  aggregateBatchTelemetry,
  applyEvolutionReply,
  buildEvolutionPrompt,
  buildS16ItemReference,
  s16SelectionPolicy,
  computeWorkspaceDiffs,
  draftGame,
  jsonReply,
  matchDiagnostics,
  resolveChampionCatalog,
} from '../src/index.js';
import type { EvolutionInput, ExternalApiCallRecord } from '../src/index.js';
import { request } from './helpers.js';
import { buildPrunedEvolutionFiles, PatchSearchError, SeatDraftError } from '../src/providers.js';
import { seatSourceView } from '../src/seat-editor.js';
import { createActionReview } from '../src/action-review.js';
import { bySeat, opponent } from '../src/common.js';

it('sends official S16 identities, abilities and synergies through draft, playbook and evolution offline', async () => {
  const req = await request(), base = req.catalog[0]!;
  const catalog = [
    {...base,slug:'yasuo',name:'亚索',lolPatch:'16.23.1',lolChampionKey:'157',resourceType:'none',archetype:'skirmisher_wind'},
    {...base,slug:'lee_sin',name:'李青',lolPatch:'16.23.1',lolChampionKey:'64',resourceType:'energy',archetype:'diver'},
  ] as const;
  const prompts: string[] = [], answers = [{championId:'yasuo'},createDefaultPlaybook('blue'),{edits:[],summary:'更新战术',expression:'think'}];
  const provider = new CodexCliEvolutionProvider({bin:'fixture',model:'fixture',runner:async (_bin,_args,prompt) => {
    prompts.push(prompt); return JSON.stringify(answers[prompts.length-1]);
  }});
  const coach = {side:'blue',seed:1,gameNumber:1,reports:[],catalog} as const;
  await provider.selectChampion({...coach,step:DRAFT_STEPS[0]!,state:{gameNumber:1,fearlessDraft:false,history:[],selections:[]},available:catalog});
  await provider.createPlaybook({...coach,draft:{...req.draft,assignments:{...req.draft.assignments,
    B1:{...req.draft.assignments.B1,championId:'yasuo'},R2:{...req.draft.assignments.R2,championId:'lee_sin'}}}});
  await provider.evolveSeat({...await evaluation(),files:createLolBaselineWorkspace().files,catalog});
  expect(prompts).toHaveLength(3);
  for (const prompt of prompts) {
    for (const term of ['S16','16.23.1','亚索','Yasuo','skirmisher_wind','风墙挡弹','李青','LeeSin','energy','diver','击飞','天音波'])
      expect(prompt).toContain(term);
  }
  for (const field of ['baronBuffTicksRemaining', 'observedCasts[].summonerSpell', 'towerHeatStacks', 'waveStatus', 'flankCorridors', 'scoreTeleportAnchors', 'pitTacticalPoints']) expect(prompts[2]).toContain(field);
  expect(prompts[2]).toContain('512 KiB');
  expect(prompts[2]).toContain('math.canExecute');
  for (const rule of ['five permanent plates at 90/75/55/30/0% HP', 'attacker within 800 and the defender within 850',
    '0 HP damage', 'deferred damage', 'outside 800 stores no call', 'every 24 ticks', 'adds +50% damage, cap +150%',
    'persists across targets and minion shots for 100 ticks (5 seconds)', 'total AD + 60% AP', '60% AP exceeds bonus AD',
    'Penetration applies to turrets only', 'each receive 65%',
    'positive HP damage to call defending minions within 550 of either champion and within 700 of the attacker',
    'ordinary champion acquisition is 500', 'first living enemy turret or inhibitor'])
    expect(prompts[2]).toContain(rule);
  expect(prompts[2]).toMatch(/visibleEnemies \([^)]*\battackRange\b/);
  expect(prompts[2]).not.toContain('rotating 64-champion');
});

it('drafts ten distinct playable M1 picks and ten reserve bans using only the offline coaches', async () => {
  const legacy = await resolveChampionCatalog();
  const catalog = Object.entries(M1_ARCHETYPES).map(([slug,archetype],i) =>
    ({...legacy[i]!,slug,archetype,lolPatch:'16.23.1' as const}));
  const coach = new StubEvolutionProvider();
  const {draft,playbooks} = await draftGame(catalog,{blue:coach,red:coach},{seed:17,gameNumber:1,reports:[]},[],false);
  const playable = new Set(catalog.map(h => h.slug));
  expect(new Set(draft.selections.map(h => h.championId)).size).toBe(20);
  expect(draft.selections.every(s => playable.has(s.championId) === (s.action === 'pick'))).toBe(true);
  expect(Object.keys(playbooks.blue.seatDirectives)).toHaveLength(5);
  expect(Object.keys(playbooks.red.seatDirectives)).toHaveLength(5);
});

it('rotates at most LOL_SPECIALIST_LIMIT (48) signatures by physical-seat match recency and keeps all archetypes through edits and snapshots', async () => {
  expect(LOL_SPECIALIST_LIMIT).toBe(48);
  const input = await evaluation(), req = await request();
  const evidence = matchDiagnostics(new DeterministicMockRiftSimulator().runMatch(req).telemetry).B1;
  const baseline = createLolBaselineWorkspace();
  const ids = Array.from({length:LOL_SPECIALIST_LIMIT + 2},(_,i) => 'pick_'+i);
  const edits = ids.map(id => ({path:'heroes/'+id+'.js',source:'module.exports = () => {};'}));
  const matchInput = {...input,files:baseline.files,matches:[...ids,'pick_0'].map(championId => ({...evidence,championId}))};
  const flow = 'archetypes/diver.js';
  const next = applyEvolutionReply(matchInput,JSON.stringify({summary:'轮换',edits:[...edits,{path:flow,delete:true}]})).files;
  expect(next[flow]).toBe(baseline.files[flow]);
  expect(Object.keys(next).filter(p => p.startsWith('heroes/'))).toHaveLength(LOL_SPECIALIST_LIMIT);
  expect(next['heroes/pick_0.js']).toBeDefined();
  expect(next['heroes/pick_1.js']).toBeUndefined();
  expect(next['heroes/pick_2.js']).toBeUndefined();
  const cold = {...next}; delete cold[flow];
  cold['heroes/new_pick.js'] = 'module.exports = () => {};';
  const carried = applyEvolutionReply({...input,files:next,matches:[{...evidence,championId:'new_pick'}]},
    JSON.stringify({summary:'下一轮',files:cold})).files;
  expect(carried[flow]).toBe(baseline.files[flow]);
  expect(carried['heroes/pick_0.js']).toBeDefined();
  expect(carried['heroes/pick_3.js']).toBeUndefined();
  expect(carried['specialists.js']).toContain('new_pick');
  const stub = await new StubEvolutionProvider().evolveSeat({...input,files:carried});
  for (const key of Object.keys(baseline.files).filter(p => p.startsWith('archetypes/'))) expect(stub.files[key]).toBe(baseline.files[key]);
  expect(smokeTestWorkspace(stub.files,2).ok).toBe(true);
});

it('runs an offline S16 revision outside the fountain with and without visible enemies', async () => {
  const input=await evaluation(), files=createLolBaselineWorkspace().files;
  const revision=await new StubEvolutionProvider().evolveSeat({...input,files});
  expect(revision.files['macro.js']).toBe(files['macro.js']);
  expect(revision.files['lane-safety.js']).toBe(files['lane-safety.js']);
  // A future custom macro can also omit the S16 helpers while keeping the older order contract.
  for (const macro of [revision.files['macro.js']!,createTemplateWorkspace('pro_tactician').files['coach.js']!]) {
    const runtime=new SeatRuntime({...revision.files,'macro.js':macro});
    const obs=PlayerObservationSchema.parse(createSmokeObservation('B1',4000));
    Object.assign(obs.self,{lolRules:true,championId:'darius',position:{x:7900,y:7900},gold:0});
    const faults=[];
    try {
      const init=runtime.onMatchStart({matchId:'stub-s16',seatId:'B1',championId:'darius',myHeroSpec:obs.myHeroSpec,playbook:obs.playbook});
      if (init.error || init.faultKind || init.timedOut) faults.push(init);
      for (const visible of [false,true]) {
        if (visible) obs.sense.visibleEnemies.push({id:'R1',seatId:'R1',championId:'lux',position:{x:8110,y:7900},velocity:{x:0,y:0},
          attackRange:550,hp:650,maxHp:900,mana:150,maxMana:200,shield:0,level:3,observedCasts:[]});
        const step=runtime.onTick({...obs,...createSdkHelpers(obs)});
        if (step.error || step.faultKind || step.timedOut) faults.push(step);
        obs.tick++;
      }
      expect(faults).toEqual([]);
    } finally { await runtime.close(); }
  }
});

it.each([undefined,'0','true','1'])('describes the actual S16 selection mode for setting %s', setting => {
  const policy=s16SelectionPolicy(setting);
  expect(policy.enabled).toBe(setting==='1');
  if (policy.enabled) expect(policy.summary).toMatch(/paired same-seed hill-climbing selection.*against lol_baseline/i);
  else expect(policy.summary).toContain('pass workspace and runtime smoke checks advance without a performance selection gate');
});

it('keeps the published SDK and S16 specification in sync with the exposed range, fountain, pet and camp rules', () => {
  const sdk=readFileSync(new URL('../../../docs/sdk-and-sandbox.md',import.meta.url),'utf8');
  const spec=readFileSync(new URL('../../../docs/lol-rework-v2-spec.md',import.meta.url),'utf8');
  expect(sdk).toMatch(/visibleEnemies:[^\n]*attackRange/);
  expect(sdk).toMatch(/140 码[^。]*fountain\.radius \/ 4[^。]*回血[^。]*买卖/);
  expect(spec).toMatch(/打野宠[^。]*20 ticks（1 秒）最多触发一次/);
  expect(spec).toMatch(/280 XP[^。]*195 XP/);
});

const binding = {
  model: 'fixture-player',
  baseUrl: 'https://provider.invalid/v1',
  apiKeyEnv: 'ARENA_TEST_FIXTURE_KEY',
};
const revision = {
  files: { 'index.js': 'exports.createAgent=()=>({onTick(){return {}}});', 'base.js': 'exports.power=3;' },
  summary: '收缩兵线。',
  expression: 'think',
};
async function evaluation(): Promise<EvolutionInput> {
  const m = new DeterministicMockRiftSimulator().runMatch(await request()).telemetry;
  return {
    seatId: 'B1',
    generation: 1,
    files: WORKSPACE_TEMPLATES.v0_starter,
    telemetry: aggregateBatchTelemetry([m]).seats.B1,
    faults: [],
  };
}
afterEach(() => vi.unstubAllEnvs());

it('edits a single occurrence by revision label, rejects stale and overlapping ranges and stages independent files', async () => {
  const files = { 'index.js':'exports.createAgent=()=>({onTick(){ return {}; }});',
    'macro.js':'const orders = [];\norders.push(1);\norders.push(1);\nmodule.exports=orders;\n',
    'lane-safety.js':'module.exports = 0;', 'team_notes.md':'read only' };
  const input = { ...await evaluation(), files, editor:{allowDraft:true} };
  const prompt = buildEvolutionPrompt(input);
  const labels = [...prompt.matchAll(/(\d+@[0-9a-f]+)\|orders.push\(1\);/g)].map(m=>m[1]!);
  expect(labels).toHaveLength(2);
  const range = { from:labels[1], replace:'orders.push(2);' };
  const edit = { path:'macro.js', ranges:[range] };
  const raw = JSON.stringify({ edits:[edit], summary:'one occurrence' });
  const next = applyEvolutionReply(input,raw);
  expect(next.files['macro.js']).toContain('orders.push(1);\norders.push(2);');
  expect(() => applyEvolutionReply({...input,files:next.files},raw)).toThrow(/stale/);
  expect(() => applyEvolutionReply(input,JSON.stringify({edits:[{...edit,ranges:[range,range]}],summary:'bad'}))).toThrow(/Overlapping/);
  expect(() => applyEvolutionReply(input,JSON.stringify({edits:[{...edit,path:'lane-safety.js'}],summary:'bad'}))).toThrow(/stale/);
  let failure: unknown;
  try {
    applyEvolutionReply(input, JSON.stringify({summary:'two files',edits:[
      { path:'team_notes.md',source:'forged' },{path:'lane-safety.js',source:'module.exports = 1;'},
      edit,{path:'macro.js',patches:[{search:'missing',replace:'bad'}]},
    ]}));
  } catch (e) { failure = e; }
  expect(failure).toBeInstanceOf(SeatDraftError);
  expect((failure as SeatDraftError).files).toEqual({...files,'lane-safety.js':'module.exports = 1;'});
  expect(input.files['lane-safety.js']).toBe('module.exports = 0;');
  expect(() => applyEvolutionReply(input,JSON.stringify({edits:[{path:'../x.js',source:'x'}],summary:'bad'}))).toThrow(/Invalid relative/);
});

it('allows only bounded seat-local draft requests and opt-in decision helpers inside the sandbox', async () => {
  const input = { ...await evaluation(), editor:{allowDraft:true}, files:{
    'index.js':"const d=require('./decision'); exports.createAgent=()=>({onTick(ctx){"+
      "const prev={key:'a',since:0,until:ctx.tick+5}, offers=[{key:'a',priority:1,action:{}},{key:'b',priority:2,action:{}}];"+
      "const held=d.choose(prev,ctx.tick,offers); offers[1].interrupt=true; const next=d.choose(prev,ctx.tick,offers);"+
      "if(held.state.key!=='a'||held.deferred!=='b'||!next.switched||next.state.key!=='b'||d.choose(prev,ctx.tick,[]))throw Error('hold');"+
      "if(!d.latch(true,false,false)||d.latch(true,false,true)||!d.progress({since:0,key:'a',distance:100},'a',30,99,5,20).stalled)throw Error('latch');"+
      "if(d.timerReady({rank:1,recastUntil:15,recastReadyAt:8},7))throw Error('early');return next.action;}});",
  }};
  const edits = [{path:'decision.js',library:'decision'}];
  const draft = [{op:'read_file',path:'../../another-seat.js'},{op:'search_code',text:'offers'}];
  const raw = JSON.stringify({edits,draft,summary:'workspace'});
  const r = applyEvolutionReply(input,raw);
  expect(r.draftQueries).toEqual(draft);
  const view = seatSourceView(r.files,{allowDraft:false,queries:r.draftQueries},'',[]);
  expect(view.status[0]).toContain('read 0 lines');
  expect(view.source).toContain('const prev=');
  expect(smokeTestWorkspace(r.files,20)).toMatchObject({ok:true});
  expect(() => applyEvolutionReply({...input,editor:{allowDraft:false}},raw)).toThrow(/No draft turn/);
  expect(() => applyEvolutionReply(input,JSON.stringify({edits:[],draft:[{op:'shell'}],summary:'bad'}))).toThrow(/Unknown workspace/);
  expect(() => applyEvolutionReply(input,JSON.stringify({edits:[],draft:Array(7).fill(draft[0]),summary:'bad'}))).toThrow(/six/);
});

it('flags private no-progress windows while excluding control, recall and normal movement', () => {
  const obs = createSmokeObservation();
  const review = createActionReview();
  const step = (tick:number,x:number,recall=0,stun=0) => review.observe({
    ...obs, tick, ...createSdkHelpers(obs), self:{...obs.self,position:{x,y:500},hp:500,
      recallTicksRemaining:recall,stunnedTicks:stun,attackWindupTicks:0},
  },{move:{mode:'path_to',target:{x:9000,y:500}},intentTag:String(tick%2)});
  for(let t=0;t<120;t++) step(t,1000+t*15);
  for(let t=120;t<240;t++) step(t,3000,6);
  for(let t=240;t<360;t++) step(t,3000,0,2);
  expect(review.windows()).toEqual([]);
  for(let t=360;t<480;t++) step(t,3000+16*(t%2));
  expect(review.windows()[0]).toMatchObject({kind:'reversal',from:361,to:480,turns:118,switches:119});
  for(let t=480;t<600;t++) step(t,3000);
  expect(review.windows()[1]?.kind).toBe('blocked_move');
  const waiting = createActionReview();
  const ctx = {...obs,...createSdkHelpers(obs)};
  for (let t=0;t<140;t++) waiting.observe({...ctx,tick:t,self:{...obs.self,hp:t<127 ? 500 : 425,attackWindupTicks:0}},
    {move:{mode:'path_to',target:obs.self.position}});
  expect(waiting.windows()).toEqual([expect.objectContaining({kind:'stationary_damage',from:1,to:128,hpLost:75})]);
});
it('selects champions and recommends lanes for the same players after a side swap', async () => {
  const req = await request(), stub = new StubEvolutionProvider();
  const report = MatchScrimTelemetrySchema.parse(new DeterministicMockRiftSimulator().runMatch(req).telemetry);
  report.winner = 'red';
  report.seats.R1.laneTradeNetHp = 4000;
  const common = { side: 'blue' as const, seed: 19, gameNumber: 2, reports: [report], trainingSeats: bySeat(opponent) };
  const playbook = await stub.createPlaybook({ ...common, draft: req.draft });
  expect(playbook).toMatchObject({ strongSide: 'top', objectiveFocus: 'herald_plates_first' });
  const candidates = [report.seats.B1.championId, report.seats.R1.championId].map(slug => req.catalog.find(h => h.slug === slug)!);
  const step = DRAFT_STEPS.find(s => s.side === 'blue' && s.action === 'pick')!;
  expect(await stub.selectChampion({ ...common, step, available: candidates, state: req.draft })).toBe(report.seats.R1.championId);
  let prompt = '';
  const provider = new CodexCliEvolutionProvider({ bin: 'fixture', runner: async (_bin,_args,input) => {
    prompt = input;
    return JSON.stringify(playbook);
  } });
  await provider.createPlaybook({ ...common, draft: req.draft });
  const evidence = JSON.parse(prompt.split('\n').at(-1)!);
  expect(evidence).toMatchObject({ side: 'blue', squad: 'red', reports: [{ winningSquad: 'red', winner: 'red' }] });
  expect(evidence.roster.B1).toMatchObject({ family: 'GLM', role: 'top', doctrine: expect.stringContaining('flank') });
  expect(evidence.reports[0].seats[0]).toMatchObject({ physicalSeat: 'R1', currentSeat: 'B1', trainingSeat: 'R1',
    championId: report.seats.R1.championId, laneTradeNetHp: 4000 });
});
it('supplies ten distinct engineering doctrines to the corresponding training seats', async () => {
  const input = await evaluation(), profiles = new Map<string,string>();
  const provider = new CodexCliEvolutionProvider({ bin: 'fixture', runner: async (_bin,_args,prompt) => {
    const { family, doctrine } = JSON.parse(prompt.split('\n').at(-1)!);
    profiles.set(family, doctrine);
    return JSON.stringify(revision);
  } });
  for (const seatId of SEAT_IDS) await provider.evolveSeat({ ...input, seatId });
  expect(profiles.size).toBe(10);
  expect(new Set(profiles.values()).size).toBe(10);
  expect(profiles.get('DeepSeek')).toContain('crowd control');
});
it('uses measured faults, hooks and results in evolving code, expressions and Chinese reviews', async () => {
  const stub = new StubEvolutionProvider(),
    input = await evaluation();
  const first = await stub.evolveSeat({ ...input, telemetry: { ...input.telemetry, wins: 3, losses: 0 } });
  expect(first.expression).toBe('smug');
  expect(first.summary).toContain('3 胜');
  const second = await stub.evolveSeat({
    ...input,
    files: first.files,
    generation: 2,
    telemetry: { ...input.telemetry, hookExposure: { hits: 8, attempts: 10 } },
  });
  expect(second.expression).toBe('shock');
  const changed = computeWorkspaceDiffs(first.files, second.files);
  expect(changed.map((d) => d.path)).toEqual(
    expect.arrayContaining(['base.js', 'heroes/_archetypes.js', 'matchups/index.js', 'comms.js', 'coach.js']),
  );
  expect(
    (await stub.evolveSeat({ ...input, faults: [{ tick: 3, kind: 'syntax', elapsedMs: 0.1, stack: 'SyntaxError' }] }))
      .expression,
  ).toBe('cry');
});
it('constructs only mocked codex exec calls and parses player code, all twenty turns and both playbooks', async () => {
  const calls: { bin: string; args: readonly string[]; prompt: string }[] = [];
  const provider = new CodexCliEvolutionProvider({
    bin: '/fixture/codex',
    runner: async (bin, args, prompt) => {
      calls.push({ bin, args, prompt });
      let value: unknown = {
        edits: [{path: 'base.js', source: revision.files['base.js']}],
        expression: revision.expression, summary: revision.summary,
      };
      if (prompt.startsWith('Act as')) {
        const data = JSON.parse(prompt.split('\n').at(-1)!);
        value = { championId: data.available[0].slug };
      } else if (prompt.startsWith('Return a JSON CoachPlaybook')) {
        const { side } = JSON.parse(prompt.split('\n').at(-1)!);
        value = createDefaultPlaybook(side);
      }
      return [
        JSON.stringify({ type: 'thread.started' }),
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(value) } }),
        JSON.stringify({ type: 'turn.completed' }),
      ].join('\n');
    },
  });
  const input = await evaluation();
  expect(await provider.evolveSeat(input)).toEqual({
    files: { ...input.files, 'base.js': revision.files['base.js'] },
    expression: revision.expression, summary: revision.summary,
  });
  const { draft, playbooks } = await draftGame(
    await resolveChampionCatalog(),
    { blue: provider, red: provider },
    { gameNumber: 1, seed: 1, reports: [] },
  );
  expect(LockedDraftSchema.parse(draft).selections).toHaveLength(20);
  expect(CoachPlaybookSchema.parse(playbooks.red).seatDirectives.R1).toBeTruthy();
  expect(calls).toHaveLength(23);
  expect(calls[0]).toMatchObject({
    bin: '/fixture/codex',
    args: [
      'exec',
      '--model',
      'gpt-6.2-astra',
      '-c', 'model_reasoning_effort="medium"',
      '--ignore-user-config',
      '--sandbox',
      'read-only',
      '--ephemeral',
      '--skip-git-repo-check',
      '--json',
      '-',
    ],
  });
  expect(calls[0]!.prompt).toContain('math.predictIntercept');
  expect(calls[0]!.prompt).toContain('hookExposure');
});
it('passes model and reasoning effort overrides to the mock CLI', async () => {
  const input = await evaluation();
  for (const reasoningEffort of ['xhigh', { evolve: 'high' }] as const) {
    const provider = new CodexCliEvolutionProvider({ bin: 'fixture', model: 'fixture-model', reasoningEffort,
      runner: async (_, args, prompt) => {
        expect(args.slice(1, 5)).toEqual(['--model', 'fixture-model', '-c',
          'model_reasoning_effort=' + JSON.stringify(typeof reasoningEffort === 'string' ? 'xhigh' : 'high')]);
        for (const term of ['SELF_EMPOWER_STEROID', 'ZONE_CONTROL_FIELD', 'Heal', 'Barrier']) expect(prompt).toContain(term);
        return JSON.stringify(revision);
      } });
    await provider.evolveSeat(input);
  }
});

it('blocks unauthorized live calls and enforces concurrent reservations, retries, token caps and per-seat configuration', async () => {
  const input = await evaluation();
  let inFlight = 0,
    peak = 0,
    calls = 0;
  const seen: string[] = [];
  const fake: typeof fetch = async (url, init) => {
    expect(String(url)).toBe(binding.baseUrl + '/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-value');
    seen.push(JSON.parse(String(init?.body)).model);
    const n = ++calls;
    peak = Math.max(peak, ++inFlight);
    await delay(3);
    inFlight--;
    return n === 1
      ? new Response(null, { status: 503 })
      : Response.json({ choices: [{ message: { content: JSON.stringify(revision) } }], usage: { total_tokens: 87 } });
  };
  vi.stubEnv(binding.apiKeyEnv, 'fixture-value');
  await expect(
    new ExternalApiEvolutionProvider({ fetch: fake, defaultBinding: binding }).evolveSeat(input),
  ).rejects.toThrow(/allowLiveApi/);
  expect(calls).toBe(0);
  const provider = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    defaultBinding: binding,
    bindings: { B2: { ...binding, model: 'other-seat' } },
    fetch: fake,
    concurrency: 2,
    retries: 1,
    maxRequests: 5,
    maxTokens: 200000,
    maxOutputTokens: 1024,
  });
  await Promise.all([input, { ...input, seatId: 'B2' as const }, input, input].map((i) => provider.evolveSeat(i)));
  expect(peak).toBe(2);
  expect(calls).toBe(5);
  expect(seen).toContain('other-seat');
  expect(provider.usage.requests).toBe(5);
  expect(provider.usage.tokens).toBeGreaterThan(4 * 87);
  await expect(provider.evolveSeat(input)).rejects.toThrow(/budget/);
  const tight = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    defaultBinding: binding,
    fetch: fake,
    maxTokens: 10,
  });
  await expect(tight.evolveSeat(input)).rejects.toThrow(/budget/);
  expect(calls).toBe(5);
});
it('refuses real HTTP and Codex CLI model calls when ARENA_OFFLINE=1', async () => {
  const input = await evaluation();
  let calls = 0;
  vi.stubGlobal('fetch', async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify(revision) } }] });
  });
  vi.stubEnv(binding.apiKeyEnv, 'fixture-value');
  vi.stubEnv('ARENA_OFFLINE', '1');
  try {
    await expect(new ExternalApiEvolutionProvider({ allowLiveApi: true, defaultBinding: binding }).evolveSeat(input))
      .rejects.toThrow(/ARENA_OFFLINE=1 blocked external model API/);
    await expect(new CodexCliEvolutionProvider({ bin: '/nonexistent/codex' }).evolveSeat(input))
      .rejects.toThrow(/ARENA_OFFLINE=1 blocked Codex CLI/);
    expect(calls).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
it('aborts and retries a slow request and releases the pool after failures', async () => {
  vi.stubEnv(binding.apiKeyEnv, 'fixture-value');
  let calls = 0;
  const fake: typeof fetch = async (_url, init) => {
    if (++calls === 1)
      return new Promise((_yes, no) =>
        init!.signal!.addEventListener('abort', () => no(new Error('aborted')), { once: true }),
      );
    return Response.json({
      choices: [{ message: { content: JSON.stringify(revision) } }],
      usage: { total_tokens: 22 },
    });
  };
  const p = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    defaultBinding: binding,
    fetch: fake,
    timeoutMs: 5,
    retries: 1,
    concurrency: 1,
  });
  expect(await p.evolveSeat(await evaluation())).toEqual(revision);
  expect(calls).toBe(2);
});

it('resolves reachable modules with the seat loader rules and pools recent champion performances', async () => {
  const { workspaceDiagnostics, topChampions } = await import('../src/diagnostics.js');
  const files = {
    'index.js': "require('./base'); require('./heroes/test_hero.js'); // require('./dead')",
    'base/index.js': "require('./combat')", 'base/combat.js': "require('./combat')",
    'heroes/test_hero.js': 'module.exports = {}', 'dead.js': "require('./unused')", 'unused.js': '',
  };
  expect(workspaceDiagnostics(files)).toEqual({ activeModuleCount: 4,
    specialistChampions: ['test_hero'], unreachableFiles: ['dead.js', 'unused.js'] });
  const first = { championId: 'test_hero', games: 2, wins: 1, csDiffAt10Total: -4 };
  expect(topChampions([[first], [{ ...first, games: 1, csDiffAt10Total: 5 }]])).toEqual([
    { ...first, games: 3, wins: 2, csDiffAt10Total: 1 },
  ]);
});

it('uses native Messages text blocks, slot headers, token usage and deletion edits', async () => {
  vi.stubEnv(binding.apiKeyEnv, 'fixture-key');
  const input = await evaluation(), req = await request();
  const lastMatch = MatchScrimTelemetrySchema.parse(new DeterministicMockRiftSimulator().runMatch(req).telemetry);
  for (const seat of SEAT_IDS) lastMatch.seats[seat].trainingSeat = opponent(seat);
  lastMatch.winner = 'red';
  lastMatch.seats.R1.earned = 4100;
  lastMatch.seats.B1.earned = 3200;
  lastMatch.seats.R1.csAt10Min = 73;
  lastMatch.seats.B1.csAt10Min = 48;
  lastMatch.seats.R1.deathTraces = [{
    deathTick: 2, killer: 'B1', trajectory: [{ tick: 2, position: { x: 1200, y: 1200 }, hp: 0 }],
    unusedSummoners: [], unusedActiveItems: [], lastCast: 'Q',
  }];
  lastMatch.seats.R1.faults = Array.from({ length: 7 }, (_, tick) => ({ tick, kind: 'runtime', elapsedMs: 0, stack: 'own fault' }));
  const p = new ExternalApiEvolutionProvider({ allowLiveApi: true,
    defaultBinding: { ...binding, baseUrl: 'https://provider.invalid', protocol: 'anthropic_messages' },
    bindings: { B1: { ...binding, protocol: 'anthropic_messages', headers: { 'X-Route': 'player' } } },
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers), body = JSON.parse(String(init?.body));
      expect(String(url)).toBe('https://provider.invalid/v1/messages');
      expect(headers.get('x-api-key')).toBe('fixture-key');
      expect(headers.get('anthropic-version')).toBe('2023-06-01');
      expect(headers.has('authorization')).toBe(false);
      expect(body.max_tokens).toBe(64_000);
      expect(body.response_format).toBeUndefined();
      const player = headers.get('x-route') === 'player';
      const value = player ? { ...revision, edits: [{ path: 'unused.js', delete: true }, { path: 'old.js', source: null }] }
        : createDefaultPlaybook('blue');
      if (player) {
        const { lastMatch: summary } = JSON.parse(body.messages[0].content.split('\n').at(-1));
        expect(summary.faults).toEqual(lastMatch.seats.R1.faults.slice(0, 4));
        expect(summary.winner).toBe('blue');
        expect(summary.seats.B1).toMatchObject({ championId: lastMatch.seats.R1.championId, gold: 4100, cs: 73, kills: 0, deaths: 1, faultCount: 7 });
        expect(summary.seats.R1).toMatchObject({ championId: lastMatch.seats.B1.championId, gold: 3200, cs: 48, kills: 1, deaths: 0, faultCount: 0 });
        expect(summary.deathTraces).toEqual([{ ...lastMatch.seats.R1.deathTraces[0], killer: 'R1' }]);
        for (const id of SEAT_IDS) {
          expect(summary.seats[id]).not.toHaveProperty('faults');
          expect(summary.seats[id]).not.toHaveProperty('deathTraces');
        }
      }
      const text = '<think>draft {}</think>\n```json\n' + JSON.stringify(value) + '\n```';
      return Response.json({ content: [{ type: 'thinking', thinking: 'ignored' }, { type: 'text', text }],
        usage: { input_tokens: 50, output_tokens: 20, cache_read_input_tokens: 2 } });
    },
  });
  const result = await p.evolveSeat({ ...input, files: {
    ...input.files, 'unused.js': '', 'old.js': '', 'abandoned.js': '',
  }, lastMatch, unreachableFiles: ['abandoned.js', 'unused.js', 'old.js'] });
  expect(p.participants?.B1?.modelId).toBe(binding.model);
  expect(result.files).toEqual({ ...input.files, 'abandoned.js': '' });
  await p.createPlaybook({ side: 'blue', seed: 1, gameNumber: 1, reports: [], draft: req.draft });
  expect(p.usageBySlot).toEqual({ B1: { requests: 1, tokens: 72 }, blue: { requests: 1, tokens: 72 } });
  expect(p.usage).toEqual({ requests: 2, tokens: 144 });
});

it('recovers prose-wrapped JSON, prunes unplayed hero modules while preserving them, and supports fallback/reasoning/composite routing', async () => {
  expect(jsonReply('Here is the update:\n{"ok":true,"nested":{"v":"a}b"}}\nHope that helps!')).toEqual({
    ok: true,
    nested: { v: 'a}b' },
  });

  const base = await evaluation();
  const inputWithHeroes: EvolutionInput = {
    ...base,
    files: {
      ...base.files,
      'heroes/played_hero.js': 'module.exports = () => false;',
      'heroes/benched_hero.js': 'module.exports = () => true;',
    },
    topChampions: [{ championId: 'played_hero', games: 2, wins: 1, csDiffAt10Total: 3 }],
    repairFeedback: 'SyntaxError at tick 0',
  };
  const prompt = buildEvolutionPrompt(inputWithHeroes, { pruneHeroFiles: true });
  expect(prompt).toContain('PREVIOUS SUBMISSION FAILED VALIDATION');
  const payload = JSON.parse(prompt.split('\n').at(-1)!);
  expect(payload.files['heroes/played_hero.js']).toBeDefined();
  expect(payload.files['heroes/_archetypes.js']).toBeDefined();
  expect(payload.files['heroes/benched_hero.js']).toBeUndefined();
  expect(payload.omittedHeroFiles).toEqual({ 'heroes/benched_hero.js': Buffer.byteLength('module.exports = () => true;') });
  expect(payload.workspaceQuota.limitBytes).toBe(WORKSPACE_LIMIT_BYTES);

  const merged = applyEvolutionReply(
    inputWithHeroes,
    JSON.stringify({ edits: [{ path: 'base.js', source: 'exports.v=2;' }], summary: '微调参数。', expression: 'think' }),
  );
  expect(merged.files['heroes/benched_hero.js']).toBe('module.exports = () => true;');
  expect(merged.files['base.js']).toBe('exports.v=2;');

  vi.stubEnv('ARENA_R1_TEST', 'k1');
  vi.stubEnv('ARENA_R2_TEST', 'k2');
  const calls: ExternalApiCallRecord[] = [];
  const bodies: Record<string, unknown>[] = [];
  let hit = 0;
  const ext = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    retries: 0,
    pruneHeroFiles: true,
    onCompletion: (c) => calls.push(c),
    bindings: {
      R3: {
        model: 'deepseek/deepseek-v4.1-flash',
        baseUrl: 'https://r1.invalid/v1',
        apiKeyEnv: 'ARENA_R1_TEST',
        reasoningEffort: 'high',
        fallbacks: [{
          model: 'deepseek/deepseek-v4-pro',
          baseUrl: 'https://r2.invalid/v1',
          apiKeyEnv: 'ARENA_R2_TEST',
          reasoningEffort: 'high',
        }],
      },
    },
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      hit++;
      if (hit === 1) return new Response(null, { status: 503 });
      if (hit === 2) return new Response('unsupported parameter: response_format', { status: 400 });
      expect(String(url)).toBe('https://r2.invalid/v1/chat/completions');
      return Response.json({
        choices: [{ message: { content: JSON.stringify(revision) } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, completion_tokens_details: { reasoning_tokens: 30 }, cost: 0.0015 },
      });
    },
  });
  const res = await ext.evolveSeat({ ...base, seatId: 'R3' });
  expect(res.summary).toBe(revision.summary);
  expect(bodies[0]).toMatchObject({ model: 'deepseek/deepseek-v4.1-flash', reasoning_effort: 'high', response_format: { type: 'json_object' } });
  expect(bodies[2]).toMatchObject({ model: 'deepseek/deepseek-v4-pro', reasoning_effort: 'high' });
  expect(bodies[2]).not.toHaveProperty('response_format');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ slot: 'R3', usedFallback: true, reasoningTokens: 30, costUsd: 0.0015 });

  const stub = new StubEvolutionProvider();
  const composite = new CompositeEvolutionProvider({
    slots: { R3: ext },
    defaultProvider: stub,
  });
  expect(composite.name).toBe('external_api');
  expect(composite.participants?.R3?.modelId).toBe('deepseek/deepseek-v4.1-flash');
  expect((await composite.evolveSeat({ ...base, seatId: 'B1' })).summary).toContain('本轮');

  const sseCalls: ExternalApiCallRecord[] = [];
  const sseProvider = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    onCompletion: (c) => sseCalls.push(c),
    bindings: {
      R2: { model: 'qwen/qwen4-max', baseUrl: 'https://r2.invalid/v1', apiKeyEnv: 'ARENA_R2_TEST', stream: true },
    },
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.stream).toBe(true);
      expect(body.stream_options).toEqual({ include_usage: true });
      const text = JSON.stringify(revision);
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking...' } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(0, 30) } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(30) } }] })}`,
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 25, total_tokens: 65, completion_tokens_details: { reasoning_tokens: 10 }, cost: 0.0005 } })}`,
        'data: [DONE]',
      ].join('\n\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    },
  });
  expect((await sseProvider.evolveSeat({ ...base, seatId: 'R2' })).summary).toBe(revision.summary);
  expect(sseCalls[0]).toMatchObject({ slot: 'R2', totalTokens: 65, reasoningTokens: 10, costUsd: 0.0005 });

  // Verify total timeoutMs aborts a trickling SSE stream that never hits idleTimeoutMs
  const slowTrickle = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    retries: 0,
    timeoutMs: 45,
    idleTimeoutMs: 5000,
    bindings: { R1: { model: 'z-ai/glm-5.3', baseUrl: 'https://r1.invalid/v1', apiKeyEnv: 'ARENA_R1_TEST', stream: true } },
    fetch: async () => {
      let interval: ReturnType<typeof setInterval> | undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          interval = setInterval(() => {
            try { controller.enqueue(enc.encode('data: {"choices":[{"delta":{"reasoning_content":"x"}}]}\n\n')); } catch { clearInterval(interval); }
          }, 5);
        },
        cancel() {
          if (interval) clearInterval(interval);
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const tStart = Date.now();
  await expect(slowTrickle.evolveSeat({ ...base, seatId: 'R1' })).rejects.toThrow(/timeout/i);
  expect(Date.now() - tStart).toBeLessThan(400);
});

it('applies exact search/replace patches safely, supports per-binding timeoutMs, and rotates full 40-champion Fearless pools with explore coach', async () => {
  const base = await evaluation();
  const withDollar = {
    ...base,
    files: {
      ...base.files,
      'helper.js': 'const a = 1;\nconst b = 2;\nmodule.exports = { a, b };\n',
    },
  };
  const patched = applyEvolutionReply(
    withDollar,
    JSON.stringify({
      edits: [
        { path: 'helper.js', patches: [{ search: 'const a = 1;', replace: 'const a = "$&$$1";' }] },
        { path: 'fresh.js', source: 'module.exports = 9;' },
      ],
      summary: '用局部补丁更新参数。',
      expression: 'smug',
    }),
  );
  expect(patched.files['helper.js']).toBe('const a = "$&$$1";\nconst b = 2;\nmodule.exports = { a, b };\n');
  expect(patched.files['fresh.js']).toBe('module.exports = 9;');

  expect(() =>
    applyEvolutionReply(
      withDollar,
      JSON.stringify({
        edits: [{ path: 'helper.js', patches: [{ search: 'nonexistent', replace: 'x' }] }],
        summary: 'bad',
        expression: 'think',
      }),
    ),
  ).toThrow(/not found/);

  const catalog = await resolveChampionCatalog();
  const histCounts: Record<string, number> = {};
  const seatCounts: Record<string, number> = {};
  const exploreCoach = new StubEvolutionProvider({
    draftStrategy: 'explore',
    catalog,
    historicalChampionCounts: histCounts,
    historicalSeatChampionCounts: seatCounts,
  });
  let history: import('@arena/protocol').FearlessHistory = [];
  const allPicked = new Set<string>();
  const { appendCompletedGameToFearlessHistory } = await import('@arena/hero-catalog');
  for (let i = 0; i < 4; i++) {
    const { draft } = await draftGame(
      catalog,
      { blue: exploreCoach, red: exploreCoach },
      { gameNumber: i + 1, seed: 20261129 + i, reports: [] },
      history,
      true,
    );
    for (const seat of SEAT_IDS) {
      const slug = draft.assignments[seat].championId;
      expect(allPicked.has(slug)).toBe(false);
      allPicked.add(slug);
      histCounts[slug] = (histCounts[slug] ?? 0) + 1;
      seatCounts[`${seat}:${slug}`] = (seatCounts[`${seat}:${slug}`] ?? 0) + 1;
    }
    history = appendCompletedGameToFearlessHistory(history, draft);
  }
  expect(allPicked.size).toBe(40);

  // Verify fastTransientRetries recovers from quick 503 blips on primary without kicking to fallback
  vi.stubEnv('ARENA_FAST_KEY', 'fk');
  const fastCalls: ExternalApiCallRecord[] = [];
  let fastAttempts = 0;
  const fastProv = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    retries: 0,
    fastTransientRetries: 2,
    fastRetryBaseDelayMs: 5,
    onCompletion: (c) => fastCalls.push(c),
    bindings: {
      B5: {
        model: 'primary-model',
        baseUrl: 'https://primary.invalid/v1',
        apiKeyEnv: 'ARENA_FAST_KEY',
        fallbacks: [{ model: 'fallback-model', baseUrl: 'https://fb.invalid/v1', apiKeyEnv: 'ARENA_FAST_KEY' }],
      },
    },
    fetch: async () => {
      fastAttempts++;
      if (fastAttempts <= 2) return new Response('upstream blip', { status: 503 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(revision) } }], usage: { total_tokens: 40 } });
    },
  });
  expect((await fastProv.evolveSeat({ ...base, seatId: 'B5' })).summary).toBe(revision.summary);
  expect(fastAttempts).toBe(3);
  expect(fastCalls[0]).toMatchObject({ model: 'primary-model', usedFallback: false });

  const largeModules = (dir: string, count: number, bytes: number) => Object.fromEntries(
    Array.from({length:count}, (_, i) => [dir + i + '.js','/'.repeat(bytes)]));
  const bloatedPrompt = buildEvolutionPrompt(
    {
      ...base,
      files: {
        ...base.files,
        ...largeModules('heroes/stale_', 8, 57_000),
      },
    },
    { pruneHeroFiles: true },
  );
  expect(bloatedPrompt).toContain('CRITICAL WORKSPACE QUOTA EMERGENCY');
  expect(bloatedPrompt).toContain('FAST SLIMMING TURN ONLY');
  expect(bloatedPrompt).toContain('heroes/stale_0.js=');
  expect(bloatedPrompt).toContain('remove their require(');

  const nearLimitPrompt = buildEvolutionPrompt(
    {
      ...base,
      files: { ...base.files, ...largeModules('core_', 7, 52_000) },
    },
    { pruneHeroFiles: true },
  );
  expect(nearLimitPrompt).toContain('WORKSPACE QUOTA ALERT');
  expect(nearLimitPrompt).not.toContain('CRITICAL WORKSPACE QUOTA EMERGENCY');
  const criticalPrompt = buildEvolutionPrompt(
    {
      ...base,
      files: { ...base.files, ...largeModules('core_', 8, 57_000) },
    },
    { pruneHeroFiles: true },
  );
  expect(criticalPrompt).toContain('CRITICAL WORKSPACE QUOTA EMERGENCY');
  expect(criticalPrompt).toContain('DO NOT emit full-file {path,source} rewrites');
});

it('injects coachDebrief at prompt top, preserves upstream error bodies, and catches hero/combat bugs in multi-hero smoke scenarios', async () => {
  const base = await evaluation();
  const debriefText = '[CRITICAL JUNGLE FARMING REGRESSION] CS@10=10, FinalCS=21.5 — repair jungle.js clear loop!';
  const prompt = buildEvolutionPrompt({ ...base, coachDebrief: debriefText }, { pruneHeroFiles: true });
  expect(prompt).toContain('=== HEAD COACH & LOCKER-ROOM DEBRIEF ===');
  expect(prompt).toContain(debriefText);
  const trailingPayload = JSON.parse(prompt.split('\n').at(-1)!) as Record<string, unknown>;
  expect(trailingPayload).not.toHaveProperty('coachDebrief');

  // Verify non-400 error body snippet + multi-candidate failure summary are preserved
  vi.stubEnv('ARENA_ERR_KEY', 'ek');
  const errProv = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    retries: 0,
    fastTransientRetries: 0,
    bindings: {
      R4: {
        model: 'primary-kimi',
        baseUrl: 'https://primary.invalid/v1',
        apiKeyEnv: 'ARENA_ERR_KEY',
        fallbacks: [{ model: 'fallback-kimi', baseUrl: 'https://fb.invalid/v1', apiKeyEnv: 'ARENA_ERR_KEY' }],
      },
    },
    fetch: async (url) => {
      if (String(url).includes('primary')) return new Response('{"error":"insufficient_credit_hold"}', { status: 402 });
      return new Response('Cloudflare origin timeout', { status: 524 });
    },
  });
  await expect(errProv.evolveSeat({ ...base, seatId: 'R4' })).rejects.toThrow(
    /Transient model HTTP 524: Cloudflare origin timeout \[all candidates: primary-kimi: Transient model HTTP 402: .*insufficient_credit_hold.* \| fallback-kimi: Transient model HTTP 524/,
  );

  // Verify every synthetic scenario frame passes strict PlayerObservationSchema
  const catalog = await resolveChampionCatalog();
  const sampleSpecs = catalog.slice(0, 3);
  for (const seat of ['B2', 'R3'] as const) {
    const frames = createScenarioObservations(sampleSpecs[0]!, seat);
    expect(frames).toHaveLength(6);
    for (const frame of frames) {
      expect(() => PlayerObservationSchema.parse(frame.observation)).not.toThrow();
    }
  }

  // pro_tactician passes multi-hero scenario smoke cleanly
  expect(smokeTestWorkspaceScenarios(WORKSPACE_TEMPLATES.pro_tactician, sampleSpecs, { seatId: 'B2' })).toMatchObject({
    ok: true,
    testedChampions: 3,
  });

  // Bug class 1: Hero specialist module crash (passes 100-tick basic smoke, caught by multi-hero smoke)
  const targetSlug = sampleSpecs[0]!.slug;
  const heroBugWs = {
    'index.js': `exports.createAgent = () => ({ onTick(ctx) { if (ctx.self.championId === '${targetSlug}') { const x = undefined; return x.rank; } return {}; } });`,
  };
  expect(smokeTestWorkspace(heroBugWs, 100).ok).toBe(true);
  const heroRes = smokeTestWorkspaceScenarios(heroBugWs, sampleSpecs, { seatId: 'B3' });
  expect(heroRes.ok).toBe(false);
  expect(heroRes.championId).toBe(targetSlug);

  // Bug class 2: Low-HP execute branch ReferenceError (passes basic smoke, caught in teamfight_execute)
  const executeBugWs = {
    'index.js': `exports.createAgent = () => ({ onTick(ctx) { const low = ctx.sense.visibleEnemies.find(e => e.hp / e.maxHp < 0.25); if (low) return execute(low); return {}; } });`,
  };
  expect(smokeTestWorkspace(executeBugWs, 100).ok).toBe(true);
  const execRes = smokeTestWorkspaceScenarios(executeBugWs, [sampleSpecs[0]!], { seatId: 'R3' });
  expect(execRes.ok).toBe(false);
  expect(execRes.scenario).toBe('teamfight_execute');
  expect(execRes.fault?.error).toContain('execute is not defined');

  // Bug class 3: Danger-branch Invalid tick action (passes basic smoke, caught in low_hp_danger)
  const invalidActionWs = {
    'index.js': `exports.createAgent = () => ({ onTick(ctx) { if (ctx.self.hp / ctx.self.maxHp < 0.25) return { cast: { slot: 'BOGUS_SLOT' } }; return {}; } });`,
  };
  expect(smokeTestWorkspace(invalidActionWs, 100).ok).toBe(true);
  const actionRes = smokeTestWorkspaceScenarios(invalidActionWs, [sampleSpecs[0]!], { seatId: 'B5' });
  expect(actionRes.ok).toBe(false);
  expect(actionRes.scenario).toBe('low_hp_danger');
  expect(actionRes.fault?.error).toContain('Invalid tick action');
});

it('frames the public evolution prompt around pure mechanics, role responsibilities, and non-binding style reference without fixed combat thresholds', async () => {
  const input = await evaluation();
  for (const [seatId, keyword] of [
    ['B1', 'Top lane'],
    ['B2', 'Jungle'],
    ['B3', 'Mid lane'],
    ['B4', 'Bot lane carry'],
    ['B5', 'Support'],
  ] as const) {
    const prompt = buildEvolutionPrompt({ ...input, seatId }, { pruneHeroFiles: true });
    expect(prompt).toContain(`Role responsibility — ${keyword}`);
    expect(prompt).toContain('Optional style reference tag (non-binding inspiration only');
    expect(prompt).toContain('No fixed HP thresholds or preset playstyles are imposed');
    expect(prompt).not.toContain('Blood Feat');
    expect(prompt).not.toContain('Do not stack retreat thresholds above 28% HP');
    expect(prompt).not.toContain('Chase exposed targets below 40% HP');
    expect(prompt).not.toContain('kills + assists are below 8');
    expect(prompt).not.toContain('Fight nearby contesting champions before starting a boss above 65% HP');
  }
});

it('injects the compact S16 item reference into S16 evolution prompts and summarizes item/gold/shop telemetry in diagnostics', async () => {
  const ref = buildS16ItemReference();
  expect(ref).toContain('hextech_gunblade(3000g):');
  expect(ref).toContain('protoplasm_harness(2500g):');
  expect(ref).toContain('bastionbreaker(3200g):');
  expect(ref).toContain('control_ward(75g):');
  expect(ref).toContain('world_atlas(400g):');
  expect(ref).toContain('runic_compass(400g):');
  expect(ref).toContain('bounty_of_worlds(400g):');
  expect(ref).toContain('(auto-quest-upgrade-only)');
  expect(ref).toContain('[lifeline,tear]');
  expect(ref).toContain('[boots]');
  for (const id of [...POTION_ITEM_IDS, ...ELIXIR_ITEM_IDS, ...KEYSTONE_IDS, ...JUNGLE_PET_IDS]) expect(ref).toContain(id);
  for (const rule of ['health_potion(50g):', 'refillable_potion(150g):', 'consume_health_potion',
    'consume_refillable_potion', 'consume_elixir', 'level_locked', 'refillableCharges', 'all six slots full',
    '169 S16 items & 11 exclusive groups', 'action.spellbookSwap', 'spellbookSwapCooldownTicks === 0',
    'voidgrub-1, voidgrub-2 and voidgrub-3', '8:00 (tick 9600)', '14:45 (17700)', '14:55 (17900)',
    'one permanent team stack (cap 3)', '8 * stacks', '15:00 (18000)', '17792–19190 HP', 'within 955',
    'ctx.self.voidgrubStacks', 'ctx.sense.voidgrubs', 'ctx.sense.objectiveBounties', 'ghost: 210s/4200 ticks',
    'teleport before 10:00 (tick < 12000) targets allied structures only', 'Baron buff shortens recall from 8s/160 ticks to 4s/80 ticks',
    'only AA deals damage', 'stealth takes 3 hits, control 4 hits, beacon 1 hit', 'blackout',
    'action.levelUpSkill', 'tauntedTicks', 'blindedTicks', 'suppressedTicks', 'polymorphedTicks', 'qss_cleanse']) expect(ref).toContain(rule);
  for (const id of ELIXIR_ITEM_IDS) expect(ref).toContain(id + '(500g):');

  const input = await evaluation();
  const legacy = buildEvolutionPrompt(input);
  for (const term of ['[S16 SHOP', 'action.spellbookSwap', 'objectiveBounties', 'voidgrubStacks', 'refillableCharges'])
    expect(legacy).not.toContain(term);
  expect(Buffer.byteLength(legacy, 'utf8')).toBeLessThan(200_000);
  const s16Input = { ...input, files: createLolBaselineWorkspace().files };
  const s16Prompt = buildEvolutionPrompt(s16Input, { pruneHeroFiles: true });
  expect(s16Prompt).toContain(ref);
  expect(s16Prompt).not.toContain('expand each $identifier');
  expect(JSON.stringify(JSON.parse(s16Prompt.split('\n').at(-1)!).files))
    .toBe(JSON.stringify(buildPrunedEvolutionFiles(s16Input).files));
  expect(s16Prompt).toContain('ctx.shop.getItem(id) for the full catalog and item stats');
  const smallPrompt = buildEvolutionPrompt({ ...input, files: { 'archetypes/diver.js': 'module.exports = {};' } });
  expect(smallPrompt).toContain(ref);
  for (const rule of ['outer/nexus 50g, inner/inhibitor 25g', '−15 resists and −10g/plate each minute 11–14', '100g/240 XP', '100g pool',
    '100 +22.5% bAD +13.5% AP +2.75% bHP', '220 +16% bAD +13% AP +13% bHP', '150 +25% bAD +15% AP +7% bHP',
    '+5% MS after 5s out of combat', '+50% MS for 6s on R (30s CD)', '25–50 true damage',
    '45% melee or 35% ranged', '13% less non-true damage', '12/20 at 20:00, 30/50 at 30:00 and 48/80 at 40:00'])
    expect(s16Prompt).toContain(rule);
  expect(s16Prompt).toContain('[S16 SHOP, VISION & SUPPORT COMPACT REFERENCE');
  expect(s16Prompt).toContain('ctx.shop provides getItem(id), goldNeeded(id), buildPath(id), listItems(tier?), exclusiveGroups(id), and canBuy(id,gold?)');
  expect(s16Prompt).toContain('swap_trinket');
  expect(s16Prompt).toContain('enemyScoreboard');
  expect(s16Prompt).toContain('80–100 CS@10');
  expect(s16Prompt).toContain('170–210 CS@20');
  expect(s16Prompt).toContain('250–310 CS@30');
  expect(s16Prompt).toContain('1-3-1, 4-1, or 5-man');
  expect(s16Prompt).toContain('m.nextHitTicks/m.nextHitDamage');
  expect(() => JSON.parse(s16Prompt.split('\n').at(-1)!)).not.toThrow();

  const req = await request();
  const sim = new DeterministicMockRiftSimulator();
  const res = sim.runMatch(req);
  const match = structuredClone(res.telemetry) as {
    -readonly [K in keyof typeof res.telemetry]: K extends 'seats'
      ? Record<keyof typeof res.telemetry.seats, { -readonly [P in keyof typeof res.telemetry.seats.B1]: typeof res.telemetry.seats.B1[P] }>
      : typeof res.telemetry[K];
  };
  match.seats.B1.deathTraces = [
    { deathTick: 10, killer: 'R1', trajectory: [{ tick: 10, position: { x: 1000, y: 1000 }, hp: 0 }],
      unusedSummoners: ['flash'], unusedActiveItems: ['zhonya_hourglass'], lastCast: 'Q', unspentGold: 1650 },
    { deathTick: 20, killer: 'R1', trajectory: [{ tick: 20, position: { x: 1000, y: 1000 }, hp: 0 }],
      unusedSummoners: [], unusedActiveItems: ['zhonya_hourglass', 'hextech_gunblade'], lastCast: 'E', unspentGold: 2450 },
  ];
  match.seats.B1.rejectedShopOps = [{ tick: 15, itemId: 'maw_of_malmortius', reason: 'exclusive_group' }];
  match.seats.B1.visionScore = 12;
  match.seats.R1.visionScore = 5;
  const diag = matchDiagnostics(match, res.replay);
  expect(diag.B1.avgUnspentGoldOnDeath).toBe(2050);
  expect(diag.B1.peakUnspentGoldOnDeath).toBe(2450);
  expect(diag.B1.unusedActiveItemCount).toBe(3);
  expect(diag.B1.unusedActiveItems).toEqual(['zhonya_hourglass', 'hextech_gunblade']);
  expect(diag.B1.rejectedShopOps).toEqual([{ tick: 15, itemId: 'maw_of_malmortius', reason: 'exclusive_group' }]);
  expect(diag.B1.visionScore).toBe(12);
  expect(diag.B1.opponentVisionScore).toBe(5);
  expect(diag.B1.opponentItemsBuilt).toEqual(diag.R1.itemsBuilt);
});

it('carries draft and playbook loadouts and individual grub kills through side swaps, coach evidence and hotfixes', async () => {
  const req = await request();
  const { replay, telemetry } = new DeterministicMockRiftSimulator().runMatch({ ...req, recordReplay: true });
  const report = MatchScrimTelemetrySchema.parse(telemetry);
  for (const seat of SEAT_IDS) report.seats[seat].trainingSeat = opponent(seat);
  const draft = { ...req.draft, assignments: { ...req.draft.assignments,
    B2: { ...req.draft.assignments.B2, keystone: 'conqueror' as const, junglePet: 'scorchclaw' as const },
  } };
  const stub = new StubEvolutionProvider();
  const input = { side: 'blue', seed: 1, gameNumber: 1, draft, reports: [] } as const;
  for (const reports of [[], [report]]) {
    const book = await stub.createPlaybook({ ...input, reports });
    expect(book.seatDirectives.B2).toMatchObject({ keystone: 'conqueror', junglePet: 'scorchclaw' });
    expect(book.seatDirectives.B1).not.toHaveProperty('junglePet');
  }
  const { playbooks } = req;
  const directive = { keystone: 'guardian', junglePet: 'mosstomper' } as const;
  const header = { ...replay!.header, draft, playbooks: {
    blue: { ...playbooks.blue, seatDirectives: { ...playbooks.blue.seatDirectives, B2: { ...playbooks.blue.seatDirectives.B2!, ...directive } } },
    red: { ...playbooks.red, seatDirectives: { ...playbooks.red.seatDirectives, R2: { ...playbooks.red.seatDirectives.R2!, ...directive } } },
  } };
  const events = (['blue', 'red', 'blue'] as const).map((creditedSide, i) => ({
    kind: 'epic_objective' as const, tick: 10050 + 107 * i, monster: 'voidgrubs' as const, monsterId: 'voidgrub-' + (i + 1),
    creditedSide, slayer: creditedSide === 'blue' ? 'B2' as const : 'R2' as const, stolen: i === 2, position: { x: 4000, y: 4000 },
  }));
  const evidence = { events: [...events, { kind: 'epic_objective' as const, tick: 24042, position: { x: 4000, y: 4000 },
    monster: 'baron' as const, creditedSide: 'red' as const, slayer: 'R4' as const, stolen: true }], economySamples: [] };
  expect(matchDiagnostics(report, evidence).R2).not.toHaveProperty('keystone');
  const diagnostics = matchDiagnostics(report, { ...evidence, header });
  expect(diagnostics.R2).toMatchObject({ physicalSeat: 'B2', keystone: 'conqueror', junglePet: 'scorchclaw',
    teamEpics: { allied: { voidgrubs: 2 }, enemy: { voidgrubs: 1 } } });
  expect(diagnostics.R2).toMatchObject({ voidgrubKills: 2, voidgrubSteals: 1, baronKills: 0 });
  expect(diagnostics.B2).toMatchObject({ physicalSeat: 'R2', ...directive, voidgrubKills: 1, voidgrubSteals: 0 });
  expect(diagnostics.B4).toMatchObject({ physicalSeat: 'R4', baronKills: 1, voidgrubSteals: 0 });
  const firstGrub = matchDiagnostics(report, { ...evidence, events: events.slice(0, 1) });
  expect([firstGrub.R2.teamEpics.allied.voidgrubs, firstGrub.B2.teamEpics.allied.voidgrubs]).toEqual([1, 0]);
  const coach = new CodexCliEvolutionProvider({ bin: 'fixture', runner: async (_bin, _args, prompt) => {
    const payload = JSON.parse(prompt.split('\n').at(-1)!);
    expect(prompt).toContain('one of the 17 V26.24 keystones');
    expect(prompt).not.toContain('16 S16 keystones');
    expect(payload.reports[0].seats).toContainEqual(expect.objectContaining({ trainingSeat: 'R2', keystone: 'conqueror',
      junglePet: 'scorchclaw', teamEpics: diagnostics.R2.teamEpics }));
    return JSON.stringify(header.playbooks.blue);
  } });
  await coach.createPlaybook({ ...input, reports: [report], diagnostics: [diagnostics] });
  const hotfix = buildEvolutionPrompt({ ...await evaluation(), seatId: 'R2', lastMatch: report, lastMatchDiagnostics: diagnostics });
  const { lastMatch } = JSON.parse(hotfix.split('\n').at(-1)!);
  expect(lastMatch.seats.R2).toMatchObject({ keystone: 'conqueror', junglePet: 'scorchclaw' });
  expect(lastMatch.teamEpics).toEqual(diagnostics.R2.teamEpics);
});

it('applies unique line-trimmed indentation fallback in applyEvolutionReply while rejecting ambiguous or absent matches', async () => {
  const baseInput = await evaluation();
  const input: EvolutionInput = {
    ...baseInput,
    files: {
      ...baseInput.files,
      'base.js': [
        'module.exports = (ctx, order) => {',
        'if (order.defense) {',
        'return { move: { mode: "stop" } };',
        '} else if (!order.atShop) {',
        'return { move: { mode: "path_to", target: order.anchor } };',
        '}',
        'const dup = 1;',
        'const dup = 1;',
        '};',
      ].join('\n') + '\n',
    },
  };
  const indentedPatch = JSON.stringify({
    summary: 'Relax spacing check when indented differently',
    notes: 'GLM-style 2-space patch against compacted file',
    edits: [{
      path: 'base.js',
      patches: [{
        search: '  } else if (!order.atShop) {\n    return { move: { mode: "path_to", target: order.anchor } };\n  }',
        replace: '  } else if (!order.atShop && order.anchor) {\n    return { move: { mode: "path_to", target: order.anchor } };\n  }',
      }],
    }],
  });
  const applied = applyEvolutionReply(input, indentedPatch);
  expect(applied.files['base.js']).toContain('} else if (!order.atShop && order.anchor) {');
  expect(applied.files['base.js']).not.toContain('} else if (!order.atShop) {');

  const wrappedInput: EvolutionInput = {
    ...baseInput,
    files: {
      ...baseInput.files,
      'survival.js': "function f() {\n  choose('ghostblade',() => foes.some(e => { const g=gapTo(e); return g >= 400 && g <= 1300; }),here);\n}\n",
    },
  };
  const wrappedPatch = JSON.stringify({
    summary: 'Match intra-line spacing and wrapped lines uniquely',
    expression: 'think',
    edits: [{
      path: 'survival.js',
      patches: [{
        search: "  choose('ghostblade', () => foes.some(e => {\n    const g = gapTo(e);\n    return g >= 400 && g <= 1300;\n  }), here);",
        replace: "  choose('ghostblade', () => foes.some(e => { const g = gapTo(e); return g >= 350 && g <= 1400; }), here);",
      }],
    }],
  });
  const appliedWrapped = applyEvolutionReply(wrappedInput, wrappedPatch);
  expect(appliedWrapped.files['survival.js']).toContain('g >= 350 && g <= 1400');

  const ambiguous = JSON.stringify({
    summary: 'Ambiguous patch',
    notes: 'Should throw',
    edits: [{ path: 'base.js', patches: [{ search: '  const dup = 1;', replace: '  const dup = 2;' }] }],
  });
  expect(() => applyEvolutionReply(input, ambiguous)).toThrow(/matched multiple locations/);

  const missing = JSON.stringify({
    summary: 'Missing patch',
    notes: 'Should throw',
    edits: [{ path: 'base.js', patches: [{ search: '  const absent = 99;', replace: '  const absent = 100;' }] }],
  });
  expect(() => applyEvolutionReply(input, missing)).toThrow(/not found/);

  const anchor = 'if (order.defense) {';
  const attempts = [
    [{ search: anchor + '\nwrong', replace: 'x' }],
    [{ search: anchor, replace: 'if (false) {' }, { search: anchor, replace: 'x' }],
  ];
  for (const [i, patches] of attempts.entries()) {
    const raw = JSON.stringify({ summary: 'Rejected edit', edits: [{ path: 'base.js', patches }] });
    let failure: unknown;
    try { applyEvolutionReply(input, raw); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(PatchSearchError);
    const error = failure as PatchSearchError;
    expect(error.message).toContain('base.js: patch ' + (i + 1));
    expect(error.message).not.toContain(anchor);
    expect(error.retryHint).toContain(i === 0 ? 'Original base.js near line 2' : 'preceding edits');
    expect(input.files['base.js']).toContain(anchor);
  }
});
