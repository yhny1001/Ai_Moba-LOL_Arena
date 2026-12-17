import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC, resolveItemSpec } from '@arena/protocol';
import { basicAttack, estimate, heal, rollCrit, shield, slow, updateHero } from '../src/combat.js';
import { baseAttackDamage, critChanceBps, experience, makeHero, refresh } from '../src/entities.js';
import type { Hero, Unit } from '../src/entities.js';
import type { RiftWorld } from '../src/world.js';
import { buy, buyWithReason, createShopHelper, sell } from '../src/shop.js';
import { spawnMinion, updateBattlefield, vulnerable } from '../src/battlefield.js';
import { advance, controller, statParityArena } from './fixtures.js';

it.each(['nasus', 'renekton'])('%s retains current HP at transform expiry, on selling health and through the respawn clock', slug => {
  const { w, h, e } = statParityArena(slug, 'lux');
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  advance(w, 8);
  const before = { ...h.position }, end = h.form!.until;
  h.hp = 1; w.tick = end; updateHero(w, h);
  expect(h.form).toBeNull(); expect(h.hp).toBeGreaterThan(0); expect(h.position).toEqual(before);
  h.gold = 1000; buy(h, 'ruby_crystal', w.tick); h.hp = 1; sell(h, 0, w.tick);
  expect(h.hp).toBe(1);
  h.hp = 0; updateHero(w, h); expect([h.hp, h.deaths, h.position]).toEqual([0, 0, before]);
  h.hp = 1; w.damage(e, h, 10, 'true'); expect(h.deaths).toBe(1);
  w.tick = h.respawnAt; updateHero(w, h);
  expect([h.hp, h.position]).toEqual([h.maxHp, RIFT_MAP_SPEC.bases.blue.fountain.center]);
});

it('expires a large temporary shield independently of Granite Shield and a refreshed overheal', () => {
  const { w, h, e } = statParityArena('malphite', 'lux');
  const granite = h.shield;
  h.passives.add('overheal'); shield(w, h, h, 1000, 8);
  expect(h.shield).toBe(1000 + granite);
  for (let tick = 1; tick <= 8; tick++) { w.tick = tick; heal(w, h, h, 3); updateHero(w, h); }
  expect([h.shield, h.shieldUntil]).toEqual([granite + 3, 0]);
  w.damage(e, h, granite + 3, 'true');
  expect([h.shield, h.shieldUntil, h.graniteShield]).toEqual([0, 0, 0]);
  shield(w, h, h, 10, 2); w.damage(e, h, h.maxHp + 10, 'true');
  expect([h.hp, h.shieldUntil]).toEqual([0, 0]);
});

it.each([90, 160])('consumes the earlier Barrier before Help, Pix! and expires their remaining amounts after a %i hit', hit => {
  const { w, h, e } = statParityArena('lulu', 'lux');
  h.summoners[0] = { spell: 'barrier', cooldownTicks: 0 };
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: h.id })).toBe(true);
  expect(w.skills.cast(h, { slot: 'SUMMONER_1' })).toBe(true);
  expect([h.shield, h.shieldUntil]).toEqual([205, 40]);
  const hp = h.hp;
  expect(w.damage(e, h, hit, 'true')).toBe(0); expect(h.hp).toBe(hp);
  advance(w, 39); expect(h.shield).toBe(205 - hit);
  advance(w, 1); expect(h.shield).toBe(Math.min(70, 205 - hit));
  advance(w, 9); expect(h.shield).toBeGreaterThan(0);
  advance(w, 1); expect([h.shield, h.shieldUntil]).toEqual([0, 0]);
});

it('refreshes only the matching shield and orders it again when its expiry changes', () => {
  const { w, h, ally, e } = statParityArena('lulu', 'lux', 'janna');
  shield(w, h, h, 40, 20, 'E'); shield(w, ally, h, 70, 30, 'E');
  advance(w, 10); shield(w, h, h, 60, 40, 'E');
  expect([h.shield, h.shieldUntil]).toEqual([130, 30]);
  w.damage(e, h, 90, 'true'); expect([h.shield, h.shieldUntil]).toEqual([40, 50]);
  advance(w, 40); expect(h.shield).toBe(0);
});

it('spends Lifeline only when damage remaining after shields crosses 30 percent health', () => {
  const { w, h, e } = statParityArena('lulu', 'lux');
  h.maxHp = 1000; h.hp = 299; h.passives.add('lifeline');
  w.damage(e, h, 1, 'true'); expect([h.hp, h.lifelineReady]).toEqual([298, 0]);
  h.hp = 350;
  shield(w, h, h, 200, 40, 'barrier');
  w.damage(e, h, 100, 'true'); expect([h.hp, h.shield, h.lifelineReady]).toEqual([350, 100, 0]);
  w.damage(e, h, 150, 'true'); expect([h.hp, h.shield, h.lifelineReady]).toEqual([300, 0, 0]);
  shield(w, h, h, 10, 40, 'barrier');
  w.damage(e, h, 11, 'true'); expect([h.hp, h.shield, h.lifelineReady]).toEqual([300, 269, 1500]);
});

it('triples only the learned Thunderclap armor bonus while Granite Shield itself remains', () => {
  const { w, h, e } = statParityArena('malphite', 'lux');
  h.items = { armor: 100 }; h.skills.W.rank = 0; refresh(h, 0);
  const base = h.stats.armor;
  for (let rank = 1; rank <= 5; rank++) {
    h.skills.W.rank = rank; refresh(h, w.tick);
    expect(h.stats.armor).toBe(base + Math.round(base * (5 + 5 * rank) * 3 / 100));
  }
  shield(w, h, h, 20, 40, 'barrier');
  w.damage(e, h, 20, 'true'); expect(h.graniteShield).toBeGreaterThan(0);
  w.damage(e, h, h.graniteShield, 'true'); expect(h.stats.armor).toBe(base + Math.round(base * 0.3));
  shield(w, h, h, 20, 40, 'barrier'); expect(h.stats.armor).toBe(base + Math.round(base * 0.3));
  advance(w, 160); expect(h.stats.armor).toBe(base + Math.round(base * 0.9));
});

it('requires Ashe’s own live Frost Shot slow for bonus damage, including frost applied by Volley', () => {
  const { w, h, e } = statParityArena('ashe', 'lux');
  h.items = { critChanceBps: 10000 }; e.stats.armor = 0;
  slow(w, e, 3500, 160);
  const hit = () => { const hp = e.hp; basicAttack(w, h, e); return hp - e.hp; };
  expect(hit()).toBe(h.stats.attackDamage);
  expect(hit()).toBe(h.stats.attackDamage * 2);
  advance(w, 40); expect(e.slow).toBeGreaterThan(w.tick); expect(e.marks.frost_shot).toBeUndefined();
  expect(hit()).toBe(h.stats.attackDamage);
  expect(w.skills.cast(e, { slot: 'SUMMONER_2' })).toBe(true); expect(e.marks.frost_shot).toBeUndefined();
  expect(w.skills.cast(h, { slot: 'W', targetPos: e.position })).toBe(true); advance(w, 8);
  expect(e.marks.frost_shot?.sourceSeat).toBe(h.seatId); expect(hit()).toBe(h.stats.attackDamage * 2);
});

it.each([[0, 0], [40, 700]])('converts only crit above the cap into additional lifesteal at %i mist', (mist, extra) => {
  const { w, h, e } = statParityArena('senna', 'lux');
  h.stacks.mist = mist; h.items = { critChanceBps: 10000, lifeStealBps: 400, attackDamage: 120 }; refresh(h, 0);
  e.stats.armor = 0; h.hp = 100;
  expect(critChanceBps(h)).toBe(10000);
  basicAttack(w, h, e);
  expect(h.hp - 100).toBe(Math.round(h.damageDealt * (400 + extra) / 10000));
});

it.each([[1, 0, 13], [18, 0, 30], [18, 50, 45]])(
  'deals one full Hemorrhage stack in four installments at level %i and %i bonus AD', (level, bonus, total) => {
    const { w, h, e } = statParityArena('darius', 'lux');
    h.level = level; h.items = { attackDamage: bonus }; refresh(h, 0); e.stats.armor = 0;
    h.hooks!.attack!(w, h, e);
    for (let i = 1; i <= 4; i++) {
      advance(w, 24); expect(e.marks.hemorrhage).toBeDefined();
      advance(w, 1); expect([e.lastDamage, h.damageDealt]).toEqual([25 * i, Math.floor(total * i / 4)]);
    }
    expect(e.marks.hemorrhage).toBeUndefined();
    advance(w, 25); expect(h.damageDealt).toBe(total);
  });

it('retargets Baron immediately on stasis and excludes the invulnerable champion from its area debuffs', () => {
  const { w, h, ally } = statParityArena('lulu', 'lux');
  const m = w.monsters.find(c => c.kind === 'baron')!;
  m.hp = m.maxHp; w.place(m, m.home);
  w.place(h, m.home); w.place(ally, { x: m.home.x + 200, y: m.home.y });
  w.damage(h, m, 50, 'true'); expect(m.target).toBe(h);
  h.stasis = 40; const hp = h.hp; m.nextAttack = 8; w.tick = 1;
  updateBattlefield(w); expect(m.target).toBe(ally);
  w.tick = 8; updateBattlefield(w);
  expect([h.hp, h.armorStacks, h.shredUntil, h.grievous]).toEqual([hp, 0, 0, 0]);
  expect(ally.hp).toBeLessThan(ally.maxHp); expect([m.gazeTarget?.id, ally.shredUntil, ally.grievous]).toEqual([ally.id, 0, 0]);
  ally.stasis = 40; w.tick++; updateBattlefield(w); expect([m.target, m.hp]).toEqual([null, m.maxHp - 50]);
});

it.each(['elemental_dragon', 'blue_buff'] as const)('%s retains a leashed target and reacquires before resetting', kind => {
  const { w, h, e, ally } = statParityArena('graves', 'lux');
  const m = w.monsters.find(c => c.kind === kind)!;
  m.hp = m.maxHp; w.place(m, m.home);
  const at = (dx: number) => ({ x: m.home.x + dx, y: m.home.y });
  w.place(h, at(290)); w.place(e, at(800)); w.place(ally, at(-250));
  w.damage(h, m, 300, 'true'); w.damage(e, m, 30, 'true');
  expect(m.target).toBe(h);
  const hp = m.hp;
  updateBattlefield(w); expect(m.hp).toBe(hp);
  h.hp = 0; updateBattlefield(w); expect(m.target).toBe(ally); expect(m.hp).toBe(hp);
  w.place(ally, at(900)); updateBattlefield(w);
  expect([m.target, m.hp, m.disengagedAt]).toEqual([null, hp, w.tick]);
  advance(w, 120);
  expect([m.target, m.hp, m.position, m.disengagedAt]).toEqual([null, m.maxHp, m.home, -1]);
});

it('leaves Smite damage on a patrolling Scuttler beyond its original camp and never retaliates', () => {
  const { w, ally } = statParityArena('lux', 'zed', 'graves');
  const m = w.crabs[0]!, end = m.patrol.at(-1)!;
  m.hp = m.maxHp; w.place(m, end); w.place(ally, end); w.fog.refresh();
  const hp = m.hp, attacksAt = m.nextAttack;
  expect(w.skills.cast(ally, { slot: 'SUMMONER_2', targetUnitId: m.id })).toBe(true);
  advance(w, 5);
  expect(m.hp).toBe(hp - 600); expect(m.position).not.toEqual(m.home);
  expect([m.attackDamage, m.nextAttack]).toEqual([0, attacksAt]);
});

it('keeps the flat Patch 26.01 dragon attack damage and the pit level floor for Baron', () => {
  const { w } = statParityArena('lux', 'zed');
  const epics = ['elemental_dragon', 'elder_dragon', 'baron'].map(kind => w.monsters.find(m => m.kind === kind)!);
  const spawn = (level: number, tick: number) => {
    for (const h of w.heroList) h.level = level;
    for (const m of epics) { m.hp = 0; m.respawnAt = tick; }
    w.tick = w.nextMonsterSpawn = tick; updateBattlefield(w);
    return epics.map(m => m.attackDamage);
  };
  expect(spawn(1, 24001)).toEqual([70, 105, 351]);
  expect(spawn(11, 36001)).toEqual([70, 105, 351]);
});

it('keeps the three Death’s Dance installments distinct, bypasses true damage and cancels debt on takedowns and deaths', () => {
  const { w, h, e, other } = statParityArena('lux', 'darius');
  h.stats.armor = 0; h.passives.add('damage_deferral');
  expect(w.damage(e, h, 100, 'physical', 'spell')).toBe(75); expect(h.deferred).toBe(25);
  expect(w.damage(e, h, 20, 'true', 'spell')).toBe(20); expect(h.deferred).toBe(25);
  h.recallAt = 160; e.aggression = 0;
  for (const remaining of [17, 9, 0]) {
    advance(w, 20); expect(h.deferred).toBe(remaining); expect(h.recallAt).toBe(160); expect(e.aggression).toBe(0);
  }
  w.damage(e, h, 100, 'physical', 'attack'); expect(h.deferred).toBe(25);
  w.damage(h, other, 1, 'true'); w.damage(w.heroes.B2, other, other.hp, 'true');
  expect([h.assists, h.deferred]).toEqual([1, 0]);
  advance(w, 60); expect(h.deferred).toBe(0);
  w.damage(e, h, 100, 'physical', 'attack'); w.damage(e, h, h.maxHp, 'true', 'spell');
  expect([h.deaths, h.deferred]).toEqual([1, 0]);
});

it('spends one assist pool and preserves an executed champion’s shutdown', () => {
  const { w, h, e } = statParityArena('lux', 'darius');
  for (const a of w.teams.blue.slice(1)) w.damage(a, e, 1, 'true');
  w.damage(h, e, e.hp, 'true');
  const assists = w.teams.blue.slice(1);
  expect(assists.map(a => a.gold - 500)).toEqual([38, 38, 37, 37]);
  const victim = w.heroes.R2;
  for (const a of assists) w.damage(a, victim, 1, 'true');
  const gold = assists.map(a => a.gold);
  w.damage(h, victim, victim.hp, 'true');
  expect(assists.map((a, i) => a.gold - gold[i]!)).toEqual([38, 38, 37, 37]);
  h.streak = 4; h.bountyBaseline = 360; w.damage(null, h, h.maxHp, 'true');
  expect([h.streak, h.bountyBaseline]).toEqual([4, 360]);
});

it('combines from six occupied slots, enforces shop groups and retains the active cooldown through a sale', () => {
  const { w, h } = statParityArena('lux', 'zed');
  h.gold = 30000;
  for (const id of ['sapphire_crystal', 'dagger', 'dagger', 'cloth_armor', 'null_mantle', 'ruby_crystal'] as const) buy(h, id, 0);
  const path = createShopHelper(h.inventory, true).buildPath('luden_echo');
  expect(path[0]).toBe('lost_chapter'); expect(buy(h, path[0]!, 0)).toBe(true);
  for (let i = 0; i < 6; i++) sell(h, i, 0);
  expect(buy(h, 'boots', 0)).toBe(true); expect(buy(h, 'boots', 0)).toBe(false);
  expect(buy(h, 'mercury_treads', 0)).toBe(true); expect(buy(h, 'sorcerer_shoes', 0)).toBe(false);
  expect(buy(h, 'mortal_reminder', 0)).toBe(true); expect(buy(h, 'serylda_grudge', 0)).toBe(false);
  w.place(h, RIFT_MAP_SPEC.bases[h.side].fountain.center);
  buy(h, 'gargoyle_plate', 0); h.level = 18; refresh(h, 0);
  const active = resolveItemSpec('gargoyle_plate', true).active!;
  if (active.kind !== 'gargoyle_fortify') throw Error('Expected Gargoyle');
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'gargoyle_plate' })).toBe(true);
  expect(h.shield).toBe(active.shield + Math.floor(h.items.health! * active.bonusHealthShieldBps / 10000));
  const slotIndex = h.inventory.findIndex(s => s?.itemId === 'gargoyle_plate');
  advance(w, 1, controller(id => id === h.seatId ? { shopOp: { op: 'sell', slotIndex } } : {}));
  advance(w, 1, controller(id => id === h.seatId ? { shopOp: { op: 'buy', itemId: 'gargoyle_plate' } } : {}));
  expect(h.inventory[slotIndex]?.cooldownTicks).toBe(active.cooldownTicks - 2);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'gargoyle_plate' })).toBe(false);
});

it('uses level-based Spellblade, spell-only item slows and the strict Elder threshold through shields', () => {
  const { w, h, e } = statParityArena('lux', 'darius');
  e.stats.armor = 0; e.hp = e.maxHp = 10000;
  h.level = 18; h.gold = 10000;
  for (const [id, ratio] of [['sheen', 1], ['trinity_force', 2]] as const) {
    buy(h, id, 0); h.spellblade = 10;
    const hp = e.hp; basicAttack(w, h, e);
    expect(hp - e.hp).toBe(h.stats.attackDamage + ratio * baseAttackDamage(h));
  }
  h.passives.add('slow_on_hit');
  w.damage(h, e, 10, 'physical', 'attack'); expect(e.slow).toBe(0);
  w.damage(h, e, 10, 'magic', 'spell'); expect(e.slow).toBeGreaterThan(0);
  const minion = spawnMinion(w, 'red', 'mid', 'melee', e.position);
  w.damage(h, minion, 10, 'physical', 'attack'); expect(minion.slow).toBe(0);
  w.damage(h, minion, 10, 'magic', 'spell'); expect(minion.slow).toBeGreaterThan(0);
  h.elderBuff = 60; e.hp = 2001; w.damage(h, e, 1, 'true', 'attack'); expect(e.hp).toBe(2000);
  e.hp = 1999; e.shield = 1; w.damage(h, e, 1, 'true', 'attack'); expect(e.hp).toBe(0);
});

it('restores only the remaining weaker slow after a stronger slow expires', () => {
  const { w, e } = statParityArena('lux', 'darius');
  slow(w, e, 9900, 10); advance(w, 5); slow(w, e, 2500, 30);
  expect([e.slow, e.slowBps]).toEqual([10, 9900]);
  advance(w, 5); expect([e.slow, e.slowBps]).toEqual([35, 2500]);
  advance(w, 25); expect(w.skills.slowBps(e)).toBe(0);
});

it('refreshes late Hemorrhage ticks and awards Might and a free Guillotine only for its actual kill', () => {
  const { w, h, e, other } = statParityArena('darius', 'lux');
  const bleed = () => h.hooks!.attack!(w, h, e);
  e.hp = e.maxHp = 3000; e.stats.armor = 0;
  bleed(); advance(w, 90); bleed(); advance(w, 95); bleed();
  advance(w, 15); expect(e.lastDamage).toBe(200);
  expect(e.marks.hemorrhage).toMatchObject({ stacks: 3, expiresTick: 285 });
  bleed(); bleed(); expect(h.stats.attackDamage).toBe(baseAttackDamage(h) + 30);
  w.place(e, { x: h.position.x + 100, y: h.position.y }); e.hp = 1;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true); advance(w, 8);
  expect(e.hp).toBe(0); expect(h.skills.R.cooldownTicks).toBe(0);
  h.mana = 0; w.place(other, e.position); w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: other.id })).toBe(true); advance(w, 8);
  expect(other.hp).toBeGreaterThan(0); expect(h.skills.R.cooldownTicks).toBeGreaterThan(400);
  expect(h.marks.guillotine_reset).toBeUndefined();
});

it('keeps Jhin’s attack-speed growth as AD and Ashe’s guarded frost attacks at or above base AD', () => {
  const { h } = statParityArena('jhin', 'lux');
  h.level = 18; refresh(h, 0);
  const base = baseAttackDamage(h);
  expect(h.stats.attackDamage).toBe(base + Math.round(base * 0.593));
  const { w, h: ashe, e } = statParityArena('ashe', 'lux');
  e.stats.armor = 0; e.passives.add('crit_guard'); e.hp = e.maxHp = 1200;
  ashe.items = { critChanceBps: 10000 };
  basicAttack(w, ashe, e); expect(1200 - e.hp).toBe(ashe.stats.attackDamage);
  const hp = e.hp; basicAttack(w, ashe, e); expect(hp - e.hp).toBe(Math.floor(ashe.stats.attackDamage * 1.75));
});

it('blocks autos during Judgment and drops Jinx’s and Katarina’s takedown state on death', () => {
  const { w, h, e } = statParityArena('garen', 'jinx');
  w.place(e, { x: h.position.x + 80, y: h.position.y }); w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
  expect(w.skills.cast(h, { slot: 'E' })).toBe(true); expect(h.attackAt).toBe(0);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(false);
  e.stacks.get_excited = 3; e.hookReady = e.fast = 100; e.multi = 2;
  w.damage(h, e, e.maxHp, 'true'); expect([e.multi, e.stacks.get_excited, e.fast]).toEqual([0, undefined, 0]);
  const kata = statParityArena('katarina', 'lux');
  kata.h.kills = 2; kata.h.assists = 3; kata.h.multi = 2;
  kata.w.damage(kata.e, kata.h, kata.h.maxHp, 'true');
  expect([kata.h.multi, kata.h.counter]).toEqual([0, 5]);
});

it('counts real HP loss under Undying Rage for both the attacker and Death Mark', () => {
  const { w, h, e } = statParityArena('tryndamere', 'zed');
  expect(w.skills.cast(e, { slot: 'R', targetUnitId: h.id })).toBe(true);
  h.rooted = h.silenced = h.stunned = h.airborneUntil = 80;
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true); advance(w, 6);
  h.hp = 1; e.hp = 100; e.items = { lifeStealBps: 10000 };
  const recorded = h.marks.death_mark!.payload;
  basicAttack(w, e, h);
  expect([h.hp, e.hp, h.marks.death_mark!.payload]).toEqual([1, 100, recorded]);
  h.mana = 100; h.level = 1; expect(critChanceBps(h)).toBe(3500);
  h.level = 18; rollCrit(w, h); expect(h.critRate).toBe(5000);
});

it('keeps innate R usable from spawn through level 18 within the three-rank protocol', () => {
  for (const slug of ['elise', 'karma', 'jayce', 'nidalee']) {
    const { w, h } = statParityArena(slug, 'lux');
    const fresh = makeHero(w.request, h.seatId, true);
    expect(fresh.skills.R.rank).toBe(1);
    experience(fresh, 18360, 0);
    expect([fresh.skills.Q.rank, fresh.skills.W.rank, fresh.skills.E.rank, fresh.skills.R.rank]).toEqual([5, 5, 5, slug === 'jayce' ? 1 : 3]);
    expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  }
});

it.each([
  [true, true, false], [false, true, false],
  [true, false, true], [true, true, true], [false, false, true], [false, true, true],
] as const)('resolves Jinx AA splash from release (rocket %s, switch in flight %s, lethal base hit %s)', (rockets, switchWeapon, lethal) => {
  const { w, h, e } = statParityArena('jinx', 'lux', 'braum');
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (offset: number) => ({ x: tower.position.x - offset, y: tower.position.y });
  h.gold = 5000;
  expect(buy(h, 'rapid_firecannon', w.tick)).toBe(true);
  if (rockets) {
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
    advance(w, 5);
  }
  w.tick = 101;
  w.place(h, at(740)); w.place(e, at(110));
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', at(45));
  if (lethal) soldier.hp = 10;
  const witness = spawnMinion(w, 'red', 'mid', 'ranged', at(450));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  witness.stunned = soldier.stunned = cannon.stunned = 1000;
  updateBattlefield(w); w.fog.refresh();
  const hp = e.hp, soldierHp = soldier.hp;
  h.skills.Q.cooldownTicks = 0;
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: soldier.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  expect(w.projectiles.find(m => m.target === soldier)?.token.attack?.fishbones).toBe(rockets);
  if (switchWeapon) expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  advance(w, 5);
  expect(Boolean(h.form)).toBe(switchWeapon ? !rockets : rockets);
  expect(w.projectiles.some(m => m.target === soldier)).toBe(true);
  advance(w, 1);
  expect(soldier.hp).toBeLessThan(soldierHp);
  expect(soldier.hp === 0).toBe(lethal);
  expect(hp - e.hp).toBe(rockets ? 53 : 0);
  expect(tower.target?.id).toBe(rockets ? h.id : cannon.id);
  expect(witness.helpUntil).toBe(0);
});

it.each([true, false])('settles Thunderclap splash on a lethal base AA only with W active (%s)', active => {
  const { w, h, e } = statParityArena('malphite', 'lux');
  const tower = w.turrets.find(t => t.id === 'red-mid-outer')!;
  const at = (offset: number) => ({ x: tower.position.x - offset, y: tower.position.y });
  w.tick = 101;
  w.place(h, at(640)); w.place(e, at(470));
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', at(535));
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', at(700));
  const witness = spawnMinion(w, 'red', 'mid', 'ranged', at(345));
  soldier.hp = 10; soldier.stunned = cannon.stunned = witness.stunned = 1000;
  updateBattlefield(w); w.fog.refresh();
  const hp = e.hp;
  if (active) expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: soldier.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  expect(soldier.hp).toBe(0);
  expect(hp - e.hp).toBe(active ? 16 : 0);
  expect(tower.target?.id).toBe(active ? h.id : cannon.id);
  expect(witness.helpUntil).toBe(0);
});

it.each(['base', 'empower'])('spends Garen Q on a lethal %s hit without silencing the corpse or the next target', segment => {
  const { w, h, e } = statParityArena('garen', 'lux');
  w.tick = 101;
  w.place(e, { x: h.position.x + 100, y: h.position.y });
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', e.position);
  soldier.stunned = 1000;
  soldier.hp = segment === 'base' ? 10 : estimate(w, h, 'AA', soldier) + 1;
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: soldier.id })).toBe(true);
  advance(w, h.nextAttack - w.tick);
  expect([soldier.hp, soldier.silenced]).toEqual([0, 0]);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  expect(e.hp).toBeLessThan(e.maxHp);
  expect(e.silenced).toBe(0);
});

it.each(['reviving champion', 'protected inner turret'])('keeps a spent Nasus Q on a %s out of the next ordinary last hit', kind => {
  const { w, h, e } = statParityArena('nasus', 'lux');
  w.tick = 101;
  const tower = w.turrets.find(t => t.id === 'red-mid-inner')!;
  const primary = kind === 'reviving champion' ? e : tower;
  if (primary === e) {
    e.gold = 5000;
    expect(buy(e, 'guardian_angel', w.tick)).toBe(true);
    e.hp = 12;
    shield(w, e, e, estimate(w, h, 'AA', e), 80);
  } else expect(vulnerable(tower)).toBe(false);
  w.place(h, { x: primary.position.x - 110, y: primary.position.y });
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', { x: h.position.x - 90, y: h.position.y });
  soldier.hp = 10; soldier.stunned = 1000;
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: primary.id })).toBe(true);
  advance(w, h.nextAttack - w.tick);
  if (primary === e) expect(e.stasis).toBeGreaterThan(w.tick);
  else expect(tower.hp).toBe(tower.maxHp);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: soldier.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  expect(soldier.hp).toBe(0);
  expect(h.stacks.siphoning_strike ?? 0).toBe(0);
});

function landAuto(w: RiftWorld, h: Hero, u: Unit) {
  advance(w, Math.max(0, h.nextAttack - w.tick));
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: u.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  while (w.projectiles.some(m => m.owner === h && m.target === u)) advance(w, 1);
}

it.each([
  ['melee', 98, 0], ['melee', 97, 4], ['siege', 98, 0], ['siege', 97, 10],
] as const)('credits Siphoning Strike on a %s at %i HP only to its actual last hitter', (kind, hp, stacks) => {
  const { w, h, ally } = statParityArena('nasus', 'lux', 'braum');
  const u = spawnMinion(w, 'red', 'mid', kind, { x: 7700, y: 8000 });
  u.stunned = 1000; w.place(ally, { x: 7700, y: 7900 });
  for (let i = 0; i < 3; i++) landAuto(w, ally, u);
  expect(u.marks.concussive_blows?.stacks).toBe(3);
  u.hp = hp;
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  landAuto(w, h, u);
  expect([u.hp, h.cs, ally.cs, h.stacks.siphoning_strike ?? 0]).toEqual([0, stacks ? 1 : 0, stacks ? 0 : 1, stacks]);
});

it('consumes the fifth Kennen attack on a last hit without marking the dead minion or empowering the sixth', () => {
  const { w, h, e } = statParityArena('kennen', 'lux');
  const u = spawnMinion(w, 'red', 'mid', 'melee', { x: 7700, y: 8000 });
  u.stunned = 1000;
  for (let i = 0; i < 4; i++) landAuto(w, h, u);
  expect(h.counter).toBe(4);
  u.hp = 1;
  landAuto(w, h, u);
  expect([u.hp, h.counter, Object.keys(u.marks)]).toEqual([0, 0, []]);
  const expected = estimate(w, h, 'AA', e), before = h.damageDealt;
  landAuto(w, h, e);
  expect([h.counter, h.damageDealt - before, Object.keys(e.marks)]).toEqual([1, expected, []]);
});

it('builds three stacks of Revved Up with three consecutive minigun last hits', () => {
  const { w, h } = statParityArena('jinx', 'lux');
  const speed = h.stats.attacksPerThousandTicks;
  for (let i = 1; i <= 3; i++) {
    const u = spawnMinion(w, 'red', 'mid', 'melee', { x: 7700, y: 8000 });
    u.hp = 1; u.stunned = 1000;
    landAuto(w, h, u);
    expect([u.hp, h.cs, h.marks.revved_up?.stacks]).toEqual([0, i, i]);
  }
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(speed);
});

it('clears Silver Bolts on switching to a minion killed by the base attack', () => {
  const { w, h, e } = statParityArena('vayne', 'lux');
  landAuto(w, h, e); landAuto(w, h, e);
  expect(e.marks.silver_bolts?.stacks).toBe(2);
  const u = spawnMinion(w, 'red', 'mid', 'melee', { x: 7700, y: 8000 });
  u.hp = 1; u.stunned = 1000;
  landAuto(w, h, u);
  expect([u.hp, u.marks.silver_bolts, e.marks.silver_bolts]).toEqual([0, undefined, undefined]);
  const expected = estimate(w, h, 'AA', e), before = h.damageDealt;
  landAuto(w, h, e);
  expect([h.damageDealt - before, e.marks.silver_bolts?.stacks]).toEqual([expected, 1]);
});

it.each(['caitlyn', 'lee_sin', 'aatrox'])('%s consumes its attack passive when the base damage last-hits', slug => {
  const { w, h } = statParityArena(slug, 'lux');
  const u = spawnMinion(w, 'red', 'mid', 'melee', h.position);
  u.hp = 1;
  if (slug === 'caitlyn') h.counter = 6 - (w.nav.isBrush(h.position) ? 2 : 1);
  if (slug === 'lee_sin') {
    expect(w.skills.cast(h, { slot: 'W', targetUnitId: h.id })).toBe(true);
    expect(h.counter).toBe(2);
    h.mana = 100;
  }
  h.hp = 300;
  basicAttack(w, h, u);
  expect([u.hp, h.cs, Object.keys(u.marks)]).toEqual([0, 1, []]);
  if (slug === 'caitlyn') expect(h.counter).toBe(0);
  if (slug === 'lee_sin') expect([h.counter, h.mana]).toEqual([1, 120]);
  if (slug === 'aatrox') expect([h.hookReady, h.hp]).toEqual([w.tick + 392, 300]);
});

it('resets Clockwork Windup on a lethal target switch', () => {
  const { w, h, e } = statParityArena('orianna', 'lux');
  basicAttack(w, h, e); basicAttack(w, h, e);
  expect(e.marks.clockwork?.stacks).toBe(2);
  const u = spawnMinion(w, 'red', 'mid', 'melee', h.position);
  u.hp = 1; basicAttack(w, h, u);
  expect([u.hp, u.marks.clockwork]).toEqual([0, undefined]);
  basicAttack(w, h, e);
  expect(e.marks.clockwork?.stacks).toBe(1);
});

it('starts the same reload on a lethal and a nonlethal Jhin fourth shot', () => {
  const reloads = [1, 1000].map(hp => {
    const game = statParityArena('jhin', 'lux');
    const m = spawnMinion(game.w, 'red', 'mid', 'melee', { x: 7700, y: 8000 });
    m.hp = hp; m.stunned = 1000; game.h.mana = 1;
    landAuto(game.w, game.h, m);
    expect(m.hp === 0).toBe(hp === 1);
    expect(game.h.reloadUntil).toBeGreaterThan(game.w.tick);
    return [game.h.reloadUntil, game.h.hookReady];
  });
  expect(reloads[0]).toEqual(reloads[1]);
});

it.each([['darius', 'W'], ['blitzcrank', 'E']] as const)('does not apply %s %s control after its bonus damage takes the last HP', (slug, slot) => {
  const { w, h } = statParityArena(slug, 'lux');
  w.tick = 101;
  const u = spawnMinion(w, 'red', 'mid', 'melee', h.position);
  u.hp = estimate(w, h, 'AA', u) + 1;
  expect(w.skills.cast(h, { slot })).toBe(true);
  basicAttack(w, h, u);
  expect([u.hp, h.cs, u.slow, u.stunned]).toEqual([0, 1, 0, 0]);
});

it('enforces Cassiopeia Serpentine Grace no-boots shop rule and level-scaled move speed', () => {
  const { h } = statParityArena('cassiopeia', 'lux');
  h.gold = 20000;
  const shop = createShopHelper(h.inventory, true, h.gold, h.level, h.spec.slug);
  if (!shop.canBuy || !shop.listItems) throw new Error('Missing S16 shop helpers');
  expect(shop.canBuy('boots')).toBe(false);
  expect(shop.canBuy('sorcerer_shoes')).toBe(false);
  expect(shop.listItems('boots')).toEqual([]);
  expect(shop.listItems().includes('boots')).toBe(false);
  expect(shop.listItems().includes('sorcerer_shoes')).toBe(false);
  expect(shop.canBuy('luden_echo')).toBe(true);
  expect(buyWithReason(h, 'boots', 0)).toEqual({ ok: false, reason: 'exclusive_group' });
  expect(buyWithReason(h, 'sorcerer_shoes', 0)).toEqual({ ok: false, reason: 'exclusive_group' });

  refresh(h, 0);
  const lv1Ms = h.stats.moveSpeed;
  expect(lv1Ms).toBe(168);
  h.level = 10;
  refresh(h, 0);
  expect(h.stats.moveSpeed).toBe(168 + 18);
  h.level = 18;
  refresh(h, 0);
  expect(h.stats.moveSpeed).toBe(168 + 34);
});
