import { expect, it } from 'vitest';
import type { Hit } from '../src/combat.js';
import { controlDuration } from '../src/combat.js';
import { refresh } from '../src/entities.js';
import { cast, place, step, world } from './lol-world-fixture.js';

function fixture(level = 9) {
  const w = world(['milio', 'ezreal', 'zac', 'alistar', 'soraka', 'vayne', 'kalista', 'nami', 'gragas', 'darius']);
  const h = w.heroes.B1, ally = w.heroes.B2, enemy = w.heroes.R1;
  delete ally.junglePet;
  h.level = level;
  h.items = { abilityPower: 200, mana: 1500 };
  ally.items = { attackDamage: 170 };
  for (const unit of [h, ally]) {
    refresh(unit, w.tick);
    unit.mana = unit.maxMana;
    for (const slot of ['Q', 'W', 'E', 'R'] as const) unit.skills[slot].rank = 1;
  }
  place(w, h, 7600);
  place(w, ally, 7775);
  place(w, enemy, 7950);
  enemy.stats.armor = enemy.stats.magicResist = 0;
  enemy.maxHp = enemy.hp = 9999;
  const hits: { tick: number; source?: string; hit: Hit; amount: number }[] = [];
  enemy.afterHit = (sim, source, amount, hit) => hits.push({ tick: sim.tick, source: source?.id, hit, amount });
  return { w, h, ally, enemy, hits };
}

it.each([1, 6, 9, 18])('uses caster level %i, bearer AD and caster AP and credits both magic packets to Milio', level => {
  const { w, h, ally, enemy, hits } = fixture(level);
  cast(w, h, 'E', ally);
  expect(ally.shield).toBe(135);
  const base = Math.round(ally.stats.attackDamage * (level < 6 ? 0.07 : level < 9 ? 0.11 : 0.15));
  const burn = Math.round(10 + (50 - 10) * (level - 1) / 17 + 0.2 * h.stats.abilityPower);
  cast(w, ally, 'AA', enemy);
  step(w, 55);
  const normal = hits.filter(e => e.source === ally.id);
  const bonus = hits.filter(e => e.source === h.id);
  expect(normal).toHaveLength(1);
  expect(normal[0]!.hit).toBe('attack');
  expect(bonus.map(e => [e.tick - normal[0]!.tick, e.amount])).toEqual([
    [0, base],
    ...Array.from({ length: 6 }, (_, i) => [5 * (i + 1), Math.round(burn * (i + 1) / 6) - Math.round(burn * i / 6)]),
  ]);
  const bills = w.output().telemetry.seats;
  expect(bills.B1.damageDealt).toBe(base + burn);
  expect(bills.B2.damageDealt).toBe(normal[0]!.amount);
  expect(ally.marks.milio_fired_up).toBeUndefined();
  expect(enemy.marks.milio_burn).toBeUndefined();
});

it('consumes a self enchant on an actual landed spell and a friendly enchant on an actual ally spell', () => {
  for (const self of [false, true]) {
    const { w, h, ally, enemy, hits } = fixture(9);
    const caster = self ? h : ally;
    if (self) place(w, ally, 7100, 7200);
    cast(w, h, 'E', caster);
    cast(w, caster, 'Q', enemy);
    step(w, 80);
    expect(hits.filter(e => e.hit === 'spell' && e.source === caster.id)).toHaveLength(1);
    expect(hits.filter(e => e.hit === (self ? 'effect' : 'proc') && e.source === h.id)).toHaveLength(7);
    expect(hits.filter(e => (e.hit === 'effect' || e.hit === 'proc') && e.source === ally.id)).toHaveLength(0);
    expect(caster.enchantedHit).toBeUndefined();
    expect(w.output().telemetry.seats.B1.damageDealt).toBe(hits.filter(e => e.source === h.id).reduce((s, e) => s + e.amount, 0));
  }
});

it.each(['burst', 'burn'] as const)('credits the triggering ally with an enemy hero killed by the %s', packet => {
  const { w, h, ally, enemy } = fixture(9);
  cast(w, h, 'E', ally);
  const burst = Math.round(ally.stats.attackDamage * 0.15);
  enemy.hp = packet === 'burst' ? 2 : 1 + burst + 1;
  w.damage(ally, enemy, 1, 'true', 'spell');
  step(w, 7);
  expect(enemy.hp).toBe(0);
  expect(w.events.find(e => e.kind === 'kill')).toMatchObject({ killer: ally.seatId, assists: [h.seatId] });
  expect(h.kills).toBe(0);
  expect(ally.kills).toBe(1);
  expect(w.output().telemetry.seats.B1.damageDealt).toBe(packet === 'burst' ? 1 : burst + 1);
  expect(w.output().telemetry.seats.B2.damageDealt).toBe(1);
});

it('retains the charge on a prevented hit, ignores separate effect damage, and clears it on expiry', () => {
  const { w, h, ally, enemy, hits } = fixture();
  cast(w, h, 'E', ally);
  enemy.invulnerableUntil = w.tick + 5;
  expect(w.damage(ally, enemy, 30, 'physical', 'attack')).toBe(0);
  expect(ally.enchantedHit).toBeDefined();
  step(w, 6);
  w.damage(ally, enemy, 30, 'true', 'effect');
  expect(ally.enchantedHit).toBeDefined();
  step(w, 75);
  cast(w, ally, 'AA', enemy);
  step(w, 50);
  expect(hits.filter(x => x.source === h.id)).toHaveLength(0);
});

it('replaces an existing burn and consumes only one charge for a multi-hit skill', () => {
  const { w, h, ally, enemy, hits } = fixture();
  cast(w, h, 'E', ally);
  w.damage(ally, enemy, 1, 'true', 'spell');
  w.damage(ally, enemy, 1, 'true', 'spell');
  step(w, 11);
  cast(w, h, 'E', ally);
  expect(ally.shield).toBe(270);
  expect(ally.marks.milio_warm_hugs?.stacks).toBe(2);
  expect(ally.fastBps).toBe(2400);
  expect(h.skills.E.charges).toBe(0);
  w.damage(ally, enemy, 1, 'true', 'spell');
  step(w, 35);
  const times = hits.filter(x => x.source === h.id).map(x => x.tick);
  expect(times).toEqual([0, 5, 10, 11, 16, 21, 26, 31, 36, 41]);
});

it('heals across all 25 campfire pulses, extends attack range, and enchants on the three campfire beats', () => {
  const { w, h, ally } = fixture();
  const control = fixture();
  ally.hp = control.ally.hp = 50;
  const range = ally.stats.attackRange;
  cast(w, h, 'W', ally);
  const pulses: number[] = [], grants: number[] = [];
  let total = 0, expires = 0;
  for (let i = 1; i <= 127; i++) {
    step(w, 1);
    step(control.w, 1);
    const healed = ally.hp - control.ally.hp;
    if (healed !== total) pulses.push(healed - total);
    total = healed;
    const charge = ally.marks.milio_fired_up?.expiresTick ?? 0;
    if (charge > expires) { expires = charge; grants.push(w.tick); }
    if (i === 6) expect(ally.stats.attackRange).toBe(range + Math.round(ally.spec.baseStats.attackRange * 0.1));
  }
  expect(pulses).toEqual(Array<number>(25).fill(4));
  expect(total).toBe(70 + 30);
  expect(grants).toEqual([5, 65, 125]);
  expect(ally.stats.attackRange).toBe(range);
});

it('enchants a teammate touched by the ball and refunds mana once for its knockback and explosion', () => {
  const { w, h, ally, enemy } = fixture();
  const miss = w.heroes.B3;
  place(w, miss, 7775, 8700);
  const mana = h.mana;
  cast(w, h, 'Q', enemy);
  step(w, 12);
  expect(ally.marks.milio_fired_up?.sourceSeat).toBe(h.seatId);
  expect(miss.marks.milio_fired_up).toBeUndefined();
  expect(h.mana).toBe(mana - 25);
  step(w, 18);
  expect(enemy.slowBps).toBe(4000 + 5 * h.stats.abilityPower);
  expect(h.mana).toBeLessThan(mana - 20);
  expect(h.bill.skillHitRateBySlot.Q.hits).toBe(1);
});

it('moves a burning campfire to a new ally on a free recast and retains its original cooldown', () => {
  const { w, h, ally } = fixture();
  const other = w.heroes.B3;
  place(w, other, 8600);
  const delay = h.spec.kit.W.primitives[0]!.castDelayTicks;
  const start = w.tick;
  cast(w, h, 'W', ally);
  step(w, 7);
  expect(w.tickContext(h.seatId).self.skills.W.recastReadyAt).toBe(start + delay + 10);
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: other.id })).toBe(false);
  const cooldownEnd = w.tick + h.skills.W.cooldownTicks;
  step(w, 10);
  const mana = h.mana;
  const command = w.tick;
  cast(w, h, 'W', other);
  expect(h.skills.W.recastReadyAt).toBe(command + delay);
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: ally.id })).toBe(false);
  step(w, 10);
  expect(h.skills.W.recastReadyAt).toBe(command + delay + 10);
  expect(h.mana).toBeGreaterThanOrEqual(mana);
  expect(w.tick + h.skills.W.cooldownTicks).toBe(cooldownEnd);
  expect(ally.marks.milio_campfire_range).toBeUndefined();
  expect(other.marks.milio_campfire_range?.sourceSeat).toBe(h.seatId);
  step(w, h.skills.W.recastUntil! - w.tick);
  expect(h.skills.W.recastReadyAt).toBeUndefined();
});

it('cleanses the ally, applies 50% AP healing and timed 65% tenacity, preserving airborne displacement', () => {
  const { w, h, ally } = fixture();
  ally.hp = 10;
  ally.stunned = ally.rooted = ally.suppressed = ally.silenced = 40;
  ally.airborneUntil = 18;
  cast(w, h, 'R');
  expect(ally.hp).toBe(260);
  expect([ally.stunned, ally.rooted, ally.suppressed, ally.silenced]).toEqual([0, 0, 0, 0]);
  expect(ally.airborneUntil).toBe(18);
  expect(controlDuration(ally, 100, w.tick)).toBe(35);
  expect(ally.marks.milio_fired_up?.sourceSeat).toBe(h.seatId);
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: ally.id })).toBe(false);
  step(w, 61);
  expect(controlDuration(ally, 100, w.tick)).toBe(100);
});
