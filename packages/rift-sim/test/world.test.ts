import { expect, it } from 'vitest';
import { MatchReplayPackageSchema, MatchScrimTelemetrySchema, PlayerObservationSchema, RIFT_MAP_SPEC, TickContextSchema, pointInPolygon } from '@arena/protocol';
import type { ChampionSpec, PlayerObservation, SeatControllerMap } from '@arena/protocol';
import { createRiftSimulator, getBakedRiftMap, RiftWorld, SplitMix64 } from '../src/index.js';
import { distance2, pointHitsObstacle } from '../src/navigation.js';
import { basicAttack } from '../src/combat.js';
import { experience } from '../src/entities.js';
import type { SynchronousSeatController } from '../src/entities.js';
import { spawnMinion } from '../src/battlefield.js';
import { buy } from '../src/shop.js';
import { advance, arena, benchmarkRequest, controller, customize, primitives, request, synthetic } from './fixtures.js';

it('agrees with the uint64 SplitMix reference and isolates all five streams', () => {
  const rng = new SplitMix64(0), mask = (1n << 64n) - 1n;
  for (const [i, channel] of (['dragon','crit','minion','monster','tiebreak'] as const).entries()) {
    let state = (BigInt(i) * 0xd1b54a32d192ed03n) & mask;
    for (let n = 0; n < 64; n++) {
      state = (state + 0x9e3779b97f4a7c15n) & mask;
      let z = ((state ^ (state >> 30n)) * 0xbf58476d1ce4e5b9n) & mask;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & mask;
      expect(rng.nextUint32(channel)).toBe(Number((z ^ (z >> 31n)) & 0xffffffffn));
    }
  }
  const a = new SplitMix64(-12), b = new SplitMix64(-12);
  for (let i=0;i<500;i++) a.nextUint32('crit');
  expect(a.nextUint32('dragon')).toBe(b.nextUint32('dragon'));
});

it('repeats actions, resets the bench controller, and hashes identically with or without frame capture', () => {
  const sim = createRiftSimulator(), input = benchmarkRequest({maxTicks:2500});
  const a = sim.runMatch(input), b = sim.runMatch(input), c = sim.runMatch({...input,recordReplay:true});
  expect(a.finalStateHash).toMatch(/^[0-9a-f]{16}$/);
  expect([b.finalStateHash,c.finalStateHash]).toEqual([a.finalStateHash,a.finalStateHash]);
  expect(a.telemetry).toEqual(b.telemetry); expect(a.winner).toBe(c.winner); expect(a.replay).toBeUndefined();
  expect(sim.runMatch({...input,seed:2345}).finalStateHash).not.toBe(a.finalStateHash);
  const w = new RiftWorld(request()), start=w.finalStateHash; w.step(); expect(w.finalStateHash).not.toBe(start);
  const wardHash=(x:number) => {
    const w=arena(); advance(w,1,controller(id=>id==='B1'?{cast:{slot:'WARD',targetPos:{x,y:8000}}}:{})); return w.finalStateHash;
  };
  expect(wardHash(7600)).not.toBe(wardHash(7800));
});

it('keeps combat visibility independent of which seats inspect their pre-action observations', () => {
  function resolve(inspect: boolean) {
    const w = arena(), scout = w.heroes.B1, point = RIFT_MAP_SPEC.bases.red.fountain.center;
    w.place(scout, point);
    const target = spawnMinion(w, 'red', 'mid', 'ranged', point);
    w.fog.refresh();
    let visibleAfterMove: boolean | undefined;
    w.later(1, () => {
      w.place(scout, RIFT_MAP_SPEC.bases.blue.fountain.center);
      visibleAfterMove = w.fog.visible('blue', target);
    });
    let observed = false;
    const seats: SynchronousSeatController = {
      contextLifetime: 'callback',
      onTick(seat, ctx) {
        if (inspect && seat === 'B1') observed = ctx.sense.minions.some(m => m.id === target.id);
        return { action: {}, elapsedMs: 0 };
      },
    };
    w.step(seats);
    expect(observed).toBe(inspect);
    return visibleAfterMove;
  }
  expect([resolve(true), resolve(false)]).toEqual([false, false]);
});

it('rasterizes the single map, reuses the bake, and checks every leg of an obstacle detour', () => {
  const grid=getBakedRiftMap(), nav=arena().nav; expect(getBakedRiftMap()).toBe(grid);
  expect([grid.width,grid.height,grid.walkable.length]).toEqual([256,256,65536]);
  expect(new Set(grid.brush).size).toBe(23);
  for(let y=1;y<256;y+=13) for(let x=0;x<256;x+=7) {
    const p={x:(x+0.5)*62.5,y:(y+0.5)*62.5};
    expect(nav.isWalkable(p)).toBe(pointInPolygon(p,RIFT_MAP_SPEC.lowland.polygon) && !RIFT_MAP_SPEC.obstacles.some(s=>pointHitsObstacle(p,s.polygon)));
    expect(nav.brushId(p)).toBe(RIFT_MAP_SPEC.brushes.findIndex(b=>pointInPolygon(p,b.polygon)));
  }
  const a={x:2950,y:8070}, b={x:4450,y:8070};
  expect(nav.clear(a,b)).toBe(false);
  const path=nav.findPath(a,b); expect(path.at(-1)).toEqual(b);
  let prev=a; for(const p of path) {expect(nav.clear(prev,p)).toBe(true); prev=p;}
  expect(nav.findPath({x:7700,y:8000},{x:8200,y:8000})).toEqual([{x:8200,y:8000}]);
});

it.each([[20,200],[177,177]] as const)('normalizes base speed %i and retains sub-unit movement', (speed, displacement) => {
  const base=synthetic[0]!, w=arena({catalog:customize('B1',{baseStats:{...base.baseStats,moveSpeed:speed}})});
  const h=w.heroes.B1, x=h.position.x;
  const step=controller((id,ctx)=>id==='B1' && !ctx.tick?{move:{mode:'step_dir',dir:{x:1,y:0}}}:{});
  advance(w,10,step); expect(h.position.x-x).toBe(displacement); expect(Number.isInteger(h.position.y)).toBe(true);
});

it('levels to 18, prioritizes the ultimate and caps at five basic ranks', () => {
  const h=arena().heroes.B1; expect(h.skills.Q.rank).toBe(1); expect(h.skills.R.rank).toBe(0);
  for(let level=2;level<=18;level++) {
    const n=level-1, total=95*n+32*n*n;
    experience(h,total-h.experience,0); expect(h.level).toBe(level);
    expect(h.skills.R.rank).toBe(Number(level>=6)+Number(level>=11)+Number(level>=16));
  }
  experience(h,1_000_000,0); expect(Object.values(h.skills).map(s=>s.rank)).toEqual([5,5,5,3]); expect(h.level).toBe(18);
});

it('recalls after 160 ticks, cancels on damage or movement and restores health and mana in the fountain', () => {
  const w=arena(), h=w.heroes.B1;
  const recall=controller(id=>id==='B1'?{move:{mode:'recall'}}:{});
  advance(w,1,recall); expect(h.recallAt).toBe(161);
  w.damage(w.heroes.R1,h,10,'true'); expect(h.recallAt).toBe(0);
  advance(w,2,recall); advance(w,1,controller(id=>id==='B1'?{move:{mode:'step_dir',dir:{x:1,y:0}}}:{})); expect(h.recallAt).toBe(0);
  advance(w,1,recall); advance(w,159); expect(w.inFountain(h)).toBe(false);
  h.hp=1; h.mana=0; advance(w,1); expect(w.inFountain(h)).toBe(true); advance(w,20);
  expect(h.hp).toBeGreaterThan(100); expect(h.mana).toBeGreaterThan(90);
  w.damage(w.heroes.R1,h,99999,'true'); expect(h.respawnAt-w.tick).toBe(200);
  advance(w,200); expect([h.hp,h.mana]).toEqual([h.maxHp,h.maxMana]);
});

it('credits the last damaging champion and assistants through 300 ticks before an execution', () => {
  for (const age of [300, 301]) {
    const w = arena(), victim = w.heroes.R1;
    w.tick = 40; w.damage(w.heroes.B2, victim, 10, 'true');
    w.tick = 45; w.damage(w.heroes.B1, victim, 10, 'true');
    w.tick = 40 + age;
    w.damage(null, victim, victim.hp, 'true');
    expect(w.events.find(e => e.kind === 'kill')).toMatchObject({ killer: 'B1', assists: age === 300 ? ['B2'] : [] });
  }
  const w = arena(), victim = w.heroes.R1;
  w.tick = 40; w.damage(w.heroes.B1, victim, 1, 'true');
  w.tick += 301; w.damage(null, victim, victim.hp, 'true');
  expect(w.events.find(e => e.kind === 'kill')).toMatchObject({ killer: null, assists: [] });
});

it('filters brush and stealth, shares allied vision and dates only previously observed fog contacts', () => {
  const w=new RiftWorld(request()), blue=w.heroes.B1, red=w.heroes.R1;
  const inside={x:6200,y:9610}, outside={x:6200,y:9070}; expect(w.nav.isBrush(inside)).toBe(true); expect(w.nav.isBrush(outside)).toBe(false);
  w.place(blue,outside); w.place(red,inside); w.fog.refresh();
  const view=()=>PlayerObservationSchema.parse(w.observation('B5')).sense;
  expect(view().lastSeenEnemies.R1).toBeUndefined(); expect(view().visibleEnemies).toHaveLength(0);
  red.exposed=w.tick; w.fog.refresh(); expect(view().visibleEnemies.some(e=>e.seatId==='R1')).toBe(true);
  advance(w,20); expect(view().lastSeenEnemies.R1).toEqual({lastSeenTick:19,elapsedTicks:1,position:inside});
  const ward=w.deploy(blue,'stealth',inside,100,100); w.fog.refresh(); expect(view().visibleEnemies).toHaveLength(1);
  red.stealth=w.tick+60; w.fog.refresh(); expect(view().visibleEnemies).toHaveLength(0);
  const control=w.deploy(blue,'control',outside,100,100); w.fog.refresh(); expect(view().visibleEnemies).toHaveLength(1);
  expect(view().lastSeenEnemies.R1).toBeUndefined(); expect(w.observation('B1').sense).toBe(w.observation('B2').sense);
  const hiddenCamp=view().monsters.find(m=>m.kind==='baron')!; expect([hiddenCamp.hp,hiddenCamp.maxHp]).toEqual([null,null]);
  expect([ward.hp,control.hp]).toEqual([100,100]);
});

it('solves interception, capsule blockers and mitigation through SDK helpers', () => {
  const w=arena(), h=w.heroes.B1, e=w.heroes.R1;
  spawnMinion(w,'red','mid','melee',{x:7750,y:8030}); w.fog.refresh();
  const ctx=TickContextSchema.parse(w.tickContext('B1'));
  expect(ctx.math.predictIntercept({x:0,y:0},{x:100,y:0},{x:5,y:0},10)).toEqual({x:200,y:0});
  expect(ctx.math.predictIntercept({x:0,y:0},{x:100,y:0},{x:12,y:0},10)).toBeNull();
  expect(ctx.math.isBlockedByMinion(h.position,e.position,20)).toBe(true);
  expect(ctx.math.isBlockedByMinion(h.position,e.position,2)).toBe(false);
  const normal=ctx.math.estimateDamage('AA',e.id);
  h.gold=10000; buy(h,'lord_dominiks_regards',0); expect(ctx.math.estimateDamage('AA',e.id)).toBeGreaterThan(normal);
  expect(ctx.math.estimateDamage('W',e.id)).toBe(0);
});

it('collects simultaneous snapshots, faults, unused tools and four seconds of ordered death history', () => {
  let first:PlayerObservation|undefined;
  const seats:SeatControllerMap={onTick(id,ctx) {
    if(id==='B1' && !ctx.tick) { first=ctx; return {action:{move:{mode:'step_dir',dir:{x:1,y:0}}},elapsedMs:35}; }
    if(id==='B2' && !ctx.tick) expect(ctx.allies.find(h=>h.seatId==='B1')?.position).toEqual(first!.self.position);
    if(id==='R3' && ctx.tick===1) return {action:{},elapsedMs:9,timedOut:true};
    if(id==='R3' && ctx.tick===2) throw new Error('agent failure');
    return {action:{},elapsedMs:0.1};
  }};
  const w=arena(), h=w.heroes.B1; h.gold=10000; buy(h,'zhonya_hourglass',0); h.summoners[1].cooldownTicks=1000;
  advance(w,100,seats); expect(first?.self.position).toEqual({x:7600,y:8000});
  w.damage(w.heroes.R1,h,99999,'true'); const out=w.output(), bill=MatchScrimTelemetrySchema.parse(out.telemetry).seats;
  expect(bill.B1.cpu).toMatchObject({peakMs:35,timeoutCount:0});
  expect(bill.R3.cpu).toMatchObject({steps:100,peakMs:9,timeoutCount:1}); expect(bill.R3.faults.map(f=>f.kind)).toEqual(['timeout','runtime']);
  expect(bill.B1.deathTraces[0]).toMatchObject({unusedActiveItems:['zhonya_hourglass'],unusedSummoners:['flash'],deathTick:100});
  expect(bill.B1.deathTraces[0]!.trajectory.map(p=>p.tick)).toEqual(Array.from({length:81},(_,i)=>20+i));
  expect(bill.B1.csAt10Min).toBeNull(); advance(w,1); expect(out.telemetry.seats.R3.cpu.steps).toBe(100);
});

type Passive = ChampionSpec['kit']['passive'];
it.each(['always','on_attack','on_hit','on_cast','on_damage_taken','on_takedown','periodic'] as const)('fires the %s passive from its real trigger', trigger => {
  const base=synthetic[0]!, effect:Passive['effect']=trigger==='always'?{kind:'stat_bonus',stat:'armor',durationTicks:0,bonusBps:1000}:
    trigger==='on_hit'?{kind:'damage',damage:{type:'true',base:75,perRank:0,attackDamageBps:0,abilityPowerBps:0}}:
    trigger==='on_cast'?{kind:'primitive',primitive:{...primitives.find(p=>p.id==='P14')!,castDelayTicks:0}}:{kind:'heal_or_shield',mode:'shield',amount:77,durationTicks:60};
  const w=arena({catalog:customize('B1',{kit:{...base.kit,passive:{name:'Test',description:'Trigger',trigger,cooldownTicks:60,effect}}})});
  const h=w.heroes.B1,e=w.heroes.R1; w.place(e,{x:h.position.x+100,y:h.position.y}); w.fog.refresh();
  if(trigger==='always') {expect(h.stats.armor).toBe(33); return;}
  if(trigger==='on_attack') w.skills.cast(h,{slot:'AA',targetUnitId:e.id});
  if(trigger==='on_hit') { basicAttack(w,h,e); expect(e.maxHp-e.hp).toBeGreaterThan(75); }
  if(trigger==='on_cast') { w.skills.cast(h,{slot:'Q',targetPos:e.position}); expect(h.stealth).toBeGreaterThan(0); }
  if(trigger==='on_damage_taken') w.damage(e,h,25,'physical','attack');
  if(trigger==='on_takedown') w.damage(h,e,99999,'true');
  if(trigger==='periodic') advance(w,1);
  expect(h.passiveAt).toBeGreaterThan(0);
  if(effect.kind==='heal_or_shield') expect(h.shield).toBe(77);
});


it('derives the ten highlight categories from kills, objectives, towers and contracts in replay order', () => {
  const w=arena({recordReplay:true}), h=w.heroes.B1, ally=w.heroes.B2, p={...h.position};
  w.later(1,()=>{
    for(const foe of w.teams.red) {
      w.place(foe,p);
      if(foe!==w.heroes.R1) w.damage(ally,foe,10,'true');
      w.damage(h,foe,10000,'true');
    }
    w.damage(h,w.units.get('red-mid-outer')!,99999,'true');
    for(const m of w.monsters.filter(m=>m.kind==='baron' || m.kind==='elemental_dragon')) {
      m.hp=m.maxHp; w.space.update(m);
      w.damage(w.heroes.R1,m,m.maxHp-10,'true'); w.damage(h,m,12,'true');
    }
  });
  const seats=controller((id,ctx)=>{
    if(!ctx.tick && id==='B1') return {commsOp:{kind:'PROPOSE',intent:'PUSH_TOWER',rallyPos:p,etaTicks:10,invitedSeats:['B2']}};
    const c=ctx.comms.activeContract;
    return id==='B2' && c?.status==='PENDING'?{commsOp:{kind:'ACK',proposalId:c.proposalId,readyInTicks:1}}:{};
  });
  advance(w,3,seats);
  const replay=MatchReplayPackageSchema.parse(w.output().replay);
  expect(new Set(replay.highlights.map(m=>m.kind))).toEqual(new Set(['first_blood','solo_kill','multi_kill','teamfight','ace','tower','dragon','baron','steal','contract']));
  expect(replay.highlights.filter(m=>m.kind==='ace')).toHaveLength(1);
});


it('keeps host scheduling telemetry out of canonical seeded replay bytes', () => {
  function run(elapsedMs:number) {
    const w=arena({recordReplay:true,maxTicks:205});
    advance(w,205,{onTick:()=>({action:{},elapsedMs,fuelUsed:37})});
    return w.output();
  }
  const fast=run(0), delayed=run(35);
  expect(delayed.telemetry.seats.B1.cpu.peakMs).toBe(35);
  expect(delayed.telemetry.seats.B1.faults).toEqual([]);
  expect(delayed.finalStateHash).toBe(fast.finalStateHash);
  expect(delayed.replay).toEqual(fast.replay);
  const stats=delayed.replay!.events.filter(e=>e.kind==='hero_stats' && e.tick===200);
  expect(stats).toHaveLength(10); expect(stats.every(e=>e.kind==='hero_stats' && e.fuelUsed===37)).toBe(true);
});


it('debounces intents independently per seat against the last emitted tag and tick', () => {
  const w = arena();
  advance(w, 61, controller((seat, ctx) => {
    if (seat === 'B1') return { intentTag: ctx.tick < 40 ? (ctx.tick % 2 ? 'attack' : 'push') : 'attack' };
    return seat === 'R3' && ctx.tick >= 7 ? { intentTag: ctx.tick < 9 ? 'farm' : 'ward' } : {};
  }));
  expect(w.events.filter(e => e.kind === 'intent').map(e => [e.seatId, e.tick, e.intentTag]))
    .toEqual([['B1', 1, 'push'], ['R3', 8, 'farm'], ['B1', 22, 'attack'], ['R3', 28, 'ward']]);
});

it('locks movement and all casts for a 60-tick teleport and lands on the target’s current position', () => {
  const w = arena(), h = w.heroes.B1, start = {...h.position};
  const ward = w.deploy(h, 'control', {x: 8100, y: 8100}, 100, 1000);
  h.summoners[1].spell = 'teleport';
  advance(w, 1, controller(id => id === h.id ? {move: {mode: 'step_dir', dir: {x: 1, y: 0}},
    cast: {slot: 'SUMMONER_2', targetUnitId: ward.id}} : {}));
  expect(w.observation('B1').self).toMatchObject({teleportTicksRemaining: 60, grounded: false});
  expect([h.teleportStart, h.teleportAt, h.pose]).toEqual([1, 61, 'channel']);
  w.place(w.heroes.R1, {x: start.x + 70, y: start.y}); w.fog.refresh();
  for (const slot of ['AA','Q','SUMMONER_1','WARD'] as const)
    expect(w.skills.cast(h, {slot, targetUnitId: 'R1'})).toBe(false);
  advance(w, 59, controller(id => id === h.id ? {move: {mode:'recall'}, cast:{slot:'Q'}} : {}));
  expect(h.position).toEqual(start);
  expect([h.pose, h.recallAt, w.observation('B1').self.teleportTicksRemaining]).toEqual(['channel', 0, 1]);
  w.place(ward, {x: 8300, y: 8200}); advance(w, 1);
  expect(h.position).toEqual(ward.position);
  expect(w.observation('B1').self.teleportTicksRemaining).toBe(0);
  expect(h.teleportTarget).toBeNull();
});

it.each(['damage', 'stun', 'silence', 'lost target', 'death'] as const)('interrupts teleport on %s', cause => {
  const w = arena(), h = w.heroes.B1, start = {...h.position};
  h.summoners[1].spell = 'teleport';
  const ward = w.deploy(h, 'control', {x:8100, y:8100}, 100, 1000);
  expect(w.skills.cast(h, {slot:'SUMMONER_2', targetUnitId:ward.id})).toBe(true);
  advance(w, 20);
  if (cause === 'damage' || cause === 'death') w.damage(w.heroes.R1, h, cause === 'damage' ? 1 : h.hp, 'true');
  if (cause === 'stun') h.stunned = w.tick + 3;
  if (cause === 'silence') h.silenced = w.tick + 3;
  if (cause === 'lost target') w.damage(w.heroes.R1, ward, ward.hp, 'true');
  advance(w, 1);
  expect(w.observation('B1').self.teleportTicksRemaining).toBe(0);
  expect(h.teleportTarget).toBeNull();
  advance(w, 40); expect(h.position).toEqual(start);
});

it('enforces asymmetric Baron/Dragon pit river mouths and over-the-wall Flash+Smite steals', () => {
  const w = arena(), { baron, dragon } = RIFT_MAP_SPEC.pits;
  expect(w.nav.isWalkable(baron.center)).toBe(true);
  expect(w.nav.isWalkable(dragon.center)).toBe(true);
  // Direct walkable river entrances: Blue -> Baron mouth (SSW/SE), Red -> Dragon mouth (NNE/NW).
  expect(w.nav.clear({ x: 3900, y: 11500 }, baron.center)).toBe(true);
  expect(w.nav.clear({ x: 4750, y: 11450 }, baron.center)).toBe(true);
  expect(w.nav.clear({ x: 12100, y: 4500 }, dragon.center)).toBe(true);
  expect(w.nav.clear({ x: 11250, y: 4550 }, dragon.center)).toBe(true);

  const baronUnit = w.monsters.find(m => m.kind === 'baron')!;
  const dragonUnit = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  baronUnit.hp = baronUnit.maxHp = 6000; w.place(baronUnit, baron.center);
  dragonUnit.hp = dragonUnit.maxHp = 3000; w.place(dragonUnit, dragon.center);

  // Red jungler behind Baron NE back-wall: blocked from walking straight in, detours around mouth, and Flashes cleanly into immediate 550-range Smite.
  const redRear = { x: 5190, y: 12500 };
  expect(w.nav.isWalkable(redRear)).toBe(true);
  expect(w.nav.clear(redRear, baron.center)).toBe(false);
  expect(w.nav.findPath(redRear, baron.center).length).toBeGreaterThan(1);
  const redJungler = w.heroes.R2;
  redJungler.summoners[0].spell = 'flash'; redJungler.summoners[0].cooldownTicks = 0;
  redJungler.summoners[1].spell = 'smite'; redJungler.summoners[1].cooldownTicks = 0;
  w.place(redJungler, redRear);
  expect(w.skills.cast(redJungler, { slot: 'SUMMONER_1', targetPos: baron.center })).toBe(true);
  expect(w.nav.isWalkable(redJungler.position)).toBe(true);
  expect(distance2(redJungler.position, baron.center)).toBeLessThanOrEqual(550 ** 2);
  expect(w.skills.cast(redJungler, { slot: 'SUMMONER_2', targetUnitId: baronUnit.id })).toBe(true);
  expect(baronUnit.hp).toBeLessThan(baronUnit.maxHp);

  // Blue jungler behind Dragon SW back-wall: blocked from walking straight in, detours around mouth, and Flashes cleanly into immediate 550-range Smite.
  const blueRear = { x: 10810, y: 3500 };
  expect(w.nav.isWalkable(blueRear)).toBe(true);
  expect(w.nav.clear(blueRear, dragon.center)).toBe(false);
  expect(w.nav.findPath(blueRear, dragon.center).length).toBeGreaterThan(1);
  const blueJungler = w.heroes.B2;
  blueJungler.summoners[0].spell = 'flash'; blueJungler.summoners[0].cooldownTicks = 0;
  blueJungler.summoners[1].spell = 'smite'; blueJungler.summoners[1].cooldownTicks = 0;
  w.place(blueJungler, blueRear);
  expect(w.skills.cast(blueJungler, { slot: 'SUMMONER_1', targetPos: dragon.center })).toBe(true);
  expect(w.nav.isWalkable(blueJungler.position)).toBe(true);
  expect(distance2(blueJungler.position, dragon.center)).toBeLessThanOrEqual(550 ** 2);
  expect(w.skills.cast(blueJungler, { slot: 'SUMMONER_2', targetUnitId: dragonUnit.id })).toBe(true);
  expect(dragonUnit.hp).toBeLessThan(dragonUnit.maxHp);
});

it('slides deterministically along angled obstacles during step_dir instead of freezing', () => {
  const w = arena(), h = w.heroes.B1;
  // Place hero just SW of blue-ridge angled wall ([3100,8000] -> [3400,7860] -> [4100,8290]) and step NE into the wall.
  const start = w.nav.outsideWall({ x: 3650, y: 8050 });
  w.place(h, start);
  advance(w, 20, controller(id => id === 'B1' ? { move: { mode: 'step_dir', dir: { x: 2, y: 3 } } } : {}));
  expect(w.nav.isWalkable(h.position)).toBe(true);
  expect(distance2(h.position, start)).toBeGreaterThan(220 ** 2);
  expect(h.destination).toBeNull();

  // Also test diagonal staircase wall created by addWall at 45° where axis-aligned steps into the wall are blocked.
  const w2 = arena(), kiter = w2.heroes.B1;
  w2.nav.addWall({ x: 7800, y: 8200 }, { x: 8200, y: 7800 }, 90);
  const nearWall = w2.nav.outsideWall({ x: 7980, y: 8020 });
  w2.place(kiter, nearWall);
  advance(w2, 18, controller(id => id === 'B1' ? { move: { mode: 'step_dir', dir: { x: 3, y: 2 } } } : {}));
  expect(w2.nav.isWalkable(kiter.position)).toBe(true);
  expect(distance2(kiter.position, nearWall)).toBeGreaterThan(150 ** 2);
});

it('snaps findPath endpoints inside obstacles to the nearest walkable edge and moves cleanly', () => {
  const w = arena(), h = w.heroes.B1;
  const start = { x: 2850, y: 8250 }, insideRock = { x: 3600, y: 8250 };
  expect(w.nav.isWalkable(insideRock)).toBe(false);
  const expectedGoal = w.nav.outsideWall(insideRock);
  const route = w.nav.findPath(start, insideRock);
  expect(route.length).toBeGreaterThan(0);
  expect(route.at(-1)).toEqual(expectedGoal);
  let prev = start;
  for (const wp of route) { expect(w.nav.clear(prev, wp)).toBe(true); prev = wp; }

  w.place(h, start);
  advance(w, 90, controller(id => id === 'B1' ? { move: { mode: 'path_to', target: insideRock } } : {}));
  expect(w.nav.isWalkable(h.position)).toBe(true);
  expect(distance2(h.position, expectedGoal)).toBeLessThanOrEqual(40 ** 2);

  // Starting inside an obstacle also snaps out cleanly on the first leg.
  const escape = w.nav.findPath(insideRock, { x: 4600, y: 8250 });
  expect(escape.length).toBeGreaterThan(0);
  expect(w.nav.isWalkable(escape[0]!)).toBe(true);
  expect(escape.at(-1)).toEqual({ x: 4600, y: 8250 });
});

it('derives fountain bounds from RIFT_MAP_SPEC, keeps ctx.nav.findPath side-effect free, and unsticks heroes from newly spawned walls', () => {
  // 1. Dynamic fountain lookup matches RIFT_MAP_SPEC.bases (1620 / 14380, radius 560).
  const wf = arena();
  wf.place(wf.heroes.B1, RIFT_MAP_SPEC.bases.blue.fountain.center);
  wf.place(wf.heroes.B2, { x: 1000, y: 1000 });
  wf.place(wf.heroes.R1, RIFT_MAP_SPEC.bases.red.fountain.center);
  wf.place(wf.heroes.R2, { x: 15000, y: 15000 });
  expect([wf.inFountain(wf.heroes.B1), wf.inFountain(wf.heroes.B2), wf.inFountain(wf.heroes.R1), wf.inFountain(wf.heroes.R2)])
    .toEqual([true, false, true, false]);

  // 2. Extra read-only ctx.nav.findPath calls in player sandboxes never mutate route/approach caches or finalStateHash.
  const runWithExtraQueries = (extraQueries: boolean) => {
    const baseSeats = benchmarkRequest({ maxTicks: 420 }).seats;
    const w = new RiftWorld(benchmarkRequest({ maxTicks: 420 }));
    while (w.step({
      onTick(id, ctx) {
        if (extraQueries && id === 'R1' && ctx.tick % 20 === 0) {
          ctx.nav.findPath({ x: 2600, y: 8200 }, RIFT_MAP_SPEC.pits.baron.center);
          ctx.nav.findPath({ x: 6400, y: 4400 }, RIFT_MAP_SPEC.pits.dragon.center);
          ctx.nav.findPath(ctx.self.position, RIFT_MAP_SPEC.bases.blue.fountain.center);
        }
        return baseSeats.onTick(id, ctx);
      },
    })) { /* run match */ }
    return w.output().finalStateHash;
  };
  expect(runWithExtraQueries(true)).toBe(runWithExtraQueries(false));

  // 3. Spawning a dynamic wall directly on top of a hero allows immediate multi-tick escape instead of freezing.
  for (const mode of ['path_to', 'step_dir'] as const) {
    const wu = arena(), h = wu.heroes.R1;
    wu.place(h, { x: 7900, y: 8000 });
    wu.nav.addWall({ x: 7900, y: 7700 }, { x: 7900, y: 8300 }, 120);
    expect(wu.nav.isWalkable(h.position)).toBe(false);
    advance(wu, 8, controller(id => id !== 'R1' ? {} : mode === 'path_to'
      ? { move: { mode: 'path_to', target: { x: 8400, y: 8000 } } }
      : { move: { mode: 'step_dir', dir: { x: 0, y: 1 } } }));
    expect(wu.nav.isWalkable(h.position)).toBe(true);
  }
});
