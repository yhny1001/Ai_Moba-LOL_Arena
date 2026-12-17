import { expect, it, vi } from 'vitest';
import { refresh } from '../src/entities.js';
import { advance, statParityArena } from './fixtures.js';

function duel(health = 1000, ap = 0) {
  const { w, h, e, other } = statParityArena('gwen', 'annie');
  h.items = { abilityPower: ap };
  refresh(h, w.tick);
  e.stats.armor = e.stats.magicResist = 0;
  e.hp = e.maxHp = health;
  w.place(e, { x: h.position.x + 100, y: h.position.y });
  h.hp = h.maxHp - 200;
  w.fog.refresh();
  const damage = vi.spyOn(w, 'damage');
  const aa = () => {
    if (h.nextAttack > w.tick) advance(w, h.nextAttack - w.tick);
    expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
    advance(w, h.attackAt - w.tick);
  };
  return { w, h, e, other, damage, aa };
}

it.each([[1000, 16, 11], [4000, 64, 19]])('deals max-health magic damage to a %i HP hero and caps each heal', (hp, magic, healing) => {
  const { w, h, e, damage, aa } = duel(hp, 100);
  const before = h.hp;
  aa();
  const receipts = damage.mock.calls.filter(([source, target]) => source === h && target === e);
  expect(receipts.map(([, , amount, type]) => [amount, type])).toEqual([[63, 'physical'], [magic, 'magic']]);
  expect(h.hp - before).toBe(healing);
  expect(h.marks.snippy).toMatchObject({ stacks: 1, maxStacks: 4, expiresTick: w.tick + 120 });
});

it.each([0, 4])('spends %i real attack stacks on individual cone snips and center passive hits', stacks => {
  const { w, h, e, damage, aa } = duel(2000);
  for (let i = 0; i < stacks; i++) aa();
  e.stats.magicResist = 100;
  damage.mockClear();
  const before = h.damageDealt;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  expect(h.marks.snippy).toBeUndefined();
  expect(h.damageDealt).toBe(before);
  advance(w, 10);
  const q = damage.mock.calls.filter(([source, target, , , , , token]) => source === h && target === e && token?.slot === 'Q');
  const basic = Array<number>(stacks + 1).fill(5).concat(30);
  expect(q.filter(([, , , type, hit]) => type === 'true' && hit === 'spell').map(([, , v]) => v)).toEqual(basic);
  expect(q.filter(([, , , type, hit]) => type === 'magic' && hit === 'spell').map(([, , v]) => v)).toEqual(basic);
  expect(q.filter(([, , , , hit]) => hit === 'effect').map(([, , v]) => v)).toEqual(Array(stacks + 2).fill(20));
  expect(h.damageDealt - before).toBe((stacks + 1) * 7 + 45 + (stacks + 2) * 10);
});

it('expires unused Q charges and lets an enemy leave between the small and final snip', () => {
  const { w, h, e, damage, aa } = duel();
  aa();
  advance(w, 120);
  expect(h.marks.snippy).toBeUndefined();
  damage.mockClear();
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 5);
  w.place(e, { x: h.position.x - 700, y: h.position.y });
  advance(w, 5);
  const hits = damage.mock.calls.filter(([, target, , , , , token]) => target === e && token?.slot === 'Q');
  expect(hits.map(([, , amount]) => amount)).toEqual([5, 5, 10]);
});

it.each([[1, 45, 65], [5, 62, 143]])('grants rank %i E attack speed, range, separate magic damage and one cooldown refund', (rank, speed, refund) => {
  const { w, h, e, damage, aa } = duel(2000, 100);
  h.skills.E.rank = rank;
  const before = h.stats.attackRange;
  expect(w.skills.cast(h, { slot: 'E', targetPos: { x: h.position.x + 350, y: h.position.y } })).toBe(true);
  advance(w, 9);
  expect(h.stats.attacksPerThousandTicks).toBe(speed);
  expect(h.stats.attackRange).toBe(before + 75);
  expect(h.damageDealt).toBe(0);
  w.place(e, { x: h.position.x + 200, y: h.position.y }); w.fog.refresh();
  const start = w.tick, cd = h.skills.E.cooldownTicks;
  aa();
  expect(h.skills.E.cooldownTicks).toBe(cd - (w.tick - start) - refund);
  const magic = () => damage.mock.calls.filter(([source, target, , type]) => source === h && target === e && type === 'magic').map(([, , amount]) => amount);
  expect(magic()).toEqual([35, 32]);
  aa();
  expect(magic()).toEqual([35, 32, 35, 32]);
  expect(h.skills.E.cooldownTicks).toBe(cd - (w.tick - start) - refund);
  advance(w, 81 - w.tick);
  expect(h.stats.attackRange).toBe(before);
  expect(h.stats.attacksPerThousandTicks).toBe(35);
});

it('casts three paid/free/free needle volleys, locking out early recasts, with one damage and passive per needle', () => {
  const { w, h, e, damage } = duel(1000, 100);
  const fire = () => w.skills.cast(h, { slot: 'R', targetPos: e.position });
  const mana = h.mana;
  expect(fire()).toBe(true);
  expect(h.mana).toBe(mana - h.spec.kit.R.manaCostByRank[0]!);
  const initialCd = h.skills.R.cooldownTicks;
  advance(w, 19);
  expect(w.tickContext(h.seatId).self.skills.R.recastReadyAt).toBe(w.tick + 1);
  expect(fire()).toBe(false);
  expect(e.slowBps).toBe(4000);
  for (const delay of [1, 20]) {
    advance(w, delay);
    const available = h.mana;
    expect(fire()).toBe(true);
    expect(h.mana).toBe(available);
    expect(h.skills.R.cooldownTicks).toBe(initialCd - w.tick);
  }
  advance(w, 20);
  const shots = damage.mock.calls.filter(([source, target, , , , , token]) => source === h && target === e && token?.slot === 'R');
  for (const stage of [0, 1, 2]) {
    const stageHits = shots.filter(([, , , , , , token]) => token?.stage === stage);
    expect(stageHits.filter(([, , , , hit]) => hit === 'spell').map(([, , n]) => n)).toEqual(Array(1 + stage * 2).fill(40));
    expect(stageHits.filter(([, , , , hit]) => hit === 'effect').map(([, , n]) => n)).toEqual(Array(1 + stage * 2).fill(16));
  }
  expect(e.slowBps).toBe(1500);
  expect(h.bill.skillHitRateBySlot.R.hits).toBe(3);
  expect(fire()).toBe(false);
});

it('lets the R recast window expire and shields one piercing needle independently of the next needle', () => {
  const { w, h, e } = duel();
  e.passives.add('spell_shield');
  const fire = () => w.skills.cast(h, { slot: 'R', targetPos: e.position });
  expect(fire()).toBe(true);
  advance(w, 20);
  expect(h.damageDealt).toBe(0);
  e.spellShieldReady = 0;
  expect(fire()).toBe(true);
  advance(w, 20);
  expect(h.damageDealt).toBe(2 * (30 + 10));
  advance(w, 101);
  expect(h.skills.R.stage).toBe(0);
  expect(h.skills.R.recastReadyAt).toBeUndefined();
  expect(fire()).toBe(false);
});

it('narrows each Needlework missile in flight and hits only the nearer of two equally offset targets', () => {
  const { w, h, e, other, damage } = duel();
  w.place(e, { x: h.position.x + 200, y: h.position.y + 80 });
  w.place(other, { x: h.position.x + 950, y: h.position.y + 80 });
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'R', targetPos: { x: h.position.x + 1200, y: h.position.y } })).toBe(true);
  advance(w, 20);
  const hits = damage.mock.calls.filter(([source, , , , kind, , token]) => source === h && kind === 'spell' && token?.slot === 'R');
  expect(hits.map(([, target]) => target.id)).toEqual([e.id]);
});

it('keeps Gwen visible but prevents outside attacks and targeted spells, grants source resists and permits turret damage', () => {
  const { w, h, e } = duel(1000, 100);
  w.place(e, { x: h.position.x + 450, y: h.position.y }); w.fog.refresh();
  const armor = h.stats.armor, mr = h.stats.magicResist;
  const castW = () => w.skills.cast(h, { slot: 'W' });
  expect(castW()).toBe(true);
  expect([h.stats.armor, h.stats.magicResist]).toEqual([armor + 29, mr + 29]);
  expect(w.fog.visibleTo(e, h)).toBe(true);
  expect(w.skills.cast(e, {slot:'AA', targetUnitId:h.id})).toBe(false);
  expect(w.skills.cast(e, {slot:'Q', targetUnitId:h.id})).toBe(false);
  expect(w.damage(e, h, 20, 'true', 'spell')).toBe(0);
  const turret = w.turrets.find(t => t.side === e.side)!;
  expect(w.damage(turret, h, 20, 'true', 'attack')).toBeGreaterThan(0);
  w.place(e, { x: h.position.x + 250, y: h.position.y }); w.fog.refresh();
  e.stacks.pyromania = 0; // The inside-caster control must not lock Gwen out of the manual recast.
  expect(w.skills.cast(e, {slot:'Q', targetUnitId:h.id})).toBe(true);
  expect(w.damage(e, h, 20, 'true', 'spell')).toBe(20);
  expect(castW()).toBe(false);
  expect(h.skills.W.recastReadyAt).toBe(w.tick + 10);
  advance(w, 10);
  w.place(h, { x: h.position.x + 150, y: h.position.y });
  const mana = h.mana, cd = h.skills.W.cooldownTicks;
  expect(castW()).toBe(true);
  expect([h.mana, h.skills.W.cooldownTicks]).toEqual([mana, cd]);
  advance(w, 3);
  expect(h.skills.W.recastReadyAt).toBeUndefined();
  expect(w.skills.fields.find(f => f.owner === h && f.slot === 'W')?.position).toEqual(h.position);
  expect(castW()).toBe(false);
  advance(w, 67);
  expect([h.stats.armor, h.stats.magicResist]).toEqual([armor, mr]);
  expect(w.skills.fields.find(f => f.owner === h && f.slot === 'W')).toBeUndefined();
});

it('recenters the mist automatically once, then ends it when Gwen leaves again', () => {
  const { w, h } = duel();
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  w.place(h, { x: h.position.x + 420, y: h.position.y }); advance(w, 7);
  const field = w.skills.fields.find(f => f.owner === h && f.slot === 'W');
  expect(field?.position).toEqual(h.position);
  expect(h.skills.W.stage).toBe(0);
  w.place(h, { x: h.position.x + 500, y: h.position.y }); advance(w, 1);
  expect(w.skills.fields.includes(field!)).toBe(false);
});
