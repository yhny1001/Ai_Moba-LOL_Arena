import { expect, it } from 'vitest';
import { LOL_XP_CUMULATIVE_BY_LEVEL, RIFT_MAP_SPEC } from '@arena/protocol';
import { updateBattlefield } from '../src/battlefield.js';
import { mitigated, updateHero } from '../src/combat.js';
import { experience } from '../src/entities.js';
import { buy } from '../src/shop.js';
import { controller, statParityArena } from './fixtures.js';

function spawn() {
  const { w, h, e } = statParityArena('lux', 'zed');
  for (const hero of w.heroList) hero.level = 10;
  const m = w.monsters.find(m => m.kind === 'baron')!;
  w.tick = 23999; updateBattlefield(w); expect(m.hp).toBe(0);
  w.tick++; updateBattlefield(w);
  const at = (dx: number) => ({ x: m.home.x + dx, y: m.home.y });
  return { w, m, h, e, at };
}

it('uses nonlinear level floors, raises current HP by the growth increment during combat and caps at 18', () => {
  const { w, m, h, at } = spawn();
  expect(m).toMatchObject({ level: 11, hp: 17792, maxHp: 17792, armor: 104, magicResist: 67, attackDamage: 351, leashRadius: 955 });
  w.place(h, at(-150)); w.damage(h, m, 2000, 'true');
  for (const hero of w.heroList) hero.level = 18;
  w.tick += 20; updateBattlefield(w);
  expect(m).toMatchObject({ level: 18, hp: 17190, maxHp: 19190, armor: 170, magicResist: 100, attackDamage: 515 });
  expect([mitigated(null, m, 270, 'physical', w.tick), mitigated(null, m, 200, 'magic', w.tick)]).toEqual([100, 100]);
  const spec = w.recorder!.entities.find(e => e.id === m.id);
  expect(spec).toMatchObject({ healthGrowth: [{ tick: 24000, maxHp: 17792 }, { tick: 24020, maxHp: 19190 }] });
});

it('fires every 32 ticks at the nearest hero and splashes only within 220 of each sixth impact', () => {
  const { w, m, h, e, at } = spawn(), edge = w.heroes.R2, back = w.heroes.B3;
  for (const [u, x] of [[h, 50], [e, 270], [edge, 271], [back, -430]] as const) {
    w.place(u, at(x)); u.maxHp = u.hp = 10000; u.stats.armor = u.stats.magicResist = 0;
  }
  w.damage(back, m, 1, 'true'); updateBattlefield(w);
  expect([m.gazeTarget?.id, h.hp, e.hp, edge.hp, back.hp]).toEqual([h.id, 9649, 10000, 10000, 10000]);
  w.tick += 31; updateBattlefield(w); expect(h.hp).toBe(9649);
  for (let n = 1; n <= 5; n++) {
    w.tick = 24000 + 32 * n; updateBattlefield(w);
    if (n < 5) expect(e.hp).toBe(10000);
  }
  expect(e.hp).toBeLessThan(10000); expect(edge.hp).toBe(10000); expect(back.hp).toBe(10000);
  for (const u of [h, e, edge, back]) expect([u.armorStacks, u.grievous]).toEqual([0, 0]);
});

it('halves only the current gaze target’s physical and magic damage, switching on hit and expiring at 15s', () => {
  const { w, m, h, e, at } = spawn();
  w.place(h, at(100)); w.place(e, at(600)); w.damage(e, m, 1, 'true'); updateBattlefield(w);
  expect([w.damage(h, m, 408, 'physical'), w.damage(e, m, 408, 'physical')]).toEqual([100, 200]);
  w.place(h, at(700)); w.tick += 31; updateBattlefield(w);
  expect([m.target?.id, m.gazeTarget?.id]).toEqual([e.id, h.id]);
  w.tick++; updateBattlefield(w);
  expect([w.damage(h, m, 334, 'magic'), w.damage(e, m, 334, 'magic')]).toEqual([200, 100]);
  w.tick += 299; expect(w.damage(e, m, 408, 'physical')).toBe(100);
  w.tick++; expect(w.damage(e, m, 408, 'physical')).toBe(200);
});

it('applies half-point flat corrosion once a second, caps at 50 resistance and clears 8s after leaving', () => {
  const { w, m, h, e, at } = spawn(), safe = w.heroes.R2;
  w.place(h, at(50)); w.place(e, at(955)); w.place(safe, at(956));
  h.maxHp = h.hp = 100000; h.stats.armor = e.stats.armor = e.stats.magicResist = 100;
  w.damage(h, m, 1, 'true'); updateBattlefield(w);
  w.tick += 19; updateBattlefield(w); expect(e.corrosionHalfPoints).toBe(0);
  w.tick++; updateBattlefield(w);
  for (const type of ['physical', 'magic'] as const) expect(mitigated(null, e, 1995, type, w.tick)).toBe(1000);
  for (let i = 0; i < 105; i++) { w.tick += 20; updateBattlefield(w); }
  expect([h.corrosionHalfPoints, e.corrosionHalfPoints, safe.corrosionHalfPoints]).toEqual([100, 100, 0]);
  expect(mitigated(null, e, 300, 'magic', w.tick)).toBe(200);
  w.place(e, at(956)); w.tick += 159; updateHero(w, e); expect(e.corrosionHalfPoints).toBe(100);
  w.tick++; updateHero(w, e); expect([e.corrosionHalfPoints, e.corrosionUntil]).toEqual([0, 0]);
  expect(mitigated(null, e, 300, 'physical', w.tick)).toBe(150);
});

it('holds damage credit through the 3s patience window and 8% healing until full, including re-entry at range 955', () => {
  const { w, m, h, at } = spawn();
  h.hp = h.maxHp = 10000;
  w.place(h, at(955)); w.damage(h, m, 5000, 'true'); updateBattlefield(w);
  expect(m.target?.id).toBe(h.id); expect(m.hp).toBe(12792);
  w.place(h, at(956)); w.tick++; updateBattlefield(w);
  const exit = w.tick; expect(m.target).toBe(null);
  w.tick = exit + 59; updateBattlefield(w); expect([m.hp, m.damageBy.blue]).toEqual([12792, 5000]);
  w.tick++; updateBattlefield(w); expect(m.hp).toBe(14215);
  w.tick += 19; updateBattlefield(w); expect(m.hp).toBe(14215);
  w.tick++; updateBattlefield(w); expect(m.hp).toBe(15638);
  w.place(h, at(955)); w.tick++; w.damage(h, m, 100, 'true'); updateBattlefield(w);
  expect([m.hp, m.damageBy.blue, m.disengagedAt]).toEqual([15538, 5100, -1]);
  w.tick += 40; updateBattlefield(w); expect(m.hp).toBe(15538);
  w.place(h, at(956)); w.tick++; updateBattlefield(w);
  w.tick += 60; updateBattlefield(w); expect([m.hp, w.activeMonsters.has(m)]).toEqual([16961, true]);
  w.tick += 20; updateBattlefield(w); expect([m.hp, m.damageBy.blue, w.activeMonsters.has(m)]).toEqual([17792, 0, false]);
});

it('pays global gold and level-deficit XP once to all five allies, and respawns six minutes later', () => {
  const { w, m, h } = spawn();
  const levels = [11, 10, 9, 7, 5, 13, 14, 14, 14, 13]; // Average level 11.
  w.heroList.forEach((u, i) => { u.level = levels[i]!; });
  w.heroes.B5.hp = 0;
  w.damage(h, m, m.hp, 'true');
  expect(w.teams.blue.map(u => u.gold - 500)).toEqual([250, 150, 150, 150, 150]);
  expect(w.teams.blue.map(u => u.experience)).toEqual([650, 813, 975, 1300, 1300]);
  expect(w.teams.blue.map(u => u.baronBuff)).toEqual([27600, 27600, 27600, 27600, 0]);
  w.tick = 31199; updateBattlefield(w); expect(m.hp).toBe(0);
  w.tick++; updateBattlefield(w); expect(m).toMatchObject({ hp: 17792, attacksInCycle: 0, gazeTarget: null });
});

it('hashes independent pit combat state in deterministic order', () => {
  const { w, m, h } = spawn(), baseline = w.finalStateHash;
  for (const field of ['level', 'hp', 'maxHp', 'attackDamage', 'armor', 'magicResist', 'nextAttack', 'disengagedAt',
    'attacksInCycle', 'nextCorrosion', 'gazeUntil', 'eyeOpenAt'] as const) {
    m[field]++; expect(w.finalStateHash).not.toBe(baseline); m[field]--;
  }
  m.gazeTarget = h; expect(w.finalStateHash).not.toBe(baseline); m.gazeTarget = null;
  h.corrosionHalfPoints++; expect(w.finalStateHash).not.toBe(baseline); h.corrosionHalfPoints--;
  h.corrosionUntil++; expect(w.finalStateHash).not.toBe(baseline); h.corrosionUntil--;
  m.damageBy.red++; expect(w.finalStateHash).not.toBe(baseline); m.damageBy.red--;
  expect(w.finalStateHash).toBe(baseline);
});

it.each([4, 5])('allows a coordinated %i-champion team to kill full-health Baron between 20 and 30 minutes', count => {
  const { w } = statParityArena('jinx', 'lux', 'vi');
  const m = w.monsters.find(m => m.kind === 'baron')!, pit = RIFT_MAP_SPEC.pits.baron.center;
  const squad = w.teams.blue.slice(0, count);
  for (const hero of w.heroList) experience(hero, LOL_XP_CUMULATIVE_BY_LEVEL[12]!, 0);
  for (const [i, hero] of squad.entries()) {
    hero.gold = 7000;
    const items = i === 0 ? ['kraken_slayer', 'infinity_edge'] as const :
      i === 2 ? ['sunfire_aegis', 'thornmail'] as const : ['black_cleaver', 'death_dance'] as const;
    for (const item of items) expect(buy(hero, item, 0)).toBe(true);
    const offset = [[-500, 0], [0, -150], [70, 0], [-120, 80], [40, 160]][i]!;
    w.place(hero, { x: pit.x + offset[0]!, y: pit.y + offset[1]! });
  }
  w.tick = 24 * 1200; updateBattlefield(w); w.fog.refresh();
  expect(m.hp).toBe(m.maxHp);
  const orders = controller((id, ctx) => {
    if (!squad.some(h => h.seatId === id)) return {};
    const boss = ctx.sense.monsters.find(u => u.id === 'baron');
    if (!boss?.hp) return {};
    return { cast: { slot: 'AA', targetUnitId: boss.id }, ...(id === 'B2' && boss.hp <= ctx.self.smiteDamage! &&
      { instantCast: { slot: 'SUMMONER_2', targetUnitId: boss.id } }) };
  });
  const start = w.tick;
  while (m.hp && w.tick < 30 * 1200 && w.step(orders)) { /* Run actual windups, missiles, defenses and retaliation. */ }
  const claim = w.events.find(e => e.kind === 'epic_objective' && e.monster === 'baron');
  expect(claim).toMatchObject({ creditedSide: 'blue', tick: w.tick });
  expect(w.tick).toBeGreaterThan(start); expect(w.tick).toBeLessThan(30 * 1200);
  expect(new Set(w.events.flatMap(e => e.kind === 'cast' && e.slot === 'AA' && e.targetId === 'baron' ? [e.seatId] : [])).size).toBe(count);
  expect(w.heroList.every(h => !h.bill.faults.length)).toBe(true);
});

it('gives Rift Herald 3s patience gradual recovery and 12% max-HP Eye weak-spot procs above 15% HP', () => {
  const { w, h } = statParityArena('vi', 'lux');
  for (const hero of w.heroList) hero.level = 9;
  const herald = w.monsters.find(m => m.kind === 'herald')!;
  w.tick = 18000; updateBattlefield(w);
  expect(herald).toMatchObject({ level: 9, hp: 11718, maxHp: 11718, leashRadius: 750, eyeOpenAt: 0 });
  w.place(h, { x: herald.home.x + 120, y: herald.home.y });
  // First basic attack pops the Eye (12% max HP = 1406 true damage) and puts Eye on 10s (200 tick) CD
  const hpBefore = herald.hp;
  w.damage(h, herald, 100, 'true', 'attack');
  expect(herald.hp).toBe(hpBefore - 100 - Math.round(11718 * 1200 / 10000));
  expect(herald.eyeOpenAt).toBe(18200);
  // Subsequent basic attacks reduce Eye CD by 2.5s (50 ticks) without re-triggering until ready
  const hpMid = herald.hp;
  w.damage(h, herald, 100, 'true', 'attack');
  expect(herald.hp).toBe(hpMid - 100);
  expect(herald.eyeOpenAt).toBe(18150);
  // Stepping outside 750 leash holds HP for 3s (60 ticks) patience before 8%/s gradual regen (zero instant reset)
  w.place(h, { x: herald.home.x + 760, y: herald.home.y });
  const hpOnExit = herald.hp;
  w.tick++; updateBattlefield(w);
  w.tick += 59; updateBattlefield(w);
  expect(herald.hp).toBe(hpOnExit);
  w.tick++; updateBattlefield(w);
  expect(herald.hp).toBe(hpOnExit + Math.round(11718 * 800 / 10000));
  // Below 15% HP, Eye stays closed so Smite fights stay clean
  herald.hp = 1500;
  herald.eyeOpenAt = 0;
  w.place(h, { x: herald.home.x + 120, y: herald.home.y });
  w.damage(h, herald, 100, 'true', 'attack');
  expect(herald.hp).toBe(1400);
  expect(herald.eyeOpenAt).toBe(0);
});

function lockBaron() {
  const state = spawn(), { w, h, m, at } = state;
  w.place(h, at(400)); h.maxHp = h.hp = 100000;
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'START_BARON', rallyPos: m.home, etaTicks: 0, invitedSeats: ['B2'] });
  const pending = w.bus.contracts.blue!;
  expect(pending.request).toMatchObject({ targetId: m.id });
  w.tick++;
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: pending.proposalId, readyInTicks: 0 });
  return state;
}

it('maintains a thirty-second Baron fight through a contested pit entrance and a return to Nashor', () => {
  const { w, h, e, m, at } = lockBaron();
  w.damage(h, m, 1000, 'true');
  for (let i = 0; i < 605; i++) {
    if (i === 250) { w.place(h, at(1100)); w.place(e, at(1250)); }
    if (i >= 250 && i < 365 && i % 20 === 10) w.damage(h, e, 1, 'true');
    if (i === 365) { w.place(h, at(400)); w.damage(h, m, 100, 'true'); }
    expect(w.step()).toBe(true);
    expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  }
  w.place(h, at(1600)); w.step();
  expect(w.bus.contracts.blue).toBeNull();
});

it.each(['blue', 'red'] as const)('closes on the kill frame and releases only the %s slayer side’s cooldown', side => {
  const { w, h, e, m } = lockBaron();
  const cooldown = w.bus.next.B1;
  w.later(1, () => w.damage(side === 'blue' ? h : e, m, 100000, 'true'));
  w.step();
  expect(w.bus.contracts.blue).toBeNull();
  expect(w.bus.next.B1).toBe(side === 'blue' ? w.tick : cooldown);
  const deathTick = w.tick;
  w.step(controller((id, ctx) => id === 'B1' && ctx.tick === deathTick && !ctx.comms.activeContract ?
    { commsOp: { kind: 'PROPOSE', intent: 'PUSH_TOWER', rallyPos: m.home, etaTicks: 0, invitedSeats: ['B2'] } } : {}));
  expect(w.bus.contracts.blue?.status).toBe(side === 'blue' ? 'PENDING' : undefined);
});

it('expires when a nearby opposing champion has not fought the allies after Baron disengages', () => {
  const { w, h, e, m, at } = lockBaron();
  w.damage(h, m, 1000, 'true');
  for (let i = 0; i < 81; i++) w.step();
  w.place(h, at(1050)); w.place(e, at(1350));
  for (let i = 0; i < 60; i++) w.step();
  expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  w.step(); expect(w.bus.contracts.blue).toBeNull();
});

it.each(['SOS', 'CONTEST_DRAGON'] as const)('allows %s to preempt a tower push after sixty execution ticks', kind => {
  const { w, h } = statParityArena('lux', 'zed');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  w.tick = dragon.respawnAt - 62;
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'PUSH_TOWER', rallyPos: h.position, etaTicks: 0, invitedSeats: ['B2'] });
  w.tick++;
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  w.place(w.heroes.B2, h.position);
  const op = kind === 'SOS' ? { kind, threatId: w.heroes.R1.id } as const :
    { kind: 'PROPOSE', intent: kind, rallyPos: dragon.home, etaTicks: 0, invitedSeats: ['B2'] } as const;
  w.tick += 59; w.bus.deliver(h, op);
  expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  w.tick += 2; updateBattlefield(w); w.bus.deliver(h, op);
  expect(w.bus.contracts.blue).toMatchObject({ status: 'PENDING', request: kind === 'SOS' ? { kind } : { targetId: dragon.id } });
});

it('closes a Herald call on the scheduled retirement frame without a cooldown refund', () => {
  const { w, h } = statParityArena('lux', 'zed');
  w.tick = 23898; updateBattlefield(w);
  const herald = w.monsters.find(m => m.kind === 'herald')!;
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'START_BARON', rallyPos: herald.home, etaTicks: 0, invitedSeats: ['B2'] });
  expect(w.bus.contracts.blue?.request).toMatchObject({ targetId: herald.id });
  w.step();
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  const next = w.bus.next.B1;
  w.step();
  expect(w.tick).toBe(23900);
  expect(herald.hp).toBe(0); expect(w.bus.contracts.blue).toBeNull(); expect(w.bus.next.B1).toBe(next);
});

it('ends even an engaged objective contract at executeTick + 900', () => {
  const { w, h, m } = lockBaron();
  w.damage(h, m, 10, 'true');
  const start = w.tick;
  w.tick = start + 898; w.step();
  expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  w.step(); expect(w.bus.contracts.blue).toBeNull();
});

it('refunds a bound tower contract when the allied side destroys that tower', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const tower = w.structures.find(s => s.side === 'red' && s.kind === 'turret' && s.tier === 'outer')!;
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'PUSH_TOWER', targetId: tower.id, rallyPos: tower.position, etaTicks: 0, invitedSeats: ['B2'] });
  w.step();
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  w.later(1, () => w.damage(h, tower, 1000000, 'true'));
  w.step(); expect(tower.hp).toBe(0); expect(w.bus.contracts.blue).toBeNull(); expect(w.bus.next.B1).toBe(w.tick);
});

it('preserves a tower push when an old dragon or an invalid emergency invitation tries to preempt it', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  w.tick = dragon.respawnAt; updateBattlefield(w);
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'PUSH_TOWER', rallyPos: h.position, etaTicks: 0, invitedSeats: ['B2'] });
  w.tick++;
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  const push = w.bus.contracts.blue;
  w.tick += 60;
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'CONTEST_DRAGON', rallyPos: dragon.home, etaTicks: 0, invitedSeats: ['B2'] });
  expect(w.bus.contracts.blue).toBe(push);
  for (const ally of w.teams.blue) if (ally !== h) w.place(ally, { x: 1400, y: 1400 });
  w.bus.deliver(h, { kind: 'SOS', threatId: w.heroes.R1.id });
  expect(w.bus.contracts.blue).toBe(push);
});

it.each([
  { blueRange: 550, redRange: 1401, cooldown: 0, alive: true, expected: [] },
  { blueRange: 551, redRange: 1400, cooldown: 0, alive: true, expected: ['B2', 'R2'] },
  { blueRange: 700, redRange: 900, cooldown: 1, alive: false, expected: [] },
])('records ready living junglers at the instant Baron dies ($blueRange/$redRange)', ({ blueRange, redRange, cooldown, alive, expected }) => {
  const { w, h, m, at } = spawn();
  const blue = w.heroes.B2, red = w.heroes.R2;
  h.summoners[0].spell = 'smite';
  w.place(h, at(800));
  w.later(1, () => {
    w.place(blue, at(blueRange)); w.place(red, at(redRange));
    blue.summoners[1].cooldownTicks = cooldown;
    if (!alive) red.hp = 0;
    w.damage(h, m, 100000, 'true');
    w.place(blue, at(100)); w.place(red, at(100));
  });
  w.step();
  expect(w.events.find(e => e.kind === 'epic_objective' && e.tick === w.tick)).toMatchObject({ outOfRangeReadySmite: expected });
});

it.each(['GANK', 'INVADE_BUFF'] as const)('refunds a successful %s on the credited kill frame', intent => {
  const { w, h, e } = statParityArena('lux', 'zed');
  const target = intent === 'GANK' ? e : w.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === 'red')!;
  w.tick = 2000; updateBattlefield(w);
  w.bus.deliver(h, { kind: 'PROPOSE', intent, targetId: target.id, rallyPos: target.position, etaTicks: 0, invitedSeats: ['B2'] });
  w.step(); w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  w.later(1, () => {
    w.damage(h, target, 1, 'true');
    // An execution credits the last enemy champion who dealt damage; a camp credits its last hitter.
    w.damage(intent === 'GANK' ? null : w.heroes.B2, target, 1000000, 'true');
  });
  w.step();
  expect(w.bus.contracts.blue).toBeNull(); expect(w.bus.next.B1).toBe(w.tick);
});

it('keeps the invasion cooldown when the opposing jungler lands the last hit', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const camp = w.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === 'red')!;
  w.tick = 2000; updateBattlefield(w);
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'INVADE_BUFF', targetId: camp.id, rallyPos: camp.home, etaTicks: 0, invitedSeats: ['B2'] });
  const next = w.bus.next.B1;
  w.later(1, () => { w.damage(h, camp, camp.hp - 1, 'true'); w.damage(w.heroes.R2, camp, 100, 'true'); });
  w.step();
  expect(w.bus.contracts.blue).toBeNull(); expect(w.bus.next.B1).toBe(next);
});

it('preserves an already elapsed initiation cooldown after a long Baron contract succeeds', () => {
  const { w, h, m } = lockBaron();
  const next = w.bus.next.B1;
  w.damage(h, m, 10, 'true');
  w.tick = next + 40;
  w.later(1, () => w.damage(h, m, 1000000, 'true')); w.step();
  expect(w.bus.contracts.blue).toBeNull(); expect(w.bus.next.B1).toBe(next);
});
