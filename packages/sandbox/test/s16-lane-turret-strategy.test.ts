import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { changeFocus, spawnMinion, summonHerald, updateBattlefield } from '../../rift-sim/src/battlefield.js';
import { createRiftSimulator } from '../../rift-sim/src/index.js';
import { buy } from '../../rift-sim/src/shop.js';
import { advance, lolArena, statParityArena } from '../../rift-sim/test/fixtures.js';
import { applyDraftSelection, createDraftState, lockDraft, LOL_CATALOG, requireLolChampion } from '../../hero-catalog/src/index.js';
import { ProposeSchema, HeroKitMetadataSchema, LOL_S16_CONSTANTS, PlayerObservationSchema, RIFT_MAP_SPEC, SEAT_IDS } from '@arena/protocol';
import type { SeatId, TickAction, Vec2 } from '@arena/protocol';
import { createDefaultPlaybook, createLolBaselineWorkspace, createMatchSeatController, createSdkHelpers, createSmokeObservation, createTemplateWorkspace, SeatRuntime, SeatWorkspace } from '../src/index.js';

const template = createLolBaselineWorkspace();
const vault = fileURLToPath(new URL('../../../data/base-strategies/worlds-s16-10gen/',import.meta.url));
const versions = ['best-checkpoint','latest'];
function workspace(seat: string, version: string) {
  const root = join(vault,seat,version);
  const paths = readdirSync(root,{recursive:true,encoding:'utf8'}).filter(p => p.endsWith('.js'));
  return SeatWorkspace.fromFiles(Object.fromEntries(paths.map(p => [p.replaceAll('\\', '/'),readFileSync(join(root,p),'utf8')])));
}
function frame(id: SeatId = 'B4', tick = 12500) {
  const o = PlayerObservationSchema.parse(createSmokeObservation(id,tick));
  Object.assign(o.self,{position:{x:8000,y:8000},lolRules:true,gold:0,championId:'vayne'});
  o.self.inventory[0] = {itemId:'dorans_blade',cooldownTicks:0};
  return o;
}
type Frame = ReturnType<typeof frame>;
function player(o: Frame, files = template, probe?: string) {
  const vm = new SeatRuntime(probe ? SeatWorkspace.fromFiles({...files.files,'index.js':
    "const macro=require('./macro'), fight=require('./teamfight'), jungle=require('./jungle'); exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);"+probe+"}});"
  }) : files);
  try {
    const init = vm.onMatchStart({matchId:'tower-lane',seatId:o.self.seatId,championId:o.self.championId,myHeroSpec:o.myHeroSpec,playbook:o.playbook});
    expect(init.error).toBeUndefined();
    const result = vm.onTick({...o,...createSdkHelpers(o)});
    expect(result.error).toBeUndefined();
    return result.action;
  } finally { void vm.close(); }
}
const gap=(a:Vec2,b:Vec2) => Math.hypot(a.x-b.x,a.y-b.y);
function turret(o:Frame,id:string,position:Vec2,lock:string|null=null,lane:'top'|'mid'|'bot'|null=id.includes('gate')?null:'mid') {
  const gate=id.includes('gate');
  o.sense.structures.push({id,position,kind:'turret',side:'red',tier:gate?'nexus':'outer',lane,
    hp:5000,maxHp:5000,platesRemaining:gate?0:5,aggroTargetId:lock});
}
function minion(o:Frame,side:'red'|'blue',position:Vec2,hp=500,rate=0) {
  o.sense.minions.push({id:'minion-'+o.sense.minions.length,side,kind:'melee',lane:'bot',position,hp,maxHp:500,velocity:{x:0,y:0},
    targetId:null,incomingTowerDamagePerTick:rate,incomingMinionDamagePerTick:0});
}
function foe(o:Frame,position:Vec2) {
  o.sense.visibleEnemies.push({id:'R1',seatId:'R1',championId:'darius',hp:20,maxHp:1000,level:5,mana:100,maxMana:200,
    position,shield:0,velocity:{x:0,y:0},observedCasts:[]});
}

it('uses minion type, health, lane position and reinforcement time to classify the wave', () => {
  const o=frame('B4',4800), clash={x:7000,y:1350};
  o.sense.minions=[];
  minion(o,'blue',clash);
  minion(o,'red',clash);
  o.sense.minions[1]!.kind='siege';
  const state=()=>player(o,template,"return {intentTag:o.waveState};").intentTag;
  expect(state()).toBe('BOUNCE_IN');
  o.tick=1850; o.self.level=1;
  expect(state()).toBe('EVEN');
  o.tick=4800;
  o.sense.minions[0]!.kind='siege';
  o.sense.minions[1]!.kind='ranged';
  expect(state()).toBe('SLOW_PUSH');
  minion(o,'blue',{x:5700,y:1350});
  expect(state()).toBe('FAST_CRASH');
  const eta=player(o,template,"return {intentTag:String(o.reinforcementEta)};").intentTag;
  expect(Number(eta)).toBe(Math.ceil(1300 / LOL_S16_CONSTANTS.minions.moveSpeedPerTick));
  o.sense.minions=[];
  expect(state()).toBe('EVEN');
  const emptyEta=Number(player(o,template,"return {intentTag:String(o.reinforcementEta)};").intentTag);
  expect(emptyEta).toBeGreaterThan(600);
  minion(o,'red',clash); minion(o,'blue',clash);
  o.self.gold=1500;
  expect(state()).toBe('FAST_CRASH');
});

it('reports the next spawn independently of inbound reinforcements at the cadence changes', () => {
  const {w}=lolArena('ashe','lux');
  const o=frame('B4');
  const cases=[
    [16799,1,false],[16800,500,true],[16801,499,false],
    [35799,1,false],[35800,400,true],[35999,201,false],
    [36000,200,false],[36199,1,false],[36200,400,true],
  ] as const;
  for (const [tick,countdown,spawns] of cases) {
    w.tick=o.tick=tick;
    const before=w.minions.length;
    updateBattlefield(w);
    expect(w.minions.length>before).toBe(spawns);
    const action=player(o,template,"return {intentTag:String(o.nextWaveEta)};");
    expect(Number(action.intentTag)).toBe(countdown);
  }
});

it('keeps an unsupported GANK approach outside the wave-spacing boundary without suppressing a supported handoff',()=>{
  const o=frame('B5',3174);
  Object.assign(o.self,{championId:'mel',position:{x:13830,y:2707},hp:697,maxHp:697,attackCooldownTicks:10,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,moveSpeed:165});
  minion(o,'red',{x:13616,y:2551},350);
  foe(o,{x:14366,y:3153});
  const target=o.sense.visibleEnemies[0]!;
  Object.assign(target,{id:'R4',seatId:'R4',hp:332,maxHp:830,attackRange:550});
  o.sense.visibleEnemies.push({...target,id:'R5',seatId:'R5',position:{x:14350,y:3240}});
  for(const a of o.allies) a.position={x:8000,y:8000};
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  Object.assign(adc,{hp:500,position:{x:13475,y:2526}});
  Object.assign(adc.stats,{attackRange:575});
  const plan="const t=ctx.sense.visibleEnemies[0];o.role='support';o.wave=ctx.sense.minions;o.focus=t;o.enemies=ctx.sense.visibleEnemies;o.lanePhase=o.holdWave=true;o.yieldLastHit=true;o.nearFountain=false;o.defense=o.epic=o.pitInvitation=o.tower=undefined;o.request={intent:'GANK',targetId:t.id,rallyPos:t.position};o.safeLanding=()=>true;return o.laneAction() || {move:{mode:'path_to',target:t.position},intentTag:'resume gank'};";
  const turn=()=>player(o,template,plan);
  expect(turn()).toMatchObject({move:{mode:'stop'},intentTag:'控线安全距离'});
  adc.position={...target.position};
  expect(turn()).toMatchObject({intentTag:'resume gank'});
  adc.position={x:13475,y:2526};
  o.sense.visibleEnemies.forEach(e=>e.attackRange=300);
  expect(turn()).toMatchObject({intentTag:'resume gank'});
});

const seats = readdirSync(vault,{withFileTypes:true}).filter(d=>d.isDirectory()).flatMap(d=>versions.map(version=>({
  name:d.name+'/'+version,load:()=>workspace(d.name,version),
})));
it.each([{name:'template',load:()=>template},...seats])('$name leaves both nexus turrets before low-health retreat or attack windup can override movement', ({load}) => {
  const o=frame('B1',22000), a={x:8000,y:8000}, b={x:8608,y:8000};
  o.self.position={x:8304,y:8250}; o.self.hp=10; o.self.attackWindupTicks=3;
  turret(o,'red-gate-1',a); turret(o,'red-gate-2',b,o.self.id);
  const action=player(o,load());
  expect(action.intentTag).toBe('脱离防御塔');
  expect(action.cast).toBeUndefined();
  if (action.move?.mode!=='path_to') throw Error('expected a radial path');
  for (const t of [a,b]) expect(gap(action.move.target,t)).toBeGreaterThanOrEqual(900);
  expect(action.move.target.y).toBeGreaterThan(o.self.position.y);
});

it('selects a locking gate ahead of a nearer tower and tests cover independently at both gates', () => {
  const o=frame(), a={x:8100,y:8000}, b={x:8708,y:8000};
  turret(o,'red-gate-1',a); turret(o,'red-gate-2',b,'B4');
  minion(o,'blue',{x:7400,y:8000}); minion(o,'blue',{x:7400,y:8005});
  expect(player(o,template,"return {intentTag:[o.tower.id,o.turrets.length,o.aggroTurrets.length,o.threatTurrets.length].join('/')};").intentTag)
    .toBe('red-gate-2/2/1/1');
});

it.each([[80,12,false],[420,2,true],[0,0,false]] as const)('predicts whether the last covering soldier (HP %i, incoming %i/tick) will survive the exit', (hp,rate,safe) => {
  const o=frame('B1',18100), center={x:8230,y:8000};
  turret(o,'red-mid-outer',center); if (hp) minion(o,'blue',center,hp,rate);
  expect(player(o,template,'return {intentTag:String(o.cover)};').intentTag).toBe(String(safe));
  if (!safe) expect(player(o).intentTag).toBe('脱离防御塔');
  if (hp) {
    minion(o,'blue',center,50,10);
    expect(player(o,template,'return {intentTag:String(o.cover)};').intentTag).toBe(String(safe));
    minion(o,'blue',center,500,0);
    o.sense.minions[o.sense.minions.length-1]!.kind = 'siege';
    expect(player(o,template,'return {intentTag:String(o.cover)};').intentTag).toBe('true');
  }
});

it.each(versions)('B2 %s keeps lane bias out of a 1220-unit cover decision', version => {
  const o=frame('B2'), center={x:8400,y:8000};
  turret(o,'red-mid-outer',center); minion(o,'blue',{x:7180,y:8000}); o.sense.minions[0]!.lane='mid';
  expect(player(o,workspace('B2-grok',version),'return {intentTag:String(o.cover)};').intentTag).toBe('false');
});

it('protects covered defenders from direct specialist attacks, clustered casts', () => {
  const o=frame('B1',19000), center={x:8380,y:8000};
  turret(o,'red-mid-outer',center); minion(o,'blue',center); minion(o,'blue',center); foe(o,center);
  const result=player(o,template,"const a={}, f=fight(ctx,a,o,{}); f.aa(ctx.sense.visibleEnemies[0]); f.cast('Q',ctx.sense.visibleEnemies[0]); return {...a,intentTag:String(f.foes.length)};");
  expect(result).toEqual({intentTag:'0'});
  const cmd=player(o,template,"const a={cast:{slot:'Q',targetPos:ctx.sense.visibleEnemies[0].position}}; o.guardCasts(a); return a;");
  expect(cmd.cast).toBeUndefined();
});

it.each([{name:'template',load:()=>template},...seats])('$name checks the landing of a backward ranged kite against public tower sites in fog', ({load}) => {
  const o=frame('B4',19000), site=RIFT_MAP_SPEC.structures.find(s=>s.id==='red-mid-outer')!;
  o.self.position={x:site.position.x-866,y:site.position.y};
  o.self.stats.attackRange=600; o.self.stats.moveSpeed=350; o.self.attackCooldownTicks=4; o.self.attackWindupTicks=0;
  foe(o,{x:o.self.position.x-330,y:o.self.position.y});
  o.sense.visibleEnemies[0]!.hp=950;
  const result=player(o,load(),"o.target=ctx.sense.visibleEnemies[0]; const a={move:{mode:'stop'}}, f=fight(ctx,a,o,{}); fight.walk(f,f.foes[0]); return {...a,intentTag:String(f.safe(o.knownTurrets.find(t=>t.id==='red-mid-outer').position))};");
  expect(result).toMatchObject({intentTag:'false',move:{mode:'stop'}});
});

it.each(['template','B4-gpt','R4-kimi'])('%s stays for the bot wave at 50%% HP and at full health with a paid combine', seat => {
  const files=seat==='template' ? template : workspace(seat,'best-checkpoint');
  for (const hp of [0.5,1]) {
    const o=frame(); o.self.hp=Math.round(o.self.maxHp*hp); o.self.gold=hp===1 ? 2400 : 350;
    minion(o,'red',{x:8350,y:8000},300);minion(o,'red',{x:8400,y:8000},200);
    const a=player(o,files);
    expect(a.move?.mode).not.toBe('recall');
    expect(a.intentTag).not.toMatch(/回城|脱战补给/);
  }
});

it('takes the ten-minute dragon invitation only when locked, spawned, supported and the outer wave is safe', () => {
  const o=frame();
  const pit=RIFT_MAP_SPEC.pits.dragon.center, jungler=o.allies.find(a=>a.seatId==='B2')!;
  o.sense.monsters=[{id:'dragon',kind:'elemental_dragon',homeSide:null,position:pit,hp:5100,maxHp:5100,respawnTicksRemaining:0}];
  jungler.position=pit;
  const probe="const m=jungle(ctx,o); return {intentTag:[o.request?.intent || '-',m?.id || '-'].join('/')};";
  expect(player(o,template,probe).intentTag).toBe('-/-');
  const contract = {initiator:'B2',proposalId:'call',openedTick:o.tick-10,
    request:{kind:'PROPOSE',intent:'CONTEST_DRAGON',targetId:'dragon',rallyPos:pit,invitedSeats:['B4'],etaTicks:20},
    responses:[{seatId:'B4',kind:'ACK',tick:o.tick-5,readyInTicks:2}]} satisfies Omit<NonNullable<Frame['comms']['activeContract']>,'status'>;
  const locked = { ...contract,status:'LOCKED_CONTRACT' as const,lockedTick:o.tick-4,executeTick:o.tick+16 };
  o.comms.activeContract=locked;
  expect(player(o,template,probe).intentTag).toBe('CONTEST_DRAGON/dragon');
  o.comms.activeContract={...contract,status:'PENDING'};
  expect(player(o,template,probe).intentTag).toBe('-/-');
  o.comms.activeContract=locked;
  o.sense.monsters[0]!.hp=null;
  expect(player(o,template,probe).intentTag).toBe('-/-');
  o.sense.monsters[0]!.hp=5100; jungler.position={x:2000,y:2000};
  expect(player(o,template,probe).intentTag).toBe('-/-');
  jungler.position=pit;
  const outer=RIFT_MAP_SPEC.structures.find(s=>s.id==='blue-bot-outer')!;
  for(let i=0;i<3;i++)minion(o,'red',outer.position);
  expect(player(o,template,probe).intentTag).toBe('-/-');
});

it('rejects a distant ADC gank invitation and keeps it out of the locked rally plan', () => {
  const o=frame();
  const call={initiator:'B2',proposalId:'gank',openedTick:o.tick-3,
    request:{kind:'PROPOSE',intent:'GANK',rallyPos:{x:11500,y:8000},invitedSeats:['B4'],etaTicks:20},
    responses:[]} satisfies Omit<NonNullable<Frame['comms']['activeContract']>,'status'>;
  o.comms.activeContract={...call,status:'PENDING'};
  expect(player(o).commsOp).toMatchObject({kind:'REJECT',proposalId:'gank',reason:'WAVE_TRAPPED'});
  o.comms.activeContract={...call,status:'LOCKED_CONTRACT',lockedTick:o.tick,executeTick:o.tick+20,
    responses:[{kind:'ACK',seatId:'B4',tick:o.tick-1,readyInTicks:1}]};
  expect(player(o,template,"return {intentTag:String(!!o.request)};").intentTag).toBe('false');
});

it('backs out of two minion attacks at 71% HP while protecting a true melee execute', () => {
  const o=frame('B1'); o.self.stats.attackRange=175; o.self.hp=Math.floor(o.self.maxHp*0.71);
  foe(o,{x:8140,y:8000}); o.sense.visibleEnemies[0]!.hp=950;
  for(let i=0;i<3;i++) { minion(o,'red',{x:8200+i*30,y:8000}); const m=o.sense.minions.at(-1)!; m.lane='top'; m.targetId=o.self.id; }
  expect(player(o)).toMatchObject({intentTag:'脱离兵线仇恨',move:{mode:'path_to'}});
  o.sense.visibleEnemies[0]!.hp=10;
  expect(player(o).intentTag).not.toBe('脱离兵线仇恨');
});

it('lets the support hold for a returning ADC and farm a dying minion until the ADC is in range', () => {
  const o=frame('B5'); o.self.stats.attackRange=550; o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  minion(o,'red',{x:8350,y:8000},320); minion(o,'red',{x:8380,y:8000},350);
  const adc=o.allies.find(a=>a.seatId==='B4')!; adc.position={x:6200,y:8000}; adc.velocity={x:34,y:0};
  expect(player(o).intentTag).toBe('为射手控线');
  o.sense.minions[0]!.hp=1;
  expect(player(o).cast).toMatchObject({slot:'AA',targetUnitId:o.sense.minions[0]!.id});
  adc.position={x:7950,y:8000};
  expect(player(o).cast?.slot).not.toBe('AA');
});

it('shares charged executes with the nearby bot carry and prioritizes the cannon over a low melee minion', () => {
  const o=frame('B5');
  Object.assign(o.self,{supportQuestCharges:1,attackCooldownTicks:0,attackWindupTicks:0});
  o.self.inventory[0]={itemId:'world_atlas',cooldownTicks:0};
  o.self.stats.attackRange=550;
  minion(o,'red',{x:8350,y:8000},120);
  o.sense.minions[0]!.kind='siege';
  o.allies.find(a=>a.seatId==='B4')!.position={x:7950,y:8000};
  expect(player(o).cast).toMatchObject({slot:'AA',targetUnitId:'minion-0'});
  minion(o,'red',{x:8400,y:8000},70);
  expect(player(o).cast?.targetUnitId).toBe('minion-0');
  o.sense.minions[0]!.hp=450;
  expect(player(o).cast).toMatchObject({slot:'AA',targetUnitId:'minion-1'});
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  adc.position={x:6900,y:8000};
  o.allies.find(a=>a.seatId==='B2')!.position={x:8100,y:8000};
  expect(player(o).cast?.slot).not.toBe('AA');
  adc.position={x:7950,y:8000};
  o.self.supportQuestCharges=0;
  expect(player(o).cast?.slot).not.toBe('AA');
});

it('uses post-attack health to spend a second support charge or contest early level two', () => {
  const o=frame('B5',4800);
  Object.assign(o.self,{supportQuestCharges:2,attackCooldownTicks:0,attackWindupTicks:0});
  o.self.inventory[0]={itemId:'world_atlas',cooldownTicks:0};
  o.self.stats.attackRange=550;
  o.allies.find(a=>a.seatId==='B4')!.position={x:7950,y:8000};
  minion(o,'red',{x:8080,y:8000},160);
  const attack=()=>player(o).cast?.targetUnitId;
  expect(attack()).toBe('minion-0');
  o.self.supportQuestCharges=1;
  expect(attack()).not.toBe('minion-0');
  o.tick=1700; o.self.level=1;
  expect(attack()).toBe('minion-0');
  o.self.supportQuestCharges=0;
  expect(attack()).not.toBe('minion-0');
});

it('restores the public nexus turret hazard in fog three minutes after seeing it fall', async () => {
  const o=frame('B3',20000);
  o.sense.structures=[];
  turret(o,'red-gate-1',{x:14000,y:14000});
  o.sense.structures[0]!.hp=0;
  const vm=new SeatRuntime(template.withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){return {intentTag:String(macro(ctx,ctx.playbook).knownTurrets.some(t=>t.id==='red-gate-1'))}}});`));
  const step=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)}); expect(r.error).toBeUndefined(); return r.action.intentTag;};
  try {
    expect(step()).toBe('false');
    o.tick+=100; expect(step()).toBe('false');
    o.sense.structures=[];
    o.tick=23599; expect(step()).toBe('false');
    o.tick++; expect(step()).toBe('true');
  } finally { await vm.close(); }
});

it('steps off a hostile skillshot during a passive farm approach and resumes when the path is clear', () => {
  const o=frame('B4',3600);
  o.self.attackWindupTicks=0;
  o.self.position={x:8000,y:8000};
  o.self.stats.moveSpeed=350;
  minion(o,'red',{x:8400,y:8000});
  const origin={x:7680,y:8000};
  o.sense.activeSkillshots=[{id:'lane-shot',side:'red',sourceId:'R5',primitiveId:'P01',position:origin,
    geometry:{shape:'line',origin,direction:{x:1,y:0},width:100,range:700},
    velocity:{x:70,y:0},ticksToImpact:5,ticksToExpire:10}];
  const action=player(o);
  expect(action).toMatchObject({intentTag:'躲避技能',move:{mode:'path_to'}});
  if (action.move?.mode==='path_to') expect(Math.abs(action.move.target.y-8000)).toBeGreaterThan(93);
  o.sense.activeSkillshots[0]!.side='blue';
  expect(player(o).intentTag).not.toBe('躲避技能');
});

it('keeps a ten-minute catch through a quiet wave and releases it at the river or to the bot carry', async () => {
  const o=frame('B3',11999);
  o.self.position={x:6000,y:4500};
  for (const ally of o.allies) ally.position={x:1000,y:1000};
  const side={x:6200,y:1350};
  minion(o,'red',side);
  const files=template.withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);return {intentTag:o.lane+'/'+!!o.collectLane}}});`);
  const vm=new SeatRuntime(files);
  const step=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)}); expect(r.error).toBeUndefined(); return r.action.intentTag;};
  try {
    expect(step()).toBe('mid/false');
    o.tick++;
    minion(o,'red',{x:6350,y:5200});
    o.sense.minions[1]!.lane='mid';
    expect(step()).toBe('mid/true');
    o.sense.minions.splice(1,1);
    minion(o,'blue',{x:9000,y:9000});
    o.sense.minions[1]!.lane='mid';
    o.tick++;
    expect(step()).toBe('bot/true');
    o.sense.minions=[];
    minion(o,'blue',{x:10000,y:1400});
    o.tick++;
    expect(step()).toBe('bot/true');
    o.sense.minions[0]!.position={x:14650,y:3100};
    o.tick++;
    expect(step()).toBe('mid/false');
    minion(o,'red',side);
    o.allies.find(a=>a.seatId==='B4')!.position={x:6200,y:2750};
    o.tick++;
    expect(step()).toBe('mid/false');
  } finally { await vm.close(); }
});

it('collects an unattended adjacent lane after lane phase when there is no local wave', () => {
  const o=frame('B3',22000);
  Object.assign(o.self,{attackCooldownTicks:0,attackWindupTicks:0});
  minion(o,'red',{x:8800,y:8000},35);
  const probe="o.split=false; o.siege=false; o.baseOpen=false; o.request=undefined; return o.laneAction() || {};";
  expect(player(o,template,probe).intentTag).toBe('等待补刀');
  o.allies.find(a=>a.seatId==='B4')!.position={x:8850,y:8000};
  expect(player(o,template,probe).intentTag).toBeUndefined();
});

it('returns to a claimed home-side wave beyond local farming range while an unrelated opponent is visible', () => {
  const o=frame('B1',19000);
  Object.assign(o.self,{attackWindupTicks:0,attackCooldownTicks:0});
  for (const x of [2200,2240,2280]) {
    minion(o,'red',{x,y:8200});
    o.sense.minions.at(-1)!.lane='top';
  }
  foe(o,{x:9100,y:8900});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:900,maxHp:1000,attackRange:450});
  const a=player(o,template,"o.collectLane=o.farmFirst=true;o.siege=o.baseOpen=o.defense=o.threatened=false;o.request=undefined;o.safeLanding=o.safeFarm=()=>true;return o.laneAction() || {};");
  expect(a.intentTag).toBe('接线过河');
  if (a.move?.mode!=='path_to') throw Error('Expected the carry to go back to its claimed wave');
  expect(gap(a.move.target,o.sense.minions[2]!.position)).toBeLessThan(o.self.stats.attackRange+27);
});

it('keeps collecting across a gank rally boundary when its visible target is not a supported fight', () => {
  const o=frame('B3',21736);
  o.self.stats.attackRange=550;
  const rally={x:8000,y:6200};
  foe(o,rally);
  minion(o,'red',{x:8100,y:7350},500);
  const request="o.split=true; o.siege=false; o.baseOpen=false; o.focus=undefined; o.reinforce=undefined; o.request={intent:'GANK',rallyPos:{x:8000,y:6200},targetId:'R1'};";
  const action='return o.laneAction() || {};';
  for (const distance of [1789,1805]) {
    o.self.position={x:8000,y:rally.y+distance};
    expect(player(o,template,request+action).intentTag).toBe('等待补刀');
  }
  o.self.position={x:8000,y:rally.y+1789};
  const enemy="ctx.sense.visibleEnemies.find(e=>e.id==='R1')";
  expect(player(o,template,request+'o.reinforce='+enemy+';'+action).intentTag).toBeUndefined();
  expect(player(o,template,request+'o.focus='+enemy+';'+action).intentTag).toBeUndefined();
  o.sense.visibleEnemies=[];
  expect(player(o,template,request+action).intentTag).toBeUndefined();
});

it('takes a collectible last hit, lets a doomed projectile target go, and respects an active windup', () => {
  const o=frame('B4');
  Object.assign(o.self,{attackWindupTicks:0,attackCooldownTicks:0});
  o.self.stats.attackRange=550;
  minion(o,'red',{x:8350,y:8000},3,12); minion(o,'red',{x:8380,y:8000},25);
  expect(player(o).cast).toMatchObject({slot:'AA',targetUnitId:'minion-1'});
  o.self.attackWindupTicks=3;
  expect(player(o).cast).toBeUndefined();
});

it('reserves the next attack for a single incoming last hit even when the wave has no collection order', () => {
  const o=frame('B4',7200);
  Object.assign(o.self,{attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,attacksPerThousandTicks:50});
  for (const slot of ['Q','W','E'] as const) o.self.skills[slot].rank=0;
  minion(o,'red',{x:8350,y:8000});
  const m=o.sense.minions[0]!;
  Object.assign(m,{hp:createSdkHelpers(o).math.estimateDamage('AA',m.id)+8,
    incomingMinionDamagePerTick:2,nextHitTicks:27,nextHitDamage:14});
  foe(o,{x:8490,y:8000});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:900,maxHp:1000,attackRange:450});
  const probe="o.waveToCollect=false;const a=o.laneAction();return {...a,intentTag:a?.intentTag+'/'+!!o.holdForFarm};";
  const held=player(o,template,probe);
  expect(held.intentTag).toBe('等待补刀/true');
  expect(held.cast).toBeUndefined();
  // Released bolts remain observable after their shooters switch targets and their sustained rate drops to zero.
  Object.assign(m,{hp:createSdkHelpers(o).math.estimateDamage('AA',m.id)+35,incomingMinionDamagePerTick:0,
    nextHitTicks:3,nextHitDamage:10,alliedHits:[{delay:16,damage:15},{delay:12,damage:18},{delay:3,damage:10}]});
  expect(player(o,template,probe).intentTag).toBe('等待补刀/true');
  o.sense.visibleEnemies[0]!.hp=15;
  expect(player(o,template,probe).intentTag).toBe('undefined/false');
});

it('takes a covered contested auto when only one nearby opponent can answer during the windup', () => {
  const o=frame('B4',7600);
  Object.assign(o.self,{hp:600,maxHp:1000,attackCooldownTicks:0,attackWindupTicks:0});
  o.self.stats.attackRange=550;
  minion(o,'red',{x:8300,y:8000},15);
  minion(o,'blue',{x:8260,y:8010});
  for (const x of [8410,9090]) {
    foe(o,{x,y:8000});
    Object.assign(o.sense.visibleEnemies.at(-1)!,{hp:900,maxHp:1000,attackRange:550});
  }
  const decision=()=>player(o,template,"o.alliesNear=1;o.enemiesNear=2;return o.laneAction() || {};");
  expect(decision().cast).toEqual({slot:'AA',targetUnitId:o.sense.minions[0]!.id});
  o.sense.visibleEnemies[1]!.position.x=8375;
  expect(decision().cast).toBeUndefined();
});

it('takes an uncontested in-range last hit below thirty percent health and declines a trade when threatened', () => {
  const o=frame('B3',8000);
  Object.assign(o.self,{hp:235,maxHp:1000,attackCooldownTicks:0,attackWindupTicks:0});
  o.self.stats.attackRange=500;
  minion(o,'red',{x:8260,y:8000},10);
  o.sense.minions[0]!.lane='mid';
  const plan="const a=o.laneAction();return a || {intentTag:o.avoidTrade?'hold':'trade'};";
  expect(player(o,template,plan).cast).toEqual({slot:'AA',targetUnitId:o.sense.minions[0]!.id});
  foe(o,{x:8300,y:8000});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:900,maxHp:1000,attackRange:550});
  expect(player(o,template,plan).intentTag).toBe('hold');
});

it('starts a ranged attack ahead of allied focus fire only when its projected impact can secure the minion', () => {
  const o=frame('B4',6800);
  Object.assign(o.self,{attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,attacksPerThousandTicks:40});
  for (const slot of ['Q','W','E'] as const) o.self.skills[slot].rank=0;
  minion(o,'red',{x:8370,y:8000});
  const m=o.sense.minions[0]!;
  Object.assign(m,{hp:createSdkHelpers(o).math.estimateDamage('AA',m.id)+40,incomingMinionDamagePerTick:3,
    nextHitTicks:3,nextHitDamage:20,alliedHits:[{delay:3,damage:20},{delay:8,damage:35}]});
  const decision=()=>player(o,template,'return o.laneAction() || {};');
  expect(decision().cast).toMatchObject({slot:'AA',targetUnitId:m.id});
  m.alliedHits![1]!.delay=12;
  expect(decision().cast).toBeUndefined();
});

it('prepares a caster for a second auto before the next lethal turret shot', () => {
  const o=frame('B4',7000);
  Object.assign(o.self,{attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,attacksPerThousandTicks:50});
  for (const slot of ['Q','W','E'] as const) o.self.skills[slot].rank=0;
  minion(o,'red',{x:8200,y:8000});
  const m=o.sense.minions[0]!, auto=createSdkHelpers(o).math.estimateDamage('AA',m.id);
  const hp=auto*4, shot=Math.round(hp*0.7);
  Object.assign(m,{kind:'ranged',hp,maxHp:hp,incomingTowerDamagePerTick:Math.ceil(shot/20),nextHitTicks:12,nextHitDamage:shot});
  const plan="o.waveState='EVEN';o.waveToCollect=true;o.levelRace=false;return o.laneAction() || {};";
  expect(player(o,template,plan).cast).toEqual({slot:'AA',targetUnitId:m.id});
  m.nextHitTicks=1;
  expect(player(o,template,plan).cast).toBeUndefined();
});

it('finishes a reachable last hit before dropping minion aggro and retreats once the opportunity passes', () => {
  const o=frame('B1',7500);
  Object.assign(o.self,{hp:500,maxHp:1000,attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:150,moveSpeed:340});
  for (const x of [8100,8140]) {
    minion(o,'red',{x,y:8000});
    Object.assign(o.sense.minions.at(-1)!,{lane:'top',targetId:o.self.id});
  }
  const m=o.sense.minions[0]!, decision=()=>player(o,template,'return o.laneAction() || {};');
  m.hp=12;
  expect(decision().cast).toEqual({slot:'AA',targetUnitId:m.id});
  m.hp=420;
  expect(decision().intentTag).toBe('脱离兵线仇恨');
});

it('allows a short-ranged laner to walk into the last-hit window against a ranged opponent', () => {
  const o=frame('B1',7200);
  Object.assign(o.self,{hp:475,maxHp:1000,attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:150,moveSpeed:340,attacksPerThousandTicks:40});
  for (const slot of ['Q','W','E'] as const) o.self.skills[slot].rank=0;
  minion(o,'red',{x:8600,y:8000});
  const m=o.sense.minions[0]!;
  Object.assign(m,{lane:'top',hp:createSdkHelpers(o).math.estimateDamage('AA',m.id)+14,
    incomingMinionDamagePerTick:2,nextHitTicks:12,nextHitDamage:20});
  foe(o,{x:8780,y:8000});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:950,maxHp:1000,attackRange:550});
  const a=player(o,template,"o.alliesNear=o.enemiesNear=1;return o.laneAction() || {};");
  expect(a.intentTag).toBe('等待补刀');
  if (a.move?.mode!=='path_to') throw Error('Expected the laner to approach the minion');
  expect(gap(a.move.target,m.position)).toBeLessThan(o.self.stats.attackRange+27);
});

it('rescues an in-radius melee last hit with a self-centered blast while the auto is cooling down', () => {
  const o=frame('B1',2305);
  const kit=requireLolChampion('renekton').kit;
  o.myHeroSpec=HeroKitMetadataSchema.parse(kit);
  Object.assign(o.self,{attackCooldownTicks:3,attackWindupTicks:0,championId:'renekton',resourceType:'fury',resource:50,maxMana:100});
  o.self.stats.attackRange=125;
  minion(o,'red',{x:8099,y:8000},33);
  const m=o.sense.minions[0]!;
  Object.assign(m,{lane:'top',incomingMinionDamagePerTick:2,nextHitTicks:1,nextHitDamage:11});
  const decision=()=>player(o,template,'return o.laneAction() || {};');
  expect(decision().cast).toEqual({slot:'Q'});
  m.position={x:8450,y:8000};
  expect(decision().cast).toBeUndefined();
});

it('waits for allied damage before using a free self blast and can reset a cooling auto instead', () => {
  const o=frame('B1',2305);
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('renekton').kit);
  Object.assign(o.self,{attackCooldownTicks:14,attackWindupTicks:0,championId:'renekton',resourceType:'fury',resource:0,maxMana:100});
  o.self.stats.attackRange=125;
  o.self.skills.W.rank=o.self.skills.E.rank=0;
  minion(o,'red',{x:8099,y:8000},60);
  const soldier=o.sense.minions[0]!;
  const damage=createSdkHelpers(o).math.estimateDamage('Q',soldier.id);
  Object.assign(soldier,{lane:'top',hp:damage+5,nextHitTicks:1,nextHitDamage:20,incomingMinionDamagePerTick:2});
  const decision=()=>player(o,template,'return o.laneAction() || {};');
  expect(decision().cast).toBeUndefined();
  soldier.hp-=20;
  soldier.nextHitTicks=12;
  expect(decision().cast).toEqual({slot:'Q'});
  o.self.skills.Q.cooldownTicks=80;
  o.self.skills.W.rank=1;
  soldier.hp=25;
  expect(decision().cast).toEqual({slot:'W'});
});

it('uses a spell before a lethal allied tower projectile when a ready auto cannot secure the minion', () => {
  const o=frame('B4',6000);
  Object.assign(o.self,{attackWindupTicks:0,attackCooldownTicks:0});
  o.self.stats.attackRange=550;
  const shot=o.myHeroSpec.Q.primitives[0]!;
  if (shot.id!=='P01') throw Error('expected a linear shot');
  o.myHeroSpec.Q.primitives[0]={...shot,id:'P02',kind:'LINEAR_PIERCING_SHOT',
    blockedByMinions:false,damageFalloffBps:0,heroesOnly:false};
  minion(o,'red',{x:8380,y:8000},80,4);
  const m=o.sense.minions[0]!;
  Object.assign(m,{nextHitDamage:150,nextHitTicks:20});
  const action=player(o,template,'return o.laneAction() || {};');
  expect(action.cast).toMatchObject({slot:'Q',targetUnitId:m.id});
  m.nextHitTicks=1;
  expect(player(o,template,'return o.laneAction() || {};').cast).toBeUndefined();
});

it('farms a safe blocker at an uncovered siege instead of repeatedly walking toward the turret', () => {
  const o=frame('B3',18000), site=RIFT_MAP_SPEC.structures.find(s => s.id==='red-mid-outer')!.position;
  o.self.position={x:site.x-905,y:site.y};
  o.self.stats.attackRange=175;
  Object.assign(o.self,{attackCooldownTicks:0,attackWindupTicks:0});
  turret(o,'red-mid-outer',site);
  minion(o,'red',{x:o.self.position.x-100,y:site.y},20);
  o.sense.minions[0]!.lane='mid';
  const probe="o.request={intent:'PUSH_TOWER',rallyPos:o.anchor}; return o.laneAction() || {};";
  expect(player(o,template,probe).cast).toMatchObject({slot:'AA',targetUnitId:'minion-0'});
  for (let i=0;i<3;i++) {
    minion(o,'blue',{x:site.x-400,y:site.y+i*20},500);
    o.sense.minions.at(-1)!.lane='mid';
  }
  expect(player(o,template,probe).cast).toBeUndefined();
});

it('approaches a collectible unattended wave after 14 minutes when the carry is two levels behind', () => {
  const o=frame('B4',19000);
  Object.assign(o.self,{attackWindupTicks:0,attackCooldownTicks:0});
  o.self.stats.attackRange=550;
  o.allies.find(a=>a.seatId==='B3')!.level=o.self.level+2;
  minion(o,'red',{x:8850,y:8000},35); minion(o,'red',{x:8930,y:8000},390);
  const a=player(o);
  expect(a.intentTag).toBe('等待补刀');
  if(a.move?.mode!=='path_to') throw Error('expected to move into attack range');
  expect(gap(a.move.target,o.sense.minions[0]!.position)).toBeLessThan(o.self.stats.attackRange);
  // A remote noncombat rally must not take a trailing carry away from a visible side wave.
  const late=player(o,template,"o.request={intent:'PUSH_TOWER',rallyPos:{x:14500,y:14500}}; o.baseOpen=true; return o.laneAction();");
  expect(late.intentTag).toBe('等待补刀');
});

it('checks the full directional dash when the cursor stops short of a fogged tower', () => {
  const o=frame(), site=RIFT_MAP_SPEC.structures.find(s=>s.id==='red-mid-outer')!;
  o.self.position={x:site.position.x-1000,y:site.position.y};
  const shot=o.myHeroSpec.Q.primitives[0]!;
  if (shot.id!=='P01') throw Error('expected the smoke shot');
  o.myHeroSpec.Q.primitives=[{...shot,id:'P07',kind:'DASH_STRIKE',dashDistance:400,dashTicks:5,hitMode:'path'}];
  const a=player(o,template,"const p={x:ctx.self.position.x+60,y:ctx.self.position.y}; const a={cast:{slot:'Q',targetPos:p}}; o.guardCasts(a); return a;");
  expect(a.cast).toBeUndefined();
});

it('keeps the selected attack if a directional dash would land under a tower', () => {
  const o=frame('B1',19000), site=RIFT_MAP_SPEC.structures.find(s=>s.id==='red-mid-outer')!;
  o.self.position={x:site.position.x-1100,y:site.position.y};
  o.self.attackWindupTicks=o.self.attackCooldownTicks=o.self.skills.Q.cooldownTicks=0;
  o.self.stats.attackRange=125;
  const shot=o.myHeroSpec.Q.primitives[0]!;
  if (shot.id!=='P01') throw Error('expected the smoke shot');
  o.myHeroSpec.Q.primitives=[{...shot,id:'P07',kind:'DASH_STRIKE',dashDistance:450,dashTicks:5,hitMode:'path'}];
  foe(o,{x:o.self.position.x+159,y:o.self.position.y});
  const plan="const e=ctx.sense.visibleEnemies[0],a={},f=fight(ctx,a,o,{}); f.aa(e); f.cast('Q',e); o.guardCasts(a); return a;";
  expect(player(o,template,plan).cast).toEqual({slot:'AA',targetUnitId:'R1'});
  o.sense.visibleEnemies[0]!.position.x=o.self.position.x-159;
  expect(player(o,template,plan).cast?.slot).toBe('Q');
});

it('withholds a cone aimed at a minion when the side of the cone would hit a covered defender', () => {
  const o=frame(),center={x:8410,y:8000};
  turret(o,'red-mid-outer',center); minion(o,'blue',center); minion(o,'blue',center);
  minion(o,'red',{x:8420,y:8000}); foe(o,{x:8250,y:8100});
  const shot=o.myHeroSpec.Q.primitives[0]!;
  if (shot.id!=='P01') throw Error('expected the smoke shot');
  o.myHeroSpec.Q.primitives=[{...shot,id:'P06',kind:'CONE_SWEEP_CC',range:520,angleDeg:75,control:{kind:'silence',durationTicks:6}}];
  expect(player(o,template,"const m=o.wave[0]; const a={cast:{slot:'Q',targetUnitId:m.id,targetPos:m.position}}; o.guardCasts(a); return a;").cast).toBeUndefined();
});

const supports = [{name:'template',load:()=>template}, ...seats.filter(s=>/^[BR]5/.test(s.name))];
function contestedBotWave() {
  const o=frame('B5'); o.self.championId='thresh'; o.self.stats.attackRange=450;
  o.self.attackWindupTicks=o.self.attackCooldownTicks=0;
  minion(o,'red',{x:8370,y:8000},5); minion(o,'red',{x:8460,y:8030});
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  adc.position={x:7140,y:8000}; adc.velocity={x:32,y:0};
  foe(o,{x:8520,y:8000});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'R4',seatId:'R4',championId:'caitlyn',hp:980,attackRange:650});
  o.sense.visibleEnemies.push({...o.sense.visibleEnemies[0]!,id:'R5',seatId:'R5',championId:'lux',
    attackRange:550,position:{x:8320,y:8400}});
  return o;
}

it.each(supports)('$name holds a contested wave outside both opposing attack ranges, even with a last hit available', ({load}) => {
  const o=contestedBotWave(), a=player(o,load());
  expect(a.intentTag).toBe('控线安全距离');
  if (a.move?.mode!=='path_to') throw Error('expected a safe support position');
  for (const e of o.sense.visibleEnemies) expect(gap(a.move.target,e.position)).toBeGreaterThanOrEqual(e.attackRange!+140);
  expect(gap(a.move.target,o.sense.minions[0]!.position)).toBeLessThanOrEqual(1400);
  expect(a.cast).toBeUndefined();
});

it.each(supports)('$name prioritizes low health and regroup over holding the bot wave, including during an attack windup', ({load}) => {
  const o=contestedBotWave(); o.self.hp=Math.round(o.self.maxHp*0.23); o.self.attackWindupTicks=4;
  const low=player(o,load());
  expect(low.intentTag).toBe('脱战补给');
  expect(low.move?.mode).toBe('path_to');
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  adc.position={x:6100,y:8000}; o.self.hp=Math.round(o.self.maxHp*0.60);
  const regroup=player(o,load());
  expect(regroup.intentTag).toBe('等待队友');
  expect(regroup.move?.mode).toBe('path_to');
});

it.each(['P14','P22','P29'] as const)('guards %s against protected champions and permits the same cast on a wave away from them', id => {
  const o=frame('B4',18000), center={x:8320,y:8000};
  turret(o,'red-mid-outer',center); minion(o,'blue',center); minion(o,'blue',center);
  foe(o,center); minion(o,'red',{x:7800,y:8000}); o.self.attackWindupTicks=0;
  const shot=o.myHeroSpec.Q.primitives[0]!;
  if (shot.id!=='P01') throw Error('expected the smoke shot');
  const {damage,...shape}=shot;
  o.myHeroSpec.Q.targeting=id==='P22'?'unit':'self';
  o.myHeroSpec.Q.primitives=[id==='P14' ? {...shape,id,kind:'STEALTH_AMBUSH',durationTicks:50,moveSpeedBonusBps:1000,openingDamage:damage} :
    id==='P29' ? {...shape,id,kind:'AA_RESET_EMPOWER',attacks:1,durationTicks:40,guaranteedCrit:true} :
    {...shape,id,kind:'STACK_MARK_PROC',markId:'mark',maxStacks:1,durationTicks:20,trigger:'max_stacks',effect:{kind:'damage',damage}}];
  const result=(target:string) => player(o,template,`const target=${target}; o.target=target;
    const a=${id==='P22' ? "{cast:{slot:'Q',targetUnitId:target.id}}" : "{cast:{slot:'AA',targetUnitId:target.id},instantCast:{slot:'Q'}}"};
    o.guardCasts(a); return a;`);
  const key=id==='P22'?'cast':'instantCast';
  expect(result('ctx.sense.visibleEnemies[0]')[key]).toBeUndefined();
  expect(result('o.wave[0]')[key]?.slot).toBe('Q');
});

it('anticipates the first turret shot on the last soldier between locks and permits a healthy last soldier at the edge', () => {
  const o=frame('B1',19000), center={x:8050,y:8000};
  o.self.stats.moveSpeed=175;
  turret(o,'red-mid-outer',center); minion(o,'blue',center,500);
  const soldier=o.sense.minions[0]!; soldier.kind='ranged';
  const probe='return {intentTag:String(o.safeCover(o.tower))};';
  expect(player(o,template,probe).intentTag).toBe('false');
  o.self.position={x:7270,y:8000};
  expect(player(o,template,probe).intentTag).toBe('true');
});


it('rejects Katarina E on a minion ID inside both nexus turrets and allows the same jump outside', () => {
  const o=frame('B3',19000); o.self.position={x:7000,y:8000}; o.self.championId='katarina';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('katarina').kit);
  turret(o,'red-gate-1',{x:7850,y:8000}); turret(o,'red-gate-2',{x:8458,y:8000});
  const landing={x:7700,y:8000}, safe={x:6810,y:8000};
  const gates=o.sense.structures.filter(t=>t.id.startsWith('red-gate-'));
  expect(gates.map(t=>gap(t.position,landing))).toEqual([150,758]);
  expect(gates.every(t=>gap(t.position,safe)>850)).toBe(true);
  minion(o,'red',landing);
  const test="const a={cast:{slot:'E',targetUnitId:ctx.sense.minions[0].id}}; o.guardCasts(a); return a;";
  expect(player(o,template,test).cast).toBeUndefined();
  o.sense.minions[0]!.position=safe;
  expect(player(o,template,test).cast).toEqual({slot:'E',targetUnitId:'minion-0'});
});

it.each(['paired','already active'] as const)('prevents Malphite W (%s) from splashing a protected champion through a minion', state => {
  const o=frame('B1',19000); o.self.championId='malphite';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('malphite').kit);
  o.self.stats.attackRange=125;
  turret(o,'red-mid-outer',{x:8640,y:8000}); minion(o,'red',{x:8100,y:8000}); foe(o,{x:8290,y:8000});
  if (state==='already active') o.self.skills.W.activeUntil=o.tick+90;
  const probe=`const a={cast:{slot:'AA',targetUnitId:'minion-0'}${state==='paired' ? ",instantCast:{slot:'W'}" : ''}}; o.guardCasts(a); return a;`;
  expect(player(o,template,probe)).toEqual({});
  o.sense.visibleEnemies[0]!.position={x:8650,y:8030};
  const clear=player(o,template,probe);
  expect(clear.cast).toEqual({slot:'AA',targetUnitId:'minion-0'});
  if (state==='paired') expect(clear.instantCast?.slot).toBe('W');
});

it('keeps Pyke’s zero-damage W available for an escape beside a protected champion', () => {
  const o=frame('B2',19000); o.self.championId='pyke';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('pyke').kit);
  turret(o,'red-mid-outer',{x:8240,y:8000}); foe(o,{x:8130,y:8000});
  o.self.attackWindupTicks=2;
  expect(player(o,template,"o.target=ctx.sense.visibleEnemies[0]; const a={cast:{slot:'W'}}; o.guardCasts(a); return a;").cast).toEqual({slot:'W'});
});

it('moves sideways when Caitlyn blocks the support’s first path leg home and a second enemy blocks the opposite direction', () => {
  const o=contestedBotWave();
  o.sense.visibleEnemies[0]!.position={x:7660,y:7660}; o.sense.visibleEnemies[1]!.position={x:8400,y:8400};
  const a=player(o), here=o.self.position;
  expect(a.intentTag).toBe('控线安全距离');
  if (a.move?.mode!=='path_to') throw Error('expected a reachable lateral exit');
  const leg=createSdkHelpers(o).nav.findPath(here,a.move.target)[0] ?? a.move.target;
  const dx=leg.x-here.x, dy=leg.y-here.y;
  expect(Math.hypot(dx,dy)).toBeGreaterThan(0);
  for (const e of o.sense.visibleEnemies) {
    const k=Math.max(0,Math.min(1,((e.position.x-here.x)*dx+(e.position.y-here.y)*dy)/(dx*dx+dy*dy)));
    expect(gap(e.position,{x:here.x+k*dx,y:here.y+k*dy})).toBeGreaterThanOrEqual(gap(here,e.position)-2);
    expect(gap(e.position,a.move.target)).toBeGreaterThanOrEqual(e.attackRange!+140);
  }
});

it.each([true,false])('filters healthy fountain defenders at the actual healing boundary (S16 %s)', s16 => {
  const o=frame('B1',21000), center=RIFT_MAP_SPEC.bases.red.fountain.center;
  if (!s16) delete o.self.lolRules;
  o.self.position={x:center.x-850,y:center.y};
  foe(o,center); o.sense.visibleEnemies[0]!.hp=950;
  for (const t of RIFT_MAP_SPEC.structures.filter(t=>t.kind==='turret' && t.side==='red')) {
    turret(o,t.id,t.position); o.sense.structures.at(-1)!.hp=0;
  }
  const probe="return {intentTag:o.focus?.id || 'none'};";
  const radius=s16 ? 140 : 560;
  for (const offset of [radius,radius+1]) {
    o.sense.visibleEnemies[0]!.position={x:center.x-offset,y:center.y};
    expect(player(o,template,probe).intentTag).toBe(offset===radius?'none':'R1');
  }
});


it('keeps the live turret on its siege minion when Thunderclap and AA would draw a real call through a soldier', () => {
  const {w,h,e}=lolArena('malphite','lux');
  const tower=w.turrets.find(t=>t.id==='red-mid-outer')!;
  const at=(offset:number)=>({x:tower.position.x-offset,y:tower.position.y});
  w.tick=101; w.place(h,at(640)); w.place(e,at(430));
  const minion=spawnMinion(w,'red','mid','melee',at(535)); minion.stunned=1000;
  const cover=spawnMinion(w,'blue','mid','siege',at(700)); cover.stunned=1000;
  updateBattlefield(w); w.fog.refresh();
  expect(tower.target?.id).toBe(cover.id);
  const obs=PlayerObservationSchema.parse(w.observation(h.seatId));
  const cmd=player(obs,template,`const a={cast:{slot:'AA',targetUnitId:'${minion.id}'},instantCast:{slot:'W'}}; o.guardCasts(a); return a;`);
  expect(cmd).toEqual({});
  w.step({onTick:()=>({action:cmd,elapsedMs:0})});
  expect(w.turretCalls.size).toBe(0);
  expect(tower.target?.id).toBe(cover.id);
  // Same position and real kit: permitting the original commands hits the defender via the minion.
  const hp=e.hp;
  expect(w.skills.cast(h,{slot:'W'})).toBe(true);
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:minion.id})).toBe(true);
  advance(w,9);
  expect(e.hp).toBeLessThan(hp);
  expect(w.turretCalls.get(h.index*10+e.index)?.get(tower)).toBeGreaterThan(w.tick);
  expect(tower.target?.id).toBe(h.id);
});

// Keep one sandbox alive across real simulation steps so both windup and seat-local state advance.
function liveSeat({w,h}:ReturnType<typeof lolArena>, files=template) {
  const vm=new SeatRuntime(files), ctx=w.tickContext(h.seatId), actions:TickAction[]=[];
  expect(vm.onMatchStart({matchId:'live-siege',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
  function step(count=1) {
    advance(w,count,{onTick:(id,obs)=>{
      if (id!==h.seatId) return {action:{},elapsedMs:0};
      const result=vm.onTick(obs);
      actions.push(result.action);
      return result;
    }});
    expect(h.bill.faults).toEqual([]);
  }
  return {actions,step,close:()=>vm.close()};
}

it.each([['cast',true],['instantCast',true],['cast',false]] as const)('guards Thunderclap in %s with seven ticks of windup and a defender in splash range %s', (key,inSplash) => {
  const game=statParityArena('malphite','lux'), {w,h,e}=game;
  const tower=w.turrets.find(t=>t.id==='red-mid-outer')!;
  const at=(n:number)=>({x:tower.position.x-n,y:tower.position.y});
  w.tick=101; w.place(h,at(640)); w.place(e,at(inSplash ? 430 : 825));
  const soldier=spawnMinion(w,'red','mid','melee',at(535)); soldier.stunned=1000;
  const cannon=spawnMinion(w,'blue','mid','siege',at(700)); cannon.stunned=1000;
  updateBattlefield(w); w.fog.refresh();
  const seat=liveSeat(game,template.withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);
    const a=ctx.tick===101 ? {cast:{slot:'AA',targetUnitId:'${soldier.id}'}} : ctx.tick===102 ? {${key}:{slot:'W'}} : {};
    o.guardCasts(a); return a;}});`));
  try {
    const hp=e.hp, minionHp=soldier.hp;
    seat.step();
    expect(seat.actions[0]?.cast?.targetUnitId).toBe(soldier.id);
    expect(w.tickContext(h.seatId).self.attackWindupTicks).toBe(7);
    seat.step();
    expect(seat.actions[1]?.[key]?.slot).toBe(inSplash ? undefined : 'W');
    expect(h.skills.W.cooldownTicks>0).toBe(!inSplash);
    seat.step(7);
    expect(soldier.hp).toBeLessThan(minionHp);
    expect(e.hp).toBe(hp);
    expect(w.turretCalls.size).toBe(0);
    expect(tower.target?.id).toBe(cannon.id);
  } finally { void seat.close(); }
});

it('reports live Thunderclap splash after the first empower is spent, even to a fresh seat', () => {
  const game=statParityArena('malphite','lux'), {w,h,e}=game;
  const tower=w.turrets.find(t=>t.id==='red-mid-outer')!;
  const at=(n:number)=>({x:tower.position.x-n,y:tower.position.y});
  w.tick=101; w.place(h,at(640)); w.place(e,at(1550));
  const soldier=spawnMinion(w,'red','mid','melee',at(535)); soldier.stunned=1000;
  const cannon=spawnMinion(w,'blue','mid','siege',at(700)); cannon.stunned=1000;
  updateBattlefield(w); w.fog.refresh();
  expect(w.skills.cast(h,{slot:'W'})).toBe(true);
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:soldier.id})).toBe(true);
  advance(w,h.nextAttack-w.tick);
  expect(h.empower).toBeNull();
  w.place(e,at(430)); w.fog.refresh();
  expect(w.tickContext(h.seatId).self.skills.W.activeUntil).toBe(201);
  const seat=liveSeat(game,template.withFile('index.js',`const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    const a={cast:{slot:'AA',targetUnitId:'${soldier.id}'}}; macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    seat.step();
    expect(seat.actions[0]?.cast).toBeUndefined();
    expect(tower.target?.id).toBe(cannon.id);
    const hp=e.hp;
    expect(w.skills.cast(h,{slot:'AA',targetUnitId:soldier.id})).toBe(true);
    advance(w,8);
    expect(e.hp).toBeLessThan(hp);
    expect(tower.target?.id).toBe(h.id);
  } finally { void seat.close(); }
});

it.each(['nasus','garen'])('allows %s to spend a single-target Q on the turret with the unmodified S16 seat', slug => {
  const game=lolArena(slug,'lux'), {w,h,e}=game;
  const tower=w.turrets.find(t=>t.id==='red-top-outer')!;
  const at=(n:number)=>({x:tower.position.x-n,y:tower.position.y});
  w.tick=18101; w.place(h,at(165)); w.place(e,at(-20));
  const cannon=spawnMinion(w,'blue','top','siege',at(390)); cannon.stunned=w.tick+1000;
  const escort=spawnMinion(w,'blue','top','melee',at(550)); escort.stunned=w.tick+1000;
  updateBattlefield(w); w.fog.refresh();
  expect(tower.target?.id).toBe(cannon.id);
  expect(w.skills.cast(h,{slot:'Q'})).toBe(true);
  const seat=liveSeat(game);
  try {
    const hp=e.hp, structureHp=tower.hp;
    seat.step(32);
    expect(seat.actions.some(a=>a.cast?.slot==='AA' && a.cast.targetUnitId===tower.id)).toBe(true);
    expect(h.empower).toBeNull();
    expect(tower.hp).toBeLessThan(structureHp);
    expect(e.hp).toBe(hp);
    expect(w.turretCalls.size).toBe(0);
    expect(tower.target?.id).toBe(cannon.id);
  } finally { void seat.close(); }
});

it.each([['nasus','Q'],['garen','Q'],['renekton','W'],['darius','W'],['fiora','E']] as const)(
  '%s %s can empower an AA on a soldier beside a protected champion', (slug,slot) => {
    const o=frame('B1',18101); o.self.championId=slug;
    o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion(slug).kit);
    turret(o,'red-top-outer',{x:8400,y:8000}); minion(o,'red',{x:8100,y:8000}); foe(o,{x:8120,y:8000});
    const probe=`const a={cast:{slot:'AA',targetUnitId:'minion-0'},instantCast:{slot:'${slot}'}}; o.guardCasts(a); return a;`;
    expect(player(o,template,probe)).toEqual({cast:{slot:'AA',targetUnitId:'minion-0'},instantCast:{slot}});
  }
);

it('applies the 250-unit Fishbones splash only for rocket attacks and permits switching back to the minigun', () => {
  const o=frame('B4',18101); o.self.championId='jinx';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('jinx').kit);
  turret(o,'red-bot-outer',{x:8580,y:8000}); minion(o,'red',{x:8200,y:8000}); foe(o,{x:8485,y:8000});
  const probe=(toggle:boolean)=>`const a={cast:{slot:'AA',targetUnitId:'minion-0'}${toggle?",instantCast:{slot:'Q'}":''}}; o.guardCasts(a); return a;`;
  expect(player(o,template,probe(false)).cast?.slot).toBe('AA');
  expect(player(o,template,probe(true))).toEqual({});
  o.self.transformedUntil=o.tick+1000;
  expect(player(o,template,probe(false))).toEqual({});
  expect(player(o,template,probe(true))).toEqual({instantCast:{slot:'Q'}});
  o.sense.visibleEnemies[0]!.position.x=8494;
  expect(player(o,template,probe(false)).cast?.slot).toBe('AA');
});

it('bounds unknown melee targets by release reach, splash and defender radius', () => {
  const o=frame('B1',18101); o.self.championId='malphite';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('malphite').kit);
  o.self.stats.attackRange=125; o.self.attackWindupTicks=7;
  turret(o,'red-top-outer',{x:8640,y:8000}); foe(o,{x:8358,y:8000});
  const probe="const a={cast:{slot:'W'}}; o.guardCasts(a); return a;";
  expect(player(o,template,probe).cast).toBeUndefined();
  o.sense.visibleEnemies[0]!.position.x=8000+538;
  expect(player(o,template,probe).cast).toBeUndefined();
  o.sense.visibleEnemies[0]!.position.x++;
  expect(player(o,template,probe).cast?.slot).toBe('W');
  o.self.inventory[0]={itemId:'rapid_firecannon',cooldownTicks:0};
  expect(player(o,template,probe).cast?.slot).toBe('W');
});

it('resolves unit-only dash destinations on allied heroes, wards, camps and companions', () => {
  const o=frame('B3',19000), target={x:7700,y:8000};
  o.self.position={x:7000,y:8000}; o.self.championId='katarina';
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('katarina').kit);
  turret(o,'red-gate-1',{x:7850,y:8000}); turret(o,'red-gate-2',{x:8458,y:8000});
  const ally=o.allies[0]!; ally.position=target;
  o.sense.wards.push({id:'ward-1',side:'blue',owner:'B3',kind:'stealth',position:target,visionRadius:900,ticksRemaining:40});
  o.sense.monsters.push({id:'camp-1',kind:'gromp',homeSide:'blue',position:target,hp:100,maxHp:150,respawnTicksRemaining:null});
  o.sense.companions=[{id:'orb-1',kind:'orb',owner:'B3',side:'blue',position:target}];
  for (const id of [ally.id,'ward-1','camp-1','orb-1']) {
    const a=player(o,template,`const a={cast:{slot:'E',targetUnitId:'${id}'}}; o.guardCasts(a); return a;`);
    expect(a.cast,id).toBeUndefined();
  }
});


it.each(seats)('$name operates beyond the fountain with a legacy macro and with either enemy visibility state', ({name,load}) => {
  const seat=name.slice(0,2) as SeatId;
  const o=frame(seat,6000), id=Number(seat[1])-1;
  const champions=seat[0]==='B' ? ['darius','lee_sin','yasuo','vayne','thresh'] : ['malphite','pyke','orianna','caitlyn','lux'];
  o.self.championId=champions[id]!;
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion(o.self.championId).kit);
  const macro=createTemplateWorkspace('pro_tactician').files['coach.js']!;
  const files=SeatWorkspace.fromFiles({...load().files,'macro.js':macro});
  player(o,files);
  foe(o,{x:8200,y:8000});
  const enemy=o.sense.visibleEnemies[0]!;
  enemy.hp=800; enemy.id=enemy.seatId=seat[0]==='B'?'R1':'B1';
  player(o,files);
});

it.each([true, false])('guards Fishbones while the RFC minigun projectile is airborne (defender near its target: %s)', near => {
  const game = lolArena('jinx', 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (n: number) => ({ x: tower.position.x - n, y: tower.position.y });
  w.tick = 101;
  h.gold = 5000;
  expect(buy(h, 'rapid_firecannon', w.tick)).toBe(true);
  w.place(h, at(740)); w.place(e, at(near ? 65 : 480));
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', at(45));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  soldier.stunned = cannon.stunned = 1000;
  updateBattlefield(w); w.fog.refresh();
  const seat = liveSeat(game, template.withFile('index.js', `const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const a=ctx.tick===101 ? {cast:{slot:'AA',targetUnitId:'${soldier.id}'}} :
        ctx.tick===106 || ctx.tick===112 ? {cast:{slot:'Q'}} : {};
      macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    const hp = e.hp, soldierHp = soldier.hp;
    seat.step(5);
    expect(w.tick).toBe(106);
    expect(w.tickContext(h.seatId).self.attackWindupTicks).toBe(0);
    expect(w.projectiles.some(m => m.target === soldier)).toBe(true);
    seat.step();
    expect(seat.actions.at(-1)?.cast?.slot).toBe(near ? undefined : 'Q');
    seat.step(5);
    expect(w.tick).toBe(112);
    expect(soldier.hp).toBeLessThan(soldierHp);
    expect(w.projectiles.some(m => m.target === soldier)).toBe(false);
    expect(e.hp).toBe(hp);
    expect(tower.target?.id).toBe(cannon.id);
    expect(w.turretCalls.size).toBe(0);
    if (near) {
      seat.step();
      expect(seat.actions.at(-1)?.cast?.slot).toBe('Q');
    }
  } finally { void seat.close(); }
});

it.each([[368, -71, true], [538, 0, true], [550, 0, false]] as const)(
  'guards Thunderclap on a Herald known only from an allied cannon (defender offset %i, %i)', (x, y, block) => {
  const game = statParityArena('malphite', 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  w.tick = 101;
  w.place(h, { x: tower.position.x - 640, y: tower.position.y });
  const offset = (x: number, y: number) => ({ x: h.position.x + x, y: h.position.y + y });
  w.place(e, offset(x, y));
  const herald = summonHerald(w, e, offset(155, -37));
  herald.nextAttack = 1000;
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', offset(-60, 0));
  cannon.stunned = 1000;
  updateBattlefield(w); changeFocus(cannon, herald); w.fog.refresh();
  const sense = w.tickContext(h.seatId).sense;
  expect(sense.minions.find(m => m.id === cannon.id)?.targetId).toBe(herald.id);
  expect(sense.companions?.some(u => u.id === herald.id)).toBe(false);
  if (y) {
    expect(gap(h.position, e.position)).toBeCloseTo(374.8, 1);
    expect(gap(herald.position, e.position)).toBeCloseTo(215.7, 1);
  }
  const seat = liveSeat(game, template.withFile('index.js', `const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    const a=ctx.tick===101 ? {cast:{slot:'AA',targetUnitId:ctx.sense.minions.find(m=>m.id==='${cannon.id}').targetId}} :
      ctx.tick===102 ? {instantCast:{slot:'W'}} : {};
    macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    const hp = e.hp, heraldHp = herald.hp;
    seat.step();
    expect(h.attackTarget?.id).toBe(herald.id);
    expect(w.tickContext(h.seatId).self.attackWindupTicks).toBe(7);
    seat.step();
    expect(seat.actions.at(-1)?.instantCast?.slot).toBe(block ? undefined : 'W');
    expect(h.skills.W.cooldownTicks > 0).toBe(!block);
    seat.step(7);
    expect(herald.hp).toBeLessThan(heraldHp);
    expect(e.hp).toBe(hp);
    expect(tower.target?.id).toBe(cannon.id);
    expect(w.turretCalls.size).toBe(0);
  } finally { void seat.close(); }
});

it.each([
  ['malphite', 'Q', false, true], ['annie', 'Q', false, true], ['katarina', 'Q', false, true],
  ['veigar', 'R', false, true], ['leblanc', 'Q', false, false], ['malphite', 'Q', true, false],
] as const)('guards %s %s by its actual collision and area effects (Luden %s, permitted %s)', (slug, slot, echo, allowed) => {
  const game = lolArena(slug, 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (offset: number) => ({ x: tower.position.x - offset, y: tower.position.y });
  w.tick = 101;
  w.place(h, at(640)); w.place(e, at(255)); // On the line of fire, 30 units in front of the target.
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', at(225));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  soldier.stunned = cannon.stunned = 1000;
  if (echo) {
    h.gold = 5000;
    expect(buy(h, 'luden_echo', w.tick)).toBe(true);
  }
  updateBattlefield(w); w.fog.refresh();
  const seat = liveSeat(game, template.withFile('index.js', `const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    const a=ctx.tick===101 ? {cast:{slot:'${slot}',targetUnitId:'${soldier.id}'}} : {};
    macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    const hp = e.hp, soldierHp = soldier.hp;
    seat.step(14);
    expect(seat.actions[0]?.cast?.slot).toBe(allowed ? slot : undefined);
    // The macro only checks tower risk. Primordial Burst also requires a champion target.
    if (slug === 'veigar') {
      expect(soldier.hp).toBe(soldierHp);
      expect(h.skills.R.cooldownTicks).toBe(0);
      expect(h.bill.skillHitRateBySlot.R.attempts).toBe(0);
    } else expect(soldier.hp < soldierHp).toBe(allowed);
    expect(e.hp).toBe(hp);
    expect(w.turretCalls.size).toBe(0);
    expect(tower.target?.id).toBe(cannon.id);
  } finally { void seat.close(); }
});

it.each(['AA', 'Q'])('normalizes a padded %s target before applying turret protection', slot => {
  const game = statParityArena('malphite', 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  w.tick = 101;
  w.place(h, { x: tower.position.x - 640, y: tower.position.y });
  w.place(e, { x: h.position.x + 110, y: h.position.y });
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', { x: h.position.x + 100, y: h.position.y });
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', { x: h.position.x - 60, y: h.position.y });
  soldier.stunned = cannon.stunned = 1000;
  updateBattlefield(w); w.fog.refresh();
  const seat = liveSeat(game, template.withFile('index.js', `const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    const a=ctx.tick===101 ? {cast:{slot:'${slot}',targetUnitId:' R1 '}} :
      ctx.tick===102 ? {cast:{slot:'AA',targetUnitId:' ${soldier.id} '}} : {};
    macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    const hp = e.hp, soldierHp = soldier.hp;
    seat.step(10);
    expect(seat.actions[0]?.cast).toBeUndefined();
    expect(seat.actions[1]?.cast?.targetUnitId).toBe(soldier.id);
    expect(soldier.hp).toBeLessThan(soldierHp);
    expect(e.hp).toBe(hp);
    expect(tower.target?.id).toBe(cannon.id);
    expect(w.turretCalls.size).toBe(0);
  } finally { void seat.close(); }
});

it.each([
  ['hidden Herald', true, false], ['hidden Herald', false, true],
  ['closing minion', true, false], ['closing minion', false, true], ['distant minion', true, true],
] as const)('checks Luden at homing impact on a %s (guard enabled %s, cast allowed %s)', (scenario, guard, allowed) => {
  const game = statParityArena('malphite', 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (n: number) => ({ x: tower.position.x - n, y: tower.position.y });
  const hidden = scenario === 'hidden Herald', safe = scenario === 'distant minion';
  w.tick = 101; h.gold = 5000;
  expect(buy(h, 'luden_echo', w.tick)).toBe(true);
  w.place(h, at(640)); w.place(e, at(hidden ? 150 : safe ? -500 : 600));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  const target = hidden ? summonHerald(w, e, at(225)) : spawnMinion(w, 'red', 'mid', 'melee', at(200));
  cannon.stunned = target.nextAttack = 1000;
  updateBattlefield(w); changeFocus(cannon, target);
  if (target.type === 'minion') { w.place(target, at(200)); changeFocus(target, cannon); }
  w.fog.refresh();
  const obs = w.tickContext(h.seatId);
  expect(obs.sense.visibleEnemies.some(enemy => enemy.id === e.id)).toBe(true);
  expect(obs.sense.minions.find(m => m.id === cannon.id)?.targetId).toBe(target.id);
  if (hidden) {
    expect(obs.sense.companions?.some(c => c.id === target.id)).toBe(false);
    expect(gap(cannon.position, e.position)).toBeGreaterThan(393);
  } else {
    expect(gap(target.position, e.position)).toBe(safe ? 700 : 400);
  }
  const files = template.withFile('index.js', `const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    if (ctx.tick!==101) return {};
    const cannon=ctx.sense.minions.find(m=>m.id==='${cannon.id}');
    const a={cast:{slot:'Q',targetUnitId:cannon.targetId${hidden ? ',targetPos:cannon.position' : ''}}};
    ${guard ? 'macro(ctx,ctx.playbook).guardCasts(a);' : ''} return a;}});`);
  const seat = liveSeat(game, files);
  try {
    const hp = e.hp, targetHp = target.hp;
    seat.step();
    expect(seat.actions[0]?.cast?.slot).toBe(allowed ? 'Q' : undefined);
    if (!guard && scenario === 'closing minion') {
      expect(w.projectiles.some(p => p.homing === target)).toBe(true);
      while (!h.echoReady && w.tick < 113) seat.step();
      expect(gap(target.position, e.position)).toBeLessThanOrEqual(320 + e.radius);
    }
    seat.step(113 - w.tick);
    expect(target.hp < targetHp).toBe(allowed);
    expect(h.echoReady > w.tick).toBe(allowed);
    expect(hp - e.hp).toBe(guard ? 0 : 49);
    expect(tower.target?.id).toBe(guard ? cannon.id : h.id);
    expect(w.turretCalls.size).toBe(guard ? 0 : 1);
  } finally { void seat.close(); }
});

it('allows a recorded single-target mark beside a defender because its detonation cannot trigger Luden', () => {
  const game = lolArena('tristana', 'lux'), { w, h, e } = game;
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (n: number) => ({ x: tower.position.x - n, y: tower.position.y });
  w.tick = 101; h.gold = 5000;
  expect(buy(h, 'luden_echo', w.tick)).toBe(true);
  w.place(h, at(640)); w.place(e, at(150));
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', at(500));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  soldier.stunned = cannon.stunned = 1000;
  updateBattlefield(w); w.fog.refresh();
  const seat = liveSeat(game, template.withFile('index.js', `const macro=require('./macro'); exports.createAgent=()=>({onTick(ctx){
    const a=ctx.tick===101 ? {cast:{slot:'E',targetUnitId:'${soldier.id}'}} : {};
    macro(ctx,ctx.playbook).guardCasts(a); return a;}});`));
  try {
    const hp = e.hp, soldierHp = soldier.hp;
    seat.step();
    expect(seat.actions[0]?.cast?.slot).toBe('E');
    expect(soldier.marks.explosive_charge).toBeDefined();
    seat.step(80);
    expect(soldier.hp).toBeLessThan(soldierHp);
    expect([h.echoReady, e.hp, w.turretCalls.size]).toEqual([0, hp, 0]);
  } finally { void seat.close(); }
});

it('keeps melee laneAction stand inside melee AA range, rescues focused in-range last hits, and avoids 25-unit melee range panic', () => {
  // 1. Melee stand & stopTol must walk within melee AA reach (range+27=177) instead of stopping at 190
  const o = frame('B4');
  o.self.stats.attackRange = 150;
  o.self.attackWindupTicks = 0;
  o.self.attackCooldownTicks = 0;
  o.self.position = { x: 8000, y: 8000 };
  minion(o, 'red', { x: 8185, y: 8000 }, 35); // 185 units away (> 177 AA reach); standGap=125 -> stand at 8060 (dist 60 > stopTol 18)
  const stepIn = player(o);
  expect(stepIn.intentTag).toBe('等待补刀');
  expect(stepIn.move?.mode).toBe('path_to');

  // 2. Focused in-range low-HP minion surviving hit windup is rescued as fallback when no uncontested last hit exists
  const o2 = frame('B4');
  o2.self.stats.attackRange = 550;
  o2.self.attackWindupTicks = 0;
  o2.self.attackCooldownTicks = 0;
  minion(o2, 'red', { x: 8200, y: 8000 }, 42, 7); // impact = 4+2=6 -> 42-42=0 (hp<=0), yet 42 > 7*5=35 so rescue fires
  expect(player(o2).cast).toMatchObject({ slot: 'AA', targetUnitId: 'minion-0' });

  // 3. A 25-unit melee range difference (175 vs 150) does not force ranged-poke retreat over a free last hit
  const o3 = frame('B4');
  o3.self.stats.attackRange = 150;
  o3.self.attackWindupTicks = 0;
  o3.self.attackCooldownTicks = 0;
  minion(o3, 'red', { x: 8140, y: 8000 }, 30);
  foe(o3, { x: 8280, y: 8000 });
  o3.sense.visibleEnemies[0]!.hp = 1000;
  o3.sense.visibleEnemies[0]!.attackRange = 175;
  const meleeHit = player(o3);
  expect(meleeHit.intentTag).not.toBe('保持补刀距离');
  expect(meleeHit.cast).toMatchObject({ slot: 'AA', targetUnitId: 'minion-0' });

  // 4. A healthy non-holdWave carry grabs an in-range last hit even inside the 140-unit spacing buffer (outside enemy AA reach)
  const o4 = frame('B4');
  o4.self.stats.attackRange = 500;
  o4.self.attackWindupTicks = 0;
  o4.self.attackCooldownTicks = 0;
  minion(o4, 'red', { x: 8140, y: 8000 }, 30);
  foe(o4, { x: 8600, y: 8000 });
  o4.sense.visibleEnemies[0]!.hp = 1000;
  o4.sense.visibleEnemies[0]!.attackRange = 550; // 600 < 550+140 (unsafe), yet 600 >= 550+20 (safeQuickLastHit)
  expect(player(o4).cast).toMatchObject({ slot: 'AA', targetUnitId: 'minion-0' });
});

it('keeps a wounded defender inside the fountain when an incoming shot leaves room to dodge there', () => {
  const o = frame('B4', 35432), home = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const here = { x: home.x + 97, y: home.y + 62 };
  o.self.position = here; o.self.hp = Math.floor(o.self.maxHp * 0.27);
  foe(o, { x: home.x + 1100, y: home.y + 880 });
  const origin = { x: here.x + 180, y: here.y };
  o.sense.activeSkillshots = [{ id: 'incoming', side: 'red', sourceId: 'R1', primitiveId: 'P01', position: origin,
    geometry: { shape: 'line', origin, direction: { x: -1, y: 0 }, width: 40, range: 650 },
    velocity: { x: -40, y: 0 }, ticksToImpact: 4, ticksToExpire: 12 }];
  const move = player(o,template,"o.defense=o.focus=ctx.sense.visibleEnemies[0]; return require('./base')(ctx,o);").move;
  expect(move?.mode).toBe('path_to');
  if (move?.mode === 'path_to') {
    expect(gap(move.target, home)).toBeLessThanOrEqual(140);
    expect(Math.abs(move.target.y - here.y)).toBeGreaterThan(40);
  }
});

it('returns to a safe part of the fountain after dodging a shot across its edge', () => {
  const o=frame('R5',49036), home=RIFT_MAP_SPEC.bases.red.fountain.center;
  o.self.position={x:home.x+6,y:home.y+146}; o.self.hp=Math.round(o.self.maxHp*0.18);
  const origin={x:home.x-180,y:home.y};
  o.sense.activeSkillshots=[{id:'fountain-line',side:'blue',sourceId:'B3',primitiveId:'P01',position:origin,
    geometry:{shape:'line',origin,direction:{x:1,y:0},width:40,range:650},
    velocity:{x:40,y:0},ticksToImpact:4,ticksToExpire:12}];
  const decision=()=>player(o,template,"return require('./base')(ctx,o);");
  const move=decision().move;
  expect(move?.mode).toBe('path_to');
  if (move?.mode==='path_to') {
    expect(gap(move.target,home)).toBeLessThan(140);
    expect(move.target.y-home.y).toBeGreaterThan(60);
  }
  o.sense.activeSkillshots=[{id:'aura',side:'blue',sourceId:'B2',primitiveId:'P19',position:home,
    geometry:{shape:'circle',center:home,radius:350},velocity:{x:0,y:0},ticksToImpact:3,ticksToExpire:60}];
  const retreat=decision().move;
  expect(retreat?.mode).toBe('path_to');
  if (retreat?.mode==='path_to') expect(gap(retreat.target,home)).toBeGreaterThan(350+43);
  o.sense.activeSkillshots=[];
  expect(decision().move).toEqual({mode:'path_to',target:home});
});

it('uses one shared fountain recovery threshold inside and just outside the 140-unit shop rim', () => {
  const f = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const oIn = frame('B4');
  oIn.self.position = { x: f.x + 130, y: f.y }; // inside 140 shop radius
  oIn.self.attackWindupTicks = 0;
  oIn.self.hp = Math.round(oIn.self.maxHp * 0.84);
  oIn.self.mana = oIn.self.maxMana;
  expect(player(oIn).move).toEqual({ mode: 'stop' });

  const oOut = frame('B4');
  oOut.self.position = { x: f.x + 150, y: f.y }; // just outside 140, inside 560 nearFountain
  oOut.self.attackWindupTicks = 0;
  oOut.self.hp = Math.round(oOut.self.maxHp * 0.84);
  oOut.self.mana = oOut.self.maxMana;
  expect(player(oOut).intentTag).toBe('泉水补给');

  // Once above 85% HP & 55% mana with nothing to buy, both sides exit cleanly without doorway ping-pong
  oIn.self.hp = Math.round(oIn.self.maxHp * 0.86);
  oOut.self.hp = Math.round(oOut.self.maxHp * 0.86);
  oIn.self.gold = oOut.self.gold = 0;
  expect(player(oIn).move?.mode).toBe('path_to');
  expect(player(oOut).intentTag).not.toBe('泉水补给');
});

it('respects discrete nextHitTicks timing and safely last-hits minions reachable from outside uncovered turret range across top/mid/bot', () => {
  for (const seat of ['B1', 'B3', 'B4'] as const) {
    const lane = seat === 'B1' ? 'top' : seat === 'B3' ? 'mid' : 'bot';
    const waitObs = frame(seat, 4000);
    waitObs.self.attackWindupTicks = 0;
    waitObs.self.attackCooldownTicks = 0;
    waitObs.self.stats.attackRange = seat === 'B1' ? 150 : 550;
    waitObs.self.stats.attackDamage = 70;
    minion(waitObs, 'red', { x: 8110, y: 8000 }, 100);
    minion(waitObs, 'red', { x: 8180, y: 8000 }, 450);
    const mWait = waitObs.sense.minions[0]!;
    mWait.lane = lane;
    waitObs.sense.minions[1]!.lane = lane;
    mWait.incomingMinionDamagePerTick = 6;
    mWait.nextHitDamage = 40;
    mWait.nextHitTicks = 14; // arrives strictly AFTER hero AA impact -> must wait, not fire early
    const waitAction = player(waitObs);
    expect(waitAction.cast?.slot).not.toBe('AA');
    expect(waitAction.intentTag).toBe('等待补刀');

    const hitObs = frame(seat, 4000);
    hitObs.self.attackWindupTicks = 0;
    hitObs.self.attackCooldownTicks = 0;
    hitObs.self.stats.attackRange = seat === 'B1' ? 150 : 550;
    hitObs.self.stats.attackDamage = 70;
    minion(hitObs, 'red', { x: 8110, y: 8000 }, 100);
    const mHit = hitObs.sense.minions[0]!;
    mHit.lane = lane;
    mHit.incomingMinionDamagePerTick = 6;
    mHit.nextHitDamage = 40;
    mHit.nextHitTicks = 2; // lands BEFORE hero AA impact -> 100 - 40 = 60 <= AA -> must fire immediately
    const hitAction = player(hitObs);
    expect(hitAction.cast).toMatchObject({ slot: 'AA', targetUnitId: 'minion-0' });
    expect(hitAction.intentTag).toBe('补刀');
  }

  // Hero standing safely outside uncovered turret range (950u > 910u) grabs a reachable low-HP minion inside 980u without entering tower range
  const rimObs = frame('B4', 4000);
  rimObs.self.attackWindupTicks = 0;
  rimObs.self.attackCooldownTicks = 0;
  rimObs.self.stats.attackRange = 550;
  rimObs.self.position = { x: 8000, y: 8000 };
  turret(rimObs, 'red-bot-outer', { x: 8950, y: 8000 });
  minion(rimObs, 'red', { x: 8250, y: 8000 }, 20); // dT=700 <= 980, dH=250 <= 550, hero safely at 950u from tower
  const rimAction = player(rimObs);
  expect(rimAction.cast).toMatchObject({ slot: 'AA', targetUnitId: 'minion-0' });
  expect(rimAction.intentTag).toBe('补刀');
});

it('meets uncontested 10-minute solo free-farm CS floor across top melee, mid mage, and bot marksman with zero faults or deaths', () => {
  const sim = createRiftSimulator();
  const baseWs = createLolBaselineWorkspace(LOL_CATALOG);
  const idleWs = SeatWorkspace.fromFiles({ 'index.js': 'exports.createAgent = () => ({ onTick() { return {}; } });' });
  const bans = ['darius', 'garen', 'yasuo', 'zed', 'lux', 'ahri', 'vayne', 'jinx', 'thresh', 'lulu'];
  const bPicks = ['renekton', 'lee_sin', 'orianna', 'caitlyn', 'nami'] as const;
  const rPicks = ['camille', 'jarvan_iv', 'aurora', 'sivir', 'braum'] as const;
  let st = createDraftState({ gameNumber: 1, fearlessDraft: true });
  let bi = 0, bp = 0, rp = 0;
  while (st.selections.length < 20) {
    const step = st.selections.length;
    const isBan = step < 6 || (step >= 12 && step < 16);
    const champ = isBan
      ? bans[bi++]!
      : [6, 9, 10, 17, 18].includes(step)
        ? bPicks[bp++]!
        : rPicks[rp++]!;
    st = applyDraftSelection(st, champ, LOL_CATALOG);
  }
  const draft = lockDraft(st, {
    catalog: LOL_CATALOG,
    blueSeatMap: { B1: bPicks[0], B2: bPicks[1], B3: bPicks[2], B4: bPicks[3], B5: bPicks[4] },
    redSeatMap: { R1: rPicks[0], R2: rPicks[1], R3: rPicks[2], R4: rPicks[3], R5: rPicks[4] },
  });
  const seats = createMatchSeatController(
    Object.fromEntries(SEAT_IDS.map((s) => [s, (['B1', 'B3', 'B4'] as readonly SeatId[]).includes(s) ? baseWs : idleWs])) as Record<SeatId, SeatWorkspace>,
  );
  const res = sim.runMatch({
    matchId: 'baseline-solo-cs-floor',
    seed: 20260101,
    catalog: LOL_CATALOG,
    draft,
    playbooks: { blue: createDefaultPlaybook('blue'), red: createDefaultPlaybook('red') },
    seats,
    maxTicks: 12000,
  });
  try {
    expect(res.telemetry.seats.B1.csAt10Min).toBeGreaterThanOrEqual(88);
    expect(res.telemetry.seats.B3.csAt10Min).toBeGreaterThanOrEqual(88);
    expect(res.telemetry.seats.B4.csAt10Min).toBeGreaterThanOrEqual(96);
    for (const s of ['B1', 'B3', 'B4'] as const) {
      expect(res.telemetry.seats[s].faults).toEqual([]);
      expect(res.telemetry.seats[s].deathTraces).toEqual([]);
    }
  } finally {
    void seats.close();
  }
}, 30_000);

it('uses pre-10:00 Teleport on allied outer turret from fountain instead of an illegal minion target', () => {
  const o = frame('B1', 5000);
  o.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
  o.self.hp = o.self.maxHp;
  o.self.mana = o.self.maxMana;
  o.self.gold = 0;
  o.self.summoners = [
    { spell: 'flash', cooldownTicks: 0 },
    { spell: 'teleport', cooldownTicks: 0 },
  ];
  const outer = RIFT_MAP_SPEC.structures.find((s) => s.id === 'blue-top-outer')!;
  o.sense.structures.push({
    id: outer.id,
    position: outer.position,
    kind: 'turret',
    side: 'blue',
    tier: 'outer',
    lane: 'top',
    hp: 5000,
    maxHp: 5000,
    platesRemaining: 5,
    aggroTargetId: null,
  });
  minion(o, 'blue', { x: 4000, y: 12000 }, 500);
  o.sense.minions[0]!.lane = 'top';
  const a = player(o);
  expect(a.cast).toEqual({ slot: 'SUMMONER_2', targetUnitId: 'blue-top-outer' });
});

it('switches mid/late split vs grouping dynamically by playbook teamfightStyle and unshackles carry/jungle camps', () => {
  // 1. Mid respects split_1_3_1 vs front_to_back grouping dynamically after 14:00.
  const oSplit = frame('B3', 20000);
  oSplit.playbook = { ...oSplit.playbook, teamfightStyle: 'split_1_3_1' };
  expect(player(oSplit, template, 'return {intentTag:String(o.split)};').intentTag).toBe('true');

  const oGroup = frame('B3', 20000);
  oGroup.playbook = { ...oGroup.playbook, teamfightStyle: 'front_to_back', objectiveFocus: 'dragon_soul_first' };
  oGroup.sense.deadEnemies = 2;
  expect(player(oGroup, template, 'return {intentTag:String(o.split)};').intentTag).toBe('false');

  // 2. Post-14:00 carry takes a nearby uncontested camp when waves are cleared and jungler is far away.
  const oCarry = frame('B3', 20000);
  const raptors = RIFT_MAP_SPEC.camps.find((c) => c.id === 'blue-raptors')!;
  oCarry.self.position = { x: raptors.position.x + 300, y: raptors.position.y };
  oCarry.self.hp = oCarry.self.maxHp;
  oCarry.allies.find((a) => a.seatId === 'B2')!.position = { x: 2000, y: 2000 };
  oCarry.sense.monsters = [{ id: raptors.id, kind: 'raptors', homeSide: 'blue', position: raptors.position, hp: 1200, maxHp: 1200, respawnTicksRemaining: 0 }];
  expect(player(oCarry, template, 'const m=jungle(ctx,o); return {intentTag:m?.id || "-"};').intentTag).toBe('blue-raptors');

  const siegeCamp = "o.siege=true;o.anchor={x:10740,y:10740};o.front=undefined;o.structure=undefined; o.safeLanding=()=>true;";
  const choose = "return {intentTag:jungle(ctx,o)?.id || '-'};";
  expect(player(oCarry,template,siegeCamp+choose).intentTag).toBe('blue-raptors');
  expect(player(oCarry,template,siegeCamp+"o.front={position:o.anchor};"+choose).intentTag).toBe('-');
  expect(player(oCarry,template,siegeCamp+"o.structure={kind:'turret',position:o.anchor};"+choose).intentTag).toBe('-');

  // 3. Jungler is no longer artificially blocked from cross-map camps after 26:00 (tick 31200+).
  const oJng = frame('B2', 32000);
  const gromp = RIFT_MAP_SPEC.camps.find((c) => c.id === 'blue-gromp')!;
  oJng.self.position = { x: 9500, y: 4500 };
  oJng.sense.monsters = [{ id: gromp.id, kind: 'gromp', homeSide: 'blue', position: gromp.position, hp: 2050, maxHp: 2050, respawnTicksRemaining: 0 }];
  expect(player(oJng, template, 'const m=jungle(ctx,o); return {intentTag:m?.id || "-"};').intentTag).toBe('blue-gromp');
});

it('keeps pre-12:00 solo laners on a live wave instead of pulling them to uncontested early pit calls, while releasing for close contested fights', () => {
  const pit = RIFT_MAP_SPEC.pits.baron.center;
  const setup = (grubHpRatio: number, enemyAtPit: boolean) => {
    const o = frame('B1', 7200);
    o.self.position = { x: pit.x - 1100, y: pit.y + 900 };
    o.allies.find((a) => a.seatId === 'B2')!.position = { x: pit.x, y: pit.y };
    for (let i = 0; i < 3; i++) {
      minion(o, 'red', { x: o.self.position.x + 250 + i * 40, y: o.self.position.y }, 350);
      o.sense.minions[i]!.lane = 'top';
    }
    o.sense.monsters = [{
      id: 'voidgrub-1', kind: 'voidgrubs', homeSide: null, position: pit,
      hp: Math.round(1000 * grubHpRatio), maxHp: 1000, respawnTicksRemaining: 0,
    }];
    o.comms.activeContract = {
      proposalId: 'p-grub',
      initiator: 'B2',
      status: 'LOCKED_CONTRACT',
      openedTick: 7180,
      lockedTick: 7185,
      executeTick: 7200,
      request: { kind: 'PROPOSE', intent: 'START_BARON', rallyPos: pit, etaTicks: 20, invitedSeats: ['B1'], targetId: 'voidgrub-1' },
      responses: [{ seatId: 'B1', kind: 'ACK', tick: 7185, readyInTicks: 10 }],
    };
    if (enemyAtPit) foe(o, { x: pit.x + 250, y: pit.y });
    return o;
  };
  expect(player(setup(1.0, false), template, 'return {intentTag:String(o.pitInvitation || "-")};').intentTag).toBe('-');
  expect(player(setup(0.5, true), template, 'return {intentTag:String(o.pitInvitation || "-")};').intentTag).toBe('voidgrub-1');
});

it('retreats from a pursuing hostile Mist Walker and can recall beside an allied one', () => {
  const o=frame('B1',7435);
  o.self.hp=80;
  o.self.attackWindupTicks=0;
  o.sense.companions=[{id:'walker',kind:'pet',variant:'mist_walker',owner:'R1',side:'red',position:{x:8170,y:8000}}];
  expect(player(o).move?.mode).toBe('path_to');
  Object.assign(o.sense.companions[0]!,{owner:'B4',side:'blue'});
  expect(player(o).move?.mode).toBe('recall');
});

it('repositions after losing a recall channel before attempting the next recall', () => {
  const o=frame('B1',7435);
  o.self.hp=80; o.self.attackWindupTicks=0;
  const vm=new SeatRuntime(template);
  try {
    const init=vm.onMatchStart({matchId:'recall-retry',seatId:'B1',championId:o.self.championId,myHeroSpec:o.myHeroSpec,playbook:o.playbook});
    expect(init.error).toBeUndefined();
    function action() {
      const reply=vm.onTick({...o,...createSdkHelpers(o)});
      expect(reply.error).toBeUndefined(); return reply.action;
    }
    expect(action().move?.mode).toBe('recall');
    o.tick++; o.self.recallTicksRemaining=159; expect(action().move).toBeUndefined();
    o.tick++; o.self.recallTicksRemaining=0; o.self.hp-=10;
    expect(action().move?.mode).toBe('path_to');
    o.tick+=40; expect(action().move?.mode).toBe('path_to');
    o.tick+=80; expect(action().move?.mode).toBe('recall');
  } finally { void vm.close(); }
});

it('holds a nearby support position when the carry already occupies the desired stand', () => {
  const o=frame('B5',3905);
  o.self.attackWindupTicks=0; o.self.stats.attackRange=150;
  const carry=o.allies.find(a=>a.seatId==='B4')!;
  carry.position={x:8000,y:8000};
  minion(o,'red',{x:8130,y:8000},400);
  const initial=player(o);
  expect(initial.intentTag).toBe('为射手控线');
  if(initial.move?.mode!=='path_to') throw Error('Expected an approach from the initial position');
  const stand=initial.move.target;
  o.self.position={x:stand.x+31,y:stand.y};
  carry.position={x:stand.x-29,y:stand.y};
  expect(player(o).move).toEqual({mode:'stop'});
  carry.position={x:stand.x-160,y:stand.y};
  expect(player(o).move?.mode).toBe('path_to');
});

it('declines attacks from outside the visible Gwen mist and permits them from its boundary', () => {
  const o=frame('B4',18880);
  o.sense.visibleEnemies=[];
  o.sense.structures=[];
  const center={x:8500,y:8000};
  foe(o,center);
  o.sense.visibleEnemies[0]!.championId='gwen';
  o.sense.activeSkillshots=[{id:'mist',side:'red',sourceId:'R1',primitiveId:'P09',position:center,
    velocity:{x:0,y:0},geometry:{shape:'circle',center,radius:400},ticksToImpact:0,ticksToExpire:40}];
  const attack=()=>player(o,template,`const a={cast:{slot:'AA',targetUnitId:'R1'}};
    a.intentTag=o.protectedFoe(ctx.sense.visibleEnemies[0])?'protected':'available';
    o.guardCasts(a);return a;`);
  const outside=attack();
  expect(outside.intentTag).toBe('protected');
  expect(outside.cast).toBeUndefined();
  o.self.position.x=8100;
  expect(attack()).toMatchObject({intentTag:'available',cast:{slot:'AA',targetUnitId:'R1'}});
  o.self.position.x=8000;
  o.sense.activeSkillshots[0]!.ticksToExpire=1;
  expect(attack().cast?.slot).toBe('AA');
});

it('stops at an established support spacing point while the enemy carry remains outside its threat radius', () => {
  const o=frame('B5',2180);
  o.self.stats.attackRange=175; o.self.attackWindupTicks=0;
  minion(o,'red',{x:8140,y:8000},400);
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  adc.position={x:7990,y:8010};
  foe(o,{x:8370,y:8000}); foe(o,{x:8470,y:8150});
  o.sense.visibleEnemies[0]!.attackRange=525; o.sense.visibleEnemies[1]!.attackRange=175;
  for(const e of o.sense.visibleEnemies) e.hp=e.maxHp;
  const approach=player(o);
  expect(approach.intentTag).toBe('控线安全距离');
  if(approach.move?.mode!=='path_to') throw Error('Expected to approach a safe lane spacing point');
  o.self.position={ x:approach.move.target.x-1,y:approach.move.target.y };
  const hold=player(o);
  expect(hold.intentTag).toBe('控线安全距离');
  expect(hold.move).toEqual({mode:'stop'});
  o.self.stats.moveSpeed=165;
  o.self.position={x:approach.move.target.x-12,y:approach.move.target.y};
  expect(player(o).move).toEqual({mode:'stop'});
  o.self.position={x:approach.move.target.x-60,y:approach.move.target.y};
  expect(player(o).move?.mode).toBe('path_to');
  adc.position={x:approach.move.target.x+40,y:approach.move.target.y};
  o.self.position={x:approach.move.target.x-28,y:approach.move.target.y};
  expect(player(o).move).toEqual({mode:'stop'});
  o.self.position={x:approach.move.target.x+60,y:approach.move.target.y};
  expect(player(o).move?.mode).toBe('path_to');
});

it('extends a spacing move outside the enemy tower when the normal retreat endpoint is still covered', () => {
  const o=frame('R5',2943);
  o.self.position={x:11887,y:1343};
  o.self.stats.attackRange=550;
  o.sense.structures=[]; o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'blue',{x:11540,y:1260});
  foe(o,{x:11343,y:1197}); foe(o,{x:11002,y:1349});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'B4',seatId:'B4',hp:728,attackRange:550});
  Object.assign(o.sense.visibleEnemies[1]!,{id:'B5',seatId:'B5',hp:786,attackRange:125});
  const plan="o.lanePhase=o.holdWave=true; o.defense=o.epic=o.pitInvitation=o.freeze=undefined; o.nearFountain=false; o.wave=ctx.sense.minions; return o.laneAction() || {};";
  const a=player(o,template,plan);
  expect(a.intentTag).toBe('控线安全距离');
  if (a.move?.mode!=='path_to') throw Error('Expected a retreat path outside both firing ranges');
  expect(gap(a.move.target,{x:11250,y:1180})).toBeGreaterThan(850);
  expect(gap(a.move.target,o.sense.visibleEnemies[0]!.position)).toBeGreaterThan(690);
});

it('spends gold during fountain healing when a dragon rally is already active', () => {
  const o=frame('B4',11300);
  o.self.position={...RIFT_MAP_SPEC.bases.blue.fountain.center};
  o.self.hp=Math.floor(o.self.maxHp*0.56); o.self.gold=2277;
  const rally="o.atShop=true; o.nearFountain=true; o.request={intent:'CONTEST_DRAGON',rallyPos:{x:11778,y:3738}}; return require('./base')(ctx,o);";
  const shopping=player(o,template,rally);
  expect(shopping.move).toEqual({mode:'stop'});
  expect(shopping.shopOp?.op).toBe('buy');
  o.self.hp=o.self.maxHp; o.self.mana=o.self.maxMana;
  expect(player(o,template,rally).shopOp?.op).toBe('buy');
});

it('keeps a healthy highland defender in combat after one spell drops mana below the departure threshold', () => {
  const o=frame('R5',34509), home=RIFT_MAP_SPEC.bases.red.fountain.center;
  o.self.position={x:home.x-170,y:home.y}; o.self.hp=o.self.maxHp;
  o.self.resourceType='mana'; o.self.maxMana=1165; o.self.mana=564; o.self.gold=0;
  const probe="o.atShop=false; o.nearFountain=true; o.threatened=false; o.defense={targetId:'B1',position:{x:13600,y:13500}}; return require('./base')(ctx,o);";
  expect(player(o,template,probe).intentTag).not.toBe('泉水补给');
  o.self.mana=0;
  expect(player(o,template,probe).intentTag).toBe('泉水补给');
});

it('holds the waiting position instead of walking back across the close-enemy retreat threshold', () => {
  const o=frame('B4',3909);
  o.self.stats.attackRange=525; o.self.stats.moveSpeed=165; o.self.attackWindupTicks=0;
  minion(o,'red',{x:8440,y:8070},450);
  foe(o,{x:8258,y:7930}); o.sense.visibleEnemies[0]!.attackRange=525;
  o.sense.visibleEnemies[0]!.hp=o.sense.visibleEnemies[0]!.maxHp;
  const plan="o.lanePhase=true; o.waveToCollect=true; o.request=undefined; o.enemiesNear=o.alliesNear=1; return o.laneAction() || {intentTag:'fallback'};";
  const wait=player(o,template,plan);
  expect(wait.intentTag).toBe('等待补刀');
  expect(wait.move).toEqual({mode:'stop'});
  o.self.position={x:7830,y:8000};
  expect(player(o,template,plan).move?.mode).toBe('path_to');
});

it('holds at the edge of minion cover when the next siege step would require another tower shot', () => {
  const o=frame('B1',34872), center={x:8000,y:8000};
  // At 14.4 units per tick the exit takes 48 ticks here and 49 after the next step.
  o.self.position={x:8277,y:8000}; o.self.stats.moveSpeed=144;
  turret(o,'red-mid-outer',center); minion(o,'blue',center,490,10);
  const probe="const a={move:{mode:'path_to',target:o.tower.position}}; o.guardMove(a); return {...a,intentTag:String(o.cover)};";
  expect(player(o,template,probe)).toMatchObject({intentTag:'true',move:{mode:'stop'}});
  minion(o,'blue',center,490,10);
  expect(player(o,template,probe)).toMatchObject({intentTag:'true',move:{mode:'path_to'}});
  o.sense.minions.pop(); o.self.position.x=8260;
  expect(player(o).intentTag).toBe('脱离防御塔');
});

it('holds the lane retreat when the same threat remains after sixteen ticks, then advances when it leaves', async () => {
  const o = frame('B4', 6179);
  o.self.stats.attackRange = 550;
  o.self.hp = Math.floor(o.self.maxHp * 0.51);
  o.self.position = { x: 12000, y: 1500 };
  o.self.attackWindupTicks = 0;
  for (const ally of o.allies) ally.position = RIFT_MAP_SPEC.bases.blue.fountain.center;
  o.sense.minions = [];
  o.sense.visibleEnemies = [];
  foe(o, { x: 12740, y: 1500 });
  const enemy = o.sense.visibleEnemies[0]!;
  enemy.hp = enemy.maxHp;
  enemy.attackRange = 175;
  const vm = new SeatRuntime(template);
  try {
    const step = () => {
      const reply = vm.onTick({ ...o, ...createSdkHelpers(o) });
      expect(reply.error).toBeUndefined();
      return reply.action;
    };
    const retreat = step();
    expect(retreat.intentTag).toBe('等待队友');
    o.self.position = { x: 11840, y: 1500 };
    o.tick += 16;
    expect(step()).toMatchObject({ intentTag: '等待队友', move: { mode: 'stop' } });
    o.self.hp -= 23;
    o.tick++;
    expect(step()).toMatchObject({ intentTag: '等待队友', move: { mode: 'path_to' } });
    o.tick++;
    expect(step().move?.mode).toBe('path_to');
    o.sense.visibleEnemies = [];
    o.tick++;
    expect(step()).toMatchObject({ intentTag: '推线', move: { mode: 'path_to' } });
  } finally { await vm.close(); }
});

it('keeps withdrawing from an uncovered siege wave while its ranged soldiers still target the melee carry', () => {
  const o=frame('B1',25383); o.self.stats.attackRange=125; o.self.hp=Math.floor(o.self.maxHp*0.65);
  for (const dx of [318,341]) { minion(o,'red',{x:8000+dx,y:8000}); const m=o.sense.minions.at(-1)!; m.kind='ranged'; m.lane='top'; m.targetId=o.self.id; }
  const probe="o.siege=true; o.structure={kind:'turret'}; o.structureCover=false; o.baseOpen=false; o.anchor={x:9100,y:8000}; o.nearFountain=false; o.defense=o.epic=o.pitInvitation=o.request=undefined; return require('./lane-safety').laneAction(ctx,o)||{};";
  for (const x of [8018,8000]) {
    o.self.position.x=x;
    expect(player(o,template,probe)).toMatchObject({intentTag:'脱离兵线仇恨',move:{mode:'path_to'}});
  }
  for (const m of o.sense.minions) m.targetId=null;
  expect(player(o,template,probe).intentTag).not.toBe('脱离兵线仇恨');
});

it('waits before a farm step would enter a visible two-on-one, and advances when the second enemy leaves', () => {
  const o=frame('B3',16893);
  o.self.position={x:7325,y:7470};
  o.self.stats.attackRange=150; o.self.stats.moveSpeed=182;
  o.self.hp=o.self.maxHp; o.self.attackWindupTicks=0; o.self.attackCooldownTicks=0;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position={x:1000,y:1000};
  minion(o,'red',{x:7947,y:8104},21);
  minion(o,'blue',{x:7728,y:8082},500);
  for (const m of o.sense.minions) m.lane='mid';
  foe(o,{x:7825,y:8724}); foe(o,{x:7714,y:7850});
  const [second,laner]=o.sense.visibleEnemies;
  if(!second || !laner) throw Error('expected both visible enemies');
  Object.assign(second,{id:'R1',seatId:'R1',hp:1000,attackRange:125});
  Object.assign(laner,{id:'R3',seatId:'R3',hp:1000,attackRange:550});
  const plan="o.lanePhase=true; o.waveToCollect=true; o.request=undefined; return o.laneAction() || {};";
  expect(player(o,template,plan)).toMatchObject({intentTag:'等待补刀',move:{mode:'stop'}});
  second.position={x:8400,y:9000};
  expect(player(o,template,plan)).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to'}});
});

it('checks enemy coverage at the wave even when a low-health laner steps outside the nearby-enemy search', () => {
  const o=frame('B3',13443);
  o.self.hp=Math.round(o.self.maxHp*0.29);
  o.self.stats.attackRange=525;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'red',{x:8920,y:8000});
  o.sense.minions[0]!.lane='mid';
  foe(o,{x:9495,y:8000});
  const defender=o.sense.visibleEnemies[0]!;
  Object.assign(defender,{hp:750,attackRange:550});
  const plan="o.laneAction=undefined; o.waveState='SLOW_PUSH'; o.convert=false; o.laneDuty=true; o.wave=ctx.sense.minions; return require('./base')(ctx,o);";
  expect(player(o,template,plan).intentTag).not.toBe('囤积兵线');
  o.self.position.x-=15;
  expect(player(o,template,plan).intentTag).not.toBe('囤积兵线');
  o.sense.visibleEnemies=[];
  expect(player(o,template,plan).intentTag).toBe('囤积兵线');
});

it('breaks a slow push when two soldiers focus the uncovered carry, then farms under cover or takes a ready last hit', () => {
  const o=frame('B4',2720);
  o.self.position={x:13040,y:2442}; o.self.stats.attackRange=500;
  o.self.hp=Math.round(o.self.maxHp*0.66); o.self.attackWindupTicks=0; o.self.attackCooldownTicks=0;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const p of [{x:12969,y:2418},{x:13110,y:2480}]) {
    minion(o,'red',p,175);
    o.sense.minions.at(-1)!.targetId=o.self.id;
  }
  const plan="o.laneAction=undefined; o.waveState='SLOW_PUSH'; o.convert=false; return require('./base')(ctx,o);";
  expect(player(o,template,plan)).toMatchObject({intentTag:'脱离兵线仇恨',move:{mode:'path_to'}});
  minion(o,'blue',{x:13020,y:2430},500);
  expect(player(o,template,plan)).toMatchObject({intentTag:'囤积兵线',move:{mode:'stop'}});
  o.sense.minions.pop(); o.sense.minions[0]!.hp=1;
  expect(player(o,template,plan)).toMatchObject({intentTag:'补刀',cast:{slot:'AA'}});
});

it('keeps the assigned base path while an unrelated enemy is in chase range, and still shields a nearby ally', () => {
  const o = frame('B5',43043);
  o.self.position = {x:12504,y:7356};
  o.self.stats.attackRange = 125;
  o.self.inventory[1] = {itemId:'locket',cooldownTicks:0};
  o.sense.visibleEnemies = [];
  o.sense.minions = [];
  for (let i=0;i<4;i++) minion(o,'red',{x:2371+i*10,y:1905});
  foe(o,{x:13271,y:7766});
  const ally = {...o.self,id:'B1',seatId:'B1' as const,position:{x:12600,y:7500},hp:Math.round(o.self.maxHp*0.4)};
  o.allies = [ally];
  o.self.attackWindupTicks = 0;
  o.self.attackCooldownTicks = 0;
  const action = player(o);
  expect(action.intentTag).toBe('守卫高地');
  expect(action.move).toEqual({mode:'path_to',target:o.sense.minions[0]!.position});
  expect(action.instantCast?.targetUnitId).toBe('locket');

  o.self.position = {x:3200,y:2100};
  o.sense.visibleEnemies[0]!.position = {x:2440,y:2000};
  expect(player(o).move).toEqual({mode:'path_to',target:o.sense.visibleEnemies[0]!.position});
});

it('holds the safe edge when the first farm step crosses enemy range on the way to a safe far-side stand', () => {
  const o=frame('B4',17621);
  o.self.position={x:11945,y:1367};
  o.self.stats.attackRange=175; o.self.stats.moveSpeed=165;
  o.self.hp=Math.floor(o.self.maxHp*0.47); o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position={x:1000,y:1000};
  minion(o,'red',{x:13300,y:1740},500);
  foe(o,{x:12311,y:1859});
  const opponent=o.sense.visibleEnemies[0]!;
  Object.assign(opponent,{attackRange:550,hp:opponent.maxHp});
  const plan="o.lanePhase=true; o.waveToCollect=true; o.request=undefined; return o.laneAction() || {};";
  expect(player(o,template,plan)).toMatchObject({intentTag:'等待补刀',move:{mode:'stop'}});
  opponent.position={x:12500,y:2400};
  expect(player(o,template,plan)).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to'}});
  opponent.position={x:12311,y:1859};
  const soldier=o.sense.minions[0]!;
  soldier.position={x:12050,y:1380}; soldier.hp=1;
  expect(player(o,template,plan)).toMatchObject({cast:{slot:'AA',targetUnitId:soldier.id}});
});

it('does not hand a blocked melee wave back to the push order on the first safe step', () => {
  const o=frame('R1',10652);
  Object.assign(o.self,{championId:'darius',position:{x:2348,y:13686},hp:958,maxHp:1503,attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:175,moveSpeed:165});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position={x:14400,y:14400};
  minion(o,'blue',{x:1761,y:13273},335);
  minion(o,'blue',{x:1747,y:13403},305);
  minion(o,'blue',{x:1658,y:13419},305);
  for (const m of o.sense.minions) m.lane='top';
  foe(o,{x:2135,y:13598});
  const opponent=o.sense.visibleEnemies[0]!;
  Object.assign(opponent,{id:'B1',seatId:'B1',championId:'pantheon',attackRange:175,hp:1388,maxHp:1405});
  const plan="o.role='top';o.lanePhase=o.waveToCollect=true;o.wave=ctx.sense.minions;o.enemies=ctx.sense.visibleEnemies;o.focus=o.enemies[0];o.alliesNear=o.enemiesNear=1;o.nearFountain=false;o.epic=o.pitInvitation=o.tower=o.defense=o.request=undefined;o.safeLanding=()=>true;return o.laneAction() || {intentTag:'macro'};";
  expect(player(o,template,plan)).toMatchObject({intentTag:'保持补刀距离',move:{mode:'stop'}});
  o.self.position={x:2333,y:13679};
  expect(player(o,template,plan)).toMatchObject({intentTag:'保持补刀距离',move:{mode:'path_to'}});
  opponent.position={x:1860,y:14050};
  expect(player(o,template,plan).intentTag).not.toBe('保持补刀距离');
});

it('keeps spacing from a defender after leaving the melee farm radius on an uncovered tower push', () => {
  const o=frame('B3',18545);
  o.self.stats.attackRange=125;
  o.self.hp=Math.floor(o.self.maxHp*0.48);
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  for (const ally of o.allies) ally.position={x:2500,y:2500};
  minion(o,'red',{x:8893,y:8779},500);
  o.sense.minions[0]!.lane='mid';
  foe(o,{x:9035,y:9046});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:1000,attackRange:550});
  const plan="o.lanePhase=false;o.siege=true;o.structure={kind:'turret'};o.structureCover=false;o.baseOpen=false;o.anchor={x:9450,y:9320};o.request={intent:'PUSH_TOWER',rallyPos:o.anchor};return o.laneAction() || {};";
  for (const here of [{x:8680,y:8581},{x:8667,y:8569}]) {
    o.self.position=here;
    expect(player(o,template,plan)).toMatchObject({intentTag:'保持补刀距离',move:{mode:'path_to'}});
  }
  o.sense.visibleEnemies=[];
  expect(player(o,template,plan).intentTag).toBeUndefined();
});

it('leaves a wave inside the open-base siege to the siege decision but collects an accessible wave outside', () => {
  const o=frame('B1',37136);
  o.self.stats.attackRange=150; o.self.maxHp=3672; o.self.hp=1278;
  o.self.position={x:12666,y:12687};
  o.self.attackWindupTicks=0; o.self.attackCooldownTicks=0;
  for (const ally of o.allies) ally.position={x:1000,y:1000};
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  foe(o,{x:13610,y:13615}); foe(o,{x:13691,y:13703});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:1000,attackRange:175});
  Object.assign(o.sense.visibleEnemies[1]!,{id:'R5',seatId:'R5',hp:1000,attackRange:125});
  minion(o,'red',{x:13680,y:13739},245);
  o.sense.minions[0]!.lane='mid';
  const plan="o.defense=o.epic=o.pitInvitation=o.tower=undefined; o.nearFountain=false; o.safeLanding=()=>true; o.lanePhase=false; o.lane='mid'; o.baseOpen=true; o.split=false; o.siege=false; o.request=undefined; o.anchor={x:14380,y:14380}; o.retreat={x:6550,y:6680}; o.wave=ctx.sense.minions; return o.laneAction() || {};";
  expect(player(o,template,plan).intentTag).toBeUndefined();
  o.sense.minions[0]!.position={x:12250,y:12300};
  expect(player(o,template,plan).intentTag).toBe('等待补刀');
  o.sense.minions[0]!.position={x:12789,y:12810};
  o.sense.minions[0]!.hp=1;
  expect(player(o,template,plan).cast).toMatchObject({slot:'AA',targetUnitId:'minion-0'});
});

it('farms the nearer selected live camp before walking to distant lane farm and switches when that camp dies or a last hit is in reach', () => {
  const o=frame('B1',32372);
  o.self.position={x:7018,y:5627};
  o.self.stats.attackRange=150;
  o.self.hp=o.self.maxHp; o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  for (const ally of o.allies) ally.position={x:12000,y:12000};
  o.sense.monsters=[{id:'blue-raptors',kind:'raptors',homeSide:'blue',position:{x:6550,y:4550},hp:2390,maxHp:2390,respawnTicksRemaining:0}];
  minion(o,'red',{x:8000,y:7700},500); o.sense.minions[0]!.lane='mid';
  const plan="o.obj=jungle(ctx,o);const a=o.laneAction();return a || {intentTag:o.obj?.id};";
  expect(player(o,template,plan).intentTag).toBe('blue-raptors');
  o.sense.monsters[0]!.hp=0;
  expect(player(o,template,plan)).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to'}});
  o.sense.monsters[0]!.hp=2390;
  const m=o.sense.minions[0]!; m.position={x:7118,y:5627}; m.hp=1;
  expect(player(o,template,plan).cast).toMatchObject({slot:'AA',targetUnitId:m.id});
});

it('keeps a wounded melee laner outside an untanked pack after it briefly loses aggro', async () => {
  const o=frame('B1',10320);
  Object.assign(o.self,{position:{x:2553,y:15025},hp:521,maxHp:1100});
  o.self.stats.attackRange=175;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const dy of [0,40]) {
    minion(o,'red',{x:2553,y:14725+dy},211);
    const soldier=o.sense.minions.at(-1)!;
    soldier.lane='top'; soldier.targetId=o.self.id;
  }
  const vm=new SeatRuntime({...template.files,'index.js':`
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);
      return o.laneAction() || {move:{mode:'stop'}};}});
  `});
  const step=()=>{
    const reply=vm.onTick({...o,...createSdkHelpers(o)});
    expect(reply.error).toBeUndefined(); return reply.action;
  };
  try {
    expect(step().intentTag).toBe('脱离兵线仇恨');
    for(const soldier of o.sense.minions) soldier.targetId=null;
    o.tick++;
    const retreat=step();
    expect(retreat.move?.mode).toBe('path_to');
    if (retreat.move?.mode==='path_to') expect(retreat.move.target.y).toBeGreaterThan(o.self.position.y);
    minion(o,'blue',{x:2553,y:14715});
    const tank=o.sense.minions.at(-1)!;
    for (const soldier of o.sense.minions.slice(0,2)) soldier.targetId=tank.id;
    o.tick++;
    expect(step().intentTag).not.toBe('脱离兵线仇恨');
  } finally { await vm.close(); }
});

it('requires fresh minion cover to re-enter a healthy gate after its aggro bounces between retreating champions', async () => {
  const o=frame('B1',29714), gate={x:8000,y:8000};
  o.self.position={x:8780,y:8000}; o.self.stats.moveSpeed=350;
  o.self.hp=o.self.maxHp;
  turret(o,'red-gate-1',gate,o.self.id);
  const tower=o.sense.structures.at(-1)!;
  if(tower.kind!=='turret') throw Error('expected a gate turret');
  const files={...template.files,'index.js':`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      Object.assign(o,{baseOpen:true,structure:o.tower,convert:true,alliesNear:5,enemiesNear:1});
      const retreat=o.escapeTower();
      if(retreat)return retreat;
      const approach={move:{mode:'path_to',target:o.tower.position}};
      o.guardMove(approach);
      return approach;
    }});`};
  const vm=new SeatRuntime(files);
  const step=()=>{
    const reply=vm.onTick({...o,...createSdkHelpers(o)});
    expect(reply.error).toBeUndefined(); return reply.action;
  };
  try {
    expect(step().intentTag).toBe('脱离防御塔');
    o.tick++; o.self.position.x=8910;
    tower.aggroTargetId='B3';
    expect(step().move?.mode).toBe('stop');
    o.tick++;
    minion(o,'blue',gate);
    expect(step().move).toEqual({mode:'path_to',target:gate});
    o.sense.minions=[]; o.self.position.x=8780; o.tick++;
    tower.aggroTargetId='B1'; step();
    o.self.position.x=8910; o.tick++; tower.aggroTargetId='B3';
    tower.hp=500;
    expect(step().move).toEqual({mode:'path_to',target:gate});
  } finally { await vm.close(); }
});


it('hands a locked anonymous push to the local rally only inside its existing approach radius', () => {
  const o=frame('B3',18545);
  o.self.stats.attackRange=125;
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  minion(o,'red',{x:8400,y:8000},500);
  o.sense.minions[0]!.lane='mid';
  const request=ProposeSchema.parse({kind:'PROPOSE',intent:'PUSH_TOWER',rallyPos:{x:9799,y:8000},
    etaTicks:12,invitedSeats:['B3']});
  o.comms.activeContract={status:'LOCKED_CONTRACT',proposalId:'push',initiator:'B1',openedTick:18500,lockedTick:18501,
    executeTick:18512,request,responses:[{kind:'ACK',seatId:'B3',tick:18501,readyInTicks:0}]};
  const decision="return o.laneAction() || {};";
  expect(player(o,template,decision).intentTag).toBeUndefined();
  request.rallyPos.x++;
  expect(player(o,template,decision).intentTag).toBe('等待补刀');
});

it('keeps a lone melee carry from chasing a ranged defender when the distant farm wave falls outside collection range', () => {
  const o=frame('B4',19474);
  o.self.position={x:10736,y:5928}; o.self.stats.attackRange=175; o.self.stats.moveSpeed=196;
  o.self.hp=Math.round(o.self.maxHp*0.576);
  o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0; o.self.championId='yasuo';
  o.playbook={...o.playbook,teamfightStyle:'split_1_3_1'};
  o.sense.minions=[]; o.sense.visibleEnemies=[]; o.sense.structures=[];
  for (const ally of o.allies) ally.position={x:1600,y:1600};
  minion(o,'red',{x:12192,y:1347});
  o.sense.minions[0]!.kind='siege';
  foe(o,{x:10638,y:5401});
  const enemy=o.sense.visibleEnemies[0]!;
  Object.assign(enemy,{hp:1000,maxHp:1000,attackRange:550});
  const order=player(o);
  expect(order.move).toBeDefined();
  if (order.move?.mode==='path_to') {
    const p=o.self.position, goal=order.move.target;
    const next=createSdkHelpers(o).nav.findPath(p,goal)[0] || goal;
    const advance=Math.min(1,o.self.stats.moveSpeed/10/(gap(p,next) || 1));
    const step={x:p.x+(next.x-p.x)*advance,y:p.y+(next.y-p.y)*advance};
    expect(gap(step,enemy.position)).toBeGreaterThanOrEqual(gap(p,enemy.position));
  } else expect(order.move?.mode).toBe('stop');
  const ally=o.allies[0]!;
  ally.position={x:10600,y:5420}; ally.hp=ally.maxHp;
  expect(player(o).move).toEqual({mode:'path_to',target:enemy.position});
  ally.position={x:1600,y:1600};
  o.self.position={x:10638,y:5750}; enemy.hp=20;
  expect(player(o).move).toEqual({mode:'path_to',target:enemy.position});
});

it('continues to an epic already attacked by allies when a distant enemy behind the jungler is only a chase target', () => {
  const o=frame('B2',21553), here={x:11438,y:9096};
  o.self.position=here; o.self.stats.attackRange=550;
  o.self.hp=o.self.maxHp; o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  foe(o,{x:11411,y:10018});
  const foeUnit=o.sense.visibleEnemies[0]!;
  Object.assign(foeUnit,{hp:1477,maxHp:1700,attackRange:150});
  const dragon={id:'elemental-dragon',kind:'elemental_dragon' as const,homeSide:null,
    hp:4862,maxHp:7525,position:{x:11697,y:4037},respawnTicksRemaining:0};
  o.sense.monsters=[dragon];
  for (const ally of o.allies) ally.position=dragon.position;
  const plan="const m=ctx.sense.monsters[0],e=ctx.sense.visibleEnemies[0];o.epic='dragon';o.target=o.obj=m;const a={intentTag:'争夺史诗资源',move:{mode:'path_to',target:m.position}};const f=fight(ctx,a,o,{});fight.walk(f,e);return a;";
  expect(player(o,template,plan).move).toEqual({mode:'path_to',target:dragon.position});
  const ally=o.allies[0]!; ally.position=foeUnit.position; ally.hp=ally.maxHp;
  expect(player(o,template,plan).move).toEqual({mode:'path_to',target:foeUnit.position});
  ally.position=dragon.position;
  foeUnit.position={x:11411,y:9320};
  expect(player(o,template,plan.replace('fight.walk(f,e);','fight.walk(f,e); f.aa(e);')).cast)
    .toEqual({slot:'AA',targetUnitId:foeUnit.id});
  foeUnit.position={x:11450,y:8400};
  expect(player(o,template,plan).move).toEqual({mode:'path_to',target:foeUnit.position});
});

it('does not chase the same opponent after its own retreat opened the gap beyond spell range', async () => {
  const o=frame('B4',6179), vm=new SeatRuntime(template);
  o.self.stats.attackRange=550;
  o.self.hp=Math.floor(o.self.maxHp*0.51);
  o.self.position={x:12000,y:1500};
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position=RIFT_MAP_SPEC.bases.blue.fountain.center;
  foe(o,{x:12740,y:1500});
  const rival=o.sense.visibleEnemies[0]!;
  rival.hp=rival.maxHp; rival.attackRange=175;
  const step=()=>{
    const reply=vm.onTick({...o,...createSdkHelpers(o)});
    expect(reply.error).toBeUndefined(); return reply.action;
  };
  try {
    expect(step().intentTag).toBe('等待队友');
    o.tick+=24; o.self.position={x:11675,y:1500};
    expect(step()).toMatchObject({intentTag:'等待队友',move:{mode:'stop'}});
    rival.position={x:13300,y:1500}; o.tick++; o.self.attackWindupTicks=o.self.attackCooldownTicks=0;
    minion(o,'red',{x:11900,y:1500},20);
    expect(step()).toMatchObject({cast:{slot:'AA',targetUnitId:o.sense.minions.at(-1)!.id}});
  } finally { await vm.close(); }
});

it('keeps a reachable assigned soldier when a basic attack would mean chasing away from it without an ally', () => {
  const o=frame('B5',21903), here={x:8000,y:8000};
  o.self.position=here; o.self.stats.attackRange=150; o.self.stats.moveSpeed=180;
  o.self.hp=o.self.maxHp; o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  minion(o,'red',{x:8181,y:8073},281);
  foe(o,{x:7144,y:7557});
  const enemy=o.sense.visibleEnemies[0]!;
  Object.assign(enemy,{hp:963,maxHp:1200,attackRange:600});
  for (const ally of o.allies) ally.position={x:2000,y:2000};
  const probe="const m=ctx.sense.minions[0],e=ctx.sense.visibleEnemies[0];o.target=m;const a={move:{mode:'path_to',target:m.position}};const f=fight(ctx,a,o,{});fight.walk(f,e);return a;";
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:o.sense.minions[0]!.position});
  const ally=o.allies[0]!;ally.position=enemy.position;ally.hp=ally.maxHp;
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:enemy.position});
  ally.position={x:2000,y:2000}; enemy.position={x:7800,y:8000};
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:enemy.position});
  enemy.position={x:7660,y:8000}; enemy.hp=15;
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:enemy.position});
  enemy.hp=963; enemy.position={x:8700,y:8000};
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:enemy.position});
});

it('checks the eventual attack range before abandoning a wave to chase a longer-ranged opponent', () => {
  const o=frame('B1',15646);
  o.self.position={x:7951,y:7961}; o.self.stats.attackRange=131; o.self.stats.moveSpeed=173;
  o.self.attackCooldownTicks=o.self.attackWindupTicks=0;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'red',{x:1643,y:12999}); foe(o,{x:8128,y:7814});
  const enemy=o.sense.visibleEnemies[0]!;
  Object.assign(enemy,{hp:1187,maxHp:1985,attackRange:150});
  for (const ally of o.allies) ally.position={x:2000,y:2000};
  const probe="const m=ctx.sense.minions[0],e=ctx.sense.visibleEnemies[0];o.target=m;o.farmThreatPad=55;const a={move:{mode:'path_to',target:m.position}};const f=fight(ctx,a,o,{});fight.walk(f,e);f.aa(e);return a;";
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:o.sense.minions[0]!.position});
  o.self.stats.attackRange=195;
  expect(player(o,template,probe).cast).toEqual({slot:'AA',targetUnitId:enemy.id});
});

it('collects a side wave when outnumbered observers cannot attack any leg of the approach', () => {
  const o=frame('B4',22390);
  o.self.attackWindupTicks=o.self.attackCooldownTicks=0; o.self.position={x:12976,y:3388}; o.self.stats.attackRange=500; o.self.hp=o.self.maxHp;
  for (const a of o.allies) a.position={x:8000,y:8000};
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'red',{x:13951,y:2317});
  foe(o,{x:14215,y:3329}); foe(o,{x:14175,y:3163});
  const [first,second]=o.sense.visibleEnemies;
  Object.assign(first!,{hp:1000,maxHp:1000,attackRange:525});
  Object.assign(second!,{id:'R5',seatId:'R5',hp:1000,maxHp:1000,attackRange:150});
  const probe="const a=require('./lane-safety').laneAction(ctx,o); return a || {move:{mode:'stop'}};";
  expect(player(o,template,probe)).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to'}});
  first!.position={x:13480,y:3180};
  expect(player(o,template,probe).intentTag).not.toBe('等待补刀');
});

it('checks both mid turrets before farming a protected siege minion or defaulting to the siege anchor', () => {
  const o=frame('B2',17944);
  o.sense.structures=[]; o.sense.minions=[]; o.sense.monsters=[]; o.sense.visibleEnemies=[];
  o.self.stats.attackRange=175;
  const outer={x:9450,y:9320},inner={x:10740,y:10740};
  turret(o,'red-mid-outer',outer); turret(o,'red-mid-inner',inner);
  minion(o,'red',{x:10272,y:10317});
  const creep=o.sense.minions[0]!;
  creep.lane='mid'; creep.kind='siege';
  const probe="o.wave=[ctx.sense.minions[0]]; o.structure=o.turrets.find(t=>t.id==='red-mid-outer'); o.anchor=o.structure.position; o.pushLane=o.siege=true; o.structureCover=o.safeCover(o.structure); return require('./base')(ctx,o);";
  for (const position of [{x:10042,y:10068},{x:10054,y:10081}]) {
    o.self.position=position;
    expect(player(o,template,probe).move).toEqual({mode:'stop'});
  }
  creep.position={x:o.self.position.x+60,y:o.self.position.y};
  expect(player(o,template,probe).cast).toMatchObject({slot:'AA',targetUnitId:creep.id});
  creep.position={x:10272,y:10317};
  minion(o,'blue',outer); minion(o,'blue',outer);
  expect(player(o,template,probe).move).toEqual({mode:'path_to',target:outer});
});

it('holds the safe side of two stationary opponents when both routes back to the wave cross their range', () => {
  const o=frame('B5',10058);
  o.self.stats.attackRange=125;
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'red',{x:14220,y:2581},785);
  o.sense.minions[0]!.kind='siege';
  foe(o,{x:14086,y:2699}); foe(o,{x:13998,y:2485});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'R4',seatId:'R4',hp:1000,attackRange:450});
  Object.assign(o.sense.visibleEnemies[1]!,{id:'R5',seatId:'R5',hp:1000,attackRange:125});
  const plan="o.lanePhase=true; o.holdWave=true; o.defense=o.epic=o.pitInvitation=undefined; o.nearFountain=false; o.retreat={x:11250,y:1180}; o.wave=ctx.sense.minions; return o.laneAction() || {};";
  for(const position of [{x:14605,y:2374},{x:14596,y:2360}]) {
    o.self.position=position;
    expect(player(o,template,plan)).toMatchObject({intentTag:'控线安全距离',move:{mode:'stop'}});
  }
  o.sense.visibleEnemies[0]!.position={x:14260,y:2540};
  expect(player(o,template,plan)).toMatchObject({intentTag:'控线安全距离',move:{mode:'path_to'}});
});

it('holds behind its wave when a full-health soldier is guarded by two opponents', () => {
  const o=frame('R5',13442);
  Object.assign(o.self,{position:{x:13592,y:2130},hp:1068,maxHp:1173,attackCooldownTicks:21});
  Object.assign(o.self.stats,{attackRange:125,attackDamage:75,moveSpeed:196});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position={x:11000,y:12000};
  minion(o,'red',{x:13559,y:2000},650);
  minion(o,'blue',{x:13445,y:1964},668);
  foe(o,{x:13401,y:1960}); foe(o,{x:13458,y:2079});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'B4',seatId:'B4',hp:752,maxHp:1455,attackRange:175});
  Object.assign(o.sense.visibleEnemies[1]!,{id:'B5',seatId:'B5',hp:1415,maxHp:1428,attackRange:175});
  const base="return require('./base')(ctx,o);";
  expect(player(o,template,base).intentTag).toBe('保持兵线距离');
  o.sense.visibleEnemies=[];
  expect(player(o,template,base)).toMatchObject({intentTag:'推线',move:{mode:'path_to',target:o.sense.minions[1]!.position}});
});

it('lets the bot carry take an uncontested ordinary camp and yields to its jungler', () => {
  const o=frame('B4',20000);
  const camp=RIFT_MAP_SPEC.camps.find(c=>c.id==='blue-raptors')!;
  o.self.position={x:camp.position.x+300,y:camp.position.y};
  o.self.hp=o.self.maxHp; o.sense.minions=[]; o.sense.visibleEnemies=[];
  const jungler=o.allies.find(a=>a.seatId==='B2')!;
  jungler.hp=jungler.maxHp; jungler.position={x:2000,y:2000};
  o.sense.monsters=[{id:camp.id,kind:'raptors',homeSide:'blue',position:camp.position,hp:1200,maxHp:1200,respawnTicksRemaining:0}];
  const choose="return {intentTag:jungle(ctx,o)?.id || 'none'};";
  expect(player(o,template,choose).intentTag).toBe(camp.id);
  jungler.position=camp.position;
  expect(player(o,template,choose).intentTag).toBe('none');
});

it('collects a visible camp on a safe route and yields to an opponent covering the approach or camp', () => {
  const o=frame('R3',47676);
  o.self.hp=o.self.maxHp; o.self.stats.attackRange=150;
  o.sense.minions=[]; o.sense.monsters=[]; o.sense.visibleEnemies=[];
  for (const ally of o.allies) ally.position={x:14000,y:14000};
  const camp={x:2500,y:8550};
  o.sense.monsters.push({id:'blue-gromp',kind:'gromp',homeSide:'blue',position:camp,hp:4034,maxHp:4034,respawnTicksRemaining:0});
  foe(o,{x:1802,y:7867});
  const enemy=o.sense.visibleEnemies[0]!;
  Object.assign(enemy,{id:'B5',seatId:'B5',attackRange:600,hp:1000});
  const choose="o.defense=undefined;o.siege=o.baseOpen=false;o.wave=[];return {intentTag:jungle(ctx,o)?.id||'none'};";
  for(const position of [{x:2852,y:7957},{x:2843,y:7973}]) {
    o.self.position=position;
    expect(player(o,template,choose).intentTag).toBe('blue-gromp');
  }
  enemy.position={x:3197,y:8564};
  expect(gap(o.self.position,enemy.position)).toBeGreaterThan(655);
  expect(gap(camp,enemy.position)).toBeGreaterThan(655);
  expect(player(o,template,choose).intentTag).toBe('none');
  enemy.position={x:2470,y:8890};
  expect(player(o,template,choose).intentTag).toBe('none');
});

it('keeps a threatened jungler with the nearby push wave instead of crossing back to distant raptors', () => {
  const o=frame('B2',20586);
  o.self.position={x:7848,y:7804};
  o.sense.monsters=[{id:'blue-raptors',kind:'raptors',homeSide:'blue',position:{x:6550,y:4550},hp:1910,maxHp:1910,respawnTicksRemaining:0}];
  o.sense.minions=[];
  o.sense.visibleEnemies=[]; foe(o,{x:8494,y:8409});
  minion(o,'red',{x:7392,y:7376},249);
  const check=(threatened:boolean)=>player(o,template,
    "Object.assign(o,{role:'jungle',defense:undefined,lanePhase:false,pushLane:true,siege:false,baseOpen:false,request:undefined,threatened:"+threatened+",focus:ctx.sense.visibleEnemies[0],wave:ctx.sense.minions});return {intentTag:jungle(ctx,o)?.id || 'wave'};").intentTag;
  expect(check(true)).toBe('wave');
  expect(check(false)).toBe('blue-raptors');
  o.sense.monsters[0]!.position={x:7650,y:7550};
  expect(check(true)).toBe('blue-raptors');
  o.sense.monsters[0]!.position={x:6550,y:4550};
  o.sense.monsters[0]={id:'elemental-dragon',kind:'elemental_dragon',homeSide:null,position:{x:11750,y:3650},hp:100,maxHp:5000,respawnTicksRemaining:0};
  expect(check(true)).toBe('elemental-dragon');
  o.sense.monsters[0]={id:'blue-raptors',kind:'raptors',homeSide:'blue',position:{x:6550,y:4550},hp:1910,maxHp:1910,respawnTicksRemaining:0};
  o.sense.minions=[];
  expect(check(true)).toBe('blue-raptors');
});

it('keeps a holding support safe across the distant wave cutoff while a ranged opponent closes',()=>{
  const o=frame('B5',15379);
  Object.assign(o.self,{championId:'camille',position:{x:12590,y:1789},hp:1366,maxHp:1486});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:193});
  minion(o,'red',{x:13994,y:2338},925);
  foe(o,{x:13180,y:2108});
  Object.assign(o.sense.visibleEnemies[0]!,{attackRange:525,hp:1065,maxHp:1236});
  const nearby=o.sense.visibleEnemies[0]!;
  o.sense.visibleEnemies.push({...nearby,id:'R4',seatId:'R4',attackRange:550,position:{x:13671,y:2267}});
  const plan="o.role='support';o.holdWave=o.yieldLastHit=o.lanePhase=true;o.wave=ctx.sense.minions;o.enemies=ctx.sense.visibleEnemies;o.nearFountain=false;o.defense=o.epic=o.pitInvitation=o.tower=undefined;o.safeLanding=()=>true;return o.laneAction() || {move:{mode:'path_to',target:o.wave[0].position},intentTag:'resume approach'};";
  const action=player(o,template,plan);
  expect(action.intentTag).toBe('控线安全距离');
  expect(action.move?.mode==='stop' || action.move?.mode==='path_to' &&
    gap(action.move.target,o.sense.visibleEnemies[0]!.position)>=gap(o.self.position,o.sense.visibleEnemies[0]!.position)).toBe(true);
  o.sense.visibleEnemies=[];
  expect(player(o,template,plan).intentTag).toBe('resume approach');
});

it('chooses between live lane siege and a nearer safe camp across the siege boundary', () => {
  const o=frame('B4',24058), towerAt={x:14650,y:8600}, camp={x:12200,y:8400};
  o.self.hp=o.self.maxHp; o.self.stats.attackRange=525;
  o.sense.structures=[]; o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const a of o.allies) a.position={x:1000,y:1000};
  o.sense.monsters=[{id:'red-blue_buff',kind:'blue_buff',homeSide:'red',position:camp,hp:4140,maxHp:4140,respawnTicksRemaining:0}];
  turret(o,'red-bot-inner',towerAt,'minion-0');
  for(let i=0;i<5;i++) {
    minion(o,'blue',{x:towerAt.x,y:towerAt.y-150-i*25},500);
    o.sense.minions[i]!.targetId='red-bot-inner';
  }
  minion(o,'red',{x:8680,y:8660},500); o.sense.minions[5]!.lane='mid';
  foe(o,{x:14012,y:8355}); Object.assign(o.sense.visibleEnemies[0]!,{hp:1500,maxHp:1500,attackRange:550});
  const plan="o.defense=undefined;o.split=true;o.structure=ctx.sense.structures[0];o.structureCover=o.safeCover(o.structure);o.anchor=o.structure.position;o.siege=o.dist(ctx.self.position,o.anchor)<2200;o.obj=jungle(ctx,o);return o.laneAction() || {intentTag:o.obj?.id || (o.farmSiegeStand ? 'escorting' : 'none')};";
  for(const p of [{x:12735,y:7542},{x:12725,y:7527}]) {
    o.self.position=p;
    expect(player(o,template,plan).intentTag).toBe('red-blue_buff');
  }
  o.self.position={x:13850,y:8250};
  o.sense.monsters[0]!.position={x:12850,y:8250};
  o.sense.visibleEnemies=[];
  expect(player(o,template,plan).intentTag).toBe('escorting');
  o.sense.minions.splice(0,5);
  expect(player(o,template,plan).intentTag).toBe('red-blue_buff');
  o.sense.minions[0]!.hp=1;
  o.self.attackCooldownTicks=0; o.self.attackWindupTicks=0;
  // Make the last hit safe from the now-uncovered turret.
  o.self.position={x:13600,y:8250}; o.sense.minions[0]!.position={x:13550,y:8250};
  expect(player(o,template,plan).cast).toMatchObject({slot:'AA',targetUnitId:o.sense.minions[0]!.id});
});

it('does not alternate a nearby untouched camp and a distant collection point on the siege boundary', async () => {
  const o=frame('R1',20000);
  const camp=RIFT_MAP_SPEC.camps.find(c=>c.id==='blue-krugs')!;
  const anchor=RIFT_MAP_SPEC.structures.find(t=>t.id==='blue-bot-outer')!.position;
  Object.assign(o.self,{hp:o.self.maxHp,championId:'darius',attackWindupTicks:0,attackCooldownTicks:0});
  o.self.stats.attackRange=175;
  o.sense.structures=[];o.sense.minions=[];o.sense.visibleEnemies=[];
  for (const a of o.allies) a.position={x:13500,y:13500};
  o.sense.monsters=[{id:camp.id,kind:'krugs',homeSide:'blue',position:camp.position,hp:2400,maxHp:2400,respawnTicksRemaining:0}];
  const plan=`Object.assign(o,{lane:'bot',collectLane:true,collectAt:{x:13198,y:1556},
    anchor:{x:${anchor.x},y:${anchor.y}},structure:undefined,farmFirst:false,laneAction:()=>undefined});
    o.siege=!ctx.sense.minions.length && o.dist(ctx.self.position,o.anchor)<2200;
    if (ctx.sense.minions.length) {
      o.wave=ctx.sense.minions;
      o.collectAt=o.wave[0].position;
    }
    return require('./base')(ctx,o);`;
  const vm=new SeatRuntime(template.withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);${plan}}});`));
  const step=()=>{
    o.tick++;
    const r=vm.onTick({...o,...createSdkHelpers(o)});
    expect(r.error).toBeUndefined();
    return r.action;
  };
  try {
    for (const x of [9402,9382]) {
      o.self.position={x,y:2364};
      expect(step()).toMatchObject({intentTag:'清野',move:{mode:'path_to',target:camp.position}});
    }
    expect(step().intentTag).toBe('接线过河');
    const krugs=o.sense.monsters;
    o.sense.monsters=[];
    expect(step().intentTag).toBe('接线过河');
    // No siege at either point. The first normal approach crosses the wave collection threshold.
    o.sense.monsters=krugs;
    minion(o,'blue',{x:10890,y:2364},400);
    for (const x of [9402,9382]) {
      o.self.position={x,y:2364};
      expect(step()).toMatchObject({intentTag:'清野',move:{mode:'path_to',target:camp.position}});
    }
    expect(step().intentTag).toBe('接线过河');
  } finally {await vm.close();}
});

it('keeps wave spacing when approaching a guarded soldier would leave the nearby ally behind', () => {
  const o=frame('R3',19202);
  Object.assign(o.self,{position:{x:8553,y:8477},hp:1441,maxHp:1899,attackWindupTicks:0,attackCooldownTicks:0});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:166});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'blue',{x:8017,y:8034},716); o.sense.minions[0]!.lane='mid';
  foe(o,{x:8308,y:8572});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'B3',seatId:'B3',hp:828,maxHp:1470,attackRange:550});
  for(const a of o.allies) a.position={x:13000,y:13000};
  const ally=o.allies.find(a=>a.seatId==='R2')!;
  ally.hp=ally.maxHp; ally.position={x:9533,y:9404};
  const probe="return o.laneAction() || {move:{mode:'stop'}};";
  const spacing=player(o,template,probe);
  expect(spacing.intentTag).toBe('保持补刀距离');
  expect(spacing.move?.mode).toBe('path_to');
  ally.position={x:9300,y:9200};
  expect(player(o,template,probe).intentTag).toBe('等待补刀');
  ally.position={x:9533,y:9404}; o.sense.visibleEnemies=[];
  expect(player(o,template,probe).intentTag).toBe('等待补刀');
});

it('checks both enemies entering the local count on the same step toward a distant guarded wave',()=>{
  const o=frame('R3',52540);
  Object.assign(o.self,{championId:'darius',position:{x:8162,y:8241},hp:4256,maxHp:4256,attackWindupTicks:0,attackCooldownTicks:0});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:182});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'blue',{x:7440,y:7290},660);
  Object.assign(o.sense.minions[0]!,{lane:'mid',maxHp:660});
  for (const a of o.allies) a.position={x:13000,y:13000};
  for(const [id,x,y,range] of [['B3',7442,7090,600],['B4',7362,7140,525]] as const) {
    foe(o,{x,y});
    Object.assign(o.sense.visibleEnemies.at(-1)!,{id,seatId:id,hp:2500,maxHp:2500,attackRange:range});
  }
  const probe="o.lanePhase=o.waveToCollect=true;o.wave=ctx.sense.minions;o.freeze=o.defense=o.epic=o.pitInvitation=o.request=undefined;return o.laneAction() || {};";
  const stayed=player(o,template,probe);
  expect(stayed.intentTag).toBe('等待补刀');
  expect(stayed.move?.mode).toBe('stop');
  o.sense.visibleEnemies.pop();
  expect(player(o,template,probe).move?.mode).toBe('path_to');
});

it('does not keep re-entering a guarded objective on the first step back or a brief loss of vision',async()=>{
  const o=frame('B3',31300);
  o.self.hp=o.self.maxHp;
  o.sense.visibleEnemies=[]; o.sense.structures=[]; o.sense.minions=[];
  foe(o,{x:9052,y:8000});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:990,attackRange:450});
  const vm=new SeatRuntime(template.withFile('index.js',`const macro=require('./macro'),base=require('./base');
    exports.createAgent=()=>({onTick(ctx){
      const order=macro(ctx,ctx.playbook);
      Object.assign(order,{defense:undefined,crossMapTrade:undefined,globalArrival:undefined,countergank:undefined,
        cutWave:undefined,conversion:{id:'camp',kind:'blue',position:{x:9020,y:8000}}});
      return base(ctx,order);
    }});`));
  const next=()=>{
    const result=vm.onTick({...o,...createSdkHelpers(o)});
    expect(result.error).toBeUndefined();
    o.tick++;
    return result.action.intentTag;
  };
  try {
    expect(next()).toBe('胜团转资源');
    o.self.position.x+=18;
    expect(next()).not.toBe('胜团转资源');
    o.self.position.x-=18;
    expect(next()).not.toBe('胜团转资源');
    const guard=o.sense.visibleEnemies.pop()!;
    o.sense.lastSeenEnemies.R1={position:guard.position,lastSeenTick:o.tick-1,elapsedTicks:1};
    expect(next()).not.toBe('胜团转资源');
    o.tick+=60;
    o.sense.lastSeenEnemies.R1.elapsedTicks=62;
    expect(next()).toBe('胜团转资源');
  } finally {await vm.close();}
});

it('checks the next leg ahead of a separated wave before returning a low-health laner to the push',()=>{
  const o=frame('R1',5202);
  Object.assign(o.self,{position:{x:4057,y:14364},hp:331,maxHp:1006});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:170});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'blue',{x:2006,y:13015},400);
  foe(o,{x:3941,y:14167});
  const rival=o.sense.visibleEnemies[0]!;
  Object.assign(rival,{id:'B2',seatId:'B2',attackRange:125,hp:810,maxHp:1087});
  const plan="o.role='top';o.lanePhase=true;o.holdWave=false;o.wave=ctx.sense.minions;o.enemies=ctx.sense.visibleEnemies;o.focus=o.enemies[0];o.alliesNear=o.enemiesNear=1;o.nearFountain=false;o.freeze=o.defense=o.epic=o.pitInvitation=o.tower=undefined;o.safeFarm=o.safeLanding=()=>true;return o.laneAction() || {intentTag:'macro'};";
  expect(player(o,template,plan).intentTag).toBe('保持补刀距离');
  // A seat may consult the shared support-block flag inside keepSpacing.
  const lane = template.files['lane-safety.js']!;
  const reading = lane.replace("function keepSpacing(move=stop(),intentTag='保持补刀距离') {",
    "$& if (blocked) return {intentTag:'blocked'};");
  expect(reading).not.toBe(lane);
  expect(player(o,template.withFile('lane-safety.js',reading),plan).intentTag).toBe('保持补刀距离');
  rival.position={x:3970,y:13600};
  expect(player(o,template,plan).intentTag).toBe('macro');
});

it('retains melee carry spacing at the edge of a distant wave without taking over safe distant approaches',()=>{
  const o=frame('R4',6492);
  Object.assign(o.self,{championId:'locke',position:{x:14316,y:3480},hp:782,maxHp:947});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:170});
  o.sense.minions=[]; o.sense.visibleEnemies=[];
  minion(o,'blue',{x:13759,y:2075},400);
  foe(o,{x:14038,y:2912});
  Object.assign(o.sense.visibleEnemies[0]!,{id:'B5',seatId:'B5',attackRange:575,hp:965,maxHp:1000});
  const plan="o.role='bot';o.lanePhase=true;o.holdWave=false;o.wave=ctx.sense.minions;o.enemies=ctx.sense.visibleEnemies;o.focus=o.enemies[0];o.alliesNear=o.enemiesNear=1;o.nearFountain=false;o.defense=o.epic=o.pitInvitation=o.tower=undefined;o.safeFarm=o.safeLanding=()=>true;return o.laneAction() || {intentTag:'macro'};";
  expect(player(o,template,plan).intentTag).toBe('保持补刀距离');
  o.sense.visibleEnemies[0]!.attackRange=125;
  expect(player(o,template,plan).intentTag).toBe('macro');
  o.sense.visibleEnemies=[];
  expect(player(o,template,plan).intentTag).toBe('macro');
});

it('keeps a defender engaged by the base wave assigned while allowing an unengaged or critical defender to recover', () => {
  const o=frame('B5',34484);
  Object.assign(o.self,{championId:'amumu',hp:1104,maxHp:2410,attackCooldownTicks:0,recallTicksRemaining:0});
  o.self.stats.attackRange=125; o.sense.minions=[]; o.sense.visibleEnemies=[];
  for (const [i,a] of o.allies.entries()) a.position=[{x:1550,y:3700},{x:1620,y:3566},{x:1620,y:3376},{x:1620,y:3317}][i]!;
  for(const [i,pos] of [{x:1343,y:3712},{x:1349,y:3727},{x:1640,y:3177}].entries()) {
    minion(o,'red',pos); o.sense.minions[i]!.targetId=i===1 ? o.self.id : 'B1';
  }
  const defense="return {intentTag:o.defense?.id || 'unassigned'};";
  for(const pos of [{x:1431,y:3566},{x:1432,y:3548}]) {
    o.self.position=pos;
    expect(player(o,template,defense).intentTag).toBe(o.sense.minions[1]!.id);
  }
  o.self.position={x:1431,y:3566};
  o.sense.minions[1]!.targetId='B1';
  expect(player(o,template,defense).intentTag).toBe('unassigned');
  o.sense.minions[1]!.targetId='blue-nexus';
  expect(player(o,template,defense).intentTag).toBe(o.sense.minions[1]!.id);
  o.sense.minions[1]!.targetId=o.self.id;
  o.self.hp=100;
  expect(player(o,template,"return require('./base')(ctx,o);").intentTag).toBe('脱战补给');
});

it('releases a crashed lane for the next wave interval and closes on a returning wave', async () => {
  const o=frame('B4',4800),site=RIFT_MAP_SPEC.structures.find(s=>s.id==='red-bot-outer')!.position;
  o.sense.minions=[];o.sense.structures=[];o.self.gold=2000;o.self.hp=o.self.maxHp;
  turret(o,'red-bot-outer',site,null,'bot');
  minion(o,'blue',site);
  const files=template.withFile('index.js',"const macro=require('./macro');exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);return {intentTag:String(o.waveCrashed)+'/'+(require('./base')(ctx,o).move?.mode==='recall')}}});");
  const vm=new SeatRuntime(files);
  const step=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();return r.action.intentTag!;};
  try {
    expect(step().split('/')[0]).toBe('true');
    o.sense.minions=[];o.tick+=500;
    expect(step()).toBe('true/true');
    o.tick+=101;
    expect(step()).toBe('false/false');
    o.tick++;minion(o,'blue',site);
    expect(step().split('/')[0]).toBe('true');
    o.sense.minions=[];minion(o,'red',{x:6200,y:1350});o.tick+=20;
    expect(step()).toBe('false/false');
    o.sense.minions=[];o.tick+=10;
    expect(step()).toBe('false/false');
    o.tick++;minion(o,'blue',site);minion(o,'blue',{x:site.x,y:site.y-1400});
    expect(step().split('/')[0]).toBe('true');
    const eta=Number(player(o,template,"return {intentTag:String(o.reinforcementEta)};").intentTag);
    expect(eta).toBeGreaterThan(0);expect(eta).toBeLessThan(500);
    o.sense.minions=[];o.tick+=eta;
    expect(step()).toBe('false/false');
  } finally {await vm.close();}
});
it.each(['blue','red'] as const)('assigns a shared wave to one carrier on %s side', side => {
  const blue=side==='blue', prefix=blue?'B':'R', enemy=blue?'red':'blue';
  const at=(x:number,y:number)=>blue?{x,y}:{x:16000-x,y:16000-y};
  const claim=(seat:SeatId,other:SeatId,lane:'bot'|'mid',gap:number)=>{
    const o=frame(seat,13000);
    for (const a of o.allies) a.position=at(1000,1000);
    const p=at(6100,1500);
    o.self.position=at(6100,1500+gap);
    o.allies.find(a=>a.seatId===other)!.position=at(6100,1500+gap);
    o.sense.minions=[];
    minion(o,enemy,p); o.sense.minions[0]!.lane=lane;
    return player(o,template,"return {intentTag:o.collectLane ? o.lane : 'free'};").intentTag;
  };
  const bot=(prefix+'4') as SeatId, mid=(prefix+'3') as SeatId, top=(prefix+'1') as SeatId;
  expect(claim(bot,mid,'bot',250)).toBe('bot');
  expect(claim(mid,bot,'bot',250)).toBe('free');
  expect(claim(top,mid,'bot',250)).toBe('bot');
  expect(claim(mid,top,'bot',250)).toBe('free');
});

it('keeps the collector on a forward wave when crossing the third minion’s detection radius', () => {
  const o=frame('R4',19300);
  for (const a of o.allies) a.position={x:13500,y:13500};
  o.sense.minions=[];
  for (const x of [1350,1300,1200]) {
    minion(o,'blue',{x,y:12000});
    o.sense.minions.at(-1)!.lane='top';
  }
  minion(o,'red',{x:12100,y:1300});
  const owner=()=>player(o,template,"return {intentTag:o.collectLane ? o.lane : 'free'};").intentTag;
  for (const x of [3610,3590,3610,3590]) {
    o.self.position={x,y:12000};
    o.tick++;
    expect(owner()).toBe('top');
  }
  o.allies.find(a=>a.seatId==='R1')!.position={x:1650,y:12000};
  expect(owner()).toBe('free');
});

it('releases a support wave approach when the opponent actually clears the route', () => {
  const o=frame('B5',3200);
  o.self.stats.attackRange=550;
  o.self.hp=o.self.maxHp;
  o.self.attackWindupTicks=0;
  o.sense.visibleEnemies=[]; o.sense.minions=[];
  minion(o,'red',{x:8500,y:8000},480);
  for (const [i,x] of [8230,8400].entries()) {
    foe(o,{x,y:8000});
    Object.assign(o.sense.visibleEnemies.at(-1)!,{id:i?'R5':'R4',seatId:i?'R5':'R4',attackRange:175,hp:1000,maxHp:1000});
  }
  const adc=o.allies.find(a=>a.seatId==='B4')!;
  adc.position={x:8000,y:8020};
  const files=template.withFile('index.js',`const macro=require('./macro');
exports.createAgent=()=>({onTick(ctx){
  const o=macro(ctx,ctx.playbook);
  Object.assign(o,{role:'support',holdWave:true,yieldLastHit:true,lanePhase:true,waveToCollect:true,spikeLead:false,
    wave:ctx.sense.minions,enemies:ctx.sense.visibleEnemies,focus:undefined,nearFountain:false,defense:undefined,
    epic:undefined,pitInvitation:undefined,tower:undefined,safeLanding:()=>true});
  return o.laneAction() || {};
}});`);
  const vm=new SeatRuntime(files);
  const step=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();o.tick++;return r.action;};
  try {
    expect(step().intentTag).toBe('控线安全距离');
    o.sense.visibleEnemies.pop();
    const held=step();
    expect(held.intentTag).toBe('控线安全距离');
    expect(held.move?.mode==='stop' || held.move?.mode==='path_to' &&
      gap(held.move.target,o.sense.visibleEnemies[0]!.position)>gap(o.self.position,o.sense.visibleEnemies[0]!.position)).toBe(true);
    o.sense.visibleEnemies[0]!.position={x:9700,y:8000};
    expect(step().intentTag).toBe('为射手控线');
  } finally { void vm.close(); }
});

it('keeps an in-range nexus auto during a covered finish while the enemy champion remains a legal spell target', () => {
  const o=frame('B3',60200), home=RIFT_MAP_SPEC.bases.red.fountain.center;
  o.myHeroSpec=HeroKitMetadataSchema.parse(requireLolChampion('viktor').kit);
  Object.assign(o.self,{championId:'viktor',position:{x:home.x-540,y:home.y},hp:1900,maxHp:2300,mana:1500,maxMana:1500,attackCooldownTicks:0,attackWindupTicks:0});
  o.self.stats.attackRange=550;
  for(const k of ['Q','W','E','R'] as const) Object.assign(o.self.skills[k],{rank:1,cooldownTicks:0});
  for(const a of o.allies) a.position={x:home.x-700,y:home.y-250};
  o.sense.structures=[{id:'red-mid-crystal',position:{x:12580,y:12580},hp:0,maxHp:4000,kind:'inhibitor',side:'red',lane:'mid',respawnTicksRemaining:5800},
    {id:'red-nexus',position:home,hp:2800,maxHp:5500,kind:'nexus',side:'red'}];
  for(const id of ['red-gate-1','red-gate-2']){
    turret(o,id,{x:home.x-380,y:home.y-380});o.sense.structures.at(-1)!.hp=0;
  }
  minion(o,'blue',{x:home.x-170,y:home.y}); o.sense.minions[0]!.targetId='red-nexus';
  foe(o,{x:home.x-680,y:home.y-80});
  Object.assign(o.sense.visibleEnemies[0]!,{hp:800,maxHp:1200,attackRange:550});
  const command=player(o);
  expect(command.intentTag).toBe('终结对局');
  expect(command.cast).toEqual({slot:'AA',targetUnitId:'red-nexus'});
  const caster=o.sense.visibleEnemies[0]!;
  const origin={...caster.position};
  o.sense.activeSkillshots=[{id:'incoming',side:'red',sourceId:caster.id,primitiveId:'P01',position:origin,
    geometry:{shape:'line',origin,direction:{x:140,y:80},width:100,range:600},velocity:{x:35,y:20},ticksToImpact:4,ticksToExpire:16}];
  expect(player(o).cast?.targetUnitId).toBe(caster.id);
  o.sense.activeSkillshots=[];
  o.sense.minions=[];
  expect(player(o).cast?.targetUnitId).toBe(caster.id);
});

it('clears crashing enemy minions in attack range instead of freezing for 30s in 等待队友 under an allied turret', () => {
  const o = frame('B1', 32050);
  o.self.stats.attackRange = 125;
  o.self.hp = o.self.maxHp;
  o.self.position = { x: 5344, y: 5301 };
  o.self.attackCooldownTicks = 0;
  o.self.attackWindupTicks = 0;
  for (const a of o.allies) a.position = RIFT_MAP_SPEC.bases.blue.fountain.center;
  o.sense.structures = [{
    id: 'blue-mid-inner', position: { x: 5260, y: 5260 }, hp: 2171, maxHp: 4000,
    kind: 'turret', tier: 'inner', side: 'blue', lane: 'mid', aggroTargetId: null, platesRemaining: 0,
  }];
  o.sense.minions = [];
  minion(o, 'red', { x: 5412, y: 5385 }, 930);
  const crashingMinion = o.sense.minions[0]!;
  crashingMinion.lane = 'mid';
  o.sense.visibleEnemies = [];
  for (const [i, pos] of [[0, { x: 5689, y: 5738 }], [1, { x: 5750, y: 5780 }], [2, { x: 5820, y: 5840 }]] as const) {
    foe(o, pos);
    Object.assign(o.sense.visibleEnemies[i]!, { id: `R${i + 1}`, seatId: `R${i + 1}` as 'R1' | 'R2' | 'R3', hp: 1800, maxHp: 1800, attackRange: 550 });
  }
  const act = player(o);
  expect(act.intentTag).toBe('等待队友');
  expect(act.move).toEqual({ mode: 'stop' });
  expect(act.cast).toEqual({ slot: 'AA', targetUnitId: crashingMinion.id });
});

it('advances toward the enemy base anchor instead of parking indefinitely on a reached mid-map PUSH_TOWER rallyPos', () => {
  const o = frame('R5', 45300);
  o.self.position = { x: 8000, y: 8000 };
  o.self.hp = o.self.maxHp;
  o.self.attackWindupTicks = 0;
  o.sense.minions = [];
  o.sense.visibleEnemies = [];
  o.sense.structures = [
    { id: 'blue-mid-outer', position: { x: 6550, y: 6680 }, hp: 0, maxHp: 5000, kind: 'turret', tier: 'outer', side: 'blue', lane: 'mid', aggroTargetId: null, platesRemaining: 0 },
    { id: 'blue-mid-inner', position: { x: 5260, y: 5260 }, hp: 0, maxHp: 4000, kind: 'turret', tier: 'inner', side: 'blue', lane: 'mid', aggroTargetId: null, platesRemaining: 0 },
    { id: 'blue-mid-inhibitor', position: { x: 3940, y: 3940 }, hp: 0, maxHp: 4000, kind: 'turret', tier: 'inhibitor', side: 'blue', lane: 'mid', aggroTargetId: null, platesRemaining: 0 },
    { id: 'blue-mid-crystal', position: { x: 3420, y: 3420 }, hp: 0, maxHp: 4000, kind: 'inhibitor', side: 'blue', lane: 'mid', respawnTicksRemaining: 4200 },
  ];
  o.comms.activeContract = {
    proposalId: 'p-stale-mid',
    initiator: 'R3',
    openedTick: 44800,
    lockedTick: 44810,
    executeTick: 44820,
    status: 'LOCKED_CONTRACT',
    request: {
      kind: 'PROPOSE',
      intent: 'PUSH_TOWER',
      rallyPos: { x: 8000, y: 8000 },
      invitedSeats: ['R1', 'R2', 'R4', 'R5'],
      etaTicks: 10,
    },
    responses: [{ kind: 'ACK', seatId: 'R5', tick: 44805, readyInTicks: 5 }],
  };
  const rotateAct = player(o);
  expect(rotateAct.move?.mode).toBe('path_to');
  if (rotateAct.move?.mode === 'path_to') {
    expect(Math.hypot(rotateAct.move.target.x - 8000, rotateAct.move.target.y - 8000)).toBeGreaterThan(1500);
  }
  o.sense.structures.push(
    { id: 'blue-top-inhibitor', position: { x: 1620, y: 4520 }, hp: 0, maxHp: 4000, kind: 'turret', tier: 'inhibitor', side: 'blue', lane: 'top', aggroTargetId: null, platesRemaining: 0 },
    { id: 'blue-top-crystal', position: { x: 1460, y: 3760 }, hp: 0, maxHp: 4000, kind: 'inhibitor', side: 'blue', lane: 'top', respawnTicksRemaining: 4200 },
  );
  const act = player(o);
  expect(act.move?.mode).toBe('path_to');
  if (act.move?.mode === 'path_to') {
    expect(act.move.target.x).toBeLessThan(6500);
    expect(act.move.target.y).toBeLessThan(6500);
  }
});

it('responds to a point-blank enemy gank or melee body-block instead of auto-attacking a farther minion behind them, while preserving safe ranged last hits', () => {
  // 1. Ranged mid laner ganked at 240 units must not shove a healthy minion at 505 units behind the ganker:
  const ganked = frame('R3', 1820);
  ganked.self.championId = 'ahri';
  ganked.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('ahri').kit);
  Object.assign(ganked.self, { position: { x: 8300, y: 8300 }, hp: 620, maxHp: 650, attackCooldownTicks: 0, attackWindupTicks: 0 });
  ganked.self.stats.attackRange = 550;
  minion(ganked, 'blue', { x: 7943, y: 7943 }); // d ~ 505
  Object.assign(ganked.sense.minions[0]!, { lane: 'mid', hp: 380, maxHp: 464 });
  minion(ganked, 'red', { x: 8020, y: 8020 });
  Object.assign(ganked.sense.minions[1]!, { lane: 'mid', hp: 420, maxHp: 464 });
  foe(ganked, { x: 8130, y: 8130 }); // d ~ 240 directly in front
  Object.assign(ganked.sense.visibleEnemies[0]!, {
    id: 'B2', seatId: 'B2', championId: 'jarvan_iv', hp: 750, maxHp: 780, attackRange: 175,
    observedCasts: [{ tick: 1805, slot: 'Q' }],
  });
  const gankAct = player(ganked);
  expect(gankAct.cast?.targetUnitId).not.toBe(ganked.sense.minions[0]!.id);

  // 2. Melee top laner body-blocked at 62 units by an enemy melee actively trading must not reach through them to AA a 145-unit minion:
  const melee = frame('B1', 2820);
  melee.self.championId = 'renekton';
  melee.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('renekton').kit);
  Object.assign(melee.self, { position: { x: 2200, y: 13700 }, hp: 740, maxHp: 850, attackCooldownTicks: 0, attackWindupTicks: 0 });
  melee.self.stats.attackRange = 125;
  for (const k of ['Q', 'W', 'E'] as const) Object.assign(melee.self.skills[k], { rank: 1, cooldownTicks: 60 });
  minion(melee, 'red', { x: 2303, y: 13803 }); // d ~ 146 (within 125 + 27 = 152)
  Object.assign(melee.sense.minions[0]!, { lane: 'top', hp: 35, maxHp: 464 });
  minion(melee, 'blue', { x: 2250, y: 13750 });
  Object.assign(melee.sense.minions[1]!, { lane: 'top', hp: 400, maxHp: 464 });
  foe(melee, { x: 2244, y: 13744 }); // d ~ 62 directly on corridor
  Object.assign(melee.sense.visibleEnemies[0]!, {
    id: 'R1', seatId: 'R1', championId: 'malphite', hp: 540, maxHp: 800, attackRange: 125,
    observedCasts: [{ tick: 2810, slot: 'AA' }],
  });
  const meleeAct = player(melee);
  expect(meleeAct.cast?.targetUnitId).not.toBe(melee.sense.minions[0]!.id);

  // 3. Preserved pro CS: Ranged ADC still takes a safe last-hit when passive enemy stands off to the side at 470 units:
  const safeCs = frame('B4', 2600);
  safeCs.self.championId = 'jinx';
  safeCs.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('jinx').kit);
  Object.assign(safeCs.self, { position: { x: 13500, y: 2200 }, hp: 700, maxHp: 750, attackCooldownTicks: 0, attackWindupTicks: 0 });
  safeCs.self.stats.attackRange = 525;
  minion(safeCs, 'red', { x: 14010, y: 2200 }); // d = 510
  Object.assign(safeCs.sense.minions[0]!, { lane: 'bot', hp: 35, maxHp: 290 });
  minion(safeCs, 'blue', { x: 13850, y: 2220 });
  Object.assign(safeCs.sense.minions[1]!, { lane: 'bot', hp: 380, maxHp: 464 });
  foe(safeCs, { x: 13840, y: 2530 }); // d ~ 475 off to the side, passive
  Object.assign(safeCs.sense.visibleEnemies[0]!, {
    id: 'R4', seatId: 'R4', championId: 'ezreal', hp: 680, maxHp: 750, attackRange: 550, observedCasts: [],
  });
  const csAct = player(safeCs);
  expect(csAct.cast).toMatchObject({ slot: 'AA', targetUnitId: safeCs.sense.minions[0]!.id });
});

it('does not waste champion-blocked P01 bolts or point-blank unit spells past an enemy onto a minion, while preserving piercing AOE snipes', () => {
  // 1. Jinx W (P01 hero-blocked line) must not aim at a dying minion when Ezreal blocks the corridor in front of it:
  const blockedBolt = frame('B4', 3600);
  blockedBolt.self.championId = 'jinx';
  blockedBolt.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('jinx').kit);
  Object.assign(blockedBolt.self, { position: { x: 13400, y: 2200 }, hp: 720, maxHp: 780, mana: 300, maxMana: 340, attackCooldownTicks: 14, attackWindupTicks: 0 });
  blockedBolt.self.stats.attackRange = 525;
  Object.assign(blockedBolt.self.skills.W, { rank: 1, cooldownTicks: 0 });
  Object.assign(blockedBolt.self.skills.Q, { rank: 1, cooldownTicks: 40 });
  Object.assign(blockedBolt.self.skills.E, { rank: 0, cooldownTicks: 0 });
  minion(blockedBolt, 'red', { x: 13990, y: 2200 }); // d = 590
  Object.assign(blockedBolt.sense.minions[0]!, { lane: 'bot', hp: 40, maxHp: 290 });
  minion(blockedBolt, 'blue', { x: 13750, y: 2350 });
  Object.assign(blockedBolt.sense.minions[1]!, { lane: 'bot', hp: 400, maxHp: 464 });
  foe(blockedBolt, { x: 13780, y: 2215 }); // d = 380, corridor offset = 15 (blocks P01!)
  Object.assign(blockedBolt.sense.visibleEnemies[0]!, {
    id: 'R4', seatId: 'R4', championId: 'ezreal', hp: 700, maxHp: 750, attackRange: 550,
    observedCasts: [{ tick: 3585, slot: 'Q' }],
  });
  const boltAct = player(blockedBolt);
  expect(boltAct.cast?.targetUnitId).not.toBe(blockedBolt.sense.minions[0]!.id);

  // 2. Malphite Q (unit-targeted) must not snipe a 480-unit minion while Renekton is actively mauling him at 206 units:
  const unitSnipe = frame('R1', 6000);
  unitSnipe.self.championId = 'malphite';
  unitSnipe.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('malphite').kit);
  Object.assign(unitSnipe.self, { position: { x: 2500, y: 13900 }, hp: 760, maxHp: 900, mana: 320, maxMana: 380, attackCooldownTicks: 14, attackWindupTicks: 0 });
  unitSnipe.self.stats.attackRange = 125;
  Object.assign(unitSnipe.self.skills.Q, { rank: 1, cooldownTicks: 0 });
  Object.assign(unitSnipe.self.skills.W, { rank: 1, cooldownTicks: 80 });
  Object.assign(unitSnipe.self.skills.E, { rank: 1, cooldownTicks: 80 });
  minion(unitSnipe, 'blue', { x: 2160, y: 13560 }); // d ~ 481
  Object.assign(unitSnipe.sense.minions[0]!, { lane: 'top', hp: 40, maxHp: 290 });
  foe(unitSnipe, { x: 2355, y: 13755 }); // d ~ 205, hit us 6 ticks ago
  Object.assign(unitSnipe.sense.visibleEnemies[0]!, {
    id: 'B1', seatId: 'B1', championId: 'renekton', hp: 820, maxHp: 950, attackRange: 125,
    observedCasts: [{ tick: 5994, slot: 'AA' }],
  });
  const malphAct = player(unitSnipe);
  expect(malphAct.cast?.targetUnitId).not.toBe(unitSnipe.sense.minions[0]!.id);

  // 3. Preserved pro play: Piercing AOE (Orianna Q) still snipes a dying backline minion over a passive mid opponent:
  const pierce = frame('B3', 3600);
  pierce.self.championId = 'orianna';
  pierce.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('orianna').kit);
  Object.assign(pierce.self, { position: { x: 7500, y: 7500 }, hp: 660, maxHp: 700, mana: 360, maxMana: 420, attackCooldownTicks: 14, attackWindupTicks: 0 });
  pierce.self.stats.attackRange = 525;
  Object.assign(pierce.self.skills.Q, { rank: 1, cooldownTicks: 0 });
  Object.assign(pierce.self.skills.W, { rank: 1, cooldownTicks: 80 });
  Object.assign(pierce.self.skills.E, { rank: 1, cooldownTicks: 80 });
  minion(pierce, 'red', { x: 7930, y: 7930 }); // d ~ 608
  Object.assign(pierce.sense.minions[0]!, { lane: 'mid', hp: 38, maxHp: 290 });
  minion(pierce, 'blue', { x: 7750, y: 7750 });
  Object.assign(pierce.sense.minions[1]!, { lane: 'mid', hp: 400, maxHp: 464 });
  foe(pierce, { x: 7830, y: 7830 }); // d ~ 467 on line, passive
  Object.assign(pierce.sense.visibleEnemies[0]!, {
    id: 'R3', seatId: 'R3', championId: 'ahri', hp: 660, maxHp: 700, attackRange: 550, observedCasts: [],
  });
  const oriAct = player(pierce);
  expect(oriAct.cast?.slot).toBe('Q');
});

it('does not broadcast a fake GANK to the lane support while the carry is holding or freezing the wave', () => {
  const o = frame('R4', 3260);
  o.self.championId = 'ezreal';
  o.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('ezreal').kit);
  Object.assign(o.self, { position: { x: 13793, y: 3059 }, hp: 753, maxHp: 753, mana: 380, maxMana: 450, attackCooldownTicks: 8, attackWindupTicks: 0 });
  o.self.stats.attackRange = 550;
  o.comms.nextInitiationTick = 0;
  o.comms.activeContract = null;
  for (const a of o.allies) a.position = { x: 3500, y: 12500 }; // jungler & solos topside
  const sup = o.allies.find(a => a.seatId === 'R5')!;
  Object.assign(sup, { hp: 310, maxHp: 630, position: { x: 13920, y: 2980 } });
  // 5 Blue minions vs 2 Red minions on Red's bot side -> BOUNCE_IN freeze:
  o.sense.minions = [];
  for (let i = 0; i < 5; i++) {
    minion(o, 'blue', { x: 13840 + i * 15, y: 2420 + i * 18 });
    Object.assign(o.sense.minions.at(-1)!, { lane: 'bot', hp: 320, maxHp: 464 });
  }
  for (let i = 0; i < 2; i++) {
    minion(o, 'red', { x: 14180 + i * 15, y: 2740 + i * 18 });
    Object.assign(o.sense.minions.at(-1)!, { lane: 'bot', hp: 220, maxHp: 290 });
  }
  o.sense.visibleEnemies = [];
  foe(o, { x: 13412, y: 2426 }); // d ~ 738, < 55% HP
  Object.assign(o.sense.visibleEnemies[0]!, { id: 'B4', seatId: 'B4', championId: 'jinx', hp: 320, maxHp: 760, attackRange: 525 });
  foe(o, { x: 13450, y: 2380 });
  Object.assign(o.sense.visibleEnemies[1]!, { id: 'B5', seatId: 'B5', championId: 'morgana', hp: 580, maxHp: 700, attackRange: 450 });
  const act = player(o);
  expect(act.commsOp?.kind === 'PROPOSE' && act.commsOp.intent === 'GANK').toBe(false);
});

it('pulls an over-extended lane support back to its farming carry instead of solo-charging past the enemy wave on a GANK contract', () => {
  const o = frame('R5', 3340);
  o.self.championId = 'lulu';
  o.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('lulu').kit);
  Object.assign(o.self, { position: { x: 13266, y: 2400 }, hp: 590, maxHp: 631, mana: 320, maxMana: 430, attackCooldownTicks: 10, attackWindupTicks: 0 });
  o.self.stats.attackRange = 550;
  for (const a of o.allies) a.position = { x: 3500, y: 12500 };
  const adc = o.allies.find(a => a.seatId === 'R4')!;
  Object.assign(adc, { hp: 753, maxHp: 753, position: { x: 13793, y: 3059 } });
  adc.stats.attackRange = 550;
  o.sense.minions = [];
  for (let i = 0; i < 4; i++) {
    minion(o, 'blue', { x: 13840 + i * 10, y: 2350 + i * 25 });
    Object.assign(o.sense.minions.at(-1)!, { lane: 'bot', hp: 290, maxHp: 464 });
  }
  for (let i = 0; i < 3; i++) {
    minion(o, 'red', { x: 14180 + i * 12, y: 2720 + i * 25 });
    Object.assign(o.sense.minions.at(-1)!, { lane: 'bot', hp: 240, maxHp: 290 });
  }
  o.sense.visibleEnemies = [];
  foe(o, { x: 12764, y: 2088 });
  Object.assign(o.sense.visibleEnemies[0]!, { id: 'B4', seatId: 'B4', championId: 'jinx', hp: 260, maxHp: 760, attackRange: 525 });
  foe(o, { x: 13126, y: 2196 });
  Object.assign(o.sense.visibleEnemies[1]!, { id: 'B5', seatId: 'B5', championId: 'morgana', hp: 554, maxHp: 700, attackRange: 450 });
  o.comms.activeContract = {
    proposalId: 'red-3263-R4',
    initiator: 'R4',
    openedTick: 3263,
    lockedTick: 3264,
    executeTick: 3284,
    status: 'LOCKED_CONTRACT',
    request: { kind: 'PROPOSE', intent: 'GANK', rallyPos: { x: 13412, y: 2426 }, targetId: 'B4', etaTicks: 12, invitedSeats: ['R5'] },
    responses: [{ kind: 'ACK', seatId: 'R5', tick: 3264, readyInTicks: 10 }],
  };
  const act = player(o);
  expect(act.move?.mode).toBe('path_to');
  if (act.move?.mode === 'path_to') {
    expect(gap(act.move.target, adc.position)).toBeLessThan(gap(o.self.position, adc.position));
  }
});

it('steps a holding support forward beside an advancing healthy carry and detours a stranded partner around an enemy cutoff', () => {
  // 1. Support must not freeze 900+ units behind a healthy advancing ADC in a 2v1 push:
  const push = frame('B5', 2180);
  push.self.championId = 'morgana';
  push.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('morgana').kit);
  Object.assign(push.self, { position: { x: 13569, y: 2341 }, hp: 560, maxHp: 700, attackCooldownTicks: 8, attackWindupTicks: 0 });
  push.self.stats.attackRange = 450;
  for (const a of push.allies) a.position = { x: 3500, y: 12500 };
  const b4 = push.allies.find(a => a.seatId === 'B4')!;
  Object.assign(b4, { hp: 640, maxHp: 760, position: { x: 14180, y: 3120 } }); // ~985 ahead toward Red tower!
  b4.stats.attackRange = 525;
  push.sense.minions = [];
  for (let i = 0; i < 4; i++) {
    minion(push, 'blue', { x: 14120 + i * 20, y: 2540 + i * 15 });
    Object.assign(push.sense.minions.at(-1)!, { lane: 'bot', hp: 280, maxHp: 464 });
  }
  minion(push, 'red', { x: 14210, y: 2660 });
  Object.assign(push.sense.minions.at(-1)!, { lane: 'bot', hp: 180, maxHp: 290 });
  push.sense.visibleEnemies = [];
  foe(push, { x: 14068, y: 2853 });
  Object.assign(push.sense.visibleEnemies[0]!, { id: 'R4', seatId: 'R4', championId: 'ezreal', hp: 516, maxHp: 750, attackRange: 550 });
  const pushAct = player(push);
  expect(pushAct.move?.mode).toBe('path_to');
  if (pushAct.move?.mode === 'path_to') {
    expect(gap(pushAct.move.target, b4.position)).toBeLessThan(gap(push.self.position, b4.position));
  }

  // 2. Stranded support 1,690 units behind enemy Caitlyn while ADC collects wave at Red tower must detour home instead of freezing in stop:
  const stranded = frame('R5', 10400);
  stranded.self.championId = 'nami';
  stranded.myHeroSpec = HeroKitMetadataSchema.parse(requireLolChampion('nami').kit);
  Object.assign(stranded.self, { position: { x: 13132, y: 3597 }, hp: 754, maxHp: 900, attackCooldownTicks: 10, attackWindupTicks: 0 });
  stranded.self.stats.attackRange = 550;
  for (const a of stranded.allies) a.position = { x: 3500, y: 12500 };
  const r4 = stranded.allies.find(a => a.seatId === 'R4')!;
  Object.assign(r4, { hp: 940, maxHp: 1100, position: { x: 14729, y: 4163 } });
  r4.stats.attackRange = 550;
  stranded.sense.minions = [];
  for (let i = 0; i < 5; i++) {
    minion(stranded, 'blue', { x: 14620 + i * 15, y: 3580 + i * 15 });
    Object.assign(stranded.sense.minions.at(-1)!, { lane: 'bot', hp: 520, maxHp: 600 });
  }
  for (let i = 0; i < 2; i++) {
    minion(stranded, 'red', { x: 14700 + i * 15, y: 3980 + i * 15 });
    Object.assign(stranded.sense.minions.at(-1)!, { lane: 'bot', hp: 200, maxHp: 335 });
  }
  stranded.sense.visibleEnemies = [];
  foe(stranded, { x: 14265, y: 3545 });
  Object.assign(stranded.sense.visibleEnemies[0]!, { id: 'B4', seatId: 'B4', championId: 'caitlyn', hp: 1042, maxHp: 1150, attackRange: 650 });
  const strandAct = player(stranded);
  expect(strandAct.move?.mode).toBe('path_to');
});
