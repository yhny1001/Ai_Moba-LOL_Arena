import { expect, it } from 'vitest';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { spawnMinion } from '../../rift-sim/src/battlefield.js';
import { towerSafety } from '../src/lane-safety.js';
import { SeatRuntime } from '../src/runner.js';
import { createSdkHelpers } from '../src/sdk.js';

it('exposes only pure read-only lookups on host ctx.tactics and runs macroTactics inside contestant workspace', async () => {
  const { w, h } = lolArena('shen','lux','jinx');
  spawnMinion(w,'blue','mid','melee',h.position);
  w.fog.refresh();
  const raw = w.fog.context(h);
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'index.js': `const { macroTactics } = require('./tower-safety');
  exports.createAgent = () => ({onTick(ctx) {
    if (ctx.tactics.waveStatus || ctx.tactics.scoreTeleportAnchors || ctx.tactics.flankCorridors || ctx.tactics.pitTacticalPoints || ctx.tactics.synergyWith || ctx.tactics.findComboWindows) throw Error('host_leak');
    const t = macroTactics(ctx), wave = t.waveStatus('mid');
    const anchors = t.scoreTeleportAnchors(ctx.self.position,'flank');
    const corridors = t.flankCorridors(ctx.self.position);
    const pit = t.pitTacticalPoints('dragon');
    for (const obj of [wave,anchors,anchors[0],anchors[0].position,corridors,corridors[0],corridors[0].pos,
      pit,pit.pitCenter,pit.zoneChokes,pit.zoneChokes[0],pit.ambushBrushes,pit.visionLine]) {
      if (!Object.isFrozen(obj)) throw Error('mutable');
    }
    if (pit.zoneChokes.length < 2 || pit.ambushBrushes.length < 2 || pit.visionLine.length < 2) throw Error('pit');
    if (corridors.some(c => c.angleDeg < 60 || c.angleDeg > 120)) throw Error('angle');
    if (wave.baronEmpoweredCount !== (ctx.tick < 12000 ? 0 : 1)) throw Error('aura');
    if (ctx.tick < 12000 && anchors.some(a => a.kind !== 'turret')) throw Error('early');
    if (ctx.tick >= 12000 && (anchors[0].unitId !== 'deep' || anchors.some(a => a.unitId === 'short'))) throw Error('late');
    return {intentTag:'macro'};
  }});`});
  const minion = raw.sense.minions.find(m => m.side === 'blue')!;
  const ward = {owner:h.seatId, side:h.side, kind:'stealth' as const, position:{x:h.position.x+600,y:h.position.y+600}, visionRadius:900};
  try {
    for (const tick of [11999,12000]) {
      const frame = {...raw, tick, allies: raw.allies.map((a,i) => i ? a : {...a, hp:a.maxHp, baronBuffTicksRemaining:1,
        position:{x:minion.position.x + (tick < 12000 ? 1350 : 1349),y:minion.position.y}}),
        sense:{...raw.sense,wards:[{...ward,id:'deep',ticksRemaining:66},{...ward,id:'short',ticksRemaining:65}]}};
      const step = vm.onTick({...frame,...createSdkHelpers(frame)});
      expect(step.error).toBeUndefined();
      expect(step.action.intentTag).toBe('macro');
      expect(step.fuelUsed).toBeLessThan(1500);
    }
  } finally { await vm.close(); }
});

it('reads the current nearsighted seat projection from a borrowed frame', async () => {
  const { w,h,ally } = lolArena('shen','lux','jinx');
  const distant = {x:h.position.x+2400,y:h.position.y};
  w.place(ally,distant);
  spawnMinion(w,'red','mid','ranged',distant);
  w.fog.refresh();
  const frame = w.fog.borrowed(h);
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'index.js': `const { macroTactics } = require('./tower-safety');
  exports.createAgent = () => ({onTick(ctx) {
    return { intentTag: String(macroTactics(ctx).waveStatus('mid').enemyCount) };
  }});`});
  try {
    expect(vm.onTick(frame)).toMatchObject({action:{intentTag:'1'}});
    w.tick++;
    h.nearsightUntil = w.tick+10;
    w.fog.refresh();
    expect(vm.onTick(frame)).toMatchObject({action:{intentTag:'0'}});
    w.tick+=12;
    w.place(ally,h.position);
    w.fog.refresh();
    expect(vm.onTick(frame)).toMatchObject({action:{intentTag:'0'}});
  } finally { await vm.close(); }
});

it.each(['blue','red'] as const)('measures mirrored mid-lane progress, tower order and travel time for %s', async side => {
  const { w,h,e } = lolArena('shen','lux','jinx');
  const seat = side === 'blue' ? h : e;
  spawnMinion(w,side,'mid','melee',seat.position);
  w.fog.refresh();
  const raw = w.fog.context(seat);
  const unit = raw.sense.minions.find(m => m.side === side)!;
  const turret = {side:side === 'blue' ? 'red' as const : 'blue' as const,hp:100,maxHp:100};
  const along = (n: number) => ({x:side === 'blue' ? n : 16000-n, y:side === 'blue' ? n : 16000-n});
  const outer = {...turret,id:'outer',kind:'turret' as const,tier:'outer' as const,lane:'mid' as const,position:along(8600),
    aggroTargetId:null,platesRemaining:0};
  const inner = {...outer,id:'inner',tier:'inner' as const,position:along(10000)};
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'index.js': `const { macroTactics } = require('./tower-safety');
  exports.createAgent = () => ({onTick(ctx) {
    const wave = macroTactics(ctx).waveStatus('mid');
    return { intentTag: [wave.progressPermille, wave.nextTargetStructureId, wave.etaToEnemyTowerTicks, wave.crashWindow].join(':') };
  }});`});
  try {
    for (const hp of [outer.maxHp,0]) {
      const frame = {...raw,sense:{...raw.sense,minions:[{...unit,position:along(8000)}],structures:[inner,{...outer,hp}]}};
      const step = vm.onTick({...frame,...createSdkHelpers(frame)});
      expect(step.error).toBeUndefined();
      expect(step.action.intentTag).toBe([500, hp ? 'outer' : 'inner', Math.ceil(Math.SQRT2*(hp ? 600 : 2000)/17.5), !!hp].join(':'));
    }
  } finally { await vm.close(); }
});

it('ranks a deep ward above the safe ward only under cover of a minion or tower target', async () => {
  const {w,h} = lolArena('shen','lux','jinx');
  spawnMinion(w,'blue','mid','melee',h.position);
  w.fog.refresh();
  const raw = w.fog.context(h);
  const target = {x:8000,y:8000}, deep = {x:8600,y:8600};
  const tower = {id:'tower',side:'red' as const,kind:'turret' as const,lane:'mid' as const,tier:'outer' as const,
    hp:100,maxHp:100,platesRemaining:0};
  const minion = raw.sense.minions.find(m => m.side === h.side)!;
  const ward = {owner:h.seatId,side:h.side,kind:'control' as const,visionRadius:900,ticksRemaining:null};
  const vm = new SeatRuntime({ 'tower-safety.js': towerSafety, 'index.js': `const { macroTactics } = require('./tower-safety');
  exports.createAgent = () => ({onTick(ctx) {
    const anchors = macroTactics(ctx).scoreTeleportAnchors({x:8000,y:8000},'flank');
    return { intentTag: anchors[0]?.unitId || '' };
  }});`});
  try {
    for (const [gap,locked,first] of [[801,false,'safe'],[800,false,'deep'],[801,true,'deep']] as const) {
      const frame = {...raw,tick:12000,sense:{...raw.sense,
        structures:[{...tower,position:deep,aggroTargetId:locked ? raw.allies[0]!.id : null}],
        minions:[{...minion,position:{x:deep.x+gap,y:deep.y}}],
        wards:[{...ward,id:'deep',position:deep},{...ward,id:'safe',position:target}]}};
      const step = vm.onTick({...frame,...createSdkHelpers(frame)});
      expect(step.error).toBeUndefined();
      expect(step.action.intentTag).toBe(first);
    }
  } finally { await vm.close(); }
});

it('retains unread borrowed hero, ally and wave rows when the world advances', async () => {
  const {w,h,ally} = lolArena('shen','lux','jinx');
  const minion = spawnMinion(w,'blue','mid','melee',h.position);
  w.fog.refresh();
  const frame = w.fog.borrowed(h);
  const vm = new SeatRuntime({'index.js': `let prior;
    exports.createAgent = () => ({ onTick(ctx) {
      if (!prior) { prior=ctx; return {}; }
      if (prior.self.position.x === ctx.self.position.x ||
          prior.allies[0].position.x === ctx.allies[0].position.x ||
          prior.sense.minions[0].position.x === ctx.sense.minions[0].position.x) throw Error('borrowed frame advanced');
      for (const key of ['self','allies','sense']) {
        const d=Object.getOwnPropertyDescriptor(prior,key);
        if (!d.enumerable || d.writable || d.configurable || d.value!==prior[key] || !Object.isFrozen(d.value))
          throw Error('frame descriptor');
      }
      if (!Object.isFrozen(prior) || !Object.isFrozen(prior.sense.minions[0].position)) throw Error('mutable frame');
      return {intentTag:'snapshot'};
    }});`});
  try {
    expect(vm.onTick(frame).error).toBeUndefined();
    w.tick++;
    for (const unit of [h,ally,minion]) w.place(unit,{x:unit.position.x+100,y:unit.position.y});
    w.fog.refresh();
    expect(vm.onTick(frame)).toMatchObject({action:{intentTag:'snapshot'}});
  } finally { await vm.close(); }
});
