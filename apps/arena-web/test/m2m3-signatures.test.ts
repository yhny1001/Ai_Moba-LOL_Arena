// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Scene, Vector3, WebGLRenderer, type Mesh } from 'three';
import { expect, it, vi } from 'vitest';
import { CompanionKindSchema, packMatchReplay, type ReplayEvent, type SeatId, type SkillSlot } from '@arena/protocol';
import { LOL_CATALOG, LOL_M1_CATALOG } from '../../../packages/hero-catalog/src/index.js';
import { bySeat, CATALOG, S16_CATALOG, resolveChampion, seasonPool, spectatorPool } from '../src/data/catalog.js';
import { statAtLevel } from '../src/data/champion-profile.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { unpackStageReplay } from '../src/services/stageReplay.js';
import { Battlefield } from '../src/stage/battlefield.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';
import { synthesizeCue } from '../src/stage/designedSound.js';
import { audioAssetPath } from '../src/stage/audioContracts.js';
import { extractAudioPlan } from '../src/stage/exportAudioPlan.js';
import { drawSignature, signatureForCast, signatureStyles } from '../src/stage/signatureVfx.js';
import { forEachCombatCue } from '../src/stage/stageAudioBridge.js';
import { WorldMarkTimeline } from '../src/stage/worldLabels.js';
import { HeroDossier } from '../src/views/CodexEncyclopediaView.js';
import { recordStarGame } from './world-replay-fixture.js';

vi.mock('three', async original => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {}; extensions = { has: () => false };
    setPixelRatio() {} setSize() {} render() {} dispose() {} forceContextLoss() {}
  },
}));

const stars = {
  karthus: 'karthus_requiem',
  azir: 'azir_phalanx',
  aurelion_sol: 'asol_falling_star',
  gangplank: 'gangplank_barrage',
  fiddlesticks: 'fiddle_crowstorm',
  malzahar: 'malzahar_grasp',
  zilean: 'zilean_chronoshift',
  taric: 'taric_radiance',
  kayle: 'kayle_judgment',
  ksante: 'ksante_all_out',
  qiyana: 'qiyana_supreme',
  kalista: 'kalista_fate',
  mel: 'mel_golden_eclipse',
  zaahen: 'zaahen_absolution',
  yunara: 'yunara_transcend',
  locke: 'locke_purgatory',
  darius: 'darius_guillotine', malphite: 'malphite_meteor', aatrox: 'aatrox_worldender', lee_sin: 'lee_kick',
  pyke: 'pyke_cross', yasuo: 'yasuo_last_breath', orianna: 'orianna_vortex', zed: 'zed_cross', vayne: 'vayne_final_hour',
  caitlyn: 'caitlyn_sight', thresh: 'thresh_prison', lux: 'lux_laser', garen: 'garen_justice', ornn: 'ornn_ram',
  renekton: 'renekton_dominus', nasus: 'nasus_fury', riven: 'riven_windslash', jarvan_iv: 'jarvan_cataclysm',
  amumu: 'amumu_curse', ahri: 'ahri_spirit', annie: 'annie_tibbers', xerath: 'xerath_barrage', galio: 'galio_arrival',
  ezreal: 'ezreal_barrage', ashe: 'ashe_arrow', jinx: 'jinx_rocket', lucian: 'lucian_culling', jhin: 'jhin_curtain',
  blitzcrank: 'blitz_static_field', braum: 'braum_fissure', leona: 'leona_solar', katarina: 'katarina_lotus',
  yone: 'yone_fate', miss_fortune: 'mf_bullet_time',
} as const;
const games = [recordStarGame(1), recordStarGame(2)];

it('renders official dossiers, fixed-point levels and spell ranks for the entire frozen roster', () => {
  expect(S16_CATALOG).toHaveLength(166);
  expect(seasonPool(CATALOG)).toEqual(S16_CATALOG);
  for (const spec of LOL_CATALOG) expect(resolveChampion(spec.slug, [])).toEqual(spec);
  const legacy = CATALOG[0]!;
  const pyke = resolveChampion('pyke', [{ ...legacy, slug: 'pyke' }])!;
  const html = renderToStaticMarkup(createElement(HeroDossier, { hero: pyke }));
  for (const text of ['透骨尖钉', '涌泉之恨', pyke.kit.R.description, 'P15', '灵巧双持']) expect(html).toContain(text);
  expect(html).not.toMatch(/经纬错锋|穿梭刺/);
  const darius = resolveChampion('darius', [])!;
  expect(renderToStaticMarkup(createElement(HeroDossier, { hero: darius }))).toContain('诺克萨斯断头台');
  for (let level = 1; level <= 18; level++) {
    const n = level - 1, growth = n * (0.7025 + 0.0175 * n);
    expect(statAtLevel(pyke, 'magicResist', level)).toBe(pyke.baseStats.magicResist + Math.round(pyke.growthPerLevelCenti!.magicResist * growth / 100));
    const attackRate = pyke.baseAttackSpeedBps! + pyke.attackSpeedRatioBps! * pyke.attackSpeedGrowthBps! * growth / 10000;
    expect(statAtLevel(pyke, 'attacksPerThousandTicks', level)).toBe(Math.round(attackRate / 200));
  }
  const garen = resolveChampion('garen', [])!;
  expect(garen.kit.R.name).toBe('德玛西亚正义');
  expect(garen.resourceType).toBe('none');
  // A newly published spec replaces every preview field in a running client.
  const published = { ...pyke, slug: 'garen', lolChampionKey: '86', kit: { ...pyke.kit, R: { ...pyke.kit.R, name: garen.kit.R.name } } };
  const next = [...LOL_CATALOG.filter(h => h.slug !== 'garen'), published];
  const pool = spectatorPool(CATALOG, next);
  expect(pool.find(h => h.slug === 'garen')).toEqual(published);
  expect(resolveChampion(legacy.slug, pool)).toEqual(legacy);
});

it('dispatches all 50 ultimates and Rocket Grab by slug and override with distinct geometry, PCM, MP3 and export cues', () => {
  const cases = Object.entries(stars).map(([slug, id]) => ({ slug, id, slot: 'R' as SkillSlot }));
  const signatures = [...cases, { slug: 'blitzcrank', id: 'blitz_grab' as const, slot: 'Q' as const }];
  const traces = new Set<string>(), assets = new Set<string>(), voices = new Set<string>();
  const replay = games[0]!.replay;
  for (const { slug, id, slot } of signatures) {
    const h = resolveChampion(slug, [])!, skill = h.kit[slot];
    expect(signatureForCast({ ...h, kit: { ...h.kit, [slot]: { ...skill, vfxOverride: undefined } } }, slot, 0)).toBe(id);
    expect(signatureForCast({ ...h, slug: 'foreign_slug', kit: { ...h.kit, [slot]: { ...skill, vfxOverride: id } } }, slot, 0)).toBe(id);
    const brush = { line: vi.fn(), ring: vi.fn(), chip: vi.fn() };
    for (const age of [2, 8, 15]) drawSignature(id, { brush, from: new Vector3(), to: new Vector3(1,.1,-.2),
      age, radius: .8, heading: .5, stage: 0 });
    const trace = JSON.stringify([brush.line.mock.calls, brush.ring.mock.calls, brush.chip.mock.calls]);
    expect(trace).not.toContain('null');
    traces.add(trace);
    const cue = ('sig_' + id) as `sig_${typeof id}`;
    const pcm = synthesizeCue(cue);
    expect(pcm.some(v => Math.abs(v) > .25)).toBe(true);
    voices.add(createHash('sha256').update(new Uint8Array(pcm.buffer)).digest('hex'));
    const asset = audioAssetPath(cue), file = readFileSync(new URL('../public/assets/audio/' + asset, import.meta.url));
    expect(file.byteLength).toBeGreaterThan(1500);
    assets.add(createHash('sha256').update(file).digest('hex'));
    const event: ReplayEvent = { kind: 'cast', slot, seatId: 'B1', position: { x: 7900, y: 8000 }, tick: 22 };
    const index = new ReplayIndex({ ...replay, events: [event], highlights: [] });
    const plan = extractAudioPlan(index, bySeat(() => h), [{ startTick: 20, endTick: 25, speed: 1, outputStartSec: 0 }],
      { camera: 'aerial', fps: 20 });
    expect(plan.cues.filter(c => c.asset === asset)).toHaveLength(1);
  }
  for (const set of [traces, voices, assets]) expect(set.size).toBe(signatures.length);
});

it('reconstructs Pyke’s absolute execute threshold from the current and archived R definitions', () => {
  const { replay } = games[1]!;
  const lineup = bySeat(id => resolveChampion(replay.header.roster[id].championId, [])!);
  const pyke = lineup.B2, execute = pyke.kit.R.primitives.find(p => p.id === 'P15')!;
  const prior = replay.events.find(e => e.kind === 'hero_stats' && e.seatId === 'B2')!;
  if (prior.kind !== 'hero_stats') throw new Error('Pyke hero stats missing from recorder');
  const tick = replay.header.durationTicks;
  const inventory = [{ itemId: 'edge_of_night' as const, cooldownTicks: 0 }, null, null, null, null, null];
  const enemies = replay.events.filter(e => e.kind === 'hero_stats' && e.seatId === 'R4');
  const target = new ReplayIndex(replay).stats.R4.at(-1)!;
  const archived = { ...pyke, kit: { ...pyke.kit, R: { ...pyke.kit.R, primitives: pyke.kit.R.primitives.map(p => p === execute
    ? { ...execute, damage: { ...execute.damage, baseByLevelByRank: undefined, lethalityBpsByRank: undefined } } : p) } } };
  for (const [level, base] of [[6, 250], [9, 370], [11, 430], [18, 550]] as const) {
    const event = { ...prior, tick, level, skills: { ...prior.skills, R: { ...prior.skills.R, rank: 1 } }, inventory };
    const index = new ReplayIndex({ ...replay, events: [...enemies, event], highlights: [] });
    for (const design of [pyke, archived]) {
      const marks = new WorldMarkTimeline(index, { ...lineup, B2: design });
      // Edge of Night supplies 50 AD, 300 HP (21 more AD for Pyke) and 15 lethality, plus 11 AD from jungle adaptive force shards.
      expect(marks.sample('R4', tick, .01).execute).toBe((base + Math.floor(82 * .8 + 15 * 1.5)) / target.maxHp);
    }
  }
});

it('draws the two recorder packages through ReplayIndex, StagePresentation and Battlefield including seek and despawn', () => {
  const render = vi.spyOn(WebGLRenderer.prototype, 'render');
  const seen = new Set<string>(), events = new Set<string>();
  try {
    for (const { replay, ultimateTicks, propsTick, pykePower } of games) {
      const index = new ReplayIndex(replay), wire = packMatchReplay(replay);
      expect(new ReplayIndex(unpackStageReplay(wire.manifest, wire.frameData)).companions).toEqual(index.companions);
      const lineup = bySeat(id => resolveChampion(replay.header.roster[id].championId, [])!);
      if (pykePower !== undefined) {
        const marks = new WorldMarkTimeline(index, lineup);
        expect(marks.sample('R4', replay.header.durationTicks, .01).execute).toBe(pykePower / index.stats.R4.at(-1)!.maxHp);
      }
      const canvas = document.createElement('canvas');
      Object.defineProperties(canvas, { clientWidth: { value: 1440 }, clientHeight: { value: 810 } });
      const stage = new Battlefield(canvas, index, lineup, () => {});
      const sample = vi.spyOn(stage.presentation, 'sample');
      const draw = (t: number) => stage.draw(t, 1 / 60, 'aerial', 'B1', index.frame(t));
      try {
        draw(propsTick);
        const scene = render.mock.lastCall![0] as Scene;
        if (lineup.B1.slug === 'zed') {
          expect(new Set([...index.companions.values()].map(c => c.companionKind))).toEqual(new Set(CompanionKindSchema.options));
          for (const prop of index.companions.values()) {
            if (!index.frame(propsTick)[index.ids.get(prop.id)!]) continue;
            const mesh = scene.getObjectByProperty('name', (prop.owner[0] === 'B' ? 'blue-' : 'red-') + prop.companionKind);
            expect(mesh?.userData.entityId).toBe(prop.id);
            expect(mesh?.visible).toBe(true);
          }
          const shadow = scene.getObjectByName('blue-shadow')!;
          const owner = scene.getObjectByName(replay.header.roster.B1.family)!;
          expect(shadow.getObjectByName('armR')!.quaternion.equals(owner.getObjectByName('armR')!.quaternion)).toBe(true);
          expect((shadow.getObjectByName('cheeks') as Mesh).geometry.getAttribute('color').array).toEqual(
            (owner.getObjectByName('cheeks') as Mesh).geometry.getAttribute('color').array);
          draw(42);
          expect(scene.getObjectByName('blue-pet')).toBeUndefined();
          draw(propsTick);
          expect(scene.getObjectByName('blue-pet')?.visible).toBe(true);
        }
        for (const [seat, tick] of ultimateTicks) {
          const hero = lineup[seat], id = stars[hero.slug as keyof typeof stars];
          const paint = vi.spyOn(signatureStyles[id], 'draw');
          draw(tick + .25);
          expect(paint, hero.slug).toHaveBeenCalled();
          expect(sample.mock.results.at(-1)!.value.heroes[seat]?.layered?.input.binding?.style, hero.slug).toBe(hero.kit.R.anim!.style);
          paint.mockRestore();
          seen.add(hero.slug);
        }
        for (const event of replay.events) {
          if (!['missile_hit','missile_blocked','mark_proc','airborne','transform','emote'].includes(event.kind)) continue;
          const frame = draw(event.tick + .5);
          events.add(event.kind);
          if (event.kind === 'airborne')
            expect(sample.mock.results.at(-1)!.value.heroes[event.targetId as SeatId]?.layered?.input.gait).toBe('airborne_float');
          if (event.kind === 'emote' && event.emote === 'mastery')
            expect(scene.getObjectByName(replay.header.roster[event.seatId].family)?.getObjectByName('mastery_badge')?.visible).toBe(true);
          if (event.kind === 'transform' && event.gear?.id === 'aatrox_wings' && event.active)
            expect(scene.getObjectByName('aatrox_wings')?.visible).toBe(true);
          if (event.kind === 'missile_hit' || event.kind === 'missile_blocked' || event.kind === 'mark_proc') {
            const cues: string[] = [];
            forEachCombatCue(index, lineup, event.tick - 1, event.tick, frame, cue => cues.push(cue));
            if (event.kind === 'missile_blocked') expect(cues).toContain('missile_parry');
            if (event.kind === 'missile_hit') expect(cues.some(cue => cue.startsWith('hit_') || cue === 'skill_hit')).toBe(true);
            if (event.kind === 'mark_proc' && event.markId === 'death_mark') expect(cues).toContain('sig_zed_detonate');
          }
        }
      } finally { stage.dispose(); }
    }
    expect(seen).toEqual(new Set(LOL_M1_CATALOG.map(h => h.slug)));
    expect(events.size).toBe(6);
  } finally { vi.restoreAllMocks(); }
}, 30_000);

it('restores temporary props and overlapping spirit and passenger intervals when scrubbing backwards', () => {
  const replay = games[0]!.replay, position = { x: 7900, y: 8000 };
  const events: ReplayEvent[] = [
    { kind: 'transform', tick: 10, seatId: 'B1', formId: 'death_defied', active: true, position },
    { kind: 'transform', tick: 18, seatId: 'B2', hostId: 'B3', formId: 'fate_call', active: true, position },
    { kind: 'transform', tick: 21, seatId: 'B2', formId: 'other_form', active: true, position },
    { kind: 'transform', tick: 38, seatId: 'B2', formId: 'fate_call', active: false, position },
    { kind: 'transform', tick: 150, seatId: 'B1', formId: 'death_defied', active: false, position },
  ];
  const wire = packMatchReplay({ ...replay, entities: [...replay.entities,
    { id: 'orb-91001', owner: 'B3', kind: 'summon', summonKind: 'beacon', variant: 'brush', radius: 190 },
    { id: 'orb-91002', owner: 'B3', kind: 'summon', summonKind: 'beacon', variant: 'spell_shard' },
  ], events, highlights: [] });
  const index = new ReplayIndex(unpackStageReplay(wire.manifest, wire.frameData));
  expect(index.companions.get(index.ids.get('orb-91001')!)).toMatchObject({ variant: 'brush', radius: 190 });
  expect(index.companions.get(index.ids.get('orb-91002')!)).toMatchObject({ variant: 'spell_shard' });
  const stage = new StagePresentation(index, bySeat(id => resolveChampion(replay.header.roster[id].championId, [])!));
  stage.near = () => true;
  for (const tick of [149, 151, 10, 20, 38, 32, 9]) {
    const { heroes } = stage.sample(tick, 1 / 60, 'aerial', 'B1', index.frame(tick), 1280, 720);
    expect(heroes.B1?.spirit ?? false).toBe(tick >= 10 && tick < 150);
    if (tick >= 18 && tick < 38) expect(heroes.B2?.visible).toBe(false);
    expect(!!index.activeForm('B1', 'death_defied', tick)).toBe(tick >= 10 && tick < 150);
    expect(index.activeForm('B2', 'fate_call', tick)?.hostId).toBe(tick >= 18 && tick < 38 ? 'B3' : undefined);
  }
});

it('renders Anivia cryo-egg rebirth, Zac 4-blob split, Sion/Kog frenzy tint, and Ornn Brittle 2nd-AA slam + 2-stage live R ram in 3D Battlefield', async () => {
  const { RiftWorld } = await import('../../../packages/rift-sim/src/index.js');
  const { applyDraftSelection, createDraftState, generateHeuristicPlaybook, lockDraft } = await import(
    '../../../packages/hero-catalog/src/index.js'
  );
  const { DRAFT_STEPS, SEAT_IDS: ALL_SEATS } = await import('@arena/protocol');

  // Build a real recorded match with Ornn (B1), Zac (B2), Anivia (B3), Kog'Maw (B4), Sion (B5) vs 5 opponents.
  const lineupSlugs = ['ornn', 'zac', 'anivia', 'kog_maw', 'sion', 'darius', 'lee_sin', 'ahri', 'caitlyn', 'thresh'];
  const restBans = LOL_CATALOG.filter((h) => !lineupSlugs.includes(h.slug)).map((h) => h.slug);
  let draftState = createDraftState({ fearlessDraft: false });
  let banIdx = 0;
  const pickIdx = { blue: 0, red: 5 };
  for (const step of DRAFT_STEPS) {
    const slug = step.action === 'ban' ? restBans[banIdx++]! : lineupSlugs[pickIdx[step.side]++]!;
    draftState = applyDraftSelection(draftState, slug, LOL_CATALOG);
  }
  const assignments = bySeat((_, i) => ({
    championId: lineupSlugs[i]!,
    summonerSpells: i % 5 === 1 ? (['flash', 'smite'] as const) : (['flash', 'cleanse'] as const),
  }));
  const locked = lockDraft(draftState, { catalog: LOL_CATALOG, assignments });
  const playbooks = {
    blue: generateHeuristicPlaybook('blue', locked, LOL_CATALOG),
    red: generateHeuristicPlaybook('red', locked, LOL_CATALOG),
  };
  const idleSeats = { onTick: () => ({ action: {}, elapsedMs: 0 }) };
  const w = new RiftWorld({
    matchId: 'stage-passive-vfx',
    seed: 16231,
    draft: locked,
    playbooks,
    catalog: LOL_CATALOG,
    seats: idleSeats,
    recordReplay: true,
  });
  for (const [i, id] of ALL_SEATS.entries()) {
    const hero = w.heroes[id];
    w.place(hero, { x: 7000 + (i % 5) * 260, y: i < 5 ? 7900 : 8200 });
    for (const s of ['Q', 'W', 'E', 'R'] as const) hero.skills[s].rank = 1;
  }
  const ornnHero = w.heroes.B1;
  const zacHero = w.heroes.B2;
  const aniviaHero = w.heroes.B3;
  const sionHero = w.heroes.B5;
  const victim = w.heroes.R1;
  w.place(ornnHero, { x: 7600, y: 8000 });
  w.place(victim, { x: 7770, y: 8000 });
  w.fog.refresh();

  // 1) Ornn W -> Brittle mark -> AA clap knockback ('slash_heavy'), plus R1 incoming ram -> R2 redirected headbutt ('headbutt_ram')!
  expect(w.skills.cast(ornnHero, { slot: 'W', targetPos: victim.position })).toBe(true);
  for (let i = 0; i < 16; i++) w.step(idleSeats);
  const brittleAaTick = w.tick;
  expect(w.skills.cast(ornnHero, { slot: 'AA', targetUnitId: victim.id })).toBe(true);
  for (let i = 0; i < 8; i++) w.step(idleSeats);

  const r1Tick = w.tick;
  expect(w.skills.cast(ornnHero, { slot: 'R', targetPos: victim.position })).toBe(true);
  let r2Tick = -1;
  for (let i = 0; i < 55; i++) {
    w.step(idleSeats);
    if (r2Tick < 0 && (ornnHero.skills.R.recastUntil ?? 0) > w.tick && w.skills.cast(ornnHero, { slot: 'R', targetPos: victim.position })) {
      r2Tick = w.tick;
    }
  }
  expect(r2Tick).toBeGreaterThan(r1Tick + 25);

  // 2) Trigger Anivia Eggnivia, Zac 4-blob split, and Sion zombie frenzy at a known tick, then advance past 120t rebirth!
  const deathTriggerTick = w.tick;
  w.damage(victim, aniviaHero, 99999, 'true');
  w.damage(victim, zacHero, 99999, 'true');
  w.damage(victim, sionHero, 99999, 'true');
  for (let i = 0; i < 130; i++) w.step(idleSeats);

  // Finish match so recorder flushes complete replay.
  w.structures.find((s) => s.id === 'red-nexus')!.hp = 0;
  w.step(idleSeats);
  const replay = w.output().replay!;
  const wire = packMatchReplay(replay);
  const index = new ReplayIndex(unpackStageReplay(wire.manifest, wire.frameData));
  const lineup = bySeat((id) => resolveChampion(replay.header.roster[id].championId, [])!);
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 1440 }, clientHeight: { value: 810 } });
  const stage = new Battlefield(canvas, index, lineup, () => {});
  stage.presentation.near = () => true;
  const sample = vi.spyOn(stage.presentation, 'sample');
  const ramPaint = vi.spyOn(signatureStyles.ornn_ram, 'draw');

  try {
    // Verify Ornn Brittle 2nd-AA plays heavy slam ('slash_heavy')!
    stage.draw(brittleAaTick + 1, 1 / 60, 'aerial', 'B1', index.frame(brittleAaTick + 1));
    expect(sample.mock.results.at(-1)!.value.heroes.B1?.layered?.input.binding?.style).toBe('slash_heavy');

    // Verify Ornn R1 draws live incoming horned magma ram with missileHead once inside camera view, and R2 plays 'headbutt_ram' & draws stage 1 redirected ram!
    ramPaint.mockClear();
    stage.draw(r2Tick - 6, 1 / 60, 'aerial', 'B1', index.frame(r2Tick - 6));
    expect(ramPaint).toHaveBeenCalled();
    expect(ramPaint.mock.calls.at(-1)![0].missileHead).toBeDefined();
    expect(ramPaint.mock.calls.at(-1)![0].stage).toBe(0);

    ramPaint.mockClear();
    stage.draw(r2Tick + 2, 1 / 60, 'aerial', 'B1', index.frame(r2Tick + 2));
    expect(sample.mock.results.at(-1)!.value.heroes.B1?.layered?.input.binding?.style).toBe('headbutt_ram');
    expect(ramPaint).toHaveBeenCalled();
    expect(ramPaint.mock.calls.at(-1)![0].missileHead).toBeDefined();
    expect(ramPaint.mock.calls.at(-1)![0].stage).toBe(1);

    // Verify during rebirth window: Anivia is in Cryo-Egg (egg=true, rig hidden, HP bar head visible), Zac is split (split=true, no gold stasis), Sion is in crimson zombie frenzy (frenzy=true)!
    const midRebirth = deathTriggerTick + 30;
    const frameOverlay = stage.draw(midRebirth, 1 / 60, 'aerial', 'B3', index.frame(midRebirth));
    const sampledMid = sample.mock.results.at(-1)!.value.heroes;
    expect(sampledMid.B3?.egg).toBe(true);
    expect(frameOverlay.heads.B3.visible).toBe(true);
    expect(sampledMid.B2?.split).toBe(true);
    expect(sampledMid.B2?.stasis).toBeUndefined();
    expect(sampledMid.B5?.frenzy).toBe(true);

    // Verify after 120t rebirth: Anivia and Zac hatch/reform back to normal visible rigs!
    const postRebirth = deathTriggerTick + 125;
    stage.draw(postRebirth, 1 / 60, 'aerial', 'B3', index.frame(postRebirth));
    const sampledPost = sample.mock.results.at(-1)!.value.heroes;
    expect(sampledPost.B3?.egg).toBe(false);
    expect(sampledPost.B3?.dead).toBe(false);
    expect(sampledPost.B2?.split).toBe(false);
    expect(sampledPost.B2?.dead).toBe(false);
  } finally {
    ramPaint.mockRestore();
    stage.dispose();
  }
});
