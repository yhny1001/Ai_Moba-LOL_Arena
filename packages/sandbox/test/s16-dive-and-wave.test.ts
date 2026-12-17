import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC, CoachPlaybookSchema, type SeatId, type TickAction } from '@arena/protocol';
import { advance, lolArena } from '../../rift-sim/test/fixtures.js';
import { refresh } from '../../rift-sim/src/entities.js';
import { spawnMinion } from '../../rift-sim/src/battlefield.js';
import { createLolBaselineWorkspace, SeatRuntime } from '../src/index.js';

function scenario(cover: boolean, trio=false) {
  const {w,h,e,ally}=lolArena('malphite','lux','ashe');
  const tower=w.turrets.find(t=>t.id==='red-mid-outer')!;
  const at=(x:number,y=0)=>({x:tower.position.x-x,y:tower.position.y+y});
  const players=trio ? [h,ally,w.heroes.B3] : [h,ally];
  w.tick=201;
  if(trio) w.place(w.heroes.B3,at(850,-65));
  w.place(h,at(825)); w.place(ally,at(890,50)); w.place(e,at(655));
  h.level=7; e.level=12; refresh(h,w.tick); refresh(e,w.tick); e.hp=390;
  for(const u of players) for(const skill of Object.values(u.skills)) skill.cooldownTicks=500;
  if (cover) for(let i=0;i<15;i++) spawnMinion(w,'blue','mid',i===0?'siege':'melee',at(455+i*6,200)).stunned=500;
  w.fog.refresh();
  const seats=new Map<SeatId,SeatRuntime>();
  const tags=new Set<string>();
  const base=createLolBaselineWorkspace();
  let exitHeat=0, heat=0, locked=false, exit=0, lost=0,entered=false;
  try {
    for(const u of players) {
      const vm=new SeatRuntime(base);
      seats.set(u.seatId,vm);
      const ctx=w.tickContext(u.seatId);
      expect(vm.onMatchStart({matchId:'dive',seatId:u.seatId,championId:u.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    }
    for(let i=0;i<240;i++) {
      const before=h.hp, held=tower.target===h, beforeHeat=tower.heroShots;
      const actions=new Map<SeatId,TickAction>();
      w.step({onTick(id,ctx){
        const result=seats.get(id)?.onTick(ctx) ?? {action:{},elapsedMs:0};
        actions.set(id,result.action); return result;
      }});
      const gap=Math.hypot(h.position.x-tower.position.x,h.position.y-tower.position.y);
      entered ||=gap<=800;
      locked ||=tower.target===h;
      heat=Math.max(heat,tower.heroShots);
      if(tower.target===h) lost+=Math.max(0,before-h.hp);
      const tag=actions.get(h.seatId)?.intentTag;
      if(tag) tags.add(tag);
      if(tag==='脱离防御塔' && !exitHeat && held) exitHeat=beforeHeat;
      if(locked && gap>905) exit=gap;
      if(exit && !e.hp) break;
    }
    for(const u of players) expect(u.bill.faults.slice(0,1)).toEqual([]);
    return {heat,exitHeat,locked,exit,lost,entered,damage:players.map(u=>u.damageDealt),tags:[...tags],hp:h.hp,enemyHp:e.hp};
  } finally {for(const vm of seats.values()) void vm.close();}
}

it('serializes an out-of-range dive approach as movement alone',()=>{
  const {w,h,e,ally}=lolArena('malphite','lux','ashe');
  const tower=w.turrets.find(t=>t.id==='red-mid-outer')!;
  const at=(offset:number)=>({x:tower.position.x-offset,y:tower.position.y});
  w.tick=201;
  w.place(h,at(770)); w.place(e,at(370)); w.place(ally,at(850));
  e.hp=180;
  const siege=spawnMinion(w,'blue','mid','siege',at(450));
  w.fog.refresh();
  const ctx=w.tickContext(h.seatId);
  expect(Math.hypot(h.position.x-e.position.x,h.position.y-e.position.y)).toBeGreaterThan(ctx.self.stats.attackRange+27);
  const vm=new SeatRuntime(createLolBaselineWorkspace().withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){return macro(ctx,ctx.playbook).escapeTower(false);}});`));
  try {
    expect(vm.onMatchStart({matchId:'approach',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const reply=vm.onTick(ctx);
    expect(reply.error).toBeUndefined();
    expect(reply.action).toEqual({move:{mode:'path_to',target:e.position},intentTag:'协同越塔'});
    expect(Object.hasOwn(reply.action,'cast')).toBe(false);
    const approach=(offset:number)=>{
      w.tick++;
      w.place(h,at(offset)); w.fog.refresh();
      const step=vm.onTick(w.tickContext(h.seatId));
      expect(step.error).toBeUndefined();
      return step.action.intentTag;
    };
    // A broken dive must release its old exit waypoint once coverage returns outside the perimeter.
    w.place(siege,at(1900));
    expect(approach(750)).toBe('脱离防御塔');
    w.place(siege,at(450));
    expect(approach(916)).toBe('协同越塔');
    expect(approach(901)).toBe('协同越塔');
  } finally {void vm.close();}
});

it('executes a covered dive through real turret calls and survives the release',()=>{
  const result=scenario(true);
  expect(result).toMatchObject({locked:true,entered:true,enemyHp:0});
  expect(Math.min(...result.damage),JSON.stringify(result)).toBeGreaterThan(0);
  expect(result.lost).toBeGreaterThan(0);
  expect(result.exitHeat).toBe(2);
  expect(result.exit).toBeGreaterThan(905);
  expect(result.hp).toBeGreaterThan(0);
});

it('allows the third seat to damage the same defender',()=>{
  const result=scenario(true,true);
  expect(result).toMatchObject({entered:true,locked:true,enemyHp:0});
  expect(Math.min(...result.damage)).toBeGreaterThan(0);
});

it('keeps an uncovered approach outside turret range',()=>{
  expect(scenario(false)).toMatchObject({locked:false,entered:false,lost:0});
});

function laneTurn(w:ReturnType<typeof lolArena>['w'],id:SeatId,freeze=false) {
  const ctx=w.tickContext(id);
  const book=CoachPlaybookSchema.parse(ctx.playbook);
  if(freeze) book.seatDirectives[id]!.laningPosture='freeze_near_tower';
  const vm=new SeatRuntime(createLolBaselineWorkspace().withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook), a=o.laneAction() || {};
    return {...a,intentTag:[o.waveState,!!o.freeze,!!o.supportRoamSafe,a.intentTag].join('/')};}});`));
  try {
    expect(vm.onMatchStart({matchId:'wave',seatId:id,championId:ctx.self.championId,myHeroSpec:ctx.myHeroSpec,playbook:book}).error).toBeUndefined();
    const result=vm.onTick({...ctx,playbook:book});
    expect(result.error).toBeUndefined();
    return result.action;
  } finally {void vm.close();}
}

it('preserves three ranged minions in front of its turret and crashes a stacked wave',()=>{
  const {w,h,e}=lolArena('malphite','lux');
  w.tick=4000;
  const t=w.turrets.find(t=>t.id==='blue-top-outer')!;
  const p={x:t.position.x,y:t.position.y+1100};
  w.place(h,p); w.place(e,{x:15000,y:15000});
  for(let i=0;i<3;i++) spawnMinion(w,'red','top','ranged',p);
  for(let i=0;i<4;i++) spawnMinion(w,'blue','top','ranged',p);
  w.fog.refresh();
  const frozen=laneTurn(w,'B1',true);
  expect(frozen.intentTag).toContain('/true/false/塔前控线');
  expect(frozen.cast).toBeUndefined();
  expect(laneTurn(w,'B1').intentTag).toMatch(/^SLOW_PUSH/);
  for(let i=0;i<11;i++) spawnMinion(w,'blue','top','melee',p);
  w.tick++; w.fog.refresh();
  expect(laneTurn(w,'B1').intentTag).toMatch(/^FAST_CRASH/);
});

it('routes support through the lower river when its marksman is sheltered, and cancels for a nearby enemy',()=>{
  const {w,e}=lolArena('malphite','lux');
  const t=w.turrets.find(t=>t.id==='blue-bot-outer')!;
  const adc=w.heroes.B4, support=w.heroes.B5;
  w.tick=4800; w.place(adc,t.position); w.place(support,{x:t.position.x+200,y:t.position.y});
  w.place(w.heroes.B3,{x:8000,y:8000}); w.fog.refresh();
  expect(laneTurn(w,'B5')).toMatchObject({intentTag:expect.stringContaining('/true/游走支援中路'),move:{mode:'path_to'}});
  w.place(e,{x:t.position.x+400,y:t.position.y}); w.tick++; w.fog.refresh();
  expect(laneTurn(w,'B5').intentTag).toContain('/false/false/');
});

it('escorts the opening marksman, then completes a river rotation across the threat boundary',()=>{
  const {w,e}=lolArena('malphite','lux');
  const adc=w.heroes.B4, support=w.heroes.B5;
  const outer=w.turrets.find(t=>t.id==='blue-bot-outer')!;
  const inner=w.turrets.find(t=>t.id==='blue-bot-inner')!;
  const base=RIFT_MAP_SPEC.bases.blue.fountain;
  w.place(w.heroes.B3,{x:8000,y:8000}); w.place(support,outer.position);
  const ws=createLolBaselineWorkspace().withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){return macro(ctx,ctx.playbook).laneAction() || {};}});`);
  const vm=new SeatRuntime(ws);
  function turn(tick:number) {
    w.tick=tick; w.fog.refresh();
    const r=vm.onTick(w.tickContext('B5'));
    expect(r.error).toBeUndefined();
    return r.action.intentTag;
  }
  try {
    const ctx=w.tickContext('B5');
    expect(vm.onMatchStart({matchId:'roam',seatId:'B5',championId:support.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    for(const [i,position] of [base.center,inner.position,outer.position].entries()) {
      w.place(adc,position);
      expect(turn(51+i*60)).not.toBe('游走支援中路');
    }
    // Keep the support beyond its own combat radius while the marksman sees the approaching opponent.
    w.place(support,{x:outer.position.x-500,y:outer.position.y});
    w.place(w.heroes.B2,{x:adc.position.x+700,y:adc.position.y});
    const nearAdc=(n:number)=>w.place(e,{x:adc.position.x+n,y:adc.position.y});
    nearAdc(1550);
    expect(turn(4800)).toBe('游走支援中路');
    for(const [i,n] of [1390,1410,1380,1420].entries()) {
      nearAdc(n);
      expect(turn(4801+i)).toBe('游走支援中路');
      expect(w.observation('B5').sense.visibleEnemies.some(x=>x.id===e.id)).toBe(true);
    }
    nearAdc(850);
    expect(turn(4805)).not.toBe('游走支援中路');
    nearAdc(1600);
    expect(turn(4806)).not.toBe('游走支援中路');
    w.step({onTick:id=>({action:id==='B4'?{move:{mode:'recall'}}:{},elapsedMs:0})});
    expect(adc.recallAt).toBeGreaterThan(w.tick);
    turn(w.tick);
    advance(w,adc.recallAt-w.tick+1);
    expect(Math.hypot(adc.position.x-base.center.x,adc.position.y-base.center.y)).toBeLessThan(500);
    expect(turn(w.tick)).toBe('游走支援中路');
  } finally {void vm.close();}
});

it('stays outside a turret behind a thin wave, then attacks under one healthy cannon',()=>{
  const {w,h}=lolArena('malphite','lux');
  const tower=w.turrets.find(t=>t.id==='red-top-outer')!;
  const at=(radius:number)=>({x:tower.position.x-radius,y:tower.position.y});
  w.tick=5601; w.place(h,at(900));
  const thin=spawnMinion(w,'blue','top','ranged',at(250));
  thin.stunned=w.tick+300; w.fog.refresh();
  const vm=new SeatRuntime(createLolBaselineWorkspace().withFile('index.js',`const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook),t=o.turrets.find(t=>t.id==='red-top-outer');
      if(!t)return {};
      const action={move:{mode:'path_to',target:t.position},intentTag:[o.safeCover(t),o.siegeCover(t)].join('/')};
      if(o.siegeCover(t) && o.dist(ctx.self.position,t.position)<=ctx.self.stats.attackRange+100) action.cast={slot:'AA',targetUnitId:t.id};
      o.guardMove(action);return action;
    }});`));
  const ctx=w.tickContext(h.seatId);
  try {
    expect(vm.onMatchStart({matchId:'cover',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const first=vm.onTick(ctx);
    expect(first.error).toBeUndefined();
    expect(first.action).toMatchObject({move:{mode:'stop'},intentTag:'true/false'});
    const step=()=>w.step({onTick:(id,ctx)=>id===h.seatId ? vm.onTick(ctx) : {action:{},elapsedMs:0}});
    for(let i=0;i<45;i++) {
      step();
      expect(Math.hypot(h.position.x-tower.position.x,h.position.y-tower.position.y)).toBeGreaterThan(895);
    }
    expect(thin.hp).toBe(0);
    const cannon=spawnMinion(w,'blue','top','siege',at(240)); cannon.stunned=w.tick+300;
    const hp=tower.hp;
    for(let i=0;i<100 && tower.hp===hp;i++) step();
    expect(tower.target?.id).toBe(cannon.id);
    expect(tower.hp).toBeLessThan(hp);
    expect(h.bill.faults).toEqual([]);
  } finally {void vm.close();}
});

it('finds a clear exit when a stationary ally occupies the retreat point', async () => {
  const { w } = lolArena('ryze', 'draven', 'nunu');
  for (const unit of w.heroList) w.place(unit, RIFT_MAP_SPEC.bases[unit.side].fountain.center);
  const h = w.heroes.R4, ally = w.heroes.R5, tower = w.turrets.find(t => t.id === 'blue-top-outer')!;
  w.tick = 19490;
  w.place(h, { x: tower.position.x + 281, y: tower.position.y + 725 });
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){return macro(ctx,ctx.playbook).escapeTower() || {}}});
  `));
  try {
    const ctx = w.tickContext(h.seatId);
    expect(vm.onMatchStart({matchId:'occupied-exit',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const first = vm.onTick(ctx).action.move;
    if (first?.mode !== 'path_to') throw new Error('Expected a retreat path');
    w.place(ally, first.target);
    w.fog.refresh();
    const gap = () => Math.hypot(h.position.x-tower.position.x,h.position.y-tower.position.y);
    let previous = gap();
    for (let i=0; i<25; i++) {
      w.step({ onTick:(s,obs)=>s===h.seatId ? vm.onTick(obs) : {action:{},elapsedMs:0} });
      expect(gap()).toBeGreaterThanOrEqual(previous-2);
      previous = gap();
    }
    expect(gap()).toBeGreaterThan(905);
    expect(ally.position).toEqual(first.target);
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it.each(['path_to', 'stop'])('waits for cover but gives ground when opponents catch up during a %s order', async mode => {
  const { w } = lolArena('ryze', 'draven', 'nunu');
  for (const unit of w.heroList) w.place(unit, RIFT_MAP_SPEC.bases[unit.side].fountain.center);
  const h = w.heroes.R2, tower = w.turrets.find(t => t.id === 'blue-mid-outer')!;
  w.tick = 18640;
  w.place(h, { x: 7184, y: 7332 });
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      o.structure=o.turrets.find(t=>t.id==='blue-mid-outer');
      const action={move:${mode === 'stop' ? "{mode:'stop'}" : "{mode:'path_to',target:{x:6756,y:7456}}"}};
      o.guardMove(action);
      o.guardMove(action);
      return action;
    }});
  `));
  try {
    const ctx = w.tickContext(h.seatId);
    expect(vm.onMatchStart({matchId:'blocked-push',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const step = () => w.step({ onTick:(s,obs)=>s===h.seatId ? vm.onTick(obs) : {action:{},elapsedMs:0} });
    for (let i=0; i<25; i++) step();
    expect(h.position).toEqual({ x: 7184, y: 7332 });
    w.place(w.heroes.B1, { x: 7030, y: 7290 });
    w.fog.refresh();
    const gap = () => Math.hypot(h.position.x-tower.position.x, h.position.y-tower.position.y);
    for (let i=0; i<20; i++) {
      step();
      expect(gap()).toBeGreaterThan(895);
    }
    expect(gap()).toBeGreaterThan(1100);
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it('returns to a distant allied wave when an uncovered push stalls, without interrupting a short wait', async () => {
  const { w } = lolArena('ryze', 'draven', 'nunu');
  for (const unit of w.heroList) w.place(unit, RIFT_MAP_SPEC.bases[unit.side].fountain.center);
  const h = w.heroes.R2, tower = w.turrets.find(t => t.id === 'blue-mid-outer')!;
  w.tick = 18640;
  w.place(h, { x: 7184, y: 7332 });
  const front = spawnMinion(w, 'red', 'mid', 'melee', { x: 9400, y: 9400 });
  front.stunned = w.tick + 200;
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      o.structure=o.turrets.find(t=>t.id==='blue-mid-outer');
      o.lane='mid'; o.pushLane=true; o.anchor=${JSON.stringify(tower.position)};
      o.front=ctx.sense.minions.find(m=>m.id===${JSON.stringify(front.id)});
      const action={move:{mode:'path_to',target:o.anchor},intentTag:'推线'};
      o.guardMove(action);
      o.guardMove(action);
      return action;
    }});
  `));
  try {
    const ctx = w.tickContext(h.seatId);
    expect(vm.onMatchStart({matchId:'regroup',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const step = () => w.step({ onTick:(s,obs)=>s===h.seatId ? vm.onTick(obs) : {action:{},elapsedMs:0} });
    const gap = () => Math.hypot(h.position.x-front.position.x,h.position.y-front.position.y);
    const before = gap();
    for (let i=0; i<90; i++) step();
    expect(gap()).toBe(before);
    for (let i=0; i<55; i++) step();
    expect(gap()).toBeLessThan(before-500);
    expect(tower.target).not.toBe(h);
    expect(h.bill.faults).toEqual([]);
  } finally { await vm.close(); }
});

it('uses a retreat path when the pursuer and the retreating hero overlap', async () => {
  const { w } = lolArena('ryze', 'draven', 'nunu');
  const h = w.heroes.R2;
  w.place(h, { x: 8000, y: 8000 });
  w.place(w.heroes.B2, h.position);
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook),p=ctx.sense.visibleEnemies.find(e=>e.seatId==='B2').position;
      const action={move:{mode:'step_dir',dir:{x:ctx.self.position.x-p.x,y:ctx.self.position.y-p.y}}};
      o.guardMove(action);
      return action;
    }});
  `));
  try {
    const ctx = w.tickContext(h.seatId);
    expect(vm.onMatchStart({matchId:'overlap',seatId:h.seatId,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const out = vm.onTick(ctx);
    expect(out.error).toBeUndefined();
    expect(out.action.move?.mode).toBe('path_to');
    w.step({ onTick:s=>s===h.seatId ? out : {action:{},elapsedMs:0} });
    expect(h.position).not.toEqual({ x: 8000, y: 8000 });
  } finally { await vm.close(); }
});

it.each([
  ['B2', 'red-top-inner', 7825, 15109, 4850, 11150],
  ['R4', 'blue-mid-outer', 7324, 6190, 4250, 12350],
  ['R5', 'blue-bot-inner', 7855, 2131, 1950, 2380],
] as const)('skirts the uncovered tower on the route taken by %s near %s', async (id, site, x, y, tx, ty) => {
  const { w } = lolArena('ryze', 'draven', 'nunu');
  for (const hero of w.heroList) w.place(hero, RIFT_MAP_SPEC.bases[hero.side].fountain.center);
  const h = w.heroes[id], tower = w.turrets.find(t => t.id === site)!;
  w.tick = 20000;
  w.place(h, { x, y });
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      const action={move:{mode:'path_to',target:{x:${tx},y:${ty}}}};
      o.guardMove(action);
      return action;
    }});
  `));
  try {
    const ctx = w.tickContext(id);
    expect(vm.onMatchStart({matchId:'bypass',seatId:id,championId:h.spec.slug,myHeroSpec:ctx.myHeroSpec,playbook:ctx.playbook}).error).toBeUndefined();
    const remaining = () => Math.hypot(h.position.x-tx, h.position.y-ty);
    const start = remaining();
    let nearest = Infinity;
    for (let i = 0; i < 130; i++) {
      w.step({ onTick:(s,obs)=>s===id ? vm.onTick(obs) : {action:{},elapsedMs:0} });
      nearest = Math.min(nearest, Math.hypot(h.position.x-tower.position.x, h.position.y-tower.position.y));
    }
    expect(h.bill.faults).toEqual([]);
    expect(nearest).toBeGreaterThan(850);
    expect(remaining()).toBeLessThan(start-1000);
  } finally { await vm.close(); }
});
