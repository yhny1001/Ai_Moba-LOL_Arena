import { expect, it } from 'vitest';
import { basicAttack } from '../src/combat.js';
import { spawnMinion } from '../src/battlefield.js';
import { refresh } from '../src/entities.js';
import { advance, statParityArena } from './fixtures.js';

function trial(slug: string) {
  const a = statParityArena(slug,'lux');
  a.h.items = { abilityPower: 100 }; refresh(a.h,0);
  a.e.stats.armor = a.e.stats.magicResist = 0;
  a.e.hp = a.e.maxHp = 4000;
  return a;
}

it('reflects only the first attack or spell from each enemy into an active Annie shield', () => {
  const {w,h,e,ally,other} = trial('annie');
  w.place(ally,h.position); w.place(other,e.position); w.fog.refresh();
  other.stats.magicResist = 0;
  expect(w.skills.cast(h,{slot:'E',targetUnitId:ally.id})).toBe(true);
  advance(w,4);
  expect(ally.shield).toBe(100);
  w.damage(e,ally,5,'true','attack'); w.damage(e,ally,5,'true','attack');
  expect(h.damageDealt).toBe(65);
  w.damage(other,ally,5,'true','spell');
  expect(h.damageDealt).toBe(130);
  advance(w,61); w.damage(other,ally,5,'true','spell');
  expect(h.damageDealt).toBe(130);
});

it('arms three Jinx grenades and awards one hit and root per target for their shared cast', () => {
  const {w,h,e} = trial('jinx');
  expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(true);
  advance(w,7);
  expect(w.deployables.filter(d=>d.hp && d.owner===h && d.kind==='trap')).toHaveLength(3);
  expect(h.damageDealt).toBe(0);
  advance(w,13);
  expect(h.damageDealt).toBe(190); expect(e.rooted).toBeGreaterThan(w.tick);
  const next = w.deployables.find(d=>d.hp && d.owner===h && d.kind==='trap')!;
  w.place(e,next.position); advance(w,16);
  expect(h.damageDealt).toBe(190);
});

it('slows Jhin’s victim before detonating the stationary lotus, and allows leaving its radius', () => {
  for (const leave of [true,false]) {
    const {w,h,e} = trial('jhin'), expected = Math.round(20 + 1.2*h.stats.attackDamage + 100);
    expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(true);
    advance(w,25);
    expect(h.damageDealt).toBe(0); expect(e.slow).toBeGreaterThan(w.tick);
    if (leave) w.place(e,{x:e.position.x+650,y:e.position.y});
    advance(w,40);
    expect(h.damageDealt).toBe(leave ? 0 : expected);
  }
});

it('deals exactly four Nidalee trap ticks to the marked unit even after it walks away', () => {
  const {w,h,e} = trial('nidalee');
  expect(w.skills.cast(h,{slot:'W',targetPos:e.position})).toBe(true); advance(w,22);
  expect(e.marks.bushwhack).toBeDefined();
  expect(h.damageDealt).toBe(15); expect(e.rooted).toBe(0);
  w.place(e,{x:8500,y:8500}); advance(w,66);
  expect(h.damageDealt).toBe(60);
  advance(w,40); expect(h.damageDealt).toBe(60);
});

it('adds the frozen secondary feather on attacks only after the Xayah W windup and before expiry', () => {
  const {w,h,e} = trial('xayah'), ad = h.stats.attackDamage;
  expect(w.skills.cast(h,{slot:'W'})).toBe(true); advance(w,6);
  expect(h.damageDealt).toBe(0);
  basicAttack(w,h,e);
  expect(h.damageDealt).toBe(ad + Math.floor(ad/4));
  advance(w,82); basicAttack(w,h,e);
  expect(h.damageDealt).toBe(2*ad + Math.floor(ad/4));
});

it.each([1, 2, 3, 4, 5])('applies rank %i Deadly Plumage attack speed and haste only on champion hits', rank => {
  const { w, h, e } = trial('xayah');
  h.skills.W.rank = rank;
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  advance(w, 6);
  const bonus = [0.35, 0.40, 0.45, 0.50, 0.55][rank - 1]!;
  const speed = (h.spec.baseAttackSpeedBps! + h.spec.attackSpeedRatioBps! * bonus) / 200;
  expect(h.stats.attacksPerThousandTicks).toBe(Math.round(speed));
  const minion = spawnMinion(w, 'red', 'mid', 'melee', e.position);
  basicAttack(w, h, minion);
  expect(h.fast).toBe(0);
  basicAttack(w, h, e);
  expect([h.fastBps, h.fast]).toEqual([3000, w.tick + 30]);
  advance(w, 10);
  basicAttack(w, h, e);
  expect(h.fast).toBe(w.tick + 30);
});

it('scales the secondary Xayah blade with the actual crit and excludes item on-hit damage', () => {
  const { w, h, e } = trial('xayah');
  h.items = { critChanceBps: 10000 };
  h.passives.add('mist_edge');
  refresh(h, w.tick);
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  advance(w, 6);
  const amount = e.hp * 0.08;
  const crit = h.spec.critDamageBps! / 10000;
  const primary = Math.round((h.stats.attackDamage + amount) * crit);
  const secondary = Math.floor(h.stats.attackDamage * crit / 4);
  basicAttack(w, h, e);
  expect(h.damageDealt).toBe(primary + secondary);
});

it('consumes Karma Mantra on Q and detonates the separate ground hit only if the target stays', () => {
  for (const stay of [true,false]) {
    const {w,h,e} = trial('karma'); h.skills.R.rank = 1; // The second source rank at level six.
    expect(w.skills.cast(h,{slot:'R'})).toBe(true); advance(w,2);
    expect(h.damageDealt).toBe(0); expect(h.form?.p.formId).toBe('mantra');
    expect(w.skills.cast(h,{slot:'Q',targetPos:e.position})).toBe(true);
    advance(w,8); expect(h.form).toBeNull();
    expect(h.damageDealt).toBe(130 + 130);
    if (!stay) w.place(e,{x:e.position.x+700,y:e.position.y});
    advance(w,34);
    expect(h.damageDealt).toBe(260 + (stay ? 180 : 0));
  }
});

it('bites only the selected enemy and heals Volibear only on a second bite before the wound expires', () => {
  const { w, h, e, ally, other } = trial('volibear');
  h.items = { health: 300, attackDamage: 40 };
  refresh(h, w.tick);
  w.place(ally, h.position);
  w.place(other, e.position);
  w.fog.refresh();
  other.stats.armor = 0;
  other.hp = other.maxHp = 4000;
  ally.hp = ally.maxHp - 200;
  h.hp = h.maxHp - 400;
  const bite = (target: typeof e) => w.skills.cast(h, { slot: 'W', targetUnitId: target.id });
  const mark = 'frenzy_maul_' + h.seatId;
  expect(bite(ally)).toBe(false);
  expect([h.skills.W.cooldownTicks, ally.hp, h.hp]).toEqual([0, ally.maxHp - 200, h.maxHp - 400]);
  expect(bite(e)).toBe(true);
  // W1 = 5 + 110% × 105 AD + 6% × 300 bonus HP; the ordinary hit floors its stat sum.
  expect([h.damageDealt, e.hp, other.hp, h.hp]).toEqual([138, 4000 - 138, 4000, h.maxHp - 400]);
  expect([h.skills.W.cooldownTicks, e.marks[mark]?.expiresTick]).toEqual([100, w.tick + 160]);
  expect(bite(e)).toBe(false);
  advance(w, 100);
  h.hp = h.maxHp - 400;
  expect(bite(e)).toBe(true);
  // W2 multiplies the unrounded W1 by 1.5 + 0.25% × 40 bonus AD. Heal is 20 + 8% × 400.
  expect([h.damageDealt, h.hp, e.marks[mark]?.expiresTick]).toEqual([138 + 222, h.maxHp - 400 + 52, w.tick + 160]);
  advance(w, 100);
  h.hp = h.maxHp - 400;
  expect(bite(other)).toBe(true);
  expect([h.damageDealt, h.hp]).toEqual([138 + 222 + 138, h.maxHp - 400]);
  advance(w, 100);
  expect(e.marks[mark]).toBeUndefined();
  h.hp = h.maxHp - 400;
  expect(bite(e)).toBe(true);
  expect([h.damageDealt, h.hp]).toEqual([138 + 222 + 138 + 138, h.maxHp - 400]);
});

it.each(['minion', 'monster'] as const)('halves the repeated Volibear W heal on a %s at rank five', kind => {
  const { w, h } = trial('volibear');
  h.skills.W.rank = 5;
  const unit = kind === 'minion' ? spawnMinion(w, 'red', 'mid', 'melee', h.position) : w.monsters[0]!;
  unit.hp = unit.maxHp = 4000;
  unit.stunned = 400;
  if (unit.type === 'monster') { unit.home = { ...h.position }; unit.respawnAt = 0; }
  w.place(unit, h.position);
  w.fog.refresh();
  const bite = () => w.skills.cast(h, { slot: 'W', targetUnitId: unit.id });
  expect(bite()).toBe(true);
  advance(w, 100);
  h.hp = h.maxHp - 400;
  expect(bite()).toBe(true);
  expect(h.hp).toBe(h.maxHp - 400 + (80 + 0.20 * 400) / 2);
});
