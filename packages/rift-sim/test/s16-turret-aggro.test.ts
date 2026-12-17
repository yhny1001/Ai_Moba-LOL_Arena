import { expect, it } from 'vitest';
import { changeFocus, spawnMinion, towerTarget, updateBattlefield } from '../src/battlefield.js';
import { shield } from '../src/combat.js';
import { controller, statParityArena } from './fixtures.js';

function siege() {
  const { w } = statParityArena('darius','lux');
  const attacker = w.heroes.B1, defender = w.heroes.R1;
  const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
  const at = (offset: number) => ({x:tower.position.x-offset,y:tower.position.y});
  w.tick = 101;
  w.place(defender,at(850));
  w.place(attacker,at(800));
  const soldier = spawnMinion(w,'blue','mid','siege',at(300));
  updateBattlefield(w);
  expect(tower.target).toBe(soldier);
  return { w, attacker, defender, tower, soldier, at, pair:attacker.index*10+defender.index };
}

it('requires positive HP damage after shields, including on the exact 800 / 850 boundaries', () => {
  const {w,attacker,defender,tower,soldier,pair} = siege();
  shield(w,defender,defender,50,80);
  expect(w.damage(attacker,defender,50,'true','spell')).toBe(0);
  expect(w.aggroMatrix[pair]).toBe(0);
  expect(tower.target).toBe(soldier);
  expect(w.damage(attacker,defender,1,'true','effect')).toBe(1);
  expect(w.aggroMatrix[pair]).toBe(w.tick+40);
  expect(tower.target).toBe(attacker);
});

it.each(['attack','spell','effect'] as const)('an outside %s cannot preload a call for a later walk-in', hit => {
  const {w,attacker,defender,tower,soldier,pair,at} = siege();
  w.place(attacker,at(801));
  w.damage(attacker,defender,1,'true',hit);
  expect(w.aggroMatrix[pair]).toBe(0);
  w.place(attacker,at(799)); w.tick++; updateBattlefield(w);
  expect(towerTarget(w,tower)).toBe(soldier);
});

it('clears the call on exit even if the same attacker walks back in within 40 ticks', () => {
  const {w,attacker,defender,tower,soldier,pair,at} = siege();
  w.damage(attacker,defender,2,'true','attack');
  expect(tower.target).toBe(attacker);
  w.place(attacker,at(801)); w.tick++; updateBattlefield(w);
  expect(w.aggroMatrix[pair]).toBe(0);
  w.place(attacker,at(799)); w.tick++;
  expect(towerTarget(w,tower)).toBe(soldier);
  w.damage(attacker,defender,2,'true','spell');
  expect(tower.target).toBe(attacker);
});

it('ignores deferred settlements and defenders outside 850, but responds immediately to lethal damage', () => {
  const {w,attacker,defender,tower,soldier,at} = siege();
  w.damage(attacker,defender,10,'true','deferred');
  expect(tower.target).toBe(soldier);
  w.place(defender,at(851)); w.damage(attacker,defender,10,'true','effect');
  expect(tower.target).toBe(soldier);
  w.place(defender,at(850)); w.damage(attacker,defender,defender.hp,'true','effect');
  expect(defender.hp).toBe(0);
  expect(tower.target).toBe(attacker);
});

it('records and clears calls independently at overlapping nexus turrets', () => {
  const {w,attacker,defender,pair} = siege();
  const a = w.turrets.find(s => s.id==='red-gate-1')!, b = w.turrets.find(s => s.id==='red-gate-2')!;
  const dx=b.position.x-a.position.x, dy=b.position.y-a.position.y, d=Math.hypot(dx,dy);
  const along=(n:number) => ({x:Math.round(a.position.x+n*dx/d),y:Math.round(a.position.y+n*dy/d)});
  const cover=spawnMinion(w,'blue','mid','siege',along(d/2));
  w.place(defender,along(d/2)); w.place(attacker,along(-450));
  w.damage(attacker,defender,5,'true','attack');
  expect(a.target).toBe(attacker);
  w.place(attacker,along(d/2));
  expect(towerTarget(w,b)).toBe(cover);
  w.damage(attacker,defender,5,'true','attack');
  expect(b.target).toBe(attacker);
  w.place(attacker,along(d+450));
  expect(w.aggroMatrix[pair]).toBeGreaterThan(w.tick);
  w.place(attacker,along(d/2));
  expect(towerTarget(w,a)).toBe(cover);
  expect(towerTarget(w,b)).toBe(attacker);
});

it('forgets a second diver who leaves while the first diver still owns the lock', () => {
  const {w,attacker,defender,tower,soldier,at} = siege();
  const second = w.heroes.B2;
  w.place(second,at(700));
  w.damage(attacker,defender,1,'true','spell');
  w.damage(second,defender,1,'true','effect');
  expect(tower.target).toBe(attacker);
  w.place(second,at(805));
  w.place(second,at(700)); w.place(attacker,at(805)); w.tick++; updateBattlefield(w);
  expect(towerTarget(w,tower)).toBe(soldier);
});


it('clears a call in the frame that allied collision pushes the diver from 795 to 808, before a 791 re-entry', () => {
  const {w,attacker,defender,tower,soldier,pair,at} = siege();
  w.place(attacker,at(795)); w.place(w.heroes.B2,at(761));
  w.damage(attacker,defender,1,'true','spell');
  expect(tower.target?.id).toBe(attacker.id);
  expect(w.turretCalls.get(pair)?.has(tower)).toBe(true);
  w.step();
  expect(attacker.position).toEqual(at(808));
  expect(w.turretCalls.has(pair)).toBe(false);
  expect(w.aggroMatrix[pair]).toBe(0);
  w.place(w.heroes.B2,at(1600));
  w.step(controller(id => id===attacker.seatId ? {move:{mode:'path_to',target:at(791)}} : {}));
  expect(attacker.position).toEqual(at(791));
  expect(tower.target?.id).toBe(soldier.id);
});

it('also clears a call on the frame a teleport lands outside turret range', () => {
  const {w,attacker,defender,tower,soldier,pair} = siege();
  w.damage(attacker,defender,1,'true','spell');
  attacker.teleportStart=w.tick; attacker.teleportAt=w.tick+1;
  attacker.teleportTarget=w.turrets.find(t=>t.id==='blue-mid-outer')!;
  w.step();
  expect(attacker.teleportAt).toBe(0);
  expect(w.turretCalls.has(pair)).toBe(false);
  expect(tower.target?.id).toBe(soldier.id);
});

it('drops the call between a Flash to 815 and a walk back to 798 in the same step', () => {
  const {w,attacker,defender,tower,soldier,pair,at} = siege();
  w.place(attacker,at(795));
  w.damage(attacker,defender,1,'true','spell');
  expect(w.turretCalls.get(pair)?.get(tower)).toBe(141);
  expect(tower.target?.id).toBe(attacker.id);
  w.step(controller(id => id===attacker.seatId ? {
    cast:{slot:'SUMMONER_1',targetPos:at(815)}, move:{mode:'step_dir',dir:{x:1000,y:0}},
  } : {}));
  expect(attacker.summoners[0].cooldownTicks).toBeGreaterThan(0);
  expect(attacker.position).toEqual(at(798));
  expect(w.turretCalls.has(pair)).toBe(false);
  expect(w.aggroMatrix[pair]).toBe(0);
  expect(tower.target?.id).toBe(soldier.id);
});

it('releases an ordinary champion lock on movement even when no defender has called', () => {
  const {w,attacker,tower,soldier,at}=siege();
  w.place(soldier,at(1200)); w.tick=tower.nextAttack; updateBattlefield(w);
  expect(tower.target?.id).toBe(attacker.id);
  expect(w.turretCalls.size).toBe(0);
  w.place(soldier,at(400));
  w.place(attacker,at(1500)); w.place(attacker,at(790));
  expect(tower.target?.id).toBe(soldier.id);
});

it('deletes only the dead attacker’s calls immediately, before another battlefield update', () => {
  const {w,attacker,defender,pair,at,tower} = siege();
  const ally=w.heroes.B2, second=w.heroes.R2;
  w.place(ally,at(745)); w.place(second,at(700));
  for (const victim of [defender,second]) w.damage(attacker,victim,1,'true','spell');
  w.damage(ally,defender,1,'true','spell');
  expect(w.turretCalls.size).toBe(3);
  w.damage(null,attacker,attacker.hp,'true','effect');
  expect(attacker.hp).toBe(0);
  expect(w.turretCalls.has(pair)).toBe(false);
  expect(w.aggroMatrix[pair]).toBe(0);
  expect([...w.turretCalls.keys()]).toEqual([ally.index*10+defender.index]);
  expect(w.turretCalls.values().next().value?.get(tower)).toBe(w.tick+40);
});

it('hashes only live tower calls, independently of insertion order and final coordinates', () => {
  const a=siege(), b=siege();
  b.w.place(b.attacker,b.at(801));
  for (const s of [a,b]) {
    s.w.damage(s.attacker,s.defender,1,'true','spell');
    s.w.place(s.attacker,s.at(800));
  }
  expect(a.w.finalStateHash).not.toBe(b.w.finalStateHash);
  a.w.tick+=40; b.w.tick+=40;
  expect(a.w.finalStateHash).not.toBe(b.w.finalStateHash);
  changeFocus(a.tower,a.soldier);
  expect(a.w.finalStateHash).toBe(b.w.finalStateHash);
  const gates=a.w.turrets.filter(t=>t.id.startsWith('red-gate-'));
  function calls(reverse: boolean) {
    a.w.turretCalls.clear();
    for (const pair of reverse ? [15,5] : [5,15]) {
      a.w.turretCalls.set(pair,new Map((reverse ? [...gates].reverse() : gates).map(t=>[t,a.w.tick+pair+t.index])));
    }
    return a.w.finalStateHash;
  }
  expect(calls(false)).toBe(calls(true));
  a.w.turretCalls.get(5)!.set(gates[0]!,a.w.tick+1);
  expect(a.w.finalStateHash).not.toBe(calls(false));
});

it('distinguishes identical live calls when the turret will fire at different heroes', () => {
  const a=siege(), b=siege();
  for (const state of [a,b]) {
    const {w,attacker,defender,at}=state, second=w.heroes.B2;
    w.place(attacker,at(state===a ? 760 : 805)); w.place(second,at(675));
    w.damage(attacker,defender,1,'true','spell');
    w.damage(second,defender,1,'true','spell');
    w.place(attacker,at(760)); w.damage(attacker,defender,1,'true','spell');
    w.step();
  }
  const calls=(s:ReturnType<typeof siege>) => [...s.w.turretCalls].map(([pair,m])=>[pair,m.get(s.tower)]).sort();
  expect(calls(a)).toEqual(calls(b));
  expect([a.tower.target?.id,b.tower.target?.id]).toEqual(['B1','B2']);
  expect(a.tower.nextAttack).toBe(b.tower.nextAttack);
  expect(a.w.finalStateHash).not.toBe(b.w.finalStateHash);
  changeFocus(b.tower,b.attacker);
  expect(a.w.finalStateHash).toBe(b.w.finalStateHash);
  changeFocus(b.tower,b.w.heroes.B2);
  const shotTick = a.tower.nextAttack;
  for (const s of [a,b]) while (s.w.tick < shotTick - 1) s.w.step();
  expect(a.attacker.hp).toBe(b.attacker.hp);
  expect(a.w.heroes.B2.hp).toBe(b.w.heroes.B2.hp);
  a.w.step(); b.w.step();
  expect(a.attacker.hp).toBeLessThan(b.attacker.hp);
  expect(a.w.heroes.B2.hp).toBeGreaterThan(b.w.heroes.B2.hp);
});

it('hashes the next shot and the battlefield scan that schedules it', () => {
  const {w,tower}=siege(), hash=w.finalStateHash;
  tower.nextAttack++;
  expect(w.finalStateHash).not.toBe(hash);
  tower.nextAttack--; w.nextTurretScan++;
  expect(w.finalStateHash).not.toBe(hash);
});

it('freezes and protects an allied minion during a Teleport channel and unfreezes on arrival', () => {
  const {w, attacker, defender} = siege();
  w.tick = 12_000;
  const anchorPos = {x: 6200, y: 6200};
  const anchor = spawnMinion(w, 'blue', 'mid', 'melee', anchorPos);
  spawnMinion(w, 'blue', 'mid', 'melee', {x: 6210, y: 6205});
  w.place(attacker, {x: 1620, y: 1620});
  attacker.summoners[1] = {spell: 'teleport', cooldownTicks: 0};
  const hpBefore = anchor.hp;

  w.step(controller(id => id === attacker.seatId ? {cast: {slot: 'SUMMONER_2', targetUnitId: anchor.id}} : {}));
  expect(attacker.teleportTarget).toBe(anchor);
  expect(attacker.teleportAt).toBe(w.tick + 60);

  for (let i = 0; i < 60; i++) {
    expect(w.damage(defender, anchor, 9999, 'true', 'spell')).toBe(0);
    expect(anchor.hp).toBe(hpBefore);
    expect(anchor.position).toEqual(anchorPos);
    w.step();
  }
  // On the 60th step after cast, Teleport lands at the frozen minion's exact coordinates and releases protection.
  expect(attacker.teleportAt).toBe(0);
  expect(attacker.position).toEqual(anchorPos);
  expect(w.damage(defender, anchor, 100, 'true', 'spell')).toBe(100);
  w.step();
  expect(anchor.position).not.toEqual(anchorPos);
});
