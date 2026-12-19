import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { PlayerObservationSchema, RIFT_MAP_SPEC } from '@arena/protocol';
import type { ItemId, SeatControllerMap, SeatId } from '@arena/protocol';
import { advance, lolArena } from '../../rift-sim/test/fixtures.js';
import { buy } from '../../rift-sim/src/shop.js';
import { createLolBaselineWorkspace, createSdkHelpers, SeatRuntime, SeatWorkspace } from '../src/index.js';

const vault = fileURLToPath(new URL('../../../data/base-strategies/worlds-s16-10gen/', import.meta.url));
const baseline = createLolBaselineWorkspace();
function snapshot(seat: string, version: string) {
  const root = join(vault, seat, version);
  const paths = readdirSync(root, {recursive:true, encoding:'utf8'}).filter(path => path.endsWith('.js'));
  return SeatWorkspace.fromFiles(Object.fromEntries(paths.map(path => [path.replaceAll('\\', '/'), readFileSync(join(root,path),'utf8')])));
}
const checkpoints = readdirSync(vault, {withFileTypes:true}).filter(d => d.isDirectory()).flatMap(d =>
  ['best-checkpoint','latest'].map(version => ({name:d.name+'/'+version, id:d.name.slice(0,2) as SeatId,
    workspace:() => snapshot(d.name,version)})));
const junglers = [{name:'template', id:'B2' as const, workspace:() => baseline},
  ...checkpoints.filter(c => c.id[1] === '2')];

function atHome(id: SeatId, workspace: SeatWorkspace, offset: number) {
  const {w} = lolArena('lux','darius','pyke');
  for (const hero of w.heroList) w.place(hero, RIFT_MAP_SPEC.bases[hero.side].fountain.center);
  const h = w.heroes[id], center = RIFT_MAP_SPEC.bases[h.side].fountain.center;
  w.place(h,{x:center.x + (h.side === 'blue' ? offset : -offset), y:center.y});
  w.tick = 619;
  w.fog.refresh();
  const vm = new SeatRuntime(workspace), init = w.tickContext(id);
  expect(vm.onMatchStart({matchId:'shop',seatId:id,championId:h.spec.slug,myHeroSpec:init.myHeroSpec,playbook:init.playbook}).error).toBeUndefined();
  const orders: {item: ItemId; distance: number}[] = [];
  const distance = () => Math.hypot(h.position.x-center.x, h.position.y-center.y);
  const seats: SeatControllerMap = {onTick(seat,ctx) {
    if (seat !== id) return {action:{},elapsedMs:0};
    const result = vm.onTick(ctx), op = result.action.shopOp;
    if (op?.op === 'buy') orders.push({item:op.itemId,distance:distance()});
    return result;
  }};
  return {w,h,seats,vm,orders,distance};
}

const shopWorkspaces = [{name:'template', id:'B2' as const, workspace:() => baseline},...checkpoints];
it.each(shopWorkspaces)(
  '$name stays to defend above the retreat threshold and reaches the fountain at critical health', async ({id,workspace}) => {
    const {w,h,seats,vm,distance} = atHome(id,workspace(),555);
    try {
      const start = {...h.position}, fountain = RIFT_MAP_SPEC.bases[h.side].fountain.center;
      const invader = w.teams[h.side === 'blue' ? 'red' : 'blue'][0]!;
      w.place(invader,{x:start.x + (h.side === 'blue' ? 750 : -750), y:start.y});
      w.fog.refresh();
      expect(w.observation(id).sense.visibleEnemies.some(e => e.id === invader.id)).toBe(true);
      h.mana = 0;
      for (const hp of [h.maxHp, Math.ceil(h.maxHp * 0.35)]) {
        h.hp = hp;
        w.fog.refresh();
        const reply = vm.onTick(w.tickContext(id));
        expect(reply.error).toBeUndefined();
        expect(reply.action.intentTag).not.toBe('泉水补给');
        expect(reply.action.shopOp).toBeUndefined();
      }
      h.hp = Math.ceil(h.maxHp * 0.35) - 1;
      w.fog.refresh();
      const retreat = vm.onTick(w.tickContext(id));
      expect(retreat.error).toBeUndefined();
      expect(retreat.action).toMatchObject({intentTag:'泉水补给',move:{mode:'path_to',target:fountain}});
      // Allow for natural regeneration during the walk while the invader remains present.
      h.hp = Math.floor(h.maxHp * 0.20);
      w.fog.refresh();
      for (let i = 0; i < 80 && distance() > 140; i++) w.step(seats);
      expect(distance()).toBeLessThanOrEqual(140);
      expect(h.bill.faults).toEqual([]);
    } finally { await vm.close(); }
  });

it.each(shopWorkspaces)(
  '$name walks in from 555 for fountain healing and leaves after resupplying', async ({id,workspace}) => {
    const {w,h,seats,vm,orders,distance} = atHome(id,workspace(),555);
    try {
      h.hp = Math.floor(h.maxHp*0.18);
      h.gold = 500;
      w.fog.refresh();
      w.step(seats);
      expect(distance()).toBeLessThan(555);
      advance(w,215,seats);
      expect(h.hp).toBeGreaterThanOrEqual(h.maxHp*0.85);
      expect(orders.length).toBeGreaterThan(0);
      expect(orders.every(op => op.distance <= 140)).toBe(true);
      expect(distance()).toBeGreaterThan(560);
      expect(h.bill.faults).toEqual([]);
    } finally { await vm.close(); }
  });

it.each(junglers)('$name handles passive income at 180 and 550 and respects the one-pair boots limit', async ({workspace,name}) => {
  for (const [offset, goal] of [[180,'boots'],[550,'pickaxe'],[0,'lucidity_boots']] as const) {
    const {w,h,seats,vm,orders,distance} = atHome('B2',workspace(),offset);
    try {
      w.tick = 1789; // The 50th S16 half-second payout at tick 1790 grants 2 gold.
      h.gold = 10000;
      expect(buy(h,'dorans_blade',w.tick)).toBe(true);
      if (goal !== 'pickaxe') expect(buy(h,'ghostblade',w.tick)).toBe(true);
      if (goal === 'lucidity_boots') expect(buy(h,'plated_steelcaps',w.tick)).toBe(true);
      h.gold = w.tickContext('B2').shop.goldNeeded(goal) - 2;
      advance(w,1); // The normal passive gold tick now pays the exact price in the annulus.
      expect(w.tickContext('B2').shop.canBuy!(goal)).toBe(goal !== 'lucidity_boots');
      advance(w,200,seats);
      const attempts = orders.filter(op => op.item === goal);
      if (goal === 'lucidity_boots') {
        // Archived agents used engine rejections. The template can preview the same exclusion before submitting.
        if (name === 'template') expect(attempts).toHaveLength(0);
        else {
          expect(attempts.length).toBeGreaterThan(0);
          expect(attempts.length).toBeLessThanOrEqual(3);
        }
        expect(h.inventory.some(s => s?.itemId === goal)).toBe(false);
        expect(h.inventory.some(s => s?.itemId === 'plated_steelcaps')).toBe(true);
      } else {
        expect(attempts.length,goal).toBeGreaterThan(0);
        expect(h.inventory.some(s => s?.itemId === goal)).toBe(true);
      }
      expect(orders.every(op => op.distance <= 140)).toBe(true);
      expect(distance()).toBeGreaterThan(560);
      expect(h.bill.faults).toEqual([]);
    } finally { await vm.close(); }
  }
});

it.each(junglers)('$name weaves safe camp spells, finishes a low camp and joins a gank without a contract', async ({workspace,name}) => {
  const {w,ally:h} = lolArena('lux','darius','lee_sin');
  const vm = new SeatRuntime(workspace());
  expect(buy(h,'dorans_blade',0)).toBe(true);
  w.fog.refresh();
  const obs = PlayerObservationSchema.parse(w.observation(h.seatId));
  const site = RIFT_MAP_SPEC.camps.find(c => c.id === 'blue-blue_buff')!;
  const camp = {id:site.id,kind:site.kind,homeSide:site.side,position:site.position,hp:2200,maxHp:2300,respawnTicksRemaining:0};
  const enemy = obs.sense.visibleEnemies[0]!;
  Object.assign(obs.self,{position:{x:site.position.x+80,y:site.position.y},level:5,wardCharges:0,attackWindupTicks:0,attackCooldownTicks:10});
  obs.tick = 5000;
  obs.sense.monsters = [camp]; obs.sense.structures = []; obs.sense.minions = [];
  obs.sense.visibleEnemies = [];
  const tick = () => {
    obs.tick++;
    const res = vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(res.error).toBeUndefined();
    return res.action;
  };
  try {
    expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:camp.id});
    obs.self.skills.Q.cooldownTicks = 50;
    expect(tick().cast).toMatchObject({slot:'E',targetUnitId:camp.id});
    obs.self.skills.E.cooldownTicks = 50;
    expect(tick().cast).toBeUndefined(); // Lee's W and R stay available for champions.
    obs.self.skills.Q.cooldownTicks = 0;
    const originalMaxMana=obs.self.maxMana;
    obs.self.resourceType = 'mana'; obs.self.maxMana=800; obs.self.mana = 280;
    if (name==='template') expect(tick().cast).toMatchObject({slot:'Q',targetUnitId:camp.id});
    obs.self.mana = Math.floor(obs.self.maxMana*0.16);
    expect(tick().cast).toBeUndefined();
    obs.self.resourceType = 'energy'; obs.self.mana = obs.self.maxMana = originalMaxMana;
    enemy.hp = Math.round(enemy.maxHp*0.75);
    enemy.position = {x:obs.self.position.x+3400,y:site.position.y};
    obs.sense.visibleEnemies = [enemy];
    obs.allies[0]!.position = {x:enemy.position.x+180,y:enemy.position.y};
    expect(tick()).toMatchObject({intentTag:'支援交战队友',move:{mode:'path_to',target:enemy.position}});
    camp.hp = 720; // Above Smite but below 35% of this camp's health.
    expect(tick()).toMatchObject({intentTag:'清野',cast:{slot:'Q',targetUnitId:camp.id}});
    camp.hp = camp.maxHp;
    enemy.position = {x:obs.self.position.x+1500,y:site.position.y};
    enemy.hp = Math.round(enemy.maxHp*0.4);
    expect(tick()).toMatchObject({intentTag:'支援交战队友',move:{mode:'path_to',target:enemy.position}});
    // A visible lane opponent can retreat to a turret currently outside allied sight.
    const mid = RIFT_MAP_SPEC.structures.find(t => t.id === 'red-mid-outer')!.position;
    obs.self.position = {x:mid.x-2400,y:mid.y};
    camp.position = {...obs.self.position};
    enemy.position = {x:mid.x-500,y:mid.y};
    obs.allies[0]!.position = {x:enemy.position.x-250,y:mid.y};
    expect(tick().intentTag).toBe('清野');
    enemy.position = {x:mid.x-930,y:mid.y};
    obs.allies[0]!.position = {x:enemy.position.x-130,y:mid.y};
    expect(tick().intentTag).toBe('支援交战队友');
  } finally { await vm.close(); }
});

it('invites a jungler 4000 units away to gank while applying the lane invitation radius to other seats', async () => {
  const {w,h} = lolArena('lux','darius','lee_sin');
  const obs = PlayerObservationSchema.parse(w.observation(h.seatId)), enemy = obs.sense.visibleEnemies[0]!;
  enemy.hp = 100;
  for (const a of obs.allies) a.position = {x:enemy.position.x+4000,y:enemy.position.y};
  const vm = new SeatRuntime(baseline.withFile('index.js', `const signal = require('./comms');
    exports.createAgent = () => ({onTick(ctx) {
      const focus = ctx.sense.visibleEnemies[0];
      return {commsOp:signal(ctx,{focus,alliesNear:2,enemiesNear:1,dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)})};
    }});`));
  try {
    const r = vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(r.error).toBeUndefined();
    expect(r.action.commsOp).toMatchObject({kind:'PROPOSE',intent:'GANK',invitedSeats:['B2']});
  } finally { await vm.close(); }
});

it('keeps a visible enemy camp off the jungle route during the first home rotation', async () => {
  const {w,ally} = lolArena('lux','darius','lee_sin');
  const obs = PlayerObservationSchema.parse(w.observation(ally.seatId));
  const site = RIFT_MAP_SPEC.camps.find(c => c.id === 'red-blue_buff')!;
  obs.self.position = site.position;
  obs.sense.monsters = [{id:site.id,kind:site.kind,homeSide:site.side,position:site.position,hp:2000,maxHp:2300,respawnTicksRemaining:0}];
  const vm = new SeatRuntime({'jungle.js':baseline.files['jungle.js']!, 'index.js':`
    const select = require('./jungle.js');
    exports.createAgent = () => ({onTick(ctx) {
      const order = {role:'jungle',side:'blue',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)};
      const target = select(ctx,order);
      return target ? {cast:{slot:'AA',targetUnitId:target.id}} : {};
    }});`});
  try {
    const targetAt = (tick: number) => {
      obs.tick = tick;
      const result = vm.onTick({...obs,...createSdkHelpers(obs)});
      expect(result.error).toBeUndefined();
      return result.action.cast?.targetUnitId;
    };
    expect(targetAt(2000)).toBeUndefined();
    expect(targetAt(6000)).toBe(site.id);

    const defender = obs.sense.visibleEnemies[0]!;
    defender.position = {x:site.position.x+848,y:site.position.y};
    obs.self.position = {x:site.position.x-210,y:site.position.y};
    expect(targetAt(26567)).toBeUndefined();
    obs.self.position = {x:site.position.x-192,y:site.position.y};
    expect(targetAt(26568)).toBeUndefined();
    defender.position = {x:site.position.x+1400,y:site.position.y};
    expect(targetAt(26569)).toBe(site.id);
    obs.self.position = {x:12191,y:7155};
    obs.sense.visibleEnemies = [];
    const native = w.nav.findPath(obs.self.position,site.position);
    const decision = () => vm.onTick({...obs,...createSdkHelpers(obs),nav:w.nav}).action.cast?.targetUnitId;
    expect(native.length).toBeGreaterThan(1);
    expect(Math.hypot(site.position.x-12191,site.position.y-7155)).toBeLessThan(1500);
    expect(decision()).toBeUndefined();
    obs.self.position = {x:11700,y:7275};
    expect(w.nav.findPath(obs.self.position,site.position).length).toBeGreaterThan(1);
    expect(decision()).toBe(site.id);
    obs.sense.monsters[0]!.hp = null;
    expect(decision()).toBe(site.id);
    obs.sense.monsters[0]!.hp = 0;
    expect(decision()).toBeUndefined();
    obs.sense.monsters[0]!.hp = null;
    expect(decision()).toBeUndefined();
    obs.sense.monsters[0]!.hp = 2000;
    obs.self.position = {x:site.position.x+60,y:site.position.y};
    expect(decision()).toBe(site.id);
  } finally { await vm.close(); }
});

it('follows an accepted visible gank across the local headcount boundary and releases a dead target', async () => {
  const {w, ally:h} = lolArena('lux','darius','hecarim');
  w.tick = 10054;
  for (const u of w.heroList) w.place(u,RIFT_MAP_SPEC.bases[u.side].fountain.center);
  const carry=w.heroes.B4, support=w.heroes.B5, target=w.heroes.R5;
  w.place(carry,{x:2608,y:14009}); w.place(support,{x:2564,y:13969});
  w.place(w.heroes.R4,{x:3153,y:14334}); w.place(target,{x:3565,y:14476});
  w.place(h,{x:3404,y:13150}); h.level=7;
  expect(buy(h,'dorans_blade',w.tick)).toBe(true);
  w.bus.deliver(carry,{kind:'PROPOSE',intent:'GANK',targetId:target.id,rallyPos:target.position,etaTicks:12,invitedSeats:['B2']});
  w.tick++;
  w.bus.deliver(h,{kind:'ACK',proposalId:w.bus.contracts.blue!.proposalId,readyInTicks:0});
  const vm=new SeatRuntime(baseline);
  try {
    function decide(y:number) {
      w.place(h,{x:3404,y});
      w.fog.refresh();
      const ctx=w.tickContext('B2');
      const reply=vm.onTick(ctx);
      expect(reply.error).toBeUndefined();
      return reply.action;
    }
    for(const y of [13150,13134,13150]) {
      expect(decide(y)).toMatchObject({intentTag:'支援交战队友',move:{mode:'path_to',target:target.position}});
      w.tick++;
    }
    w.damage(h,target,target.maxHp*10,'true');
    expect(target.hp).toBe(0);
    const afterDeath=decide(13150);
    expect(afterDeath.cast?.targetUnitId).not.toBe(target.id);
    expect(afterDeath.move).not.toEqual({mode:'path_to',target:target.position});
  } finally { await vm.close(); }
});

it('does not alternate a lane push with a distant camp glimpsed across a wall', async () => {
  const {w}=lolArena('lux','darius','master_yi');
  const obs=PlayerObservationSchema.parse(w.observation('R3'));
  const buff=RIFT_MAP_SPEC.camps.find(m=>m.id==='blue-blue_buff')!;
  obs.tick=28151;
  obs.sense.monsters=[{id:buff.id,kind:buff.kind,position:buff.position,homeSide:'blue',hp:3700,maxHp:3700,respawnTicksRemaining:0}];
  const vm=new SeatRuntime({'jungle.js':baseline.files['jungle.js']!,'index.js':`
    const jungle=require('./jungle');
    exports.createAgent=()=>({onTick(ctx){
      const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
      const camp=jungle(ctx,{role:'mid',side:'red',dist,wave:[],canDive:()=>true,safeFarmPath:()=>true});
      return {intentTag:camp?.id || 'none'};
    }});
  `});
  const choose=(x:number,y:number)=>{
    obs.self.position={x,y};
    const r=vm.onTick({...obs,...createSdkHelpers(obs),nav:w.tickContext('R3').nav});
    expect(r.error).toBeUndefined();
    return r.action.intentTag;
  };
  try {
    expect(choose(3987,8829)).toBe('none');
    expect(choose(4003,8834)).toBe('none');
    expect(choose(3600,7580)).toBe(buff.id);
  } finally { await vm.close(); }
});

it('leaves a visibly empty buff when its estimated timer expires but still paths to a confirmed respawn', async () => {
  const {w}=lolArena('lux','darius','master_yi');
  const obs=PlayerObservationSchema.parse(w.observation('B2'));
  const buff=RIFT_MAP_SPEC.camps.find(m=>m.id==='blue-blue_buff')!;
  const wolves=RIFT_MAP_SPEC.camps.find(m=>m.id==='blue-wolves')!;
  obs.tick=27733;
  obs.self.position={...buff.position};
  obs.sense.monsters=[
    {id:buff.id,kind:buff.kind,position:buff.position,homeSide:'blue',hp:0,maxHp:3700,respawnTicksRemaining:null},
    {id:wolves.id,kind:wolves.kind,position:wolves.position,homeSide:'blue',hp:2150,maxHp:2150,respawnTicksRemaining:0}];
  const camps=obs.sense.intel!.camps;
  camps[buff.id]={state:'empty',firstSeenEmptyTick:23791,lastSeenAliveTick:16342};
  const vm=new SeatRuntime({'jungle.js':baseline.files['jungle.js']!,'index.js':`
    const jungle=require('./jungle');
    exports.createAgent=()=>({onTick(ctx){
      const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
      const camp=jungle(ctx,{role:'jungle',side:'blue',dist,alliesNear:1});
      return {intentTag:camp?.id || 'none'};
    }});
  `});
  const choose=()=>{
    const result=vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(result.error).toBeUndefined();
    return result.action.intentTag;
  };
  try {
    expect(choose()).toBe(wolves.id);
    // Crossing out of vision must not bring back the same stale timer.
    obs.tick+=80;
    Object.assign(obs.sense.monsters[0]!,{hp:null,maxHp:null});
    expect(choose()).toBe(wolves.id);
    obs.tick+=600;
    expect(choose()).toBe(buff.id);
    obs.tick++;
    Object.assign(obs.sense.monsters[0]!,{hp:0,maxHp:3700});
    expect(choose()).toBe(wolves.id);
    camps[buff.id]={state:'respawning',respawnTick:obs.tick+20};
    obs.sense.monsters[0]!.respawnTicksRemaining=20;
    expect(choose()).toBe(buff.id);
    obs.tick+=20;
    camps[buff.id]={state:'alive',hp:3700,maxHp:3700};
    Object.assign(obs.sense.monsters[0]!,{hp:3700,respawnTicksRemaining:0});
    expect(choose()).toBe(buff.id);
  } finally { await vm.close(); }
});

it('scouts a fogged pit using support near the pit and keeps a nearby camp when allies are elsewhere', async () => {
  const {w}=lolArena('lux','darius','master_yi');
  const obs=PlayerObservationSchema.parse(w.observation('B2'));
  const camp=RIFT_MAP_SPEC.camps.find(m=>m.id==='blue-krugs')!;
  const dragon=RIFT_MAP_SPEC.pits.dragon.center;
  obs.tick=29579;
  obs.sense.monsters=[
    {id:camp.id,kind:camp.kind,position:camp.position,homeSide:'blue',hp:2688,maxHp:2688,respawnTicksRemaining:0},
    {id:'elemental-dragon',kind:'elemental_dragon',position:dragon,homeSide:null,hp:null,maxHp:null,respawnTicksRemaining:null}];
  for(const ally of obs.allies) ally.position=RIFT_MAP_SPEC.bases.blue.fountain.center;
  obs.allies[3]!.position={x:8996,y:1344};
  const vm=new SeatRuntime({'jungle.js':baseline.files['jungle.js']!,'index.js':`
    const jungle=require('./jungle');
    exports.createAgent=()=>({onTick(ctx){
      const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
      const order={role:'jungle',side:'blue',dist:d,alliesNear:1+ctx.allies.filter(a=>a.hp&&d(a.position,ctx.self.position)<=1350).length};
      const target=jungle(ctx,order);
      return {cast:{slot:'AA',targetUnitId:target.id}};
    }});
  `});
  const choose=(x:number,y:number)=>{
    obs.self.position={x,y};
    const reply=vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(reply.error).toBeUndefined();
    return reply.action.cast?.targetUnitId;
  };
  try {
    expect(choose(8770,2684)).toBe(camp.id);
    expect(choose(8782,2669)).toBe(camp.id);
    // An idle visible dragon should not pull a lone jungler across the map.
    obs.sense.monsters[1]!.hp=obs.sense.monsters[1]!.maxHp=6500;
    obs.sense.visibleEnemies=[];
    expect(choose(camp.position.x,camp.position.y)).toBe(camp.id);
    obs.sense.monsters[1]!.hp=6400;
    expect(choose(camp.position.x,camp.position.y)).toBe('elemental-dragon');
    obs.sense.monsters[1]!.hp=obs.sense.monsters[1]!.maxHp=null;
    obs.allies[3]!.position={x:dragon.x-1200,y:dragon.y};
    expect(choose(8782,2669)).toBe('elemental-dragon');
    obs.sense.monsters[1]!.hp=0;
    obs.sense.monsters[1]!.respawnTicksRemaining=6000;
    expect(choose(8782,2669)).toBe(camp.id);
  } finally { await vm.close(); }
});

it('peels opponents fighting the dragon group but ignores distant laners behind a rotating seat', async () => {
  const {w,h}=lolArena('camille','milio','lee_sin');
  const obs=PlayerObservationSchema.parse(w.observation(h.seatId));
  const center=RIFT_MAP_SPEC.pits.dragon.center;
  const at=(x:number,y=0)=>({x:center.x+x,y:center.y+y});
  const dragon=obs.sense.monsters.find(m=>m.kind==='elemental_dragon')!;
  Object.assign(dragon,{hp:4800,maxHp:5275,position:center});
  obs.sense.monsters=[dragon]; obs.tick=8258; obs.self.position=at(1595); obs.self.stats.attackRange=125;
  const enemy=obs.sense.visibleEnemies[0]!;
  Object.assign(enemy,{position:at(2590),hp:770,attackRange:525});
  obs.sense.visibleEnemies=[enemy,{...enemy,id:'R4',seatId:'R4',position:at(2577)}];
  for(const ally of obs.allies) ally.position=at(-5000);
  obs.allies[0]!.position=at(227);
  const vm=new SeatRuntime({'jungle.js':baseline.files['jungle.js']!,'index.js':`const jungle=require('./jungle');
    exports.createAgent=()=>({onTick(ctx){const order={role:'support',side:'blue',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),
      request:{intent:'CONTEST_DRAGON',targetId:'elemental-dragon'},knownTurrets:[]};const camp=jungle(ctx,order);
      return {intentTag:order.pitMode==='peel' ? 'peel' : camp?.id};}});`});
  try {
    const mode=()=>{const r=vm.onTick({...obs,...createSdkHelpers(obs)});expect(r.error).toBeUndefined();return r.action.intentTag;};
    expect(mode()).toBe(dragon.id);
    obs.self.position=at(1612); expect(mode()).toBe(dragon.id);
    obs.self.position=at(1595);
    for(const e of obs.sense.visibleEnemies) e.position=at(1715);
    expect(mode()).toBe('peel');
    obs.self.position=at(1100,700);
    obs.allies[0]!.position=at(1380);
    for(const e of obs.sense.visibleEnemies) e.position=at(1800);
    expect(mode()).toBe('peel');
  } finally {await vm.close();}
});

it('routes to an observed home camp that will respawn during the walk', async () => {
  const {w}=lolArena('lux','darius','lee_sin');
  const obs=PlayerObservationSchema.parse(w.observation('B2'));
  const wolves=RIFT_MAP_SPEC.camps.find(c=>c.side==='blue' && c.kind==='wolves')!;
  const krugs=RIFT_MAP_SPEC.camps.find(c=>c.side==='blue' && c.kind==='krugs')!;
  obs.self.position={x:wolves.position.x+1200,y:wolves.position.y};
  obs.tick=12500;
  obs.sense.monsters=[
    {id:wolves.id,kind:wolves.kind,homeSide:'blue',position:wolves.position,hp:0,maxHp:2000,respawnTicksRemaining:65},
    {id:krugs.id,kind:krugs.kind,homeSide:'blue',position:krugs.position,hp:2000,maxHp:2000,respawnTicksRemaining:0},
  ];
  const vm=new SeatRuntime({'jungle.js':baseline.files['jungle.js']!,'index.js':`
    const select=require('./jungle');
    exports.createAgent=()=>({onTick(ctx){
      const camp=select(ctx,{role:'jungle',side:'blue',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)});
      return {intentTag:camp?.id};
    }});
  `});
  const pick=()=>{
    const result=vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(result.error).toBeUndefined();
    return result.action.intentTag;
  };
  try {
    expect(pick()).toBe(wolves.id);
    obs.sense.monsters[0]!.respawnTicksRemaining=2800;
    obs.tick++;
    expect(pick()).toBe(krugs.id);
  } finally { await vm.close(); }
});

it('opens a jungle clear with a ranged spell on approach and preserves it for a visible threat', async () => {
  const {w,ally:h}=lolArena('lux','darius','lee_sin');
  expect(buy(h,'dorans_blade',0)).toBe(true);
  w.fog.refresh();
  const obs=PlayerObservationSchema.parse(w.observation(h.seatId));
  const site=RIFT_MAP_SPEC.camps.find(c=>c.side===h.side && c.kind==='blue_buff')!;
  const guard=obs.sense.visibleEnemies[0]!;
  obs.sense.monsters=[{id:site.id,kind:site.kind,homeSide:h.side,position:site.position,hp:2300,maxHp:2300,respawnTicksRemaining:0}];
  obs.sense.minions=[]; obs.sense.structures=[]; obs.sense.visibleEnemies=[];
  Object.assign(obs.self,{level:5,wardCharges:0,attackCooldownTicks:10});
  obs.tick=5000;
  const vm=new SeatRuntime(baseline);
  const approach=(distance:number)=>{
    obs.self.position={x:site.position.x+distance,y:site.position.y};
    obs.tick++;
    const result=vm.onTick({...obs,...createSdkHelpers(obs)});
    expect(result.error).toBeUndefined();
    return result.action;
  };
  try {
    expect(approach(1100).cast?.targetUnitId).not.toBe(site.id);
    expect(approach(750)).toMatchObject({intentTag:'清野',move:{mode:'path_to'},cast:{slot:'Q',targetUnitId:site.id}});
    guard.position={x:site.position.x+1050,y:site.position.y};
    obs.sense.visibleEnemies=[guard];
    expect(approach(750).cast?.targetUnitId).not.toBe(site.id);
  } finally { await vm.close(); }
});

it('casts 10s-14s jungle spells, P20 body slams, and P23 barrel detonations on elemental dragon and holds them for nearby threats', async () => {
  const { w, ally: h } = lolArena('lux', 'darius', 'gragas');
  w.tick = 6200;
  w.fog.refresh();
  const obs = PlayerObservationSchema.parse(w.observation(h.seatId));
  const pit = RIFT_MAP_SPEC.pits.dragon.center;
  const wallThreat = { ...obs.sense.visibleEnemies[0]!, position: { x: pit.x + 1430, y: pit.y }, hp: 900, maxHp: 900 };
  obs.sense.monsters = [{
    id: 'elemental-dragon', kind: 'elemental_dragon', homeSide: null,
    position: pit, hp: 4800, maxHp: 5350, respawnTicksRemaining: 0, element: 'chemtech',
  }];
  obs.sense.minions = [];
  obs.sense.structures = [];
  obs.sense.visibleEnemies = [];
  for (const a of obs.allies) a.position = RIFT_MAP_SPEC.bases.blue.fountain.center;
  Object.assign(obs.self, {
    position: { x: pit.x - 130, y: pit.y },
    level: 5, hp: 1050, maxHp: 1100, mana: 185, maxMana: 480, // < old 248 (35%+80) lock, >= new 176 (20%+80) floor
    wardCharges: 0, attackCooldownTicks: 12, attackWindupTicks: 0,
  });
  for (const slot of ['Q', 'W', 'E'] as const) Object.assign(obs.self.skills[slot], { rank: 1, cooldownTicks: 0, recastUntil: 0 });
  obs.self.summoners[1]!.cooldownTicks = 120;
  const vm = new SeatRuntime(baseline);
  try {
    const first = vm.onTick({ ...obs, ...createSdkHelpers(obs) });
    expect(first.error).toBeUndefined();
    expect(first.action.cast?.slot).toBe('Q');

    // Simulate Gragas Q barrel landed and awaiting P23 recast detonation:
    obs.tick += 10;
    Object.assign(obs.self.skills.Q, { rank: 1, cooldownTicks: 0, recastUntil: obs.tick + 60 });
    Object.assign(obs.self.skills.W, { rank: 1, cooldownTicks: 80 });
    Object.assign(obs.self.skills.E, { rank: 1, cooldownTicks: 200 });
    const detonate = vm.onTick({ ...obs, ...createSdkHelpers(obs) });
    expect(detonate.error).toBeUndefined();
    expect(detonate.action.cast?.slot).toBe('Q');

    // When an enemy lurks behind the pit wall at 1430 units, preserve spell cooldowns for the fight:
    obs.tick += 10;
    Object.assign(obs.self.skills.Q, { rank: 1, cooldownTicks: 0, recastUntil: 0 });
    obs.sense.visibleEnemies = [wallThreat];
    const guarded = vm.onTick({ ...obs, ...createSdkHelpers(obs) });
    expect(guarded.error).toBeUndefined();
    expect(guarded.action.cast?.targetUnitId).not.toBe('elemental-dragon');
  } finally { await vm.close(); }
});
