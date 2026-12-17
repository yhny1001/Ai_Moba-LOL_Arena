import { expect, it } from 'vitest';
import { lolArena } from '../../packages/rift-sim/test/fixtures.js';
import { SmiteDecisions } from './sample-smite.js';

it.each([
  { dragonHp:1090, losingSideCanExecute:false },
  { dragonHp:900, losingSideCanExecute:true },
])('records the visible Smite window at $dragonHp HP for a 900 versus 1200 contest', ({dragonHp,losingSideCanExecute}) => {
  const {w} = lolArena('lux','darius','diana');
  w.tick = 5999;
  w.step();
  const dragon = w.monsters.find(m=>m.kind==='elemental_dragon')!;
  for (const id of ['B2','R2'] as const) {
    const h = w.heroes[id];
    w.place(h,{x:dragon.position.x+(id==='B2'?-100:100),y:dragon.position.y});
    h.jungleCs = id==='B2' ? 24 : 40;
    h.summoners[1].cooldownTicks = 0;
  }
  dragon.hp = dragonHp;
  w.fog.refresh();
  const audit = new SmiteDecisions(w);
  const seats = audit.wrap({onTick:id=>({elapsedMs:0,action:id==='R2'?
    {instantCast:{slot:'SUMMONER_2',targetUnitId:dragon.id}}:{}})});
  w.step(seats);
  audit.afterStep();
  expect(audit.events).toHaveLength(1);
  const event = audit.events[0]!;
  expect(event).toMatchObject({tick:6001,seat:'B2',opponentSeat:'R2',target:dragon.id,
    finalDecision:{tick:6000,hp:dragonHp,damage:900,canExecute:losingSideCanExecute,ordered:false},
    opponentDecision:{tick:6000,hp:dragonHp,damage:1200,canExecute:true,ordered:true}});
  expect(event.executableFrames.map(f=>f.tick)).toEqual(losingSideCanExecute ? [6000] : []);
});

it.each([
  {lastDistance:560,settlementDistance:536,earlierExecutable:false},
  {lastDistance:900,settlementDistance:960,earlierExecutable:true},
  {lastDistance:1800,settlementDistance:300,earlierExecutable:false},
])('retains settlement candidates at $settlementDistance units after a decision at $lastDistance', ({lastDistance,settlementDistance,earlierExecutable})=>{
  const {w}=lolArena('lux','darius','diana');
  w.tick=5999; w.step();
  const dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
  const h=w.heroes.B2, center={...dragon.position}, audit=new SmiteDecisions(w);
  dragon.hp=500;
  const seats=audit.wrap({onTick:()=>({action:{},elapsedMs:0})});
  const sample=(distance:number)=>{
    w.place(h,{x:center.x+distance,y:center.y}); w.fog.refresh();
    seats.onTick('B2',w.tickContext('B2'));
  };
  sample(earlierExecutable?300:1700);
  w.tick++; sample(lastDistance);
  w.tick++; w.place(h,{x:center.x+settlementDistance,y:center.y});
  w.emit({kind:'epic_objective',tick:w.tick,position:center,monster:'elemental_dragon',monsterId:dragon.id,slayer:'R2',creditedSide:'red',stolen:false});
  w.place(h,{x:center.x+2900,y:center.y});
  audit.afterStep();
  const event=audit.events[0]!;
  expect(event).toMatchObject({tick:6002,seat:'B2',settlementDistance,settlementCandidate:true,
    finalDecision:lastDistance>1500?null:{tick:6001,distance:lastDistance,canExecute:false}});
  expect(event.decisionFrames).toHaveLength(20);
  expect(event.decisionFrames.slice(0,-2)).toEqual(Array(18).fill(null));
  expect(event.executableFrames.map(f=>f.tick)).toEqual(earlierExecutable?[6000]:[]);
});
