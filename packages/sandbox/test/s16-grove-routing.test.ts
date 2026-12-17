import { expect, it } from 'vitest';
import { PlayerObservationSchema, RIFT_MAP_SPEC } from '@arena/protocol';
import { updateBattlefield } from '../../rift-sim/src/battlefield.js';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { createLolBaselineWorkspace, createSdkHelpers, SeatRuntime } from '../src/index.js';

it.each([
  { mature: false, channelTicks: 50 },
  { mature: true, channelTicks: 10 },
])('approaches from 400 units and completes a $channelTicks-tick grove channel', async ({ mature, channelTicks }) => {
  const { w, ally: jungler } = lolArena('lux', 'darius', 'ivern');
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.tick = 1800;
  updateBattlefield(w);
  w.place(jungler, { x: camp.position.x + 400, y: camp.position.y });
  if (mature) jungler.groveReadyAt = new Map([[camp.id, w.tick]]);
  w.fog.refresh();

  const vm = new SeatRuntime(createLolBaselineWorkspace());
  const ctx = w.tickContext('B2');
  try {
    expect(vm.onMatchStart({matchId:'grove', seatId:'B2', championId:'ivern',
      myHeroSpec:ctx.myHeroSpec, playbook:ctx.playbook}).error).toBeUndefined();
    const remaining: number[] = [];
    let smites = 0;
    for (let step = 0; step < 85 && camp.hp; step++) {
      w.step({onTick(id, obs) {
        if (id !== 'B2') return {action:{}, elapsedMs:0};
        const reply = vm.onTick(obs);
        expect(reply.error).toBeUndefined();
        if (step === 0) expect(reply.action.move).toEqual({mode:'path_to',target:camp.position});
        const lock = obs.self.castLockTicksRemaining;
        if (lock) {
          remaining.push(lock);
          expect(reply.action.move).toEqual({mode:'stop'});
          expect(reply.action.cast).toBeUndefined();
          expect(reply.action.instantCast).toBeUndefined();
        }
        if (reply.action.instantCast?.slot === 'SUMMONER_2') {
          const grove = obs.sense.monsters.find(m => m.id === camp.id);
          expect(grove?.groveReadyInTicks).toBeGreaterThan(0);
          expect(reply.action.instantCast.targetUnitId).toBe(camp.id);
          smites++;
        }
        return reply;
      }});
    }
    expect(remaining).toEqual(Array.from({length:channelTicks}, (_, i) => channelTicks - i));
    expect(smites).toBe(mature ? 0 : 1);
    expect(camp.hp).toBe(0);
    expect(jungler.jungleCs).toBe(4);
  } finally { await vm.close(); }
});

it('keeps normal camps for grove interaction and still combats a nearby champion', async () => {
  const { w, ally: jungler, e: enemy } = lolArena('lux','darius','ivern');
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.tick = 1800;
  updateBattlefield(w);
  w.place(jungler, camp.position);
  w.fog.refresh();
  const vm = new SeatRuntime(createLolBaselineWorkspace());
  try {
    const init = w.tickContext('B2');
    expect(vm.onMatchStart({matchId:'grove',seatId:'B2',championId:'ivern',
      myHeroSpec:init.myHeroSpec,playbook:init.playbook}).error).toBeUndefined();
    const choose = () => {
      w.fog.refresh();
      const reply = vm.onTick(w.tickContext('B2'));
      expect(reply.error).toBeUndefined();
      return reply.action;
    };
    camp.hp = 300;
    expect(choose().instantCast?.slot).not.toBe('SUMMONER_2');
    camp.hp = camp.maxHp;
    jungler.nextAttack = w.tick+10;
    expect(['Q','W','E','R']).not.toContain(choose().cast?.slot);
    w.place(enemy, {x:camp.position.x+140,y:camp.position.y});
    const fight = choose();
    expect(fight.cast?.slot).toBe('Q');
    expect(fight.cast?.targetPos).toEqual(enemy.position);
  } finally { await vm.close(); }
});

it('keeps a known growing grove on its observed schedule across the edge of vision', async () => {
  const { w } = lolArena('lux','darius','ivern');
  const obs = PlayerObservationSchema.parse(w.observation('B2'));
  const camps = Object.fromEntries(['blue-gromp','blue-raptors'].map(id => {
    const site = RIFT_MAP_SPEC.camps.find(c => c.id === id)!;
    return [id, {id,kind:site.kind,homeSide:site.side,position:site.position,
      hp:null as number|null,maxHp:null as number|null,respawnTicksRemaining:null}];
  }));
  const frog = camps['blue-gromp']!, birds = camps['blue-raptors']!;
  obs.sense.monsters = [frog,birds];
  obs.self.stats.moveSpeed = 165;
  const vm = new SeatRuntime(createLolBaselineWorkspace().withFile('index.js', `
    const jungle = require('./jungle');
    exports.createAgent = () => ({onTick(ctx) {
      const order = {role:'jungle',side:'blue',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)};
      return {intentTag:jungle(ctx,order)?.id};
    }});
  `));
  try {
    const choose = (tick:number,x:number,y:number) => {
      obs.tick = tick; obs.self.position = {x,y};
      obs.self.summoners[1]!.cooldownTicks = 1552-tick;
      const r = vm.onTick({...obs,...createSdkHelpers(obs)});
      expect(r.error).toBeUndefined();
      return r.action.intentTag;
    };
    Object.assign(frog,{hp:2050,maxHp:2050,groveReadyInTicks:639});
    expect(choose(1104,3355,7651)).toBe(birds.id);
    obs.sense.monsters[0] = {...frog,hp:null,maxHp:null,groveReadyInTicks:undefined};
    expect(choose(1105,3366,7640)).toBe(birds.id);
    // Visible death invalidates the old grove, even if the camp is next seen alive without a mark.
    obs.sense.monsters[0] = {...frog,hp:0,groveReadyInTicks:undefined};
    expect(choose(1106,3366,7640)).toBe(birds.id);
    obs.sense.monsters[0] = {...frog,hp:2050,groveReadyInTicks:undefined};
    expect(choose(1107,3366,7640)).toBe(frog.id);
    obs.sense.monsters[0] = {...frog,hp:2050,groveReadyInTicks:0};
    expect(choose(1108,3366,7640)).toBe(frog.id);
  } finally { await vm.close(); }
});
