import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC } from '@arena/protocol';
import type { SeatId, TickAction } from '@arena/protocol';
import { advance, lolArena } from '../../rift-sim/test/fixtures.js';
import { baronEmpowered, spawnMinion } from '../../rift-sim/src/battlefield.js';
import { createLolBaselineWorkspace, SeatRuntime } from '../src/index.js';

const workspace = createLolBaselineWorkspace();
function fixture(champion='darius') {
  const {w} = lolArena(champion,'ahri','pyke');
  for (const h of w.heroList) w.place(h,RIFT_MAP_SPEC.bases[h.side].fountain.center);
  w.tick=15000;
  const runners = new Map<SeatId,SeatRuntime>();
  function act(id:SeatId):TickAction {
    w.fog.refresh();
    const ctx=w.tickContext(id);
    let vm=runners.get(id);
    if (!vm) {
      vm=new SeatRuntime(workspace);
      runners.set(id,vm);
      expect(vm.onMatchStart({matchId:'macro',seatId:id,championId:ctx.self.championId,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    }
    const result=vm.onTick(ctx);
    expect(result.error).toBeUndefined();
    return result.action;
  }
  const close=()=>Promise.all([...runners.values()].map(vm=>vm.close()));
  return {w,act,close};
}

it('proposes a covered tower dive and locks the frontline seat through the team bus',async()=>{
  const {w,act,close}=fixture();
  try {
    const t=w.structures.find(t=>t.id==='red-mid-outer')!, p=t.position;
    w.place(w.heroes.B1,{x:p.x-700,y:p.y-500});
    w.place(w.heroes.B2,{x:p.x-650,y:p.y-450});
    w.place(w.heroes.R1,{x:p.x-260,y:p.y-200});
    w.heroes.R1.hp=180;
    spawnMinion(w,'blue','mid','siege',{x:p.x-240,y:p.y-200});
    const proposal=act('B1').commsOp;
    expect(proposal).toMatchObject({kind:'PROPOSE',intent:'DIVE_TOWER',needTag:'TANK_TOWER',targetId:'R1'});
    w.bus.deliver(w.heroes.B1,proposal!);
    w.tick++;
    const ack=act('B2').commsOp;
    expect(ack?.kind).toBe('ACK');
    w.bus.deliver(w.heroes.B2,ack!);
    expect(w.bus.contracts.blue).toMatchObject({status:'LOCKED_CONTRACT',request:{anchorSeat:'B2'}});
  } finally {await close();}
});

it('keeps a real siege aura on both waves while the faster wave waits',async()=>{
  const {w,act,close}=fixture();
  try {
    w.tick=25000;
    const heroes=[w.heroes.B1,w.heroes.B2];
    for(const [i,lane] of (['mid','top'] as const).entries()){
      const hero=heroes[i]!, p=w.structures.find(t=>t.id==='red-'+lane+'-outer')!.position;
      const pos={x:p.x-(i?2300:1000),y:p.y-(i?0:650)};
      hero.baronBuff=w.tick+1800;w.place(hero,pos);
      const wave=spawnMinion(w,'blue',lane,'siege',pos);
      expect(baronEmpowered(w,wave)).toBe(true);
    }
    const waiting=act('B1');
    expect(waiting.intentTag).toBe('男爵双路同步');
    const h=heroes[0]!, front={...h.position};
    const stand=waiting.move?.mode==='path_to'?waiting.move.target:front;
    w.place(h,stand);
    const hostile=spawnMinion(w,'red','mid','melee',{x:stand.x+120,y:stand.y+80});
    hostile.target=h;
    w.tick++;
    const shift=act('B1');
    expect(shift.intentTag).toBe('男爵双路同步');
    if(shift.move?.mode!=='path_to')throw Error('Expected to reposition under minion aggro');
    const next=shift.move.target;
    expect(Math.hypot(next.x-front.x,next.y-front.y)).toBeLessThan(1350);
    expect(Math.hypot(next.x-hostile.position.x,next.y-hostile.position.y)).toBeGreaterThan(500);
  } finally {await close();}
});

it('teleports to a live flank ward for a locked gank after ten minutes',async()=>{
  const {w,act,close}=fixture();
  try {
    const rally={x:7300,y:7900}, wardPos={x:8090,y:8520};
    w.place(w.heroes.B1,{x:3500,y:4500});w.place(w.heroes.B2,wardPos);
    w.heroes.B1.summoners[1]!.spell='teleport';
    expect(w.skills.cast(w.heroes.B2,{slot:'WARD',targetPos:wardPos})).toBe(true);
    const ward=w.wards[0]!;
    w.bus.deliver(w.heroes.B2,{kind:'PROPOSE',intent:'GANK',rallyPos:rally,invitedSeats:['B1'],etaTicks:0});
    w.tick++;
    w.bus.deliver(w.heroes.B1,{kind:'ACK',proposalId:w.bus.contracts.blue!.proposalId,readyInTicks:0});
    const action=act('B1');
    expect(action.cast).toMatchObject({slot:'SUMMONER_2',targetUnitId:ward.id});
    expect(w.skills.cast(w.heroes.B1,action.cast!)).toBe(true);
    advance(w,61);
    expect(Math.hypot(w.heroes.B1.position.x-ward.position.x,w.heroes.B1.position.y-ward.position.y)).toBeLessThan(65);
  } finally {await close();}
});


it('trades a local outer tower when a global damage ultimate cannot move the seat to a gank',async()=>{
  const {w,act,close}=fixture('ezreal');
  try {
    const hero=w.heroes.B1, p=w.structures.find(t=>t.id==='red-top-outer')!.position;
    w.place(hero,{x:p.x-970,y:p.y});
    spawnMinion(w,'blue','top','siege',{x:p.x-520,y:p.y});
    const rally=RIFT_MAP_SPEC.pits.dragon.center;
    w.place(w.heroes.B2,rally);
    expect(w.tickContext('B1').myHeroSpec.R.primitives.some(r=>r.id==='P16' && r.effect.kind==='beam')).toBe(true);
    w.bus.deliver(w.heroes.B2,{kind:'PROPOSE',intent:'GANK',rallyPos:rally,invitedSeats:['B1'],etaTicks:10});
    w.tick++;
    w.bus.deliver(hero,{kind:'ACK',proposalId:w.bus.contracts.blue!.proposalId,readyInTicks:0});
    const action=act('B1');
    expect(action.intentTag).toBe('跨图交换');
    expect(action.move).toMatchObject({mode:'path_to',target:p});
    const gap=()=>Math.hypot(hero.position.x-p.x,hero.position.y-p.y);
    const before=gap();
    w.step({onTick:id=>({action:id==='B1'?action:{},elapsedMs:0})});
    expect(gap()).toBeLessThan(before);
  } finally {await close();}
});

it('retreats after damage interrupts an empowered recall and debounces the next request',async()=>{
  const {w,act,close}=fixture();
  try {
    const hero=w.heroes.B1,p=w.structures.find(t=>t.id==='blue-top-outer')!.position;
    w.place(hero,{x:p.x+600,y:p.y});hero.hp=Math.floor(hero.maxHp*.18);
    hero.baronBuff=w.tick+1000;
    w.step({onTick:id=>({action:id==='B1'?{move:{mode:'recall'}}:{},elapsedMs:0})});
    expect(hero.recallAt-w.tick).toBeGreaterThanOrEqual(79);
    expect(hero.recallAt-w.tick).toBeLessThanOrEqual(80);
    act('B1');
    w.tick++;
    w.damage(w.heroes.R1,hero,1,'true');
    expect(hero.recallAt).toBe(0);
    for(const offset of [0,50,99]){
      const action=act('B1');
      expect(action.move?.mode).not.toBe('recall');
      if(offset===0) expect(action.move?.mode).toBe('path_to');
      if(offset<99) w.tick+=offset===0?50:49;
    }
  } finally {await close();}
});


it('walks a wounded hero to the fountain instead of channeling a new emergency recall at its edge',async()=>{
  const {w}=fixture('ezreal');
  const home=RIFT_MAP_SPEC.bases.red.fountain.center, hero=w.heroes.R4;
  const vm=new SeatRuntime({...workspace.files,'index.js':`
    const recall=require('./recall'), macro=require('./macro');
    module.exports.createAgent=()=>({onTick(ctx){return recall.fallBack(ctx,macro(ctx,ctx.playbook),true);}});
  `});
  try {
    hero.hp=Math.ceil(hero.maxHp*0.26);
    w.place(hero,{x:home.x-329,y:home.y});
    w.fog.refresh();
    const result=vm.onTick(w.tickContext(hero.seatId));
    expect(result.error).toBeUndefined();
    expect(result.action.move).toEqual({mode:'path_to',target:home});
  } finally {await vm.close();}
});

it.each([185, 4500])('keeps a healthy winner moving %i units from home without an upgrade', async distance => {
  const {w,act,close}=fixture();
  try {
    const hero=w.heroes.B1, home=RIFT_MAP_SPEC.bases.blue.fountain.center;
    w.tick=72000;
    hero.gold=0;
    act('B1');
    w.tick++;
    w.place(hero,{x:home.x+distance,y:home.y});
    for (const e of [w.heroes.R1,w.heroes.R2]) {
      w.place(e,{x:8200,y:8000});
      w.damage(hero,e,10000,'true');
    }
    hero.gold=1300;
    hero.hp=hero.maxHp;
    const action=act('B1');
    expect(action.move?.mode).not.toBe('recall');
    expect(action.intentTag).not.toBe('重整补给');
  } finally {await close();}
});

it('uses the respawn window to attack a weakened outer after winning a fight',async()=>{
  const {w,act,close}=fixture('ezreal');
  try {
    const hero=w.heroes.B1, tower=w.structures.find(t=>t.id==='red-top-outer')!;
    const p=tower.position;
    w.place(hero,{x:p.x-520,y:p.y});
    for(let i=0;i<4;i++)spawnMinion(w,'blue','top','siege',{x:p.x-200,y:p.y+i*45});
    tower.hp=60;
    act('B1');
    w.tick++;
    for(const e of [w.heroes.R1,w.heroes.R2]){
      w.place(e,{x:8200,y:8000});w.damage(hero,e,10000,'true');
      expect(e.respawnAt).toBeGreaterThan(w.tick);
    }
    const action=act('B1');
    expect(action).toMatchObject({intentTag:'胜团转资源',cast:{slot:'AA',targetUnitId:tower.id}});
  } finally {await close();}
});

it('sends the mobile surviving defender to cut the following siege wave',async()=>{
  const {w,act,close}=fixture('ezreal');
  try {
    const h=w.heroes.B1, base=RIFT_MAP_SPEC.bases.blue.fountain.center;
    w.place(h,{x:base.x+2780,y:base.y+120});
    for(const a of w.teams.blue)if(a!==h){a.hp=0;a.respawnAt=w.tick+300;}
    for(const [i,e] of [w.heroes.R1,w.heroes.R2].entries())w.place(e,{x:base.x+1700,y:base.y+100*i});
    const m=spawnMinion(w,'red','bot','siege',{x:base.x+2840,y:base.y+150});
    const action=act('B1');
    expect(action).toMatchObject({intentTag:'截断攻城兵线',cast:{slot:'AA',targetUnitId:m.id}});
  } finally {await close();}
});

it('keeps the same receiving lane as the jungler steps outside dragon vision',async()=>{
  const {w,act,close}=fixture();
  try {
    w.tick=21102;
    w.structures.find(t=>t.id==='blue-top-outer')!.hp=0;
    const hero=w.heroes.B3, scout=w.heroes.B2, dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
    dragon.hp=dragon.maxHp;
    w.place(hero,{x:5584,y:4692});
    const bot={x:13000,y:3200}, mid={x:5100,y:5200};
    for (const [lane,p] of [['bot',bot],['mid',mid]] as const) {
      spawnMinion(w,'red',lane,'melee',p);
      spawnMinion(w,'blue',lane,'melee',{x:p.x-90,y:p.y-90});
    }
    w.place(scout,dragon.position);
    const first=act('B3');
    expect(first.move).toMatchObject({mode:'path_to',target:bot});
    w.tick++;
    w.place(scout,RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.place(hero,{x:5600,y:4692});
    w.fog.refresh();
    expect(w.tickContext('B3').sense.monsters.find(m=>m.id===dragon.id)?.hp).toBeNull();
    expect(act('B3').move).toMatchObject({mode:'path_to',target:bot});
  } finally {await close();}
});

it('continues toward a visible assigned wave through a competing march and releases on a last hit',async()=>{
  const {w,act,close}=fixture();
  try {
    w.tick=21102;
    w.structures.find(t=>t.id==='blue-top-outer')!.hp=0;
    const hero=w.heroes.B3, dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
    dragon.hp=dragon.maxHp; w.place(w.heroes.B2,dragon.position);
    const p={x:5584,y:4692}, goal={x:13000,y:3200};
    w.place(hero,p);
    spawnMinion(w,'blue','bot','melee',{x:goal.x-90,y:goal.y-90});
    const first=spawnMinion(w,'red','bot','melee',goal);
    const start=act('B3');
    expect(start.move).toMatchObject({mode:'path_to',target:goal});
    w.step({onTick:id=>({action:id==='B3'?start:{},elapsedMs:0})});
    const rival={x:2400,y:5100};
    const incoming=spawnMinion(w,'red','bot','melee',rival);
    spawnMinion(w,'blue','bot','melee',{x:rival.x+90,y:rival.y+90});
    const from={...hero.position};
    let distance=0;
    let reversals=0;
    for(let i=0;i<8;i++) {
      const before={...hero.position}, action=act('B3');
      w.step({onTick:id=>({action:id==='B3'?action:{},elapsedMs:0})});
      const move={x:hero.position.x-before.x,y:hero.position.y-before.y};
      distance+=Math.hypot(move.x,move.y);
      if (move.x*(goal.x-before.x)+move.y*(goal.y-before.y)<0) reversals++;
    }
    const progress=Math.hypot(from.x-goal.x,from.y-goal.y)-Math.hypot(hero.position.x-goal.x,hero.position.y-goal.y);
    console.info('Wave march', {distance,progress,reversals});
    expect(reversals).toBe(0);
    expect(progress).toBeGreaterThan(0);
    expect(first.hp).toBeGreaterThan(0);
    w.tick++; w.place(incoming,{x:hero.position.x+70,y:hero.position.y}); incoming.hp=1;
    expect(act('B3').cast).toMatchObject({targetUnitId:incoming.id});
  } finally {await close();}
});
