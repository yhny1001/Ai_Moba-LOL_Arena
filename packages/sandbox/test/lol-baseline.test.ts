import {runInNewContext} from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ChampionArchetypeSchema, HeroKitMetadataSchema, LolSnapshotSchema, MatchInitContextSchema, PlayerObservationSchema, RIFT_MAP_SPEC, SEAT_FUEL_STEPS, SEAT_IDS, WORKSPACE_FILE_LIMIT_BYTES, WORKSPACE_LIMIT_BYTES } from '@arena/protocol';
import type { ItemId, SeatId, TickAction, TickContext } from '@arena/protocol';
import { isRiftTickContext } from '@arena/rift-sim';
import { arena } from '../../rift-sim/test/fixtures.js';
import { requireLolChampion } from '../../hero-catalog/src/index.js';
import snapshot from '../../hero-catalog/src/lol/frozen.mjs';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, M1_ARCHETYPES, SeatRuntime, SeatWorkspace, smokeTestWorkspace, WORKSPACE_TEMPLATES } from '../src/index.js';

const workspace = createLolBaselineWorkspace();
const geo = { range:900, radius:0, width:0, angleDeg:0, projectileSpeed:0, castDelayTicks:0, blockedByMinions:false, canPierceTerrain:false };
const damage = { type:'true', base:100, perRank:0, attackDamageBps:0, abilityPowerBps:0 } as const;
function fight(slug: string) {
  const obs = PlayerObservationSchema.parse(createSmokeObservation('B1',18000));
  const h = obs.self;
  Object.assign(h,{championId:slug,position:{x:8000,y:8000},attackWindupTicks:0,level:11});
  h.skills.R.rank = 2;
  for (const ally of obs.allies) ally.position = {...h.position};
  obs.sense.visibleEnemies = [{id:'R1',seatId:'R1',championId:'opponent',hp:500,maxHp:600,shield:0,
    mana:200,maxMana:200,level:10,velocity:{x:0,y:0},position:{x:8300,y:8000},observedCasts:[]}];
  return obs;
}
type Frame = ReturnType<typeof fight>;
const mark = (sourceSeat: SeatId = 'B1', stacks = 1) => ({sourceSeat,stacks,maxStacks:5,expiresTick:18100});
function step(vm: SeatRuntime, obs: Frame, helpers = createSdkHelpers(obs)) {
  const result = vm.onTick({...obs,...helpers});
  expect(result.error).toBeUndefined();
  expect(result.fuelUsed).toBeGreaterThan(0);
  expect(result.fuelUsed).toBeLessThan(SEAT_FUEL_STEPS);
  return result;
}
function start(vm: SeatRuntime, obs: Frame) {
  expect(vm.onMatchStart({matchId:'lol-test',seatId:obs.self.seatId,championId:obs.self.championId,
    myHeroSpec:obs.myHeroSpec,playbook:obs.playbook}).error).toBeUndefined();
}
const secondEnemy = (obs: Frame, x: number) => obs.sense.visibleEnemies.push({
  ...obs.sense.visibleEnemies[0]!,id:'R2',seatId:'R2',position:{x,y:8000},
});

const archives = fileURLToPath(new URL('../../../data/base-strategies/', import.meta.url));
const trainedSeasons = readdirSync(archives).filter(name => /^worlds-s16-v[4-7]-/.test(name));
it.skipIf(trainedSeasons.length === 0).each(trainedSeasons.length ? trainedSeasons : ['none'])('%s buys a ring on M4 Azir through a trained mid-lane workspace', async season => {
  const folder = join(archives, season, 'B3-claude', 'latest');
  const paths = readdirSync(folder, {recursive:true, encoding:'utf8'}).filter(path => path.endsWith('.js'));
  const vm = new SeatRuntime(SeatWorkspace.fromFiles(Object.fromEntries(paths.map(path => [path.replaceAll('\\', '/'),readFileSync(join(folder,path),'utf8')]))));
  const obs = PlayerObservationSchema.parse(createSmokeObservation('B3'));
  Object.assign(obs.self,{championId:'azir',lolRules:true,gold:500});
  try {
    start(vm,obs);
    expect(step(vm,obs).action.shopOp).toEqual({op:'buy',itemId:'dorans_ring'});
  } finally { await vm.close(); }
});

it.each([['caitlyn','dorans_blade',450],['lux','dorans_ring',400],['malphite','dorans_shield',450], ['azir','dorans_ring',400], ['taric','dorans_ring',400], ['kalista','dorans_blade',450], ['tahm_kench','dorans_shield',450]] as const)('buys the opening item for %s', (slug, item, gold) => {
  const obs = PlayerObservationSchema.parse(createSmokeObservation()), vm = new SeatRuntime(workspace);
  Object.assign(obs.self, { championId:slug, lolRules:true, gold });
  try {
    start(vm,obs);
    expect(createSdkHelpers(obs).shop.getItem('infinity_edge').gold).toBe(3500);
    expect(step(vm,obs).action.shopOp).toEqual({op:'buy',itemId:item});
    obs.self.inventory[0] = {itemId:item,cooldownTicks:0};
    step(vm,obs);
    obs.self.inventory[0] = null;
    expect(step(vm,obs).action.shopOp).not.toEqual({op:'buy',itemId:item});
  } finally { void vm.close(); }
});

it('holds its attack on a safe camp when an ally sees an enemy in another lane', () => {
  const obs = PlayerObservationSchema.parse(createSmokeObservation('B2',1100)), vm = new SeatRuntime(workspace);
  const camp = RIFT_MAP_SPEC.camps.find(c => c.kind === 'blue_buff' && c.side === 'blue')!;
  Object.assign(obs.self, {championId:'lee_sin',lolRules:true,gold:2200,attackWindupTicks:0,position:camp.position});
  obs.self.inventory[0] = {itemId:'dorans_blade',cooldownTicks:0};
  obs.sense.monsters = [{id:camp.id,kind:camp.kind,homeSide:camp.side,position:camp.position,hp:1200,maxHp:2300,respawnTicksRemaining:0}];
  obs.sense.visibleEnemies = [{...fight('zed').sense.visibleEnemies[0]!,position:{x:8000,y:8000}}];
  try {
    start(vm,obs);
    expect(step(vm,obs).action).toMatchObject({move:{mode:'stop'},cast:{slot:'AA',targetUnitId:camp.id}});
    obs.self.stats.attackRange = 650;
    obs.self.position = {x:camp.position.x+551,y:camp.position.y};
    expect(step(vm,obs).action.move).toEqual({mode:'path_to',target:camp.position});
    obs.self.position.x--;
    expect(step(vm,obs).action.move).toEqual({mode:'stop'});
    // A pulled monster's visible position follows its target. Its leash stays at the map spawn.
    obs.sense.monsters[0]!.position = { x: camp.position.x+575, y: camp.position.y };
    obs.self.position.x += 35;
    const reposition = step(vm,obs).action;
    expect(reposition.move).toEqual({ mode: 'path_to', target: camp.position });
    expect(reposition.cast).toBeUndefined();
  } finally { void vm.close(); }
});

it.each(['xerath','varus','pantheon','vi','sion','pyke'])('releases %s Q at its observed charge range', slug => {
  const obs = fight(slug), vm = new SeatRuntime(workspace);
  obs.myHeroSpec.Q.primitives = [{...geo,id:'P11',kind:'CHANNEL_SNIPE',minRange:300,range:1000,width:70,projectileSpeed:80,
    minChargeTicks:4,maxChargeTicks:20,selfSlowBps:2000,damage}];
  Object.assign(obs.self.skills.Q,{charging:true,chargeTicks:11,cooldownTicks:80});
  obs.self.mana = 0;
  const enemy = obs.sense.visibleEnemies[0]!;
  enemy.position.x = 8650;
  try {
    expect(step(vm,obs).action.cast?.slot).not.toBe('Q');
    obs.self.skills.Q.chargeTicks = 12;
    expect(step(vm,obs).action.cast).toEqual({slot:'Q',targetPos:enemy.position,targetUnitId:enemy.id});
    obs.self.skills.Q.charging = false;
    expect(step(vm,obs).action.cast?.slot).not.toBe('Q');
  } finally { void vm.close(); }
});

it.each([['lee_sin','Q'],['thresh','Q'],['pyke','R'],['yasuo','R']] as const)(
  'keeps %s from committing to a marked or executable target beneath an uncovered turret', (slug,slot) => {
    const obs = fight(slug), vm = new SeatRuntime(workspace);
    const enemy = obs.sense.visibleEnemies[0]!;
    enemy.hp = 5; enemy.marks = {sonic_wave:mark(),thresh_q:mark()}; enemy.airborneTicks = 5;
    obs.self.skills.Q.recastUntil = obs.tick+10;
    secondEnemy(obs,8150); // An exposed alternative still lets specialist micro run.
    obs.sense.visibleEnemies[1]!.marks = {}; obs.sense.visibleEnemies[1]!.airborneTicks = 0;
    obs.sense.visibleEnemies[1]!.hp = 500;
    obs.sense.structures = [{id:'red-top-outer',kind:'turret',tier:'outer',lane:'top',side:'red',hp:5000,maxHp:5000,
      position:{x:9100,y:8000},aggroTargetId:null,platesRemaining:5}];
    try {
      expect(step(vm,obs).action.cast ?? {}).not.toMatchObject({slot,targetUnitId:enemy.id});
      obs.sense.structures[0]!.position.x = 8650;
      const retreat = step(vm,obs).action;
      expect(retreat.intentTag).toBe('脱离防御塔');
      expect(retreat.cast?.slot).not.toBe(slot);
    } finally { void vm.close(); }
  });

it('uses observed inventory, ranked ratios and the S16 critical scaling mode in offline estimates', () => {
  const obs = fight('varus'), enemy = obs.sense.visibleEnemies[0]!;
  obs.self.lolRules = true;
  Object.assign(obs.self.stats,{attackDamage:200,abilityPower:50,armor:40});
  obs.self.maxHp = 1000; obs.self.skills.Q.rank = 2;
  obs.self.inventory = (['infinity_edge','ghostblade','sapphire_crystal','ruby_crystal'] as const)
    .map(itemId => ({itemId,cooldownTicks:0}));
  const ratios = { ...damage,baseByRank:[1,100],attackDamageBpsByRank:[0,5000],bonusAttackDamageBpsByRank:[0,10000],
    abilityPowerBpsByRank:[0,10000],armorBpsByRank:[0,10000],maxHealthBpsByRank:[0,1000],bonusHealthBpsByRank:[0,10000],
    bonusManaBps:100,bonusManaBpsByRank:[0,10000],targetMaxHealthBpsByRank:[0,1000],targetMissingHealthBpsByRank:[0,5000],
    lethalityBpsByRank:[0,10000],critScaleBps:10000,critScaleUsesCritDamage:false };
  obs.myHeroSpec.Q.primitives = [{...geo,id:'P01',kind:'LINEAR_BLOCKABLE_SHOT',width:50,range:900,projectileSpeed:80,
    blockedByMinions:true,damage:ratios}];
  const raw = 100 + 100 + 130 + 50 + 40 + 100 + 150 + 200 + 60 + 50 + 18;
  const math = createSdkHelpers(obs).math;
  expect(math.estimateDamage('Q',enemy.id)).toBe(raw+Math.floor(raw*0.25));
  ratios.critScaleUsesCritDamage = true;
  expect(math.estimateDamage('Q',enemy.id)).toBe(raw+Math.floor(raw*0.325));
});

it('uses flat and ranked bonus resists and the target’s current health in offline damage', () => {
  const obs = fight('mage'), enemy = obs.sense.visibleEnemies[0]!;
  obs.self.inventory[0] = { itemId: 'cloth_armor', cooldownTicks: 0 };
  obs.self.inventory[1] = { itemId: 'null_mantle', cooldownTicks: 0 };
  const { math, shop } = createSdkHelpers(obs);
  const armor = shop.getItem('cloth_armor').stats.armor!;
  const mr = shop.getItem('null_mantle').stats.magicResist!;
  const part = obs.myHeroSpec.Q.primitives[0]!;
  if (part.id !== 'P01') throw Error('Expected a damage spell');
  part.damage = { ...damage, bonusArmorBps: 10000, bonusMagicResistBps: 20000, targetCurrentHealthBps: 5000 };
  expect(math.estimateDamage('Q', enemy.id)).toBe(100 + armor + mr * 2 + 250);
  obs.self.skills.Q.rank = 2;
  Object.assign(part.damage, { bonusArmorBpsByRank: [0, 20000], bonusMagicResistBpsByRank: [0, 30000],
    targetCurrentHealthBpsByRank: [0, 2500] });
  enemy.hp = 80;
  expect(math.estimateDamage('Q', enemy.id)).toBe(100 + armor * 2 + mr * 3 + 20);
});

it('estimates an empowered card, the selected stage, a primed mark and an open recast', () => {
  const obs = fight('twisted_fate'), enemy = obs.sense.visibleEnemies[0]!;
  expect(createSdkHelpers({ ...obs, myHeroSpec: requireLolChampion('twisted_fate').kit }).math.estimateDamage('W', enemy.id)).toBeGreaterThan(0);
  const stage = { geometry: { shape: 'line' as const, range: 900, width: 80 }, damage };
  obs.myHeroSpec.Q.primitives = [
    { ...geo, id: 'P24', kind: 'MULTI_STAGE_CYCLE', resetTicks: 30, stages: [stage, { ...stage, damage: { ...damage, base: 200 } }] },
    { ...geo, id: 'P22', kind: 'STACK_MARK_PROC', markId: 'test', maxStacks: 3, durationTicks: 60, trigger: 'max_stacks',
      effect: { kind: 'damage', damage: { ...damage, base: 30 } } },
    { ...geo, id: 'P23', kind: 'RECAST_FOLLOWUP', windowTicks: 10, trigger: 'cast',
      followup: { kind: 'detonate', radius: 300, damage: { ...damage, base: 50 } } },
  ];
  const math = createSdkHelpers(obs).math;
  expect(math.estimateDamage('Q', enemy.id)).toBe(100);
  obs.self.skills.Q.stage = 1;
  enemy.marks = { test: mark('B1', 2) };
  expect(math.estimateDamage('Q', enemy.id)).toBe(230);
  enemy.marks.test!.expiresTick = obs.tick;
  expect(math.estimateDamage('Q', enemy.id)).toBe(200);
  obs.self.skills.Q.recastUntil = obs.tick + 1;
  expect(math.estimateDamage('Q', enemy.id)).toBe(50);
});

it('requires a learned P15, the health threshold and lethal execute damage', () => {
  const obs = fight('ryze'), enemy = obs.sense.visibleEnemies[0]!;
  enemy.hp = 1;
  const ryze = createSdkHelpers({ ...obs, myHeroSpec: requireLolChampion('ryze').kit }).math;
  expect(ryze.estimateDamage('Q', enemy.id)).toBeGreaterThan(enemy.hp);
  expect(ryze.canExecute!('Q', enemy.id)).toBe(false);
  obs.myHeroSpec.Q.primitives.push({ ...geo, id: 'P15', kind: 'EXECUTE_RESET', healthThresholdBps: 1500,
    missingHealthDamageBps: 0, assistWindowTicks: 10, resetSlot: 'Q', damage });
  const { math } = createSdkHelpers(obs);
  enemy.hp = 91;
  expect(math.canExecute!('Q', enemy.id)).toBe(false);
  enemy.hp = 90; enemy.shield = 10;
  expect(math.canExecute!('Q', enemy.id)).toBe(true);
  enemy.shield++;
  expect(math.canExecute!('Q', enemy.id)).toBe(false);
  enemy.shield = 0; obs.self.skills.Q.rank = 0;
  expect(math.canExecute!('Q', enemy.id)).toBe(false);
});

it('projects v2 combat state through both SDK paths and preserves compound actions and fog', () => {
  const obs = fight('yasuo'), enemy = obs.sense.visibleEnemies[0]!;
  Object.assign(obs.self,{resourceType:'energy',resource:75,maxResource:200,stacks:{soul:8},
    marks:{a:mark()},airborneTicks:2,transformedUntil:18200});
  Object.assign(obs.self.skills.Q,{charges:1,maxCharges:2,rechargeTicks:13,recastUntil:18050,stage:2,activeUntil:18020});
  obs.myHeroSpec.Q.primitives.push({ ...geo, id:'P15', kind:'EXECUTE_RESET', healthThresholdBps:10000,
    missingHealthDamageBps:0, assistWindowTicks:10, resetSlot:'Q', damage });
  Object.assign(enemy,{marks:{bleed:mark('B1',3)},airborneTicks:7});
  obs.sense.companions = [{id:'orb',kind:'orb',owner:'B1',side:'blue',position:{x:8150,y:8000},attachedTo:'B1',expiresTick:18200}];
  const w = arena(), borrowed = w.fog.borrowed(w.heroes.B1), nativeSelf = w.fog.self.bind(w.fog);
  vi.spyOn(w.fog,'self').mockImplementation(h => h.seatId === 'B1' ? obs.self : nativeSelf(h));
  vi.spyOn(w.fog,'sense').mockReturnValue(obs.sense);
  const valid = PlayerObservationSchema.parse(obs);
  const helpers = createSdkHelpers(valid), native = vi.fn(() => true);
  const vm = new SeatRuntime({'index.js':`exports.createAgent = () => ({onTick(c) {
    const h=c.self,s=h.skills.Q,e=c.sense.visibleEnemies[0],orb=c.sense.companions[0];
    const values=[h.resourceType,h.resource,h.maxResource,h.stacks.soul,h.marks.a.sourceSeat,h.airborneTicks,h.transformedUntil,
      s.charges,s.maxCharges,s.rechargeTicks,s.recastUntil,s.stage,s.activeUntil,e.marks.bleed.stacks,e.airborneTicks,orb.owner,orb.attachedTo];
    if(values.join() !== 'energy,75,200,8,B1,2,18200,1,2,13,18050,2,18020,3,7,B1,B1') throw Error('v2 projection');
    let denied=0; for(const mutate of [()=>{h.marks.a.stacks=0},()=>{s.stage=0},()=>{orb.position.x=1}]) {
      try { mutate(); } catch { denied++; }
    }
    if(denied!==3 || c.math.canExecute('Q','unseen') || c.math.canExecute('AA',e.id)) throw Error('view boundary');
    return {move:{mode:'path_to',target:orb.position},cast:{slot:'Q',targetUnitId:e.id},
      instantCast:{slot:'SUMMONER_1',targetPos:orb.position},intentTag:String(c.math.canExecute('Q',e.id))};
  }});`});
  try {
    for (const ctx of [borrowed,{...valid,...helpers,math:{...helpers.math,canExecute:native}}]) {
      const result = vm.onTick(ctx);
      expect(result.error).toBeUndefined();
      expect(result.action).toMatchObject({move:{target:{x:8150,y:8000}},cast:{slot:'Q',targetUnitId:'R1'},
        instantCast:{slot:'SUMMONER_1',targetPos:{x:8150,y:8000}},intentTag:ctx === borrowed ? 'false' : 'true'});
    }
    expect(native.mock.calls).toEqual([['Q','R1']]);
    const oldMath = {...helpers.math,canExecute:undefined,estimateDamage:() => enemy.hp};
    const compatibility = createSdkHelpers({...obs,math:oldMath}).math;
    expect(compatibility.canExecute!('Q',enemy.id)).toBe(true);
    enemy.shield++;
    expect(compatibility.canExecute!('Q',enemy.id)).toBe(false);
    expect(vm.onTick({...obs,...helpers,math:oldMath}).action.intentTag).toBe('false');
  } finally { void vm.close(); }
});

it('contains ten editable archetypes and twelve signatures within both byte budgets', () => {
  const { files } = workspace;
  expect(Object.keys(files).filter(p => p.startsWith('archetypes/')).sort())
    .toEqual(ChampionArchetypeSchema.options.map(k => 'archetypes/'+k+'.js').sort());
  expect(Object.keys(files).filter(p => p.startsWith('heroes/'))).toHaveLength(12);
  const sizes = Object.values(files).map(s => Buffer.byteLength(s));
  expect(Math.max(...sizes)).toBeLessThan(WORKSPACE_FILE_LIMIT_BYTES);
  expect(sizes.reduce((a,b)=>a+b,0)).toBeLessThan(Math.floor(WORKSPACE_LIMIT_BYTES*0.6));
});

it('completes 100 ticks with the shipped lol_baseline workspace', () => {
  expect(smokeTestWorkspace(WORKSPACE_TEMPLATES.lol_baseline, 100)).toEqual({ok:true,ticks:100});
});

it.each(['wrap','snapshot'] as const)('exposes frozen S16 observations and accepts compound actions through %s', path => {
  const obs = fight('lux');
  const state = {
    keystone:'unsealed_spellbook', keystoneStacks:2, keystoneCooldownTicks:31, junglePet:'gustwalker', skillPoints:1,
    elixir:'elixir_of_sorcery', elixirTicksRemaining:320, potionTicksRemaining:180, refillableCharges:0, voidgrubStacks:3,
    tauntedTicks:4, blindedTicks:5, suppressedTicks:6, polymorphedTicks:7, spellbookSwapCooldownTicks:0,
  } satisfies Partial<Frame['self']>;
  Object.assign(obs.self,state);
  obs.sense.voidgrubs = {blue:3,red:0};
  obs.sense.objectiveBounties = {blueActive:false,redActive:true,turretBonus:250,epicBonus:500};
  const init = MatchInitContextSchema.parse({matchId:'s16',seatId:'B1',championId:'lux',myHeroSpec:obs.myHeroSpec,
    playbook:obs.playbook,roster:Object.fromEntries(SEAT_IDS.map(seatId => [seatId,{
      seatId,championId:'lux',class:'Mage',attackRange:550,damageType:'magic',resourceType:'mana',
      keystone:'unsealed_spellbook',...(seatId[1] === '2' && {junglePet:'mosstomper'}),
    }]))});
  let ctx: TickContext = {...obs,...createSdkHelpers(obs)};
  if (path === 'snapshot') {
    const w = arena(), nativeSelf = w.fog.self.bind(w.fog);
    vi.spyOn(w.fog,'self').mockImplementation(h => h.seatId === 'B1' ? obs.self : nativeSelf(h));
    vi.spyOn(w.fog,'sense').mockReturnValue(obs.sense);
    ctx = w.fog.borrowed(w.heroes.B1);
  }
  expect(isRiftTickContext(ctx)).toBe(path === 'snapshot');
  const vm = new SeatRuntime({'index.js':`const expected = ${JSON.stringify(state)};
    function frozen(obj) { if (!Object.isFrozen(obj)) throw Error('expected a frozen record'); }
    function check(obj,key,value) {
      if (!Object.hasOwn(obj,key) || obj[key] !== value) throw Error('wrong value for '+key);
      try { obj[key] = 'changed'; } catch (e) { if (e instanceof TypeError) return; throw e; }
      throw Error('writable field '+key);
    }
    let previous, phase = 0;
    exports.createAgent = () => ({
      onMatchStart(init) {
        frozen(init); frozen(init.roster);
        for (const row of Object.values(init.roster)) {
          frozen(row); check(row,'keystone','unsealed_spellbook');
          if (row.seatId[1] === '2') check(row,'junglePet','mosstomper');
          else if ('junglePet' in row) throw Error('unexpected pet');
        }
      },
      onTick(c) {
        const h = c.self, s = c.sense;
        frozen(c); frozen(h); frozen(s);
        if (++phase === 1) {
          for (const [key,value] of Object.entries(expected)) check(h,key,value);
          frozen(s.voidgrubs); frozen(s.objectiveBounties);
          check(s.voidgrubs,'blue',3); check(s.voidgrubs,'red',0);
          check(s.objectiveBounties,'blueActive',false); check(s.objectiveBounties,'redActive',true);
          check(s.objectiveBounties,'turretBonus',250); check(s.objectiveBounties,'epicBonus',500);
          previous = [h,s.voidgrubs,s.objectiveBounties];
          return {levelUpSkill:'W',spellbookSwap:{slot:'SUMMONER_2',spell:'ghost'}};
        }
        if (phase === 2) {
          check(h,'elixir',null); check(h,'skillPoints',0);
          check(s.voidgrubs,'red',3); check(s.objectiveBounties,'blueActive',true);
          if (previous[1] === s.voidgrubs || previous[2] === s.objectiveBounties) throw Error('reused objective record');
          check(previous[0],'skillPoints',1); check(previous[1],'red',0); check(previous[2],'blueActive',false);
        } else {
          check(s,'voidgrubs',undefined); check(h,'elixir',undefined);
          if ('objectiveBounties' in s || 'junglePet' in h) throw Error('absent fields became present');
        }
        return {};
      }
    });`});
  try {
    expect(vm.onMatchStart(init).error).toBeUndefined();
    const first = vm.onTick(ctx);
    expect(first.error).toBeUndefined();
    expect(first.action).toEqual({levelUpSkill:'W',spellbookSwap:{slot:'SUMMONER_2',spell:'ghost'}});
    expect(obs.self).toMatchObject(state);
    expect(init.roster!.B2.junglePet).toBe('mosstomper');
    obs.self.elixir = null; obs.self.skillPoints = 0;
    obs.sense.voidgrubs.red = 3; obs.sense.objectiveBounties.blueActive = true;
    expect(vm.onTick(ctx).error).toBeUndefined();
    obs.self.elixir = undefined; delete obs.self.junglePet;
    obs.sense.voidgrubs = undefined; delete obs.sense.objectiveBounties;
    expect(vm.onTick(ctx).error).toBeUndefined();
  } finally { void vm.close(); }
});

it('reports invalid S16 actions in SeatRuntime and accepts the next valid tick', () => {
  const obs = fight('lux'), ctx = {...obs,...createSdkHelpers(obs)};
  const vm = new SeatRuntime({'index.js':`exports.createAgent = () => ({onTick(c) {
    if (c.tick === 1) return {levelUpSkill:'AA'};
    if (c.tick === 2) return {spellbookSwap:{slot:'SUMMONER_1',spell:' ghost '}};
    return {levelUpSkill:'R',spellbookSwap:{slot:'SUMMONER_1',spell:'ghost'}};
  }});`});
  try {
    for (const [tick,field] of [[1,'levelUpSkill'],[2,'spellbookSwap.spell']] as const) {
      const result = vm.onTick({...ctx,tick,gameTimeSec:tick/20});
      expect(result.faultKind).toBe('runtime');
      expect(result.error).toContain(field);
      expect(result.action).toEqual({});
    }
    expect(step(vm,obs).action).toEqual({levelUpSkill:'R',spellbookSwap:{slot:'SUMMONER_1',spell:'ghost'}});
  } finally { void vm.close(); }
});

it('dispatches all 166 frozen slugs on a shared SDK fixture within the fuel budget', () => {
  const rows = LolSnapshotSchema.parse(snapshot).champions;
  const roles = runInNewContext('const module={exports:{}};' + workspace.files['roles.js'] + ';module.exports') as Record<string,string>;
  expect(Object.keys(roles).sort()).toEqual(rows.map(h => h.slug).sort());
  const vm = new SeatRuntime(workspace), obs = fight('rotation');
  try {
    for (const h of rows) {
      obs.self.championId = h.slug;
      obs.self.resourceType = h.resourceType;
      expect(ChampionArchetypeSchema.options).toContain(roles[h.slug]);
      if (h.milestone === 'M4') expect(roles[h.slug], h.slug).toBe(requireLolChampion(h.slug).archetype);
      expect(step(vm,obs).fuelUsed).toBeLessThan(SEAT_FUEL_STEPS / 4);
    }
    expect(rows).toHaveLength(166);
  } finally { void vm.close(); }
});

it('spends the fourth round on a wounded champion, casts while reloading and reserves empowered W at high fury', () => {
  const vm = new SeatRuntime(workspace), obs = fight('jhin');
  try {
    Object.assign(obs.self,{resourceType:'ammo',resource:1,maxResource:4,mana:1,maxMana:4});
    secondEnemy(obs,8400);
    obs.sense.visibleEnemies[1]!.hp = 150;
    expect(step(vm,obs).action.cast).toMatchObject({slot:'AA',targetUnitId:'R2'});
    obs.self.resource = 0;
    obs.self.mana = obs.myHeroSpec.Q.manaCostByRank[0]!;
    for (const slot of ['W','E','R'] as const) obs.self.skills[slot].cooldownTicks = 40;
    expect(step(vm,obs).action.cast?.slot).toBe('Q');

    obs.self.championId = 'renekton';
    Object.assign(obs.self,{resourceType:'fury',resource:55,maxResource:100,attackCooldownTicks:8});
    obs.self.skills.W.cooldownTicks = obs.self.skills.R.cooldownTicks = 0;
    obs.myHeroSpec.W.primitives = [{...geo,id:'P29',kind:'AA_RESET_EMPOWER',attacks:1,durationTicks:60,onHitDamage:damage}];
    expect(step(vm,obs).action.instantCast?.slot).toBe('W');
  } finally { void vm.close(); }
});

it.each(['jhin', 'graves'])('checks %s spell mana independently of the magazine', slug => {
  const vm = new SeatRuntime(workspace), obs = fight(slug);
  Object.assign(obs.self, { resourceType: 'ammo', resource: 4, maxResource: 4, attackCooldownTicks: 8 });
  for (const slot of ['W', 'E', 'R'] as const) obs.self.skills[slot].cooldownTicks = 40;
  const cost = obs.myHeroSpec.Q.manaCostByRank[0]!;
  try {
    obs.self.mana = cost - 1;
    expect(step(vm, obs).action.cast).toBeUndefined();
    obs.self.resource = 0; obs.self.mana = cost;
    expect(step(vm, obs).action.cast?.slot).toBe('Q');
  } finally { void vm.close(); }
});

it('targets a living, engaged ally across the map for a global arrival', () => {
  const vm = new SeatRuntime(workspace), obs = fight('shen');
  try {
    const friend = obs.allies[0]!, enemy = obs.sense.visibleEnemies[0]!;
    friend.position = {x:11500,y:10000}; friend.hp = Math.floor(friend.maxHp*0.4);
    enemy.position = {x:11600,y:10000};
    obs.myHeroSpec.R.primitives = [{...geo,id:'P16',kind:'GLOBAL_OR_SEMI_GLOBAL_ULT',range:20000,radius:325,
      effect:{kind:'ally_arrival',shield:200,knockupTicks:15}}];
    expect(step(vm,obs).action.cast).toMatchObject({slot:'R',targetUnitId:friend.id});
  } finally { void vm.close(); }
});

describe('M1 signature decisions in the actual seat VM', () => {
  const cases: [keyof typeof M1_ARCHETYPES, (o: Frame) => void, string][] = [
    ['darius',o => { o.sense.visibleEnemies[0]!.marks = {hemorrhage:mark('B1',5)}; },'R'],
    ['malphite',o => { secondEnemy(o,8450); },'R'],
    ['aatrox',o => {
      const stage = {geometry:{shape:'line',range:550,width:100},damage,sweetSpot:{geometry:{shape:'ring',innerRadius:330,radius:500},
        damageMultiplierBps:15000,knockupTicks:5}} as const;
      o.myHeroSpec.Q.primitives = [{...geo,id:'P24',kind:'MULTI_STAGE_CYCLE',resetTicks:100,stages:[stage,stage,stage]}];
      Object.assign(o.self.skills.Q,{stage:2,recastUntil:18050,cooldownTicks:180});
    },'Q'],
    ['lee_sin',o => { o.self.skills.Q.recastUntil = 18010; o.self.skills.Q.cooldownTicks = 70;
      o.sense.visibleEnemies[0]!.marks = {sonic_wave:mark()}; },'Q'],
    ['pyke',o => { o.myHeroSpec.R.primitives = [{...geo,id:'P15',kind:'EXECUTE_RESET',healthThresholdBps:5000,
      missingHealthDamageBps:0,assistWindowTicks:10,resetSlot:'R',damage}]; o.sense.visibleEnemies[0]!.hp = 75; },'R'],
    ['yasuo',o => { o.sense.visibleEnemies[0]!.airborneTicks = 1; },'R'],
    ['orianna',o => { secondEnemy(o,8420); o.sense.companions = [{id:'orb',owner:'B1',side:'blue',kind:'orb',position:{x:8370,y:8000}}]; },'R'],
    ['zed',o => { o.sense.companions = [{id:'shade',owner:'B1',side:'blue',kind:'shadow',position:{x:7300,y:8000}}];
      o.self.hp = 190; o.self.skills.W.recastUntil = 18100; },'W'],
    ['vayne',o => { secondEnemy(o,8400); o.sense.visibleEnemies[1]!.marks = {silver_bolts:mark('B1',2)}; },'AA'],
    ['caitlyn',o => { o.sense.visibleEnemies[0]!.position.x = 8650; o.self.skills.W.charges = 2; },'W'],
    ['thresh',o => { o.allies[0]!.hp = 100; },'W'],
    ['lux',o => { o.sense.visibleEnemies[0]!.marks = {lightbinding:mark()}; },'E'],
  ];
  it.each(cases)('%s produces its signature action with repeatable fuel', (slug,setup,slot) => {
    const obs = fight(slug);
    setup(obs);
    const run = () => {
      const vm = new SeatRuntime(workspace);
      try {
        start(vm,obs);
        const {action,fuelUsed} = step(vm,obs);
        expect(action.cast?.slot).toBe(slot);
        if (slug === 'aatrox') expect(action.instantCast?.slot).toBe('E');
        if (slug === 'vayne') expect(action.cast?.targetUnitId).toBe('R2');
        if (slug === 'orianna' || slug === 'zed') expect(action.cast?.targetPos).toEqual(obs.sense.companions![0]!.position);
        if (slug === 'thresh') expect(action.cast?.targetUnitId).toBe(obs.allies[0]!.id);
        if (slug === 'lux') expect(step(vm,{...obs,tick:obs.tick+1}).action.cast?.slot).toBe('R');
        return {action,fuelUsed};
      } finally { void vm.close(); }
    };
    expect(run()).toEqual(run());
  });
});

it('runs each L2 fallback for a catalog pick with no signature and moves on the first post-windup tick', () => {
  for (const role of ChampionArchetypeSchema.options) {
    const obs = fight('unfamiliar_pick'), vm = new SeatRuntime(createLolBaselineWorkspace([{slug:obs.self.championId,class:'Fighter',archetype:role}]));
    try {
      obs.self.attackCooldownTicks = 8; obs.self.attackWindupTicks = 1;
      for (const skill of Object.values(obs.self.skills)) skill.cooldownTicks = 5;
      expect(step(vm,obs).action.move).toEqual({mode:'stop'});
      obs.self.attackWindupTicks = 0;
      expect(step(vm,obs).action.move?.mode).toBe('step_dir');
    } finally { void vm.close(); }
  }
});

it('chains a Darius pull, basic attack and instant W reset, then steps into the Q outer ring', () => {
  const obs = fight('darius'), vm = new SeatRuntime(workspace);
  try {
    obs.self.stats.attackRange = 175;
    const enemy = obs.sense.visibleEnemies[0]!;
    expect(step(vm,obs).action.cast?.slot).toBe('E');
    enemy.position.x = 8160;
    expect(step(vm,obs).action.cast?.slot).toBe('AA');
    obs.self.attackCooldownTicks = 8;
    expect(step(vm,obs).action.instantCast?.slot).toBe('W');
    obs.self.skills.W.cooldownTicks = 60;
    obs.myHeroSpec.Q.primitives = [{...geo,id:'P05',kind:'RING_SWEETSPOT_SLASH',radius:460,innerRadius:220,
      innerDamageBps:5000,healPerChampion:10,damage}];
    const slash = step(vm,obs).action;
    expect(slash.cast?.slot).toBe('Q');
    expect(slash.move).toEqual({mode:'path_to',target:{x:7820,y:8000}});
  } finally { void vm.close(); }
});

it('ward-hops behind a Lee Sin target and kicks it through a second opponent', () => {
  const obs = fight('lee_sin'), vm = new SeatRuntime(workspace);
  try {
    secondEnemy(obs,8300);
    obs.sense.visibleEnemies[1]!.position.y = 8250;
    const ward = step(vm,obs).action.cast;
    expect(ward?.slot).toBe('WARD');
    const position = ward!.targetPos!;
    obs.sense.wards = [{id:'placed-ward',kind:'stealth',owner:'B1',side:'blue',position,visionRadius:700,ticksRemaining:500}];
    expect(step(vm,obs).action.cast).toMatchObject({slot:'W',targetUnitId:'placed-ward'});
    obs.self.position = {...position};
    expect(step(vm,obs).action.cast).toMatchObject({slot:'R',targetUnitId:'R1'});
  } finally { void vm.close(); }
});

it('charges Pyke Q until its observed range reaches the target and reuses R on another executable target', () => {
  const obs = fight('pyke'), vm = new SeatRuntime(workspace);
  try {
    obs.sense.visibleEnemies[0]!.position.x = 8650;
    obs.myHeroSpec.Q.primitives = [{...geo,id:'P11',kind:'CHANNEL_SNIPE',range:1000,minRange:300,minChargeTicks:4,
      maxChargeTicks:20,selfSlowBps:2000,width:70,projectileSpeed:80,damage}];
    expect(step(vm,obs).action.cast?.slot).toBe('Q');
    expect(step(vm,{...obs,tick:obs.tick+11}).action.cast?.slot).not.toBe('Q');
    expect(step(vm,{...obs,tick:obs.tick+12}).action.cast?.slot).toBe('Q');
    const enemy = obs.sense.visibleEnemies[0]!;
    enemy.hp = 40;
    expect(step(vm,obs).action.cast).toMatchObject({slot:'R',targetUnitId:'R1'});
    secondEnemy(obs,8400); enemy.hp = 0;
    expect(step(vm,obs).action.cast).toMatchObject({slot:'R',targetUnitId:'R2'});
  } finally { void vm.close(); }
});

it.each([[false, 50], [true, 0], [true, 50]] as const)(
  'gives Pyke another action immediately after Q is interrupted (S16 %s, cooldown %i)', (lolRules, cooldownTicks) => {
    const obs = fight('pyke'), vm = new SeatRuntime(workspace), enemy = obs.sense.visibleEnemies[0]!;
    obs.self.lolRules = lolRules ? true : undefined;
    enemy.position.x = 8650;
    obs.myHeroSpec.Q.primitives = [{ ...geo, id:'P11', kind:'CHANNEL_SNIPE', range:1000, minRange:300, minChargeTicks:4,
      maxChargeTicks:20, selfSlowBps:2000, width:70, projectileSpeed:80, damage }];
    try {
      expect(step(vm, obs).action.cast?.slot).toBe('Q');
      obs.tick++; obs.self.skills.Q.cooldownTicks = cooldownTicks;
      enemy.position.x = 8240;
      expect(step(vm, obs).action.cast?.slot).toBe('E');
    } finally { void vm.close(); }
  });

it('forgets an interrupted legacy charge even when the seat has no action that tick', () => {
  const obs = fight('pyke'), vm = new SeatRuntime(workspace), enemy = obs.sense.visibleEnemies[0]!;
  enemy.position.x = 8650;
  obs.myHeroSpec.Q.primitives = [{ ...geo, id:'P11', kind:'CHANNEL_SNIPE', range:1000, minRange:300, minChargeTicks:4,
    maxChargeTicks:20, selfSlowBps:2000, width:70, projectileSpeed:80, damage }];
  try {
    expect(step(vm, obs).action.cast?.slot).toBe('Q');
    obs.tick++; obs.self.hp = 0; obs.self.skills.Q.cooldownTicks = 20;
    expect(step(vm, obs).action).toEqual({});
    obs.tick++; obs.self.hp = obs.self.maxHp; obs.self.skills.Q.cooldownTicks = 0;
    enemy.position.x = 8240;
    expect(step(vm, obs).action.cast?.slot).toBe('E');
  } finally { void vm.close(); }
});

it('escapes through the matching Zed recast when W and R shadows coexist', () => {
  const obs = fight('zed'), vm = new SeatRuntime(workspace), enemy = obs.sense.visibleEnemies[0]!;
  try {
    const origin = {...obs.self.position};
    expect(step(vm,obs).action.cast?.slot).toBe('W');
    obs.self.skills.W.recastUntil = obs.tick+80;
    obs.sense.companions = [{id:'shade-w',owner:'B1',side:'blue',kind:'shadow',position:{...enemy.position}}];
    expect(step(vm,obs).action.cast?.slot).toBe('R');
    obs.self.skills.R.recastUntil = obs.tick+130;
    obs.sense.companions.push({id:'shade-r',owner:'B1',side:'blue',kind:'shadow',position:origin});
    obs.self.hp = 150; obs.self.position = {...enemy.position}; enemy.position.x += 60;
    expect(step(vm,obs).action.cast).toEqual({slot:'R',targetPos:origin});
  } finally { void vm.close(); }
});

it('distinguishes incoming wind-wall rays, empty trap charges and terrain behind a Condemn target', () => {
  const obs = fight('yasuo'), vm = new SeatRuntime(workspace);
  try {
    obs.sense.activeSkillshots = [{id:'incoming',sourceId:'R1',side:'red',primitiveId:'P02',
      position:{x:8250,y:8000},velocity:{x:-20,y:0},ticksToImpact:5,ticksToExpire:20,
      geometry:{shape:'line',origin:{x:8300,y:8000},direction:{x:-1,y:0},width:40,range:1000}}];
    expect(step(vm,obs).action.cast?.slot).toBe('W');
    obs.sense.activeSkillshots[0]!.velocity.x = 20;
    expect(step(vm,obs).action.cast?.slot).not.toBe('W');
    obs.self.championId = 'caitlyn'; obs.sense.visibleEnemies[0]!.position.x = 8650;
    obs.self.skills.W.charges = 0;
    expect(step(vm,obs).action.cast?.slot).toBe('Q');
    obs.self.championId = 'vayne'; obs.sense.visibleEnemies[0]!.position.x = 8280;
    obs.myHeroSpec.E.primitives = [{...geo,id:'P25',kind:'KNOCKBACK_WALL_SLAM',knockbackDistance:475,knockbackTicks:6,wallSlamStunTicks:30,damage}];
    const helpers = createSdkHelpers(obs);
    const terrain: TickContext['nav'] = {...helpers.nav,isWalkable:p=>p.x < 8500};
    expect(step(vm,obs,{...helpers,nav:terrain}).action.cast?.slot).toBe('E');
    expect(step(vm,obs,{...helpers,nav:{...terrain,isWalkable:()=>true}}).action.cast?.slot).toBe('AA');
  } finally { void vm.close(); }
});

it('routes melee AP fighters to the S16 apFighter build without pulling true tanks off sunfire_aegis', () => {
  for (const [slug, starter, expected] of [
    ['diana', 'dorans_ring', 'riftmaker'],
    ['malphite', 'dorans_shield', 'sunfire_aegis'],
  ] as const) {
    const vm = new SeatRuntime(workspace);
    try {
      const champ = requireLolChampion(slug);
      const obs = PlayerObservationSchema.parse(createSmokeObservation());
      Object.assign(obs.self, { championId: slug, lolRules: true, gold: 3500 });
      obs.self.stats = { ...champ.baseStats };
      obs.self.inventory[0] = { itemId: starter, cooldownTicks: 0 };
      const frame = { ...obs, myHeroSpec: champ.kit } as Frame;
      start(vm, frame);
      expect(step(vm, frame).action.shopOp, slug).toEqual({ op: 'buy', itemId: expected });
    } finally { void vm.close(); }
  }
});

it('exposes init.roster, Tab enemyScoreboard, live enemy resists and programmable ctx.shop inside SeatRuntime', () => {
  const custom = SeatWorkspace.fromFiles({
    'index.js': `exports.createAgent = () => {
      let enemyCount = 0, midType = '';
      return {
        onMatchStart(init) {
          if (init.roster) {
            enemyCount = Object.values(init.roster).filter(r => r.seatId[0] === 'R').length;
            midType = init.roster.R3.damageType;
          }
        },
        onTick(ctx) {
          const all = ctx.shop.listItems();
          if (all.length !== 169 || !['health_potion','refillable_potion','elixir_of_iron','elixir_of_sorcery','elixir_of_wrath','quicksilver_sash','mercurial_scimitar'].every(id => all.includes(id)))
            throw Error('Incomplete S16 shop');
          const finished = ctx.shop.listItems('finished');
          const boots = ctx.shop.listItems('boots');
          const grp = ctx.shop.exclusiveGroups('seraphs_embrace');
          const tab = ctx.sense.enemyScoreboard || [];
          const vis = ctx.sense.visibleEnemies[0];
          const canBuyKaenic = ctx.shop.canBuy('kaenic_rookern');
          const enemyHasMagic = midType === 'magic' && vis && vis.magicResist >= 40 && tab.some(e => e.lastKnownInventory.includes('luden_echo'));
          if (enemyCount === 5 && finished.length === 112 && boots.length === 6 && grp.includes('lifeline') && grp.includes('tear') && enemyHasMagic && canBuyKaenic) {
            return { shopOp: { op: 'buy', itemId: 'kaenic_rookern' }, intentTag: '自适应魔抗' };
          }
          return {};
        },
      };
    };`,
  });
  const vm = new SeatRuntime(custom);
  try {
    const obs = fight('malphite');
    obs.self.lolRules = true;
    obs.self.gold = 3500;
    obs.sense.visibleEnemies[0]!.magicResist = 55;
    obs.sense.visibleEnemies[0]!.armor = 80;
    obs.sense.enemyScoreboard = [{
      seatId: 'R3', championId: 'lux', level: 11, kills: 5, deaths: 0, assists: 2, cs: 110,
      lastKnownInventory: ['luden_echo', 'sorcerer_shoes', null, null, null, null], lastSeenTick: obs.tick,
    }];
    const roster = Object.fromEntries(
      (['B1','B2','B3','B4','B5','R1','R2','R3','R4','R5'] as const).map(seatId => [seatId, {
        seatId, championId: seatId === 'R3' ? 'lux' : 'darius', class: seatId === 'R3' ? 'Mage' : 'Fighter',
        attackRange: seatId === 'R3' ? 550 : 175, damageType: seatId === 'R3' ? 'magic' : 'physical', resourceType: 'mana',
      }]),
    ) as NonNullable<Parameters<SeatRuntime['onMatchStart']>[0]['roster']>;
    expect(vm.onMatchStart({ matchId: 'shop-api', seatId: 'B1', championId: 'malphite', myHeroSpec: obs.myHeroSpec, playbook: obs.playbook, roster }).error).toBeUndefined();
    expect(step(vm, obs).action).toEqual({ shopOp: { op: 'buy', itemId: 'kaenic_rookern' }, intentTag: '自适应魔抗' });
  } finally { void vm.close(); }
});

it('responds to the 3 new coach macro directions (anti_shield, armor_defense, mr_defense) under lolRules', () => {
  for (const [slug, starter, stat, expected] of [
    ['zed', 'dorans_blade', 'anti_shield', 'serpents_fang'],
    ['malphite', 'dorans_shield', 'mr_defense', 'kaenic_rookern'],
    ['malphite', 'dorans_shield', 'armor_defense', 'randuin_omen'],
  ] as const) {
    const vm = new SeatRuntime(workspace);
    try {
      const champ = requireLolChampion(slug);
      const obs = PlayerObservationSchema.parse(createSmokeObservation());
      Object.assign(obs.self, { championId: slug, lolRules: true, gold: 4000 });
      obs.self.stats = { ...champ.baseStats };
      obs.self.inventory[0] = { itemId: starter, cooldownTicks: 0 };
      // Fill first two build slots so slot index 2 (counter slot) is next goal
      const baseFirst = slug === 'zed' ? ['ghostblade', 'lucidity_boots'] as const : ['sunfire_aegis', 'plated_steelcaps'] as const;
      obs.self.inventory[1] = { itemId: baseFirst[0], cooldownTicks: 0 };
      obs.self.inventory[2] = { itemId: baseFirst[1], cooldownTicks: 0 };
      obs.playbook.seatDirectives.B1!.recommendedCounterStat = stat;
      const frame = { ...obs, myHeroSpec: champ.kit } as Frame;
      start(vm, frame);
      expect(step(vm, frame).action.shopOp, `${slug}/${stat}`).toEqual({ op: 'buy', itemId: expected });
    } finally { void vm.close(); }
  }
});

it('buys world_atlas for bot-lane support (B5) and allows swap_trinket inside SeatRuntime', () => {
  const obs = PlayerObservationSchema.parse(createSmokeObservation('B5', 0));
  Object.assign(obs.self, { championId: 'thresh', lolRules: true, gold: 500 });
  const vm = new SeatRuntime(workspace);
  try {
    start(vm, obs);
    expect(step(vm, obs).action.shopOp).toEqual({ op: 'buy', itemId: 'world_atlas' });
  } finally { void vm.close(); }

  const swapper = SeatWorkspace.fromFiles({
    'index.js': `exports.createAgent = () => ({ onTick(ctx) {
      if (ctx.self.trinket === 'stealth_ward' && ctx.self.level >= 9) return { shopOp: { op: 'swap_trinket', trinket: 'farsight_alteration' } };
      return { shopOp: { op: 'swap_trinket', trinket: 'oracle_lens' } };
    } });`,
  });
  const vm2 = new SeatRuntime(swapper);
  try {
    const o2 = PlayerObservationSchema.parse(createSmokeObservation('B5', 100));
    Object.assign(o2.self, { lolRules: true, trinket: 'stealth_ward', level: 6 });
    start(vm2, o2);
    expect(step(vm2, o2).action.shopOp).toEqual({ op: 'swap_trinket', trinket: 'oracle_lens' });
    o2.self.level = 9;
    expect(step(vm2, o2).action.shopOp).toEqual({ op: 'swap_trinket', trinket: 'farsight_alteration' });
  } finally { void vm2.close(); }
});

function s16Frame(seat: SeatId = 'B1', tick = 18000) {
  const obs = PlayerObservationSchema.parse(createSmokeObservation(seat,tick));
  Object.assign(obs.self,{lolRules:true,gold:0,level:9,position:{x:8000,y:8000},attackWindupTicks:0});
  obs.self.inventory[0] = {itemId:'dorans_blade',cooldownTicks:0};
  return obs;
}
function withBaseline(obs: Frame, verify: (tick: () => TickAction) => void) {
  const vm = new SeatRuntime(workspace);
  try {
    start(vm,obs);
    verify(() => step(vm,obs).action);
  } finally { void vm.close(); }
}
function inventory(...ids: ItemId[]): Frame['self']['inventory'] {
  return Array.from({length:6}, (_,i) => {
    const itemId = ids[i];
    return itemId ? {itemId,cooldownTicks:0} : null;
  });
}

function spellFarm(slug: string, hp: number, distance: number) {
  const o=s16Frame('B3',6000), h=o.self;
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion(slug).kit);
  Object.assign(h,{championId:slug,mana:500,maxMana:500,resource:500,resourceType:'mana',attackCooldownTicks:18});
  Object.assign(h.stats,{attackRange:175,attackDamage:50,abilityPower:0});
  h.skills.Q.rank=1;
  h.skills.W.rank=h.skills.E.rank=h.skills.R.rank=0;
  o.sense.monsters=[]; o.sense.structures=[]; o.sense.visibleEnemies=[];
  o.sense.minions=[{id:'front',kind:'melee',lane:'mid',side:'red',hp,maxHp:430,
    position:{x:h.position.x+distance,y:h.position.y},velocity:{x:0,y:0},targetId:null,
    incomingTowerDamagePerTick:0,incomingMinionDamagePerTick:0}];
  return o;
}

it('keeps the selected structure attack when a wave clear would replace it', () => {
  const o=spellFarm('kai_sa',170,320), m=o.sense.minions[0]!;
  o.self.attackCooldownTicks=0;
  o.self.stats.attackRange=525;
  o.sense.minions.push({...m,id:'second'},{...m,id:'third'});
  o.sense.structures=[{id:'red-mid-inner',kind:'turret',tier:'inner',lane:'mid',side:'red',
    position:{x:8440,y:8000},hp:3000,maxHp:3000,platesRemaining:0,aggroTargetId:null}];
  const vm=new SeatRuntime(workspace.withFile('index.js',workspace.files['index.js']+`
    exports.createAgent=()=>({onTick(c){
      const order=macro(c,c.playbook);
      order.lanePhase=false;
      const a={cast:{slot:'AA',targetUnitId:c.sense.structures[0]?.id || 'front'}};
      waveClear(c,a,order,{});
      return a;
    }});
  `));
  try {
    start(vm,o);
    expect(step(vm,o).action.cast).toEqual({slot:'AA',targetUnitId:'red-mid-inner'});
    o.sense.structures=[];
    o.tick++;
    expect(step(vm,o).action.cast?.slot).toBe('Q');
  } finally { void vm.close(); }
});

it('aims a delayed circle for isolated damage and bisects two collectible minions', () => {
  const o=spellFarm('karthus',65,550), m=o.sense.minions[0]!;
  withBaseline(o,tick=>{
    expect(tick().cast).toEqual({slot:'Q',targetPos:m.position,targetUnitId:m.id});
    m.hp=34; m.incomingMinionDamagePerTick=1;
    o.sense.minions.push({...m,id:'second',position:{x:m.position.x,y:m.position.y+240}});
    expect(tick().cast).toMatchObject({slot:'Q',targetPos:{x:m.position.x,y:m.position.y+120}});
  });
});

it('accounts for the individual hits of a volley and the immediate elemental blade', () => {
  const nails=spellFarm('locke',105,600), m=nails.sense.minions[0]!;
  withBaseline(nails,tick=>expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:m.id}));
  const blade=spellFarm('qiyana',55,500), target=blade.sense.minions[0]!;
  Object.assign(target,{incomingTowerDamagePerTick:3,nextHitTicks:3,nextHitDamage:100});
  withBaseline(blade,tick=>expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:target.id}));
});

it('retreats with unit dashes only through a safe in-range target toward home', () => {
  const retreat=workspace.withFile('index.js',`
    const recall=require('./recall');
    exports.createAgent=()=>({onTick(c){
      return recall.fallBack(c,{dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),side:'blue',
        threatened:true,enemies:c.sense.visibleEnemies,fountain:{x:1620,y:1620},safeLanding:p=>p.y>=7600},true);
    }});
  `);
  for(const slug of ['katarina','yasuo','samira','tryndamere']){
    const o=spellFarm(slug,350,320), m=o.sense.minions[0]!;
    o.self.skills.E.rank=1;
    o.sense.visibleEnemies=[{...fight('zed').sense.visibleEnemies[0]!,position:{x:8300,y:8250}}];
    for(const spell of o.self.summoners)spell.cooldownTicks=100;
    const vm=new SeatRuntime(retreat);
    try{
      start(vm,o);
      const next=()=>{o.tick++;return step(vm,o).action;};
      if(slug==='tryndamere'){
        expect(next().cast).toMatchObject({slot:'E',targetPos:{x:1620,y:1620}});
        continue;
      }
      expect(next().cast).toBeUndefined();
      m.position={x:6900,y:7900};
      expect(next().cast).toBeUndefined();
      m.position={x:8000,y:7580};
      expect(next().cast).toBeUndefined();
      m.position={x:7700,y:7800};
      expect(next().cast).toMatchObject({slot:'E',targetUnitId:m.id});
    }finally{void vm.close();}
  }
});

it('keeps walking when grounded instead of repeatedly requesting a blocked dash or Flash', () => {
  const retreat=workspace.withFile('index.js',`
    const recall=require('./recall'), fight=require('./teamfight');
    exports.createAgent=()=>({onTick(c){
      const o=require('./macro')(c,c.playbook);
      o.threatened=true; o.escapeTower=undefined; o.retreat=undefined;
      const a=recall.fallBack(c,o,true), f=fight(c,a,o,{});
      return {...a,intentTag:[f.ready('Q'),f.ready('E')].join('/')};
    }});
  `);
  const o=spellFarm('zeri',400,500);
  o.self.skills.E.rank=1;
  o.sense.visibleEnemies=fight('zed').sense.visibleEnemies;
  o.self.summoners=[{spell:'flash',cooldownTicks:0},{spell:'heal',cooldownTicks:100}];
  const vm=new SeatRuntime(retreat);
  try {
    start(vm,o);
    const next=()=>{o.tick++;return step(vm,o).action;};
    o.self.grounded=true;
    const blocked=next();
    expect(blocked.intentTag).toBe('true/false');
    expect(blocked.cast).toBeUndefined();
    expect(blocked.move?.mode).toBe('path_to');
    o.self.groundedTicks=2;
    expect(next().cast).toBeUndefined();
    o.self.groundedTicks=1;
    expect(next()).toMatchObject({intentTag:'true/true',cast:{slot:'SUMMONER_1'}});
    o.self.summoners[0]!.cooldownTicks=100;
    expect(next().cast).toMatchObject({slot:'E'});
    o.self.groundedTicks=2;
    expect(next().cast).toBeUndefined();
    o.self.grounded=false;
    o.self.groundedTicks=0;
    o.self.rootedTicks=5;
    expect(next().cast).toBeUndefined();
    o.self.rootedTicks=0;
    expect(next()).toMatchObject({intentTag:'true/true',cast:{slot:'E'}});
  } finally { void vm.close(); }
});

it('waits for Taric to recover a Starlight charge even after the ordinary Q cooldown ends', () => {
  const o=spellFarm('taric',430,600), h=o.self;
  h.hp=Math.floor(h.maxHp*0.45);
  h.wardCharges=0;
  o.sense.minions=[];
  withBaseline(o,tick=>{
    // Undefined charges on first use mean a full stack, not an empty one.
    expect(tick().cast?.slot).toBe('Q');
    o.tick++;
    h.stacks={starlightCharges:0};
    expect(tick().cast?.slot).not.toBe('Q');
    o.tick++;
    h.stacks.starlightCharges=1;
    expect(tick().cast?.slot).toBe('Q');
  });
});

it('releases a sustained farming breath when the surviving wave is outside its line', () => {
  const o=spellFarm('aurelion_sol',35,500), m=o.sense.minions[0]!;
  o.self.skills.Q.rank=5;
  withBaseline(o,tick=>{
    expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:m.id});
    o.tick++; o.self.skills.Q.activeUntil=o.tick+1000;
    m.position={x:o.self.position.x,y:o.self.position.y+400};
    expect(tick().cast).toEqual({slot:'Q'});
  });
});

it('releases an indefinite farming breath under minion aggro without cutting off safe or combat channels', () => {
  const o=spellFarm('aurelion_sol',35,500), h=o.self, m=o.sense.minions[0]!;
  h.skills.Q.rank=5;
  withBaseline(o,tick=>{
    expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:m.id});
    o.tick++; h.skills.Q.activeUntil=Number.MAX_SAFE_INTEGER;
    h.hp=Math.floor(h.maxHp*0.6); h.shield=0;
    expect(tick().move?.mode).toBe('stop');
    o.tick++; m.targetId=h.id;
    o.sense.visibleEnemies=[{...fight('zed').sense.visibleEnemies[0]!,position:{...m.position}}];
    expect(tick().move?.mode).toBe('stop');
    o.tick++; o.sense.visibleEnemies=[];
    expect(tick().cast).toEqual({slot:'Q'});
  });
});

it('lets a wounded Aurelion leave a sustained breath when taking damage at a major objective', () => {
  const o=spellFarm('aurelion_sol',35,500), h=o.self;
  h.skills.Q.rank=5;
  h.skills.Q.activeUntil=Number.MAX_SAFE_INTEGER;
  h.hp=Math.floor(h.maxHp*0.6);
  h.shield=0;
  const position=o.sense.minions[0]!.position;
  o.sense.minions=[];
  o.sense.monsters=[{id:'baron',kind:'baron',position,homeSide:null,hp:7300,maxHp:19000,respawnTicksRemaining:0}];
  withBaseline(o,tick=>{
    expect(tick().move?.mode).toBe('stop');
    o.tick++;
    expect(tick().move?.mode).toBe('stop');
    o.tick++; h.hp-=100; o.sense.monsters[0]!.hp=500;
    expect(tick().move?.mode).toBe('stop');
    o.tick++; h.hp-=100; o.sense.monsters[0]!.hp=7200;
    expect(tick().cast).toEqual({slot:'Q'});
  });
});

it('counts separate ground-field pulses while an engaged minion stays inside the circle', () => {
  const o=spellFarm('aurelion_sol',8,620), h=o.self, m=o.sense.minions[0]!;
  h.skills.Q.rank=0; h.skills.E.rank=1;
  withBaseline(o,tick=>{
    expect(tick().cast).toMatchObject({slot:'E',targetUnitId:m.id});
    Object.assign(m,{nextHitTicks:6,nextHitDamage:20,alliedHits:[{delay:6,damage:20}]});
    expect(tick().cast?.slot).not.toBe('E');
  });
});

it('preserves a safe recall with an injured ally eligible for an item active', () => {
  const o=s16Frame('B3',6000);
  o.self.recallTicksRemaining=80;
  o.self.inventory=inventory('mikaels_blessing');
  o.sense.monsters=[]; o.sense.visibleEnemies=[]; o.sense.minions=[];
  Object.assign(o.allies[0]!,{position:o.self.position,stunnedTicks:3,hp:25});
  withBaseline(o,tick=>expect(tick()).toEqual({}));
});

it('keeps the retreat after an interrupted recall even when an enemy enters dash range',()=>{
  const o=s16Frame('B3',4500),h=o.self;
  h.championId='katarina';
  h.hp=123;
  h.maxHp=951;
  h.skills.E.rank=1;
  h.skills.E.cooldownTicks=0;
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('katarina').kit);
  withBaseline(o,tick=>{
    expect(tick().move?.mode).toBe('recall');
    o.tick++;
    h.recallTicksRemaining=159;
    expect(tick().move).toBeUndefined();
    o.tick++;
    h.recallTicksRemaining=0;
    h.hp-=10;
    o.sense.visibleEnemies=[{...fight('yasuo').sense.visibleEnemies[0]!,id:'R3',seatId:'R3',championId:'yasuo',
      hp:900,maxHp:1000,position:{x:8350,y:8350}}];
    const action=tick();
    expect(action.intentTag).toBe('脱战补给');
    expect(action.move).toMatchObject({mode:'path_to'});
    if(action.move?.mode==='path_to') expect(action.move.target.x+action.move.target.y).toBeLessThan(16000);
    expect(action.cast?.targetUnitId).not.toBe('R3');
  });
});

describe('S16 baseline shopping', () => {
  it('restocks one control ward only after its deployed predecessor is gone', () => {
    const obs=s16Frame('B5'), h=obs.self;
    Object.assign(h,{position:RIFT_MAP_SPEC.bases.blue.fountain.center,gold:75});
    h.inventory=inventory('world_atlas');
    withBaseline(obs,tick => {
      expect(tick().shopOp).toEqual({op:'buy',itemId:'control_ward'});
      h.inventory=inventory('world_atlas','control_ward');
      expect(tick().shopOp).toBeUndefined();
      h.inventory=inventory('world_atlas');
      obs.sense.wards=[{id:'own-control',owner:'B5',side:'blue',kind:'control',position:{x:8000,y:8000},visionRadius:900,ticksRemaining:null}];
      expect(tick().shopOp).toBeUndefined();
      obs.sense.wards=[];
      expect(tick().shopOp).toEqual({op:'buy',itemId:'control_ward'});
    });
  });

  it('spends the opening remainder on a single potion after checking affordable components', () => {
    const obs = s16Frame('B4',0), h = obs.self;
    Object.assign(h,{championId:'caitlyn',level:1,position:RIFT_MAP_SPEC.bases.blue.fountain.center,gold:500});
    h.inventory = inventory();
    withBaseline(obs, tick => {
      expect(tick().shopOp).toEqual({op:'buy',itemId:'dorans_blade'});
      h.inventory = inventory('dorans_blade');
      h.gold = 49;
      expect(tick().shopOp).toBeUndefined();
      h.gold = 50;
      expect(tick().shopOp).toEqual({op:'buy',itemId:'health_potion'});
      for (const held of ['health_potion','refillable_potion'] as const) {
        h.inventory = inventory('dorans_blade',held);
        expect(tick().shopOp).toBeUndefined();
      }
      h.inventory = inventory('dorans_blade');
      h.gold = 300;
      expect(tick().shopOp).toEqual({op:'buy',itemId:'dagger'});
    });
  });

  it.each([
    ['lux','B3','elixir_of_sorcery'], ['diana','B2','elixir_of_sorcery'], ['soraka','B5','elixir_of_sorcery'],
    ['malphite','B1','elixir_of_iron'], ['leona','B5','elixir_of_iron'],
    ['caitlyn','B4','elixir_of_wrath'], ['zed','B3','elixir_of_wrath'], ['darius','B1','elixir_of_wrath'],
  ] as const)('buys the correct elixir for %s with five completed items', (slug,seat,elixir) => {
    const obs = s16Frame(seat), h = obs.self, champ = requireLolChampion(slug);
    obs.myHeroSpec = PlayerObservationSchema.shape.myHeroSpec.parse(champ.kit);
    Object.assign(h,{championId:slug,stats:{...champ.baseStats},resourceType:champ.resourceType,
      position:RIFT_MAP_SPEC.bases.blue.fountain.center,gold:500});
    h.inventory = inventory('guardian_angel','deathcap','thornmail','bloodthirster','mercury_treads','world_atlas');
    withBaseline(obs, tick => {
      h.level = 8;
      expect(tick().shopOp).toBeUndefined();
      expect(createSdkHelpers(obs).shop.canBuy!(elixir)).toBe(false);
      h.level = 9; h.elixirTicksRemaining = 1;
      expect(tick().shopOp).toBeUndefined();
      h.elixirTicksRemaining = 0; h.gold = 499;
      expect(tick().shopOp).toBeUndefined();
      h.gold = 500;
      expect(createSdkHelpers(obs).shop.canBuy!(elixir)).toBe(true);
      expect(tick().shopOp).toEqual({op:'buy',itemId:elixir});
    });
  });

  it('still buys an elixir with all six build goals owned and stops after three unfulfilled orders', () => {
    const obs = s16Frame('B4');
    Object.assign(obs.self,{position:RIFT_MAP_SPEC.bases.blue.fountain.center,gold:500});
    obs.self.inventory = inventory('ruined_blade','berserker_greaves','infinity_edge','lord_dominiks_regards','bloodthirster','guardian_angel');
    withBaseline(obs, tick => {
      for (let i = 0; i < 3; i++) expect(tick().shopOp).toEqual({op:'buy',itemId:'elixir_of_wrath'});
      expect(tick().shopOp).toBeUndefined();
    });
  });

  it('protects a refillable potion in an early full inventory and frees its slot later', () => {
    const obs = s16Frame('B4');
    Object.assign(obs.self,{level:5,gold:500,position:RIFT_MAP_SPEC.bases.blue.fountain.center});
    obs.self.inventory = inventory('refillable_potion','world_atlas','cloth_armor','null_mantle','sapphire_crystal','amp_tome');
    withBaseline(obs, tick => {
      expect(tick().shopOp).toEqual({op:'sell',slotIndex:2});
      obs.self.level = 11;
      expect(tick().shopOp).toEqual({op:'sell',slotIndex:0});
    });
  });

  it('uses the observed rune state for offline sale previews', () => {
    const obs = s16Frame('B4');
    obs.self.inventory = inventory('sunfire_aegis');
    obs.self.runeStates = {cash_back: {value: 210}};
    const preview = createSdkHelpers(obs).shop;
    expect(preview.canBuy!('sunfire_aegis', 1049, 0)).toBe(false);
    expect(preview.canBuy!('sunfire_aegis', 1050, 0)).toBe(true);
    obs.self.runeStates = {magical_footwear: {cooldownTicks: 300}};
    expect(createSdkHelpers(obs).shop.canBuy!('boots', 500, 0)).toBe(false);
    obs.self.runeStates.magical_footwear!.cooldownTicks = 0;
    expect(createSdkHelpers(obs).shop.canBuy!('boots', 500, 0)).toBe(true);
  });

  it('skips unavailable footwear on the first shop tick without losing a legal purchase', () => {
    const obs = s16Frame('B5', 9897);
    Object.assign(obs.self, { position: RIFT_MAP_SPEC.bases.blue.fountain.center, gold: 365 });
    obs.self.inventory = inventory('world_atlas');
    obs.self.runeStates = { magical_footwear: { cooldownTicks: 300 } };
    withBaseline(obs, tick => {
      const op = tick().shopOp;
      expect(op?.op).toBe('buy');
      if (op?.op === 'buy') expect(createSdkHelpers(obs).shop.canBuy!(op.itemId, obs.self.gold)).toBe(true);
      obs.tick++;
      obs.self.runeStates!.magical_footwear!.cooldownTicks = 0;
      expect(tick().shopOp).toEqual({ op: 'buy', itemId: 'boots' });
    });
  });

  it('reserves the freed inventory slot for a legal upgrade instead of buying back the sale', () => {
    const obs = s16Frame('B4'), h = obs.self;
    Object.assign(h, {level: 11, gold: 500, position: RIFT_MAP_SPEC.bases.blue.fountain.center});
    h.inventory = inventory('control_ward', 'world_atlas', 'cloth_armor', 'null_mantle', 'sapphire_crystal', 'amp_tome');
    withBaseline(obs, tick => {
      const sale = tick().shopOp;
      expect(sale).toEqual({op:'sell', slotIndex:0});
      obs.tick++;
      h.inventory[0] = null;
      h.gold += 52;
      const op = tick().shopOp;
      if (op?.op !== 'buy') throw new Error('Missing follow-up purchase');
      expect(op.itemId).not.toBe('control_ward');
      const shop = createSdkHelpers(obs).shop;
      expect(shop.canBuy!(op.itemId, h.gold)).toBe(true);
      h.gold -= shop.goldNeeded(op.itemId);
      h.inventory[0] = {itemId: op.itemId, cooldownTicks: 0};
      obs.tick++;
      expect(tick().shopOp).not.toEqual({op:'sell', slotIndex:0});
    });
  });
});

describe('S16 baseline combat and vision', () => {
  it.each([
    {situation:'chase',distance:1000,slot:0}, {situation:'kite',distance:300,slot:1},
    {situation:'teamfight',distance:575,slot:1}, {situation:'retreat',distance:400,slot:0},
  ])('uses ready Ghost to $situation from the equipped slot', ({situation,distance,slot}) => {
    const obs = s16Frame(), h = obs.self;
    const enemy = fight('lux').sense.visibleEnemies[0]!;
    enemy.position = {x:h.position.x+distance,y:h.position.y};
    obs.sense.visibleEnemies = [enemy];
    if (situation === 'teamfight') obs.allies[0]!.position = {...h.position};
    if (situation === 'kite' || situation === 'teamfight') enemy.hp = 120;
    if (situation === 'retreat') h.hp = 70;
    h.summoners = [{spell:'ghost',cooldownTicks:0},{spell:'flash',cooldownTicks:60}];
    if (slot) h.summoners.reverse();
    for (const skill of Object.values(h.skills)) skill.cooldownTicks = 80;
    withBaseline(obs, tick => {
      const action = tick();
      if (situation === 'retreat') expect(action.intentTag).toBe('脱战补给');
      expect(action.instantCast).toEqual({slot:slot ? 'SUMMONER_2' : 'SUMMONER_1'});
      h.summoners[slot]!.cooldownTicks = 1;
      expect(tick().instantCast).toBeUndefined();
    });
  });

  it.each([[20,'补刀'],[500,'推线']] as const)('saves Ghost when attacking a %i HP lane minion with a distant enemy in sight', (hp,intentTag) => {
    const obs = s16Frame('B3',5000), h = obs.self;
    h.summoners[0] = {spell:'ghost',cooldownTicks:0};
    const enemy = fight('lux').sense.visibleEnemies[0]!;
    enemy.position = {x:h.position.x+1100,y:h.position.y};
    obs.sense.visibleEnemies = [enemy];
    obs.sense.minions = [{id:'red-minion',side:'red',kind:'melee',lane:'mid',position:{...h.position},velocity:{x:0,y:0},
      hp,maxHp:500,targetId:null,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0}];
    withBaseline(obs, tick => {
      const action = tick();
      expect(action).toMatchObject({intentTag,cast:{slot:'AA',targetUnitId:'red-minion'}});
      expect(action.instantCast).toBeUndefined();
    });
  });

  it.each(['health_potion','refillable_potion'] as const)('uses %s below 68%% while holding a last hit', itemId => {
    const obs = s16Frame('B4',5000), h = obs.self;
    h.inventory = inventory('dorans_blade',itemId);
    Object.assign(h,{hp:679,maxHp:1000,refillableCharges:1});
    obs.sense.minions = [{id:'red-minion',side:'red',kind:'melee',lane:'bot',position:{...h.position},velocity:{x:0,y:0},
      hp:20,maxHp:500,targetId:null,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0}];
    withBaseline(obs, tick => {
      expect(tick()).toMatchObject({intentTag:'补刀',cast:{slot:'AA',targetUnitId:'red-minion'},instantCast:{slot:'ITEM_ACTIVE',targetUnitId:itemId}});
      for (const lock of ['stunnedTicks','airborneTicks','polymorphedTicks','tauntedTicks','suppressedTicks','teleportTicksRemaining','stasisTicks'] as const) {
        h[lock] = 8;
        expect(tick().instantCast,lock).toBeUndefined();
        h[lock] = 0;
      }
      h.silencedTicks = 5;
      expect(tick().instantCast).toEqual({slot:'ITEM_ACTIVE',targetUnitId:itemId});
      h.silencedTicks = 0;
      h.hp = 680;
      expect(tick().instantCast).toBeUndefined();
      h.hp = 679; h.potionTicksRemaining = 1;
      expect(tick().instantCast).toBeUndefined();
      h.potionTicksRemaining = 0; h.inventory[1]!.cooldownTicks = 1;
      expect(tick().instantCast).toBeUndefined();
      h.inventory[1]!.cooldownTicks = 0; h.recallTicksRemaining = 1;
      expect(tick().instantCast).toBeUndefined();
      h.recallTicksRemaining = 0; h.refillableCharges = 0;
      if (itemId === 'refillable_potion') expect(tick().instantCast).toBeUndefined();
      h.refillableCharges = 1; h.position = {...RIFT_MAP_SPEC.bases.blue.fountain.center};
      expect(tick().instantCast).toBeUndefined();
    });
  });

  it('keeps potion use available while leaving an uncovered turret', () => {
    const obs = s16Frame();
    obs.self.hp = 390;
    obs.self.inventory = inventory('dorans_blade','health_potion');
    obs.sense.structures = [{id:'red-mid-outer',kind:'turret',side:'red',tier:'outer',lane:'mid',
      position:{x:8500,y:8000},hp:5000,maxHp:5000,platesRemaining:5,aggroTargetId:obs.self.id}];
    withBaseline(obs, tick => {
      expect(tick()).toMatchObject({intentTag:'脱离防御塔',move:{mode:'path_to'},instantCast:{slot:'ITEM_ACTIVE',targetUnitId:'health_potion'}});
    });
  });

  it('drinks while disengaging from minion aggro or avoiding a trade in a larger wave', () => {
    const obs = s16Frame('B1',5000), h = obs.self;
    h.stats.attackRange = 175; h.hp = Math.floor(h.maxHp*0.65);
    h.inventory = inventory('dorans_shield','health_potion');
    const enemy = fight('lux').sense.visibleEnemies[0]!;
    obs.sense.visibleEnemies = [enemy];
    obs.sense.minions = [0,1,2].map(i => ({id:'red-top-'+i,side:'red',kind:'melee',lane:'top',
      position:{x:enemy.position.x+i*30,y:enemy.position.y},velocity:{x:0,y:0},hp:400,maxHp:400,
      targetId:h.id,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0}));
    const potion = {slot:'ITEM_ACTIVE',targetUnitId:'health_potion'};
    withBaseline(obs, tick => {
      expect(tick()).toMatchObject({intentTag:'脱离兵线仇恨',instantCast:potion});
      for (const m of obs.sense.minions) m.targetId = null;
      const avoid = tick();
      expect(avoid.instantCast).toEqual(potion);
      expect(avoid.cast?.targetUnitId).not.toBe(enemy.id);
    });
  });

  it('only walks to an objective ward site if the selected ward can be placed there', () => {
    const o=s16Frame('R5',18000), h=o.self;
    h.inventory=inventory('control_ward');
    h.position={x:9410,y:4775};
    h.trinket='stealth_ward';
    h.wardCharges=0;
    o.sense.wards=[]; o.sense.visibleEnemies=[]; o.sense.structures=[];
    const target={x:10571,y:4775};
    const probe=workspace.withFile('tower-safety.js',`
      exports.macroTactics=()=>({pitTacticalPoints:()=>({ambushBrushes:[],visionLine:[${JSON.stringify(target)}]})});
    `).withFile('index.js',`
      const {vision}=require('./vision');
      exports.createAgent=()=>({onTick(ctx){
        const action={move:{mode:'path_to',target:{x:3940,y:3940}}};
        vision(ctx,action,{role:'support',side:'red',visionPit:'dragon',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)},{});
        return action;
      }});
    `);
    const vm=new SeatRuntime(probe);
    try {
      start(vm,o);
      const move=()=>step(vm,o).action.move;
      const push={mode:'path_to',target:{x:3940,y:3940}};
      expect(move()).toEqual(push);
      h.wardCharges=1;
      expect(move()).toEqual({mode:'path_to',target});
      o.sense.wards=[1,2,3].map(n=>({id:'own-'+n,owner:'R5',side:'red',kind:'stealth',
        position:{x:1000*n,y:3000},visionRadius:900,ticksRemaining:1500}));
      expect(move()).toEqual(push);
      o.sense.wards[0]!.ticksRemaining=100;
      expect(move()).toEqual({mode:'path_to',target});
    } finally { void vm.close(); }
  });

  it('does not reverse a farm approach for a distant ward when a wave crosses the farm radius', () => {
    const o=s16Frame('B3',12554);
    o.self.trinket='stealth_ward';
    o.self.wardCharges=1;
    o.self.position={x:9410,y:4775};
    o.sense.wards=[]; o.sense.visibleEnemies=[]; o.sense.structures=[];
    const target={x:10571,y:4775};
    const probe=workspace.withFile('tower-safety.js',`
      exports.macroTactics=()=>({pitTacticalPoints:()=>({ambushBrushes:[],visionLine:[${JSON.stringify(target)}]})});
    `).withFile('index.js',`
      const {vision}=require('./vision'),mem={};
      exports.createAgent=()=>({onTick(ctx){
        const action={move:{mode:'path_to',target:{x:8000,y:4700}}};
        vision(ctx,action,{role:'mid',side:'blue',visionPit:'dragon',waveToCollect:true,lanePhase:true,
          holdForFarm:ctx.tick%2===0,dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)},mem);
        return action;
      }});
    `);
    const vm=new SeatRuntime(probe);
    try {
      start(vm,o);
      for (;o.tick<12596;o.tick++) expect(step(vm,o).action.move).toEqual({mode:'path_to',target:{x:8000,y:4700}});
      o.tick+=21;
      expect(step(vm,o).action.move).toEqual({mode:'path_to',target});
      o.tick++;
      step(vm,o);
      o.tick++;
      o.self.position={x:10120,y:4775};
      expect(step(vm,o).action.cast).toMatchObject({slot:'WARD',targetPos:target});
    } finally { void vm.close(); }
  });

  it('releases a slow push after damage from an unopposed wave and still takes an available last hit', () => {
    const o=s16Frame('B4',6800);
    Object.assign(o.self,{attackCooldownTicks:0,hp:1000,maxHp:1000});
    Object.assign(o.self.stats,{attackRange:550,attacksPerThousandTicks:40});
    for (const slot of ['Q','W','E'] as const) o.self.skills[slot].rank=0;
    o.sense.visibleEnemies=[]; o.sense.structures=[];
    o.sense.minions=[0,1,2].map(i=>({id:'wave-'+i,side:'red',kind:'melee',lane:'bot',
      position:{x:8230+30*i,y:8000},velocity:{x:0,y:0},hp:800,maxHp:800,
      targetId:o.self.id,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0}));
    const vm=new SeatRuntime(workspace.withFile('index.js',`
      const macro=require('./macro'), recall=require('./recall');
      exports.createAgent=()=>({onTick(ctx){
        const o=macro(ctx,ctx.playbook);
        o.waveState='SLOW_PUSH'; o.waveToCollect=true; o.wave=ctx.sense.minions;
        o.waitingUnderFire=recall.waitingUnderFire;
        return o.laneAction() || {};
      }});
    `));
    try {
      start(vm,o);
      expect(step(vm,o).action.intentTag).toBe('等待补刀');
      o.tick++; o.self.hp-=50;
      expect(step(vm,o).action).toMatchObject({intentTag:'脱离兵线仇恨',move:{mode:'path_to'}});
      o.tick++; o.sense.minions[0]!.hp=1;
      expect(step(vm,o).action.cast).toMatchObject({slot:'AA',targetUnitId:'wave-0'});
      o.tick++; o.sense.minions[0]!.hp=800;
      for (const m of o.sense.minions) m.targetId=null;
      expect(step(vm,o).action.intentTag).toBe('等待补刀');
    } finally { void vm.close(); }
  });

  it('places a charged ward at the river during the first major objective window', () => {
    const obs=s16Frame('B2',12000);
    obs.self.wardCharges=1;
    obs.self.trinket='stealth_ward';
    withBaseline(obs,tick => {
      expect(tick().cast).toMatchObject({slot:'WARD'});
      obs.tick+=30;
      obs.sense.wards=[{id:'allied',owner:'B2',side:'blue',kind:'stealth',position:obs.self.position,visionRadius:900,ticksRemaining:1500}];
      expect(tick().cast?.slot).not.toBe('WARD');
      obs.tick+=30;
      const ward=obs.sense.wards[0]!;
      obs.sense.wards=[1,2,3].map(n=>({...ward,id:'own-'+n,position:{x:1000*n,y:3000}}));
      expect(tick().cast?.slot).not.toBe('WARD');
      obs.tick+=30;
      obs.sense.wards[0]!.ticksRemaining=100;
      expect(tick().cast?.slot).toBe('WARD');
    });
  });

  it('saves a support ward behind its own lines until an enemy enters that approach', () => {
    const obs=s16Frame('B5',12000), h=obs.self;
    h.position={x:6100,y:3000};
    h.trinket='stealth_ward'; h.wardCharges=1;
    obs.sense.visibleEnemies=[]; obs.sense.minions=[]; obs.sense.structures=[];
    withBaseline(obs,tick=>{
      expect(tick().cast?.slot).not.toBe('WARD');
      obs.tick+=30;
      obs.sense.lastSeenEnemies.R2={position:{x:6700,y:3200},lastSeenTick:obs.tick-60,elapsedTicks:60};
      expect(tick().cast?.slot).toBe('WARD');
    });
  });

  it('walks a support into range of a visible ward and finishes the clear between attacks', () => {
    const obs=s16Frame('B5'), h=obs.self;
    h.stats.attackRange=175;
    h.wardCharges=0;
    const ward={id:'exposed',owner:'R4',side:'red',kind:'stealth',position:{x:8370,y:8000},visionRadius:900,ticksRemaining:250} as const;
    obs.sense.wards=[ward];
    withBaseline(obs,tick => {
      expect(tick()).toMatchObject({move:{mode:'path_to',target:ward.position},intentTag:'排除敌方视野'});
      h.position={x:8190,y:8000};
      expect(tick().cast).toMatchObject({slot:'AA',targetUnitId:ward.id});
      h.attackCooldownTicks=8;
      expect(tick()).toMatchObject({move:{mode:'stop'},intentTag:'排除敌方视野'});
      obs.sense.wards=[];
      expect(tick().intentTag).not.toBe('排除敌方视野');
    });
  });

  it('waits before walking to a ward when its defender just left vision', () => {
    const obs=s16Frame('B5'), h=obs.self;
    h.stats.attackRange=500;
    h.wardCharges=0;
    const ward={id:'control-1075',owner:'R5',side:'red',kind:'control',position:{x:8900,y:8000},visionRadius:900,ticksRemaining:null} as const;
    obs.sense.wards=[ward];
    const seen={position:{x:9256,y:8000},lastSeenTick:obs.tick-1,elapsedTicks:1};
    obs.sense.lastSeenEnemies={R5:seen};
    withBaseline(obs,tick => {
      expect(tick().intentTag).not.toBe('排除敌方视野');
      seen.elapsedTicks=20;
      expect(tick().move).toEqual({mode:'path_to',target:ward.position});
      seen.elapsedTicks=1;
      seen.position.x=9900;
      expect(tick().intentTag).toBe('排除敌方视野');
      seen.position.x=9256;
      h.position={x:8500,y:8000};
      expect(tick().cast).toMatchObject({slot:'AA',targetUnitId:ward.id});
    });
  });

  it('counts the actual walking route to attack range when deciding whether to approach a ward', () => {
    const obs=s16Frame('B5',18695), h=obs.self;
    h.stats.attackRange=640; h.position={x:10831,y:4203}; h.wardCharges=0;
    const ward={id:'river-control',owner:'R4',side:'red',kind:'control',position:{x:11750,y:3650},visionRadius:900,ticksRemaining:null} as const;
    obs.sense.wards=[ward];
    const vm=new SeatRuntime(workspace), sdk=createSdkHelpers(obs);
    try {
      start(vm,obs);
      const detour={x:10875,y:4375};
      const route=(first:typeof detour)=>({...sdk,nav:{...sdk.nav,isWalkable:()=>true,findPath:()=>[first,ward.position]}});
      expect(step(vm,obs,route(detour)).action.intentTag).not.toBe('排除敌方视野');
      expect(step(vm,obs,route(ward.position)).action).toMatchObject({intentTag:'排除敌方视野',move:{mode:'path_to',target:ward.position}});
      h.sweeperTicksRemaining=80;
      expect(step(vm,obs,route(detour)).action).toMatchObject({intentTag:'排除敌方视野',move:{mode:'path_to',target:ward.position}});
      h.sweeperTicksRemaining=0;
      const other={...ward,id:'second-control',position:{x:h.position.x+1075,y:h.position.y}};
      obs.sense.wards.push(other);
      const nav={...sdk.nav,isWalkable:()=>true,findPath:(_from:typeof detour,to:typeof detour)=>
        to.x===ward.position.x ? [detour,to] : [to]};
      expect(step(vm,obs,{...sdk,nav}).action).toMatchObject({intentTag:'排除敌方视野',move:{mode:'path_to',target:other.position}});
    } finally {void vm.close();}
  });

  it('sweeps a river entrance already covered by its own team', () => {
    const obs=s16Frame('B5'), h=obs.self;
    h.trinket='oracle_lens'; h.wardCharges=1;
    obs.sense.wards=[{id:'allied',owner:'B3',side:'blue',kind:'stealth',position:h.position,visionRadius:900,ticksRemaining:600}];
    withBaseline(obs,tick => expect(tick().cast).toMatchObject({slot:'WARD'}));
  });

  it('attacks a visible enemy ward at the reach boundary and skips unsafe or unavailable attacks', () => {
    const obs = s16Frame(), h = obs.self;
    const position = {x:h.position.x+h.stats.attackRange+36,y:h.position.y};
    const ward = {id:'enemy-ward',side:'red',owner:'R2',kind:'control',position,visionRadius:900,ticksRemaining:null} as const;
    obs.sense.wards = [{...ward,id:'allied-ward',side:'blue',owner:'B2'},ward];
    const attack = {slot:'AA',targetUnitId:ward.id};
    withBaseline(obs, tick => {
      expect(tick()).toMatchObject({cast:attack,move:{mode:'stop'}});
      position.x++;
      expect(tick().cast).not.toEqual(attack);
      position.x--; h.attackCooldownTicks = 1;
      expect(tick().cast).not.toEqual(attack);
      h.attackCooldownTicks = 0; h.attackWindupTicks = 1;
      expect(tick().cast).not.toEqual(attack);
      h.attackWindupTicks = 0; h.resourceType = 'ammo'; h.resource = 0;
      expect(tick().cast).not.toEqual(attack);
      h.resource = 1;
      const enemy = fight('lux').sense.visibleEnemies[0]!;
      enemy.position = {x:h.position.x+950,y:h.position.y};
      obs.sense.visibleEnemies = [enemy];
      expect(tick().cast).not.toEqual(attack);
      obs.sense.visibleEnemies = [];
      obs.sense.structures = [{id:'red-mid-outer',kind:'turret',side:'red',tier:'outer',lane:'mid',
        position:{x:h.position.x+890,y:h.position.y},hp:5000,maxHp:5000,platesRemaining:5,aggroTargetId:null}];
      expect(tick().cast).not.toEqual(attack);
    });
    expect(createSdkHelpers(obs).math.estimateDamage('AA',ward.id)).toBe(1);
    h.inventory = inventory('umbral_glaive');
    const math = createSdkHelpers(obs).math;
    expect(math.estimateDamage('AA',ward.id)).toBe(3);
    expect(math.estimateDamage('Q',ward.id)).toBe(0);
    expect(math.estimateDamage('AA','allied-ward')).toBe(0);
    expect(math.estimateDamage('AA','unseen-ward')).toBe(0);
  });
});

describe('S16 voidgrubs', () => {
  const pit = RIFT_MAP_SPEC.pits.baron.center;
  it('routes a solo jungler to the early pit, clears with spells and attacks, and reserves Smite for the execute', () => {
    const obs = s16Frame('B2',9300), h = obs.self;
    const grubs: Frame['sense']['monsters'][number] = {
      id:'voidgrub-2',kind:'voidgrubs',homeSide:null,position:{...pit},hp:null,maxHp:null,respawnTicksRemaining:null,
    };
    obs.sense.monsters = [grubs];
    h.position = {x:pit.x+1500,y:pit.y};
    h.summoners[1] = {spell:'smite',cooldownTicks:0}; h.smiteDamage = 600;
    withBaseline(obs, tick => {
      expect(tick().intentTag).not.toBe('争夺史诗资源');
      obs.tick = 9600; obs.gameTimeSec = obs.tick/20;
      expect(tick()).toMatchObject({intentTag:'争夺史诗资源',move:{mode:'path_to',target:pit}});
      grubs.maxHp = grubs.hp = 2269;
      expect(tick()).toMatchObject({intentTag:'争夺史诗资源',move:{mode:'path_to',target:pit}});
      h.position = {...pit}; grubs.hp = 1800;
      expect(tick()).toMatchObject({cast:{slot:'AA',targetUnitId:grubs.id},move:{mode:'stop'}});
      h.attackCooldownTicks = 8;
      expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:grubs.id});
      h.attackCooldownTicks = 0; h.hp = Math.floor(h.maxHp*0.6);
      h.inventory[1] = {itemId:'health_potion',cooldownTicks:0};
      grubs.hp = 600;
      expect(tick()).toMatchObject({intentTag:'惩戒斩杀',instantCast:{slot:'SUMMONER_2',targetUnitId:grubs.id},
        cast:{slot:'AA',targetUnitId:grubs.id}});
      obs.tick = 17700; obs.gameTimeSec = obs.tick/20;
      grubs.hp = 1800;
      expect(tick().cast).toEqual({slot:'AA',targetUnitId:grubs.id});
      grubs.hp = grubs.maxHp = null;
      expect(tick().intentTag).not.toBe('争夺史诗资源');
      obs.tick = 18000; obs.gameTimeSec = obs.tick/20;
      obs.sense.monsters.push({...grubs,id:'herald',kind:'herald',hp:3600,maxHp:3600});
      obs.allies[0]!.position = {...pit};
      expect(tick()).toMatchObject({intentTag:'争夺史诗资源',cast:{slot:'AA',targetUnitId:'herald'}});
    });
  });

  it('focuses the weakest live grub, enters Smite range during an enemy clear and secures that ID', () => {
    const obs = s16Frame('B2', 10900), h = obs.self;
    const bugs = RIFT_MAP_SPEC.pits.baron.voidgrubs.map((g, i) => ({
      ...g, kind: 'voidgrubs' as const, homeSide: null, position: { ...g.position },
      maxHp: 2269, hp: [1250, 950, 420][i]!, respawnTicksRemaining: 0,
    }));
    obs.sense.monsters = bugs; h.summoners[1] = { spell:'smite', cooldownTicks:0 }; h.smiteDamage = 600;
    const weakest = bugs[2]!;
    const enemy = obs.sense.visibleEnemies[0] ?? fight('mage').sense.visibleEnemies[0]!;
    obs.sense.visibleEnemies = [{ ...enemy, hp:enemy.maxHp, position:{...weakest.position} }];
    h.position = { x:weakest.position.x, y:weakest.position.y+650 };
    withBaseline(obs, tick => {
      expect(tick()).toMatchObject({ intentTag:'进坑抢虫',move:{mode:'path_to',target:weakest.position} });
      h.position.y -= 350; bugs[1]!.hp = 500;
      expect(tick()).toMatchObject({ intentTag:'惩戒斩杀',instantCast:{slot:'SUMMONER_2',targetUnitId:weakest.id} });
      obs.sense.visibleEnemies = []; weakest.hp = 0; h.summoners[1].cooldownTicks = 899;
      h.position = {...bugs[1]!.position};
      expect(tick()).toMatchObject({cast:{slot:'AA',targetUnitId:bugs[1]!.id}});
    });
  });

  it('invites only nearby teammates and recognizes a locked Baron-pit invitation without a target ID', () => {
    const grubs = {id:'voidgrub-2',kind:'voidgrubs',homeSide:null,position:{...pit},hp:3600,maxHp:3600,respawnTicksRemaining:0} as const;
    const jungler = s16Frame('B2',11500);
    jungler.sense.monsters = [grubs];
    jungler.self.position = {...pit};
    jungler.allies.find(a => a.seatId === 'B3')!.position = {...pit};
    withBaseline(jungler, tick => {
      expect(tick().commsOp).toMatchObject({kind:'PROPOSE',intent:'START_BARON',targetId:grubs.id,invitedSeats:['B3']});
    });

    const mid = s16Frame('B3',11500);
    mid.sense.monsters = [{...grubs,id:'baron',kind:'baron',hp:null,maxHp:null},grubs];
    mid.self.position = {x:pit.x+1200,y:pit.y};
    mid.allies.find(a => a.seatId === 'B2')!.position = {...pit};
    mid.comms.activeContract = {status:'LOCKED_CONTRACT',proposalId:'early-pit',initiator:'B2',openedTick:11490,
      lockedTick:11495,executeTick:11502,request:{kind:'PROPOSE',intent:'START_BARON',rallyPos:{...pit},invitedSeats:['B3'],etaTicks:12},
      responses:[{kind:'ACK',seatId:'B3',tick:11495,readyInTicks:3}]};
    withBaseline(mid, tick => {
      expect(tick()).toMatchObject({intentTag:'争夺史诗资源',move:{mode:'path_to',target:pit}});
    });
  });
});

it('interrupts an executing push only for an actionable SOS or a newly visible epic', () => {
  const obs = s16Frame('B3',30000), here = obs.self.position;
  const dragon = {id:'dragon',kind:'elemental_dragon' as const,homeSide:null,position:here,hp:4000,maxHp:4000,respawnTicksRemaining:0};
  obs.sense.monsters = [dragon];
  obs.sense.visibleEnemies = [];
  obs.allies[0]!.position = {...here};
  obs.comms.activeContract = {status:'LOCKED_CONTRACT',proposalId:'push',initiator:'B2',openedTick:29995,
    lockedTick:30000,executeTick:30007,request:{kind:'PROPOSE',intent:'PUSH_TOWER',rallyPos:here,invitedSeats:['B3'],etaTicks:12},
    responses:[{kind:'ACK',seatId:'B3',tick:30000,readyInTicks:3}]};
  withBaseline(obs,tick => {
    expect(tick().commsOp).toBeUndefined();
    obs.tick = 30066; obs.gameTimeSec = obs.tick/20;
    obs.sense.monsters.push({...dragon,id:'baron',kind:'baron'});
    expect(tick().commsOp).toBeUndefined();
    obs.tick++; obs.gameTimeSec = obs.tick/20;
    expect(tick().commsOp).toMatchObject({kind:'PROPOSE',intent:'START_BARON',targetId:'baron'});
    obs.tick++; obs.gameTimeSec = obs.tick/20;
    expect(tick().commsOp).toBeUndefined();
    const enemy = fight('mage').sense.visibleEnemies[0]!;
    obs.sense.visibleEnemies = [{...enemy,position:{x:here.x+350,y:here.y}}];
    obs.self.hp = Math.ceil(obs.self.maxHp*0.25);
    for (const a of obs.allies) a.position = {x:1000,y:1000};
    expect(tick().commsOp).toBeUndefined();
    obs.allies[0]!.position = {...here};
    expect(tick().commsOp).toMatchObject({kind:'SOS',threatId:enemy.id});
  });
});

it.each(['B3','B4'] as const)('%s clears the siege minion attacking an escorted wave before farming', seat => {
  const obs = s16Frame(seat,20000), here = obs.self.position;
  obs.allies.find(a => a.seatId === 'B1')!.level = obs.self.level+2;
  obs.self.attackCooldownTicks = 0;
  obs.sense.monsters = []; obs.sense.visibleEnemies = []; obs.sense.structures = [];
  obs.allies[0]!.position = {...here};
  const minion = {position:{...here},velocity:{x:0,y:0},maxHp:1000,hp:1000,kind:'melee' as const,
    targetId:null,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0,lane:seat === 'B4' ? 'bot' as const : 'mid' as const};
  obs.sense.minions = [{...minion,id:'allied-front',side:'blue'},
    {...minion,id:'last-hit',side:'red',hp:10},
    {...minion,id:'siege-blocker',side:'red',kind:'siege',targetId:'allied-front'}];
  withBaseline(obs,tick => {
    expect(tick()).toMatchObject({intentTag:'推线',cast:{slot:'AA',targetUnitId:'siege-blocker'}});
  });
});

it('approaches a distant siege blocker on both sides of the escorted wave boundary', () => {
  const o=s16Frame('B3',32815), h=o.self;
  const front={x:9135,y:9115}, blocker={x:9339,y:9309};
  h.stats.attackRange=125;
  o.sense.monsters=[]; o.sense.visibleEnemies=[];
  o.sense.structures=(['outer','inner'] as const).map((tier,i)=>({
    id:'red-mid-'+tier,side:'red',kind:'turret',lane:'mid',tier,position:i?{x:10740,y:10740}:{x:9450,y:9320},
    hp:0,maxHp:5000,aggroTargetId:null,platesRemaining:0}));
  o.allies[0]!.position={...front};
  const minion={velocity:{x:0,y:0},maxHp:2025,hp:1359,kind:'siege' as const,
    incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0,lane:'mid' as const};
  o.sense.minions=[{...minion,id:'front',side:'blue',position:front,targetId:'blocker'},
    {...minion,id:'blocker',side:'red',position:blocker,targetId:'front'}];
  for(const position of [{x:10120,y:9856},{x:10147,y:9878}]){
    h.position=position;
    withBaseline(o,tick=>{
      const action=tick();
      expect(action.intentTag).toBe('等待补刀');
      expect(action.move?.mode).toBe('path_to');
      if(action.move?.mode==='path_to')
        expect(Math.hypot(action.move.target.x-blocker.x,action.move.target.y-blocker.y)).toBeLessThan(180);
    });
  }
});

it('continues collecting a distant wave across the approach to a visible unescorted tower', () => {
  const o=s16Frame('B4',29425), h=o.self;
  h.stats.attackRange=225;
  o.sense.visibleEnemies=[]; o.sense.monsters=[];
  const inner={id:'red-bot-inner',side:'red' as const,kind:'turret' as const,lane:'bot' as const,tier:'inner' as const,
    position:{x:14650,y:8600},hp:451,maxHp:4250,aggroTargetId:null,platesRemaining:0};
  o.sense.structures=[{...inner,id:'red-bot-outer',tier:'outer',position:{x:14820,y:4750},hp:0},inner];
  const minion={velocity:{x:0,y:0},maxHp:455,hp:119,kind:'ranged' as const,
    incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0,lane:'bot' as const};
  const wave={x:14600,y:6550};
  o.sense.minions=[{...minion,id:'back-wave',side:'red',position:wave,targetId:'blue-front'},
    {...minion,id:'blue-front',side:'blue',position:{x:14811,y:6548},targetId:'back-wave'}];
  for(const position of [{x:13702,y:9335},{x:13697,y:9355}]){
    h.position=position;
    withBaseline(o,tick=>{
      const act=tick();
      expect(act.intentTag).toBe('等待补刀');
      expect(act.move?.mode).toBe('path_to');
      if(act.move?.mode==='path_to') expect(Math.hypot(act.move.target.x-wave.x,act.move.target.y-wave.y)).toBeLessThan(300);
    });
  }
  h.position={x:13702,y:9335};
  o.sense.minions.push({...minion,id:'tank',side:'blue',kind:'siege',position:inner.position,hp:1500,maxHp:1500,targetId:inner.id});
  withBaseline(o,tick=>expect(tick().move).toMatchObject({mode:'path_to',target:inner.position}));
});

it('keeps withdrawing across the Smite approach boundary above execute health and secures a lethal dragon', () => {
  const obs = s16Frame('B2',8807), h = obs.self, pit = RIFT_MAP_SPEC.pits.dragon.center;
  const dragon = {id:'elemental-dragon',kind:'elemental_dragon' as const,homeSide:null,
    hp:1090,maxHp:6000,position:{...pit},respawnTicksRemaining:0};
  h.hp = Math.round(h.maxHp * 0.08);
  h.summoners[1] = {spell:'smite',cooldownTicks:0}; h.smiteDamage = 900;
  obs.sense.monsters = [dragon];
  obs.sense.visibleEnemies = [{...fight('mage').sense.visibleEnemies[0]!,position:{...pit}}];
  withBaseline(obs, tick => {
    for (const distance of [490,511,493]) {
      h.position = {x:pit.x+distance,y:pit.y};
      expect(tick().intentTag).toBe('脱战补给');
    }
    dragon.hp = 900;
    expect(tick().instantCast).toEqual({slot:'SUMMONER_2',targetUnitId:dragon.id});
  });
});

it('withdraws beyond a damaged Baron before starting a low-health recall', () => {
  const obs = s16Frame('B2',26000), h = obs.self, pit=RIFT_MAP_SPEC.pits.baron.center;
  h.hp = Math.floor(h.maxHp*0.1);
  obs.sense.visibleEnemies=[]; obs.sense.activeSkillshots=[]; obs.sense.minions=[];
  obs.sense.lastSeenEnemies={};
  obs.sense.monsters=[{id:'baron',kind:'baron',homeSide:null,position:{...pit},hp:10000,maxHp:17792,respawnTicksRemaining:0}];
  h.position={x:pit.x+660,y:pit.y};
  withBaseline(obs,tick=>{
    expect(tick().move?.mode).toBe('path_to');
    h.position={x:pit.x+1100,y:pit.y};
    expect(tick().move?.mode).toBe('recall');
  });
});

it('hands a cross-lane push to the named covered tower and keeps collection and combat available',()=>{
  const o=s16Frame('B1',25741),h=o.self,rival=fight('zed').sense.visibleEnemies[0]!;
  const tower={id:'red-mid-inhibitor',kind:'turret' as const,side:'red' as const,lane:'mid' as const,tier:'inhibitor' as const,
    position:{x:12060,y:12060},hp:670,maxHp:4250,aggroTargetId:null,platesRemaining:0};
  h.position={x:10293,y:11786}; h.stats.attackRange=525; h.attackCooldownTicks=0;
  o.sense.monsters=[]; o.sense.visibleEnemies=[]; o.sense.structures=[tower,
    {...tower,id:'red-mid-inner',tier:'inner',position:{x:10740,y:10740},hp:0},
    {...tower,id:'red-mid-outer',tier:'outer',position:{x:9450,y:9320},hp:0}];
  const m={kind:'melee' as const,lane:'mid' as const,velocity:{x:0,y:0},hp:824,maxHp:824,
    targetId:null,incomingTowerDamagePerTick:0,incomingMinionDamagePerTick:0};
  o.sense.minions=[{...m,id:'local-wave',side:'red',position:{x:11400,y:11500}},
    {...m,lane:'top',id:'distant-wave',side:'red',position:{x:2716,y:14227}}];
  o.comms.activeContract={status:'LOCKED_CONTRACT',initiator:'B1',proposalId:'push-mid',openedTick:25478,lockedTick:25479,executeTick:25490,
    request:{kind:'PROPOSE',intent:'PUSH_TOWER',targetId:tower.id,rallyPos:tower.position,etaTicks:12,invitedSeats:['B3']},
    responses:[{kind:'ACK',seatId:'B3',tick:25479,readyInTicks:0}]};
  withBaseline(o,tick=>expect(tick()).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to'}}));
  o.sense.minions.push({...m,id:'escort',side:'blue',position:{x:11500,y:11700},targetId:tower.id});
  o.allies[0]!.position={x:11400,y:11700};
  withBaseline(o,tick=>expect(tick().move).toMatchObject({mode:'path_to',target:tower.position}));
  o.sense.visibleEnemies=[{...rival,id:'R2',seatId:'R2',hp:15,position:{x:h.position.x+200,y:h.position.y}}];
  o.allies[0]!.position={...h.position};
  withBaseline(o,tick=>expect(tick().cast).toMatchObject({targetUnitId:'R2'}));
});

it('keeps an unsupported farming champion from chasing through a second enemy attack range', () => {
  const o=s16Frame('B3',39732),h=o.self;
  h.championId='galio'; h.position={x:4490,y:4501}; h.stats.attackRange=150;
  h.stats.moveSpeed=174; h.attackCooldownTicks=0; h.hp=h.maxHp=3177;
  o.sense.monsters=[]; o.sense.structures=[];
  const e=fight('zed').sense.visibleEnemies[0]!;
  const carry={...e,id:'R3',seatId:'R3' as const,hp:1505,maxHp:2036,attackRange:550,position:{x:5048,y:5056}};
  const support={...e,id:'R5',seatId:'R5' as const,hp:1992,maxHp:2619,attackRange:550,position:{x:4894,y:4960}};
  o.sense.visibleEnemies=[carry,support];
  for(const a of o.allies)a.position={x:14000,y:14000};
  const m={kind:'melee' as const,lane:'mid' as const,velocity:{x:0,y:0},hp:900,maxHp:1144,
    targetId:null,incomingMinionDamagePerTick:0,incomingTowerDamagePerTick:0};
  o.sense.minions=[{...m,id:'farm',side:'red',position:{x:6160,y:6170}},
    {...m,id:'front',side:'blue',position:{x:6089,y:6083}}];
  withBaseline(o,tick=>expect(tick().move).toEqual({mode:'stop'}));
  carry.position={x:4570,y:4540}; carry.hp=10; o.allies[0]!.position={...h.position};
  withBaseline(o,tick=>expect(tick().cast?.targetUnitId).toBe(carry.id));
});

it('routes by visible grove readiness and reserves Smite for a contested epic', () => {
  const obs = s16Frame('B2', 1800), h = obs.self;
  const camps = ['blue-blue_buff', 'blue-gromp'].map(id => {
    const site = RIFT_MAP_SPEC.camps.find(c => c.id === id)!;
    return {id, kind:site.kind, position:site.position, homeSide:site.side, hp:2000, maxHp:2000,
      respawnTicksRemaining:0};
  });
  const marked = {...camps[0]!, groveReadyInTicks:600}, other = camps[1]!;
  obs.sense.monsters = camps;
  obs.sense.visibleEnemies = [];
  h.position = marked.position;
  h.summoners[1] = {spell:'smite', cooldownTicks:0};
  const smite = (id: string) => ({slot:'SUMMONER_2', targetUnitId:id});
  withBaseline(obs, tick => {
    Object.assign(h,{groveInteractionRange:275});
    h.stats.attackRange = 475;
    h.position = {x:marked.position.x-400,y:marked.position.y};
    const approach = tick();
    expect(approach.move).toEqual({mode:'path_to',target:marked.position});
    expect(approach.cast?.slot).not.toBe('AA');
    h.position = {x:marked.position.x-275,y:marked.position.y};
    expect(tick().cast).toEqual({slot:'AA',targetUnitId:marked.id});
    for (const remaining of [50,37,10,1]) {
      h.castLockTicksRemaining = remaining;
      const channel = tick();
      expect(channel.move).toEqual({mode:'stop'});
      expect(channel.cast).toBeUndefined();
      expect(channel.instantCast).toBeUndefined();
    }
    h.castLockTicksRemaining = 0;
    obs.sense.monsters[0] = marked;
    h.position = {x:marked.position.x-551,y:marked.position.y};
    expect(tick().instantCast).not.toEqual(smite(marked.id));
    h.position = marked.position;
    expect(tick().instantCast).toEqual(smite(marked.id));
    h.summoners[1]!.cooldownTicks = 900;
    expect(tick().move).toEqual({mode:'path_to', target:other.position});
    marked.groveReadyInTicks = 0;
    h.summoners[1]!.cooldownTicks = 0;
    const harvest = tick();
    expect(harvest.cast).toMatchObject({slot:'AA', targetUnitId:marked.id});
    expect(harvest.instantCast).not.toEqual(smite(marked.id));
    marked.groveReadyInTicks = 600;
    obs.tick = 9600;
    const pit = RIFT_MAP_SPEC.pits.baron.center;
    obs.sense.monsters.push({id:'voidgrub-1',kind:'voidgrubs',position:pit,homeSide:null,
      hp:1800,maxHp:2269,respawnTicksRemaining:0});
    h.position = pit;
    marked.position = pit;
    const contest = tick();
    expect(contest.intentTag).toBe('争夺史诗资源');
    expect(contest.instantCast).not.toEqual(smite(marked.id));
    obs.sense.monsters.at(-1)!.hp = 300;
    expect(tick().instantCast).toEqual(smite('voidgrub-1'));
  });
});
