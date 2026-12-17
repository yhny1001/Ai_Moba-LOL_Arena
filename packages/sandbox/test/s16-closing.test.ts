import { RIFT_MAP_SPEC, SEAT_FUEL_STEPS } from '@arena/protocol';
import type { TickAction, Vec2 } from '@arena/protocol';
import { describe, expect, it } from 'vitest';
import { spawnMinion } from '../../rift-sim/src/battlefield.js';
import type { Hero, Structure } from '../../rift-sim/src/entities.js';
import type { RiftWorld } from '../../rift-sim/src/world.js';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { CLOSING_MODULE_PATH, hasClosingHook, withClosingModule } from '../src/closing.js';
import { createLolBaselineWorkspace, createSdkHelpers, SeatRuntime, SeatWorkspace } from '../src/index.js';

const baseline = createLolBaselineWorkspace().files;
const workspace = withClosingModule(baseline);
const closingSeat = SeatWorkspace.fromFiles(workspace);
const redFountain = RIFT_MAP_SPEC.bases.red.fountain.center;

const toward = (from: Vec2, to: Vec2, d: number) => {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: Math.round(from.x + (to.x - from.x) * d / len), y: Math.round(from.y + (to.y - from.y) * d / len) };
};

function destroy(w: RiftWorld, id: string, tick = w.tick) {
  const s = w.units.get(id) as Structure;
  s.hp = 0;
  if (s.kind === 'inhibitor') { s.respawnAt = tick + 6000; w.fallenInhibitors.add(s); }
  if (s.tier === 'nexus') s.respawnAt = tick + 3600;
  w.fog.recordStructureDestroyed(s.id, s.side, tick);
}

function slay(w: RiftWorld, enemy: Hero, ticks: number) {
  enemy.hp = 0;
  enemy.respawnAt = w.tick + ticks;
  w.place(enemy, redFountain);
}

function lateGame(seat=closingSeat) {
  const { w, h } = lolArena('caitlyn', 'lux', 'maokai');
  w.tick = 40_000;
  h.gold = 0;
  for (const enemy of w.teams.red) w.place(enemy, redFountain);
  for (const id of ['red-mid-outer', 'red-mid-inner']) destroy(w, id);
  const turret = w.units.get('red-mid-inhibitor') as Structure;
  const crystal = w.units.get('red-mid-crystal') as Structure;
  const vm = new SeatRuntime(seat);
  const init = w.observation(h.seatId);
  expect(vm.onMatchStart({ matchId: 'closing', seatId: h.seatId, championId: h.spec.slug,
    myHeroSpec: init.myHeroSpec, playbook: init.playbook }).error).toBeUndefined();
  const spent = { fuel: 0 };
  function turn() {
    w.fog.refresh();
    let action: TickAction = {};
    w.step({ onTick(id, ctx) {
      if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
      const result = vm.onTick(ctx);
      action = result.action;
      spent.fuel = result.fuelUsed ?? 0;
      return result;
    } });
    expect(h.bill.faults).toEqual([]);
    return action;
  }
  function gather(at: Vec2) {
    for (const [i, ally] of w.teams.blue.entries()) w.place(ally, { x: at.x - 90 * (i % 3), y: at.y - 90 * Math.floor(i / 3) });
  }
  return { w, h, turret, crystal, spent, turn, gather, close: () => vm.close() };
}

describe('closing module', () => {
  it('hooks into index.js once and keeps a seat-owned copy', () => {
    expect(hasClosingHook(baseline)).toBe(false);
    expect(hasClosingHook(workspace)).toBe(true);
    expect(workspace['index.js']!.startsWith(baseline['index.js']!)).toBe(true);
    expect(workspace[CLOSING_MODULE_PATH]).toContain('module.exports.wrap');
    const edited = { ...workspace, [CLOSING_MODULE_PATH]: workspace[CLOSING_MODULE_PATH]!.replace('FIT_SHARE = 0.4', 'FIT_SHARE = 0.6') };
    expect(withClosingModule(edited)).toBe(edited);
  });

  it('leaves the seat in charge when every enemy is alive', async () => {
    const { turret, turn, gather, close } = lateGame();
    try {
      gather(toward(turret.position, { x: 0, y: 0 }, 1800));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
    } finally { await close(); }
  });

  it('sieges the inhibitor turret behind its own wave while two enemies are dead', async () => {
    const { w, h, turret, turn, gather, close } = lateGame();
    try {
      slay(w, w.heroes.R1, 2000);
      slay(w, w.heroes.R2, 2000);
      for (let i = 0; i < 4; i++) spawnMinion(w, 'blue', 'mid', 'melee', toward(turret.position, { x: 0, y: 0 }, 500 + i * 40));
      gather(toward(turret.position, { x: 0, y: 0 }, h.stats.attackRange + 60));
      const action = turn();
      expect(action.cast).toMatchObject({ slot: 'AA', targetUnitId: turret.id });
      expect(action.intentTag).toBe('收官拆建筑');
    } finally { await close(); }
  });

  it('waits outside turret range for the wave instead of tanking unescorted shots', async () => {
    const { w, turret, turn, gather, close } = lateGame();
    try {
      slay(w, w.heroes.R1, 2000);
      slay(w, w.heroes.R2, 2000);
      for (let i = 0; i < 4; i++) spawnMinion(w, 'blue', 'mid', 'melee', toward(turret.position, { x: 0, y: 0 }, 3200 + i * 40));
      gather(toward(turret.position, { x: 0, y: 0 }, 2200));
      const action = turn();
      expect(action.intentTag).toBe('收官等兵线');
      const stage = action.move?.mode === 'path_to' ? action.move.target : null;
      expect(stage).not.toBeNull();
      expect(Math.hypot(stage!.x - turret.position.x, stage!.y - turret.position.y)).toBeGreaterThanOrEqual(950);
    } finally { await close(); }
  });

  it.each(['outer', 'inner'])('converts a lead at the first live %s turret only with an escort', async (tier) => {
    const { w, h, turn, gather, close } = lateGame();
    try {
      if (tier === 'inner') destroy(w, 'red-top-outer');
      const tower = w.units.get('red-top-' + tier) as Structure;
      slay(w, w.heroes.R1, 1100);
      slay(w, w.heroes.R2, 1100);
      gather({ x: tower.position.x - h.stats.attackRange, y: tower.position.y });
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      spawnMinion(w, 'blue', 'top', 'siege', { x: tower.position.x - 400, y: tower.position.y });
      expect(turn()).toMatchObject({ cast: { slot: 'AA', targetUnitId: tower.id }, intentTag: '收官拆建筑' });
    } finally { await close(); }
  });

  it('clears a wave pinned far from the gate while the other allies stay in support range', async () => {
    const { w, h, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      destroy(w, 'red-mid-crystal');
      for (const enemy of w.teams.red) slay(w, enemy, 1600);
      const gate = w.units.get('red-gate-1') as Structure;
      const lead = toward(gate.position, { x: 0, y: 0 }, 5030);
      const wave = spawnMinion(w, 'blue', 'mid', 'melee', lead);
      const blocker = spawnMinion(w, 'red', 'mid', 'melee', toward(lead, gate.position, 100));
      wave.target = blocker;
      blocker.target = wave;
      gather(toward(gate.position, lead, 1300));
      for (const spell of Object.values(h.skills)) spell.cooldownTicks = 100;
      w.place(h, toward(lead, gate.position, 550));
      expect(turn()).toMatchObject({ cast: { slot: 'AA', targetUnitId: blocker.id }, intentTag: '收官清兵' });
    } finally { await close(); }
  });

  it('keeps a group at the open gate when two trailing allies can escort a distant wave', async () => {
    const { w, h, turn, gather, close } = lateGame();
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal']) destroy(w, id);
      for (const enemy of w.teams.red.slice(0, 3)) slay(w, enemy, 1600);
      const gate = w.units.get('red-gate-1') as Structure;
      gate.hp = 1400;
      const back = (d: number) => toward(gate.position, RIFT_MAP_SPEC.bases.blue.fountain.center, d);
      gather(back(1700));
      w.place(w.teams.blue.filter(a => a !== h)[0]!, back(6000));
      w.place(w.teams.blue.filter(a => a !== h)[1]!, back(8500));
      spawnMinion(w, 'blue', 'mid', 'siege', back(9000));
      const action = turn();
      expect(action.intentTag).toBe('收官等兵线');
      const destination = action.move?.mode === 'path_to' ? action.move.target : h.position;
      const gap = Math.hypot(destination.x - gate.position.x, destination.y - gate.position.y);
      expect(gap).toBeGreaterThan(900);
      expect(gap).toBeLessThan(2400);
    } finally { await close(); }
  });

  it.each([[3040, 2380], [3040, 2420], [5200, 2380], [5200, 2420]] as const)(
    'escorts a wave %i units out from a distance of %i even when a defender is visible', async (gapToWave, gap) => {
      const { w, h, turn, gather, close } = lateGame();
      try {
        for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-2']) destroy(w, id);
        for (const enemy of w.teams.red.slice(0, 4)) slay(w, enemy, 1600);
        const gate = w.units.get('red-gate-1') as Structure;
        const back = (d: number) => toward(gate.position, RIFT_MAP_SPEC.bases.blue.fountain.center, d);
        gather(back(9600));
        w.place(w.teams.blue.find(a => a !== h)!, back(1200));
        w.place(w.heroes.R5, back(520));
        const wave = spawnMinion(w, 'blue', 'mid', 'melee', back(gapToWave));
        const blocker = spawnMinion(w, 'red', 'mid', 'melee', back(gapToWave - 100));
        wave.target = blocker;
        blocker.target = wave;
        for (const skill of Object.values(h.skills)) skill.cooldownTicks = 100;
        w.place(h, back(gap));
        const action = turn();
        if (gapToWave === 3040)
          expect(action).toMatchObject({ intentTag: '收官清兵', cast: { slot: 'AA', targetUnitId: blocker.id } });
        else expect(action.intentTag).toBe('收官护送兵线');
      } finally { await close(); }
    },
  );

  it('does not send a group to a blocked lane just before the enemy returns', async () => {
    const { w, turret, turn, gather, close } = lateGame();
    try {
      slay(w, w.heroes.R1, 220);
      slay(w, w.heroes.R2, 220);
      const lead = toward(turret.position, { x: 0, y: 0 }, 5000);
      spawnMinion(w, 'blue', 'mid', 'melee', lead);
      spawnMinion(w, 'red', 'mid', 'siege', toward(lead, turret.position, 120));
      gather(toward(turret.position, lead, 1800));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
    } finally { await close(); }
  });

  it('walks onto an exposed inhibitor without waiting for minions', async () => {
    const { w, crystal, spent, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      slay(w, w.heroes.R1, 2000);
      slay(w, w.heroes.R2, 2000);
      gather(toward(crystal.position, { x: 0, y: 0 }, 1600));
      const action = turn();
      expect(action.intentTag).toBe('收官推进');
      expect(action.move?.mode).toBe('path_to');
      expect(spent.fuel).toBeLessThan(SEAT_FUEL_STEPS);
    } finally { await close(); }
  });

  it('checks the final approach against the current dodge without blocking the next tick or an attack',async()=>{
    const seat=closingSeat.withFile('index.js',`
      let blocked=true;
      exports.createAgent=()=>require('./closing').wrap({
        onTick(){return {move:{mode:'stop'},intentTag:'保持距离'};},
        blocksApproach(){const previous=blocked;blocked=false;return previous;}
      });
    `);
    const {w,h,crystal,turn,gather,close}=lateGame(seat);
    try {
      destroy(w,'red-mid-inhibitor');
      slay(w,w.heroes.R1,2000);
      slay(w,w.heroes.R2,2000);
      gather(toward(crystal.position,{x:0,y:0},1600));
      expect(turn().intentTag).toBe('保持距离');
      expect(turn().intentTag).toBe('收官推进');
      gather(toward(crystal.position,{x:0,y:0},h.stats.attackRange));
      expect(turn().cast).toMatchObject({slot:'AA',targetUnitId:crystal.id});
    } finally {await close();}
  });

  it('walks around an ally occupying the structure attack point and then attacks', async () => {
    const { w, h, crystal, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      slay(w, w.heroes.R1, 2000);
      slay(w, w.heroes.R2, 2000);
      const start = { x: crystal.position.x - h.stats.attackRange - 151, y: crystal.position.y };
      gather(start);
      w.place(w.heroes.B2, { x: start.x + 61, y: start.y });
      expect(turn().intentTag).toBe('收官推进');
      let hit: TickAction['cast'];
      for (let i = 0; i < 18 && !hit; i++) hit = turn().cast;
      expect(hit).toMatchObject({slot:'AA',targetUnitId:crystal.id});
    } finally { await close(); }
  });

  it('does not issue a new movement or attack order during a channel', async () => {
    const { w, h, crystal, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      slay(w, w.heroes.R1, 1200);
      slay(w, w.heroes.R2, 1200);
      gather(toward(crystal.position, { x: 0, y: 0 }, 1000));
      h.castLockUntil = w.tick + 20;
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      h.castLockUntil = 0;
      expect(turn().intentTag).toBe('收官推进');
    } finally { await close(); }
  });

  it('chooses the escorted lane when the nearest full turret has no wave', async () => {
    const { w, turret, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-top-outer');
      destroy(w, 'red-top-inner');
      slay(w, w.heroes.R1, 1800);
      slay(w, w.heroes.R2, 1800);
      gather(toward(turret.position, { x: 0, y: 0 }, 1000));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      const top = w.units.get('red-top-inhibitor') as Structure;
      spawnMinion(w, 'blue', 'top', 'siege', toward(top.position, { x: 0, y: 0 }, 500));
      const action = turn();
      expect(action.intentTag).toBe('收官推进');
      const dest = action.move?.mode === 'path_to' && action.move.target;
      expect(dest && Math.hypot(dest.x - top.position.x, dest.y - top.position.y)).toBeLessThan(800);
    } finally { await close(); }
  });

  it('focuses the surviving gate and then stops the old movement order to hit the exposed Nexus', async () => {
    const { w, h, turn, gather, close } = lateGame();
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-1']) destroy(w, id);
      slay(w, w.heroes.R1, 1600);
      slay(w, w.heroes.R2, 1600);
      const gate = w.units.get('red-gate-2') as Structure;
      const nexus = w.units.get('red-nexus') as Structure;
      gather(toward(gate.position, { x: 0, y: 0 }, 500));
      spawnMinion(w, 'blue', 'mid', 'siege', toward(gate.position, { x: 0, y: 0 }, 200));
      expect(turn().cast).toMatchObject({ slot: 'AA', targetUnitId: gate.id });
      destroy(w, gate.id);
      gather(toward(nexus.position, { x: 0, y: 0 }, 550));
      h.destination = { x: 7000, y: 7000 };
      expect(turn()).toMatchObject({
        move: { mode: 'stop' }, cast: { slot: 'AA', targetUnitId: nexus.id }, intentTag: '收官拆建筑',
      });
      expect(h.destination).toBeNull();
    } finally { await close(); }
  });

  it.each(['red-mid-crystal', 'red-gate-1'])('abandons a Nexus push when %s will respawn before arrival', async (shield) => {
    const { w, turn, gather, close } = lateGame();
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-1', 'red-gate-2']) {
        const respawnTime = id.endsWith('crystal') ? 6000 : 3600;
        destroy(w, id, id === shield ? w.tick - respawnTime + 40 : w.tick);
      }
      slay(w, w.heroes.R1, 1600);
      slay(w, w.heroes.R2, 1600);
      gather({ x: 9500, y: 9500 });
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
    } finally { await close(); }
  });

  it('does not count a fifth ally who cannot reach the exposed crystal before the enemy respawns', async () => {
    const { w, crystal, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      crystal.hp = 300;
      slay(w, w.heroes.R1, 350);
      slay(w, w.heroes.R2, 350);
      gather(toward(crystal.position, { x: 0, y: 0 }, 400));
      w.place(w.heroes.B5, RIFT_MAP_SPEC.bases.blue.fountain.center);
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      w.place(w.heroes.B5, toward(crystal.position, { x: 0, y: 0 }, 600));
      expect(turn().intentTag).toBe('收官拆建筑');
    } finally { await close(); }
  });

  it('regroups the first arrivals outside a defended base until the local advantage is real', async () => {
    const { w, h, crystal, turn, gather, close } = lateGame();
    try {
      destroy(w, 'red-mid-inhibitor');
      crystal.hp = 1768;
      for (const skill of Object.values(h.skills)) skill.cooldownTicks = 100;
      slay(w, w.heroes.R1, 1200);
      slay(w, w.heroes.R2, 1200);
      const fromBase = (gap: number) => toward(crystal.position, { x: 0, y: 0 }, gap);
      gather(fromBase(7600));
      w.place(h, fromBase(1650));
      w.place(w.heroes.B5, fromBase(1820));
      w.place(w.heroes.R3, fromBase(100));
      w.place(w.heroes.R4, fromBase(220));
      spawnMinion(w, 'blue', 'mid', 'melee', fromBase(350));
      const regroup = turn();
      expect(regroup).toMatchObject({ intentTag: '收官等队友' });
      const stage = regroup.move?.mode === 'path_to' ? regroup.move.target : null;
      expect(stage).not.toBeNull();
      expect(Math.hypot(stage!.x - crystal.position.x, stage!.y - crystal.position.y)).toBeGreaterThan(1650);
      w.place(w.heroes.R3, redFountain);
      w.place(w.heroes.R4, redFountain);
      expect(turn().intentTag).toBe('收官等队友');
      gather(fromBase(1850));
      expect(turn().intentTag).toBe('收官推进');
    } finally { await close(); }
  });

  it('keeps defenders on an incoming super wave but lets an assembled group finish a base race', async () => {
    const { w, crystal, turn, gather, close } = lateGame();
    try {
      for (const id of ['blue-mid-outer', 'blue-mid-inner', 'blue-mid-inhibitor', 'red-mid-inhibitor']) destroy(w, id);
      slay(w, w.heroes.R1, 1600);
      slay(w, w.heroes.R2, 1600);
      const home = w.units.get('blue-mid-crystal') as Structure;
      const wave = spawnMinion(w, 'red', 'mid', 'super', toward(home.position, crystal.position, 100));
      gather(toward(home.position, crystal.position, 500));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      gather(toward(crystal.position, home.position, 480));
      expect(wave.hp).toBeGreaterThan(0);
      expect(turn().cast).toMatchObject({ slot: 'AA', targetUnitId: crystal.id });
    } finally { await close(); }
  });

  it('reserves a defender for minions at one inhibitor turret without recalling the entire gate push', async () => {
    const { w, h, turn, gather, close } = lateGame();
    try {
      for (const id of ['blue-top-outer', 'blue-top-inner', 'red-mid-inhibitor', 'red-mid-crystal']) destroy(w, id);
      for (const enemy of w.teams.red.slice(0, 3)) slay(w, enemy, 1600);
      const gate = w.units.get('red-gate-1') as Structure;
      const tower = w.units.get('blue-top-inhibitor') as Structure;
      const back = (d: number) => toward(gate.position, tower.position, d);
      gather(back(4700));
      const reserve = w.teams.blue.find(a => a !== h)!;
      w.place(reserve, back(6700));
      spawnMinion(w, 'blue', 'mid', 'siege', back(4600));
      const creep = spawnMinion(w, 'red', 'top', 'siege', toward(tower.position, gate.position, 280));
      creep.target = tower;
      expect(turn().intentTag).toMatch(/^收官/);
      w.place(h, back(7500));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
      w.place(h, back(4700));
      w.place(w.heroes.R5, toward(tower.position, gate.position, 350));
      expect(turn().intentTag ?? '').not.toMatch(/^收官/);
    } finally { await close(); }
  });

  it('lets a wounded seat play its own game and keeps fights the seat already took', async () => {
    const wounded = lateGame();
    try {
      destroy(wounded.w, 'red-mid-inhibitor');
      slay(wounded.w, wounded.w.heroes.R1, 2000);
      slay(wounded.w, wounded.w.heroes.R2, 2000);
      wounded.gather(toward(wounded.crystal.position, { x: 0, y: 0 }, 1600));
      wounded.h.hp = Math.floor(wounded.h.maxHp * 0.3);
      expect(wounded.turn().intentTag ?? '').not.toMatch(/^收官/);
    } finally { await wounded.close(); }
    const brawl = lateGame();
    try {
      destroy(brawl.w, 'red-mid-inhibitor');
      slay(brawl.w, brawl.w.heroes.R1, 2000);
      slay(brawl.w, brawl.w.heroes.R2, 2000);
      brawl.gather(toward(brawl.crystal.position, { x: 0, y: 0 }, 1600));
      const foe = brawl.w.heroes.R3;
      brawl.w.place(foe, toward(brawl.h.position, brawl.crystal.position, brawl.h.stats.attackRange - 100));
      const cast = brawl.turn().cast;
      const aimed = cast?.targetPos ? Math.hypot(cast.targetPos.x - foe.position.x, cast.targetPos.y - foe.position.y) <= 500 : false;
      expect(cast?.targetUnitId === foe.id || aimed).toBe(true);
    } finally { await brawl.close(); }
  });

  it('delegates one defender to a home super wave during a 4-dead window while the remaining squad counter-pushes', async () => {
    const { w, h, crystal, turn, gather, close } = lateGame();
    try {
      for (const id of ['blue-mid-outer', 'blue-mid-inner', 'blue-mid-inhibitor', 'red-mid-inhibitor']) destroy(w, id);
      for (const enemy of w.teams.red.slice(0, 4)) slay(w, enemy, 1800);
      const homeGate = w.units.get('blue-gate-1') as Structure;
      spawnMinion(w, 'red', 'mid', 'super', toward(homeGate.position, crystal.position, 220));
      gather(toward(crystal.position, homeGate.position, 2600));
      w.place(w.heroes.B5, toward(homeGate.position, crystal.position, 350));
      expect(h.seatId).not.toBe('B5');
      expect(turn().intentTag).toBe('收官推进');
    } finally { await close(); }
  });

  it('lets two healthy survivors chip/finish an open gate on a 5-for-0 ACE', async () => {
    const sdkSeat = closingSeat.withFile('closing.js', "module.exports = require('@arena/sdk/closing-core');\n");
    const { w, h, turn, close } = lateGame(sdkSeat);
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-1']) destroy(w, id);
      for (const enemy of w.teams.red) slay(w, enemy, 550);
      for (const fallen of [w.heroes.B3, w.heroes.B4, w.heroes.B5]) {
        fallen.hp = 0;
        fallen.respawnAt = w.tick + 1200;
      }
      const gate2 = w.units.get('red-gate-2') as Structure;
      gate2.hp = 3500;
      spawnMinion(w, 'blue', 'mid', 'siege', toward(gate2.position, { x: 0, y: 0 }, 240));
      w.place(h, toward(gate2.position, { x: 0, y: 0 }, 520));
      w.place(w.heroes.B2, toward(gate2.position, { x: 0, y: 0 }, 420));
      expect(turn()).toMatchObject({ cast: { slot: 'AA', targetUnitId: gate2.id }, intentTag: '收官拆建筑' });
    } finally { await close(); }
  });

  it('rallies bruised high-ground survivors during a zero-threat ACE window, then diverges cleanly by closingPosture when respawns near', async () => {
    const sdkSeat = closingSeat.withFile(
      'closing.js',
      "const core = require('@arena/sdk/closing-core');\nmodule.exports = { wrap(agent) { const wrapped = core.wrap(agent); const orig = wrapped.onTick; wrapped.onTick = function(ctx) { const led = core.inspect(ctx); const res = orig.call(this, ctx); return led && led.canFreeChipGate ? { ...res, intentTag: res.intentTag || '账房可白拆' } : res; }; return wrapped; } };\n",
    );
    const { w, h, close } = lateGame(sdkSeat);
    const vm = new SeatRuntime(sdkSeat);
    const init = w.observation(h.seatId);
    expect(vm.onMatchStart({ matchId: 'closing-posture', seatId: h.seatId, championId: h.spec.slug,
      myHeroSpec: init.myHeroSpec, playbook: init.playbook }).error).toBeUndefined();
    const stepWithPosture = (closingPosture?: 'disciplined_reset' | 'calculated' | 'aggressive_finish') => {
      w.fog.refresh();
      let action: TickAction = {};
      w.step({ onTick(id, ctx) {
        if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
        const patchedCtx = closingPosture ? { ...ctx, playbook: { ...ctx.playbook, closingPosture } } : ctx;
        const result = vm.onTick(patchedCtx);
        action = result.action;
        return result;
      } });
      expect(h.bill.faults).toEqual([]);
      return action;
    };
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-2']) destroy(w, id);
      // Match s6-sdk 28:06 exact respawn profile: R2 12s, R1 16.8s, R3/R4/R5 ~42s
      slay(w, w.heroes.R2, 240);
      slay(w, w.heroes.R1, 336);
      slay(w, w.heroes.R3, 830);
      slay(w, w.heroes.R5, 836);
      slay(w, w.heroes.R4, 880);
      const gate1 = w.units.get('red-gate-1') as Structure;
      spawnMinion(w, 'blue', 'mid', 'siege', toward(gate1.position, { x: 0, y: 0 }, 220));
      w.place(h, toward(gate1.position, { x: 0, y: 0 }, 520));
      h.hp = Math.floor(h.maxHp * 0.22);
      h.recallAt = w.tick + 120;
      w.place(w.heroes.B2, toward(gate1.position, { x: 0, y: 0 }, 420));
      w.heroes.B2.hp = Math.floor(w.heroes.B2.maxHp * 0.22);
      w.place(w.heroes.B4, toward(gate1.position, { x: 0, y: 0 }, 500));
      w.heroes.B4.hp = Math.floor(w.heroes.B4.maxHp * 0.77);
      w.place(w.heroes.B5, toward(gate1.position, { x: 0, y: 0 }, 450));
      w.heroes.B5.hp = Math.floor(w.heroes.B5.maxHp * 0.12);
      w.place(w.heroes.B3, { x: 7324, y: 10195 });

      // 1) During the 12s ACE zero-threat window, even the 22% HP recalling seat breaks recall and hits the escorted gate turret!
      expect(stepWithPosture('disciplined_reset')).toMatchObject({ cast: { slot: 'AA', targetUnitId: gate1.id }, intentTag: '收官拆建筑' });

      // 2) Fast-forward to 3s before R2 respawns (down[0] = 60 <= ZERO_THREAT_BUFFER):
      //    Under disciplined_reset, the bruised high-ground straggler synchronously pulls back instead of feeding solo!
      w.heroes.R2.respawnAt = w.tick + 60;
      expect(stepWithPosture('disciplined_reset').intentTag).toBe('收官同步后撤');

      // 3) Under aggressive_finish (with 3 enemy carries still dead 40s+), the squad keeps racing the exposed base objective!
      w.place(h, toward(gate1.position, { x: 0, y: 0 }, 520));
      expect(stepWithPosture('aggressive_finish')).toMatchObject({ cast: { slot: 'AA', targetUnitId: gate1.id }, intentTag: '收官拆建筑' });
    } finally {
      await vm.close();
      await close();
    }
  });

  it('keeps inspect(ctx) non-null without ctx.sense.public and adds <150 fuel steps when all 5 enemies are alive', async () => {
    const bareVm = new SeatRuntime(SeatWorkspace.fromFiles(baseline));
    const probeSeat = SeatWorkspace.fromFiles(baseline).withFile(
      'closing.js',
      "const core = require('@arena/sdk/closing-core');\nmodule.exports = { wrap(agent) { const w = core.wrap(agent); const o = w.onTick; w.onTick = function(ctx) { const a = core.inspect(ctx); const b = core.inspect(ctx); if (!a || a !== b || typeof a.zeroThreatTicks !== 'number') throw new Error('bad inspect'); const noPub = core.inspect({ ...ctx, sense: { ...ctx.sense, public: undefined } }); if (!noPub || noPub.zeroThreatTicks !== 0 || noPub.enemyAlive !== 5) throw new Error('null inspect'); return o.call(this, ctx); }; return w; } };\n",
    ).withFile('index.js', workspace['index.js']!);
    const probeVm = new SeatRuntime(probeSeat);
    const { w, h, turret, gather, close } = lateGame();
    try {
      gather(toward(turret.position, { x: 0, y: 0 }, 1800));
      w.fog.refresh();
      const obs = w.observation(h.seatId);
      expect(bareVm.onMatchStart({ matchId: 'bare', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: obs.myHeroSpec, playbook: obs.playbook }).error).toBeUndefined();
      expect(probeVm.onMatchStart({ matchId: 'probe', seatId: h.seatId, championId: h.spec.slug, myHeroSpec: obs.myHeroSpec, playbook: obs.playbook }).error).toBeUndefined();
      const ctx = { ...obs, ...createSdkHelpers(obs) };
      const bareRes = bareVm.onTick(ctx);
      const probeRes = probeVm.onTick(ctx);
      expect(probeRes.faultKind, probeRes.error).toBeUndefined();
      expect((probeRes.fuelUsed ?? 0) - (bareRes.fuelUsed ?? 0)).toBeLessThan(150);
      expect(probeRes.fuelUsed ?? 0).toBeLessThan(SEAT_FUEL_STEPS);
    } finally {
      await bareVm.close();
      await probeVm.close();
      await close();
    }
  });

  it('tanks and destroys a full-HP Nexus gate during a late-game 5-man ACE instead of stalling 20s for a distant wave', async () => {
    const { w, h, turn, close } = lateGame();
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-2']) destroy(w, id);
      // 25s+ ACE window (g7 48:29 reproduction)
      for (const enemy of w.teams.red) slay(w, enemy, 540);
      const gate1 = w.units.get('red-gate-1') as Structure;
      const back = (d: number) => toward(gate1.position, RIFT_MAP_SPEC.bases.blue.fountain.center, d);
      // Friendly wave is still 9000 units (~20s) away down mid lane!
      spawnMinion(w, 'blue', 'mid', 'siege', back(9000));
      for (const ally of [h, w.heroes.B2, w.heroes.B4]) {
        ally.maxHp = 2600;
        ally.hp = 2400;
        ally.stats.attackDamage = 320;
        ally.stats.attacksPerThousandTicks = 1350;
        w.place(ally, toward(gate1.position, { x: 0, y: 0 }, ally.stats.attackRange + 50));
      }
      const action = turn();
      expect(action).toMatchObject({ cast: { slot: 'AA', targetUnitId: gate1.id }, intentTag: '收官拆建筑' });
    } finally {
      await close();
    }
  });

  it('delegates a single reserve defender against home super minions when 3 enemies are dead so the other 4 keep pushing', async () => {
    const { w, h, turn, close } = lateGame();
    try {
      for (const id of ['blue-mid-outer', 'blue-mid-inner', 'blue-mid-inhibitor', 'blue-mid-crystal', 'red-mid-inhibitor', 'red-mid-crystal']) {
        destroy(w, id);
      }
      for (const enemy of w.teams.red.slice(0, 3)) slay(w, enemy, 900);
      const redGate = w.units.get('red-gate-1') as Structure;
      const blueGate = w.units.get('blue-gate-1') as Structure;
      const superCreep = spawnMinion(w, 'red', 'mid', 'super', toward(blueGate.position, redGate.position, 220));
      superCreep.target = blueGate;
      spawnMinion(w, 'blue', 'mid', 'siege', toward(redGate.position, blueGate.position, 250));
      // B5 stays home as the single reserve defender; B1..B4 push across the map (>2400 away from redGate initially)
      w.place(w.heroes.B5, toward(blueGate.position, redGate.position, 350));
      for (const pusher of [h, w.heroes.B2, w.heroes.B3, w.heroes.B4]) {
        w.place(pusher, toward(redGate.position, blueGate.position, 3100));
      }
      expect(turn().intentTag).toBe('收官推进');
    } finally {
      await close();
    }
  });

  it('still commits to a 4-dead open-base finish push even when playbook closingPosture is disciplined_reset', async () => {
    const sdkSeat = closingSeat.withFile('closing.js', "module.exports = require('@arena/sdk/closing-core');\n");
    const { w, h, close } = lateGame(sdkSeat);
    const vm = new SeatRuntime(sdkSeat);
    const init = w.observation(h.seatId);
    expect(vm.onMatchStart({ matchId: 'closing-disc-4dead', seatId: h.seatId, championId: h.spec.slug,
      myHeroSpec: init.myHeroSpec, playbook: { ...init.playbook, closingPosture: 'disciplined_reset' } }).error).toBeUndefined();
    try {
      for (const id of ['red-mid-inhibitor', 'red-mid-crystal', 'red-gate-2']) destroy(w, id);
      for (const enemy of w.teams.red.slice(0, 4)) slay(w, enemy, 480);
      const gate1 = w.units.get('red-gate-1') as Structure;
      const back = (d: number) => toward(gate1.position, RIFT_MAP_SPEC.bases.blue.fountain.center, d);
      spawnMinion(w, 'blue', 'mid', 'siege', back(8500));
      // Allies at ~34% HP (<45% disciplined_reset old floor, >=22% finishPush floor) with >=4200 total HP
      for (const ally of [h, w.heroes.B2, w.heroes.B3, w.heroes.B4]) {
        ally.maxHp = 4000;
        ally.hp = 1350;
        ally.stats.attackDamage = 330;
        ally.stats.attacksPerThousandTicks = 1350;
        w.place(ally, toward(gate1.position, { x: 0, y: 0 }, ally.stats.attackRange + 50));
      }
      w.heroes.B2.hp = 1800;
      w.fog.refresh();
      let action: TickAction = {};
      w.step({ onTick(id, ctx) {
        if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
        const result = vm.onTick({ ...ctx, playbook: { ...ctx.playbook, closingPosture: 'disciplined_reset' } });
        action = result.action;
        return result;
      } });
      expect(action).toMatchObject({ cast: { slot: 'AA', targetUnitId: gate1.id }, intentTag: '收官拆建筑' });
    } finally {
      await vm.close();
      await close();
    }
  });
});
