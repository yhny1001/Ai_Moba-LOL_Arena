import { describe, expect, it, vi } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { refresh } from '../src/entities.js';
import { cast, duel, place, step, windup } from './lol-world-fixture.js';

describe('16.23.1 deployed and multi-impact spell numbers', () => {
  it('Azir W gains eight base damage per level starting at level ten and reduces overlapping soldiers', () => {
    const { w, h, e } = duel('azir', 'ezreal', 'unsealed_spellbook');
    h.level = 11;
    h.skills.W.rank = 3;
    refresh(h, w.tick);
    h.stats.abilityPower = 100;
    cast(w, h, 'W', undefined, h.position);
    step(w, windup(h, 'W') + 2);
    h.skills.W.cooldownTicks = 0;
    cast(w, h, 'W', undefined, h.position);
    step(w, windup(h, 'W') + 2);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'AA', e);
    step(w, 25);
    const stabs = trace.mock.calls.filter(
      ([source, target, , type, hit]) => source === h && target === e && type === 'magic' && hit === 'attack',
    );
    // 80 (rank three), 16 (levels ten and eleven), 50% AP, then a 25% second soldier.
    expect(stabs.map(([, , amount]) => amount)).toEqual([146, 37]);
  });

  it('Azir rank two R uses 400 base damage in one packet', () => {
    const { w, h, e } = duel('azir', 'ezreal', 'unsealed_spellbook');
    h.skills.R.rank = 2;
    place(w, e, h.position.x + 300);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'R', undefined, e.position);
    step(w, windup(h, 'R') + 4);
    expect(
      trace.mock.calls
        .filter(([source, target, , , , , token]) => source === h && target === e && token?.slot === 'R')
        .map(([, , amount]) => amount),
    ).toEqual([400]);
  });

  it('Mel Q pays the first impact once and all five following rank-one impacts; R observes all six marks', () => {
    const { w, h, e } = duel('mel', 'ezreal', 'unsealed_spellbook');
    h.stats.abilityPower = 100;
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'Q', undefined, e.position);
    step(w, windup(h, 'Q') + 18);
    const hits = (slot: string) =>
      trace.mock.calls
        .filter(([src, target, , , , , token]) => src === h && target === e && token?.slot === slot)
        .map(([, , amount]) => amount);
    expect(hits('Q')).toEqual([85, 15, 15, 15, 15, 15]);
    expect(e.marks.overwhelm_B1?.stacks).toBe(6);
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 2);
    // Rank one R has 125 + 30% AP flat and 4 + 4% AP per stack.
    expect(hits('R')).toEqual([203]);
  });

  it('Mel uses the rank-zero 50 + 2 per mark execute before she learns her ultimate', () => {
    const { w, h, e } = duel('mel', 'ezreal', 'unsealed_spellbook');
    h.skills.R.rank = 0;
    e.stats.magicResist = 0; // Isolate the 52 raw magic damage breakpoint.
    e.hp = 55;
    w.damage(h, e, 1, 'true', 'spell');
    expect(e.hp).toBe(54);
    w.damage(h, e, 2, 'true', 'spell');
    expect(e.hp).toBe(0);
  });

  it('Zoe W consumes one shard and deals the uncut 15 + 10% AP three times', () => {
    const { w, h, e } = duel('zoe', 'ezreal', 'unsealed_spellbook');
    cast(w, e, 'SUMMONER_2', e);
    place(w, h, e.position.x);
    step(w, 2);
    place(w, h, e.position.x - 120);
    h.stats.abilityPower = 100;
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'W', e);
    step(w, windup(h, 'W') + 30);
    expect(
      trace.mock.calls
        .filter(([src, target, , , , , token]) => src === h && target === e && token?.slot === 'W')
        .map(([, , amount]) => amount),
    ).toEqual([25, 25, 25]);
  });

  it('Nunu E sends three salvos of three and a single rank-one root after the three-second window', () => {
    const { w, h, e } = duel('nunu', 'ezreal', 'unsealed_spellbook');
    // Call of the Freljord refreshes stats on the first hit.
    h.items = { ...h.items, abilityPower: 100 };
    refresh(h,w.tick);
    const trace = vi.spyOn(w, 'damage');
    for (let i = 0; i < 3; i++) {
      cast(w, h, 'E', undefined, e.position);
      step(w, 14);
    }
    step(w, 26);
    expect(e.rooted).toBeGreaterThan(w.tick);
    const hits = trace.mock.calls
      .filter(([src, target, , , , , token]) => src === h && target === e && token?.slot === 'E')
      .map(([, , amount]) => amount);
    expect(hits).toEqual([...Array<number>(9).fill(27), 100]);
  });

  it('Heimerdinger W delivers the same-target five-rocket BIN total at rank one', () => {
    const { w, h, e } = duel('heimerdinger', 'ezreal', 'unsealed_spellbook');
    h.stats.abilityPower = 100;
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'W', undefined, e.position);
    step(w, windup(h, 'W') + 25);
    const hits = trace.mock.calls
      .filter(([src, target, , , , , token]) => src === h && target === e && token?.slot === 'W')
      .map(([, , amount]) => Math.round(amount));
    expect(hits).toEqual([105, 22, 22, 22, 22]);
  });
  it.each([
    { rank: 1, initial: 180, extra: 44 },
    { rank: 2, initial: 225, extra: 57 },
    { rank: 3, initial: 270, extra: 70 },
  ])('Heimerdinger rank $rank upgraded rockets apply both falloffs to the same champion', ({ rank, initial, extra }) => {
    const { w, h, e } = duel('heimerdinger', 'ezreal', 'unsealed_spellbook');
    h.skills.R.rank = rank;
    h.stats.abilityPower = 100;
    e.maxHp = e.hp = 10000;
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 1);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'W', undefined, e.position);
    step(w, windup(h, 'W') + 50);
    const hits = trace.mock.calls
      .filter(([src, target, , , , , token]) => src === h && target === e && token?.slot === 'W')
      .map(([, , raw]) => raw);
    expect(hits.length).toBe(20);
    for (const [i, value] of hits.entries()) expect(value).toBeCloseTo(i === 0 ? initial : i < 5 ? extra : extra / 2, 4);
    expect(hits.slice(0, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(initial + 2 * extra, 4);
    expect(hits.slice(0, 6).reduce((a, b) => a + b, 0)).toBeCloseTo(initial + 4.5 * extra, 4);
    expect(hits.reduce((a, b) => a + b, 0)).toBeCloseTo(initial + 11.5 * extra, 4);
  });

  it('switching targets during the barrage starts a fresh full-damage prefix on the second champion', () => {
    const { w, h, e } = duel('heimerdinger', 'ezreal', 'unsealed_spellbook');
    const second = w.heroes.R2,
      aim = { ...e.position };
    h.stats.abilityPower = 100;
    e.maxHp = e.hp = second.maxHp = second.hp = 10000;
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 1);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'W', undefined, aim);
    const impacts = (victim: typeof e) =>
      trace.mock.calls
        .filter(([src, target, , , , , token]) => src === h && target === victim && token?.slot === 'W')
        .map(([, , raw]) => Math.round(raw));
    for (let t = 0; t < 50 && impacts(e).length < 6; t++) step(w, 1);
    expect(impacts(e)).toEqual([180, 44, 44, 44, 44, 22]);
    place(w, e, aim.x + 500, aim.y + 800);
    place(w, second, aim.x, aim.y);
    step(w, 60);
    expect(impacts(second)).toEqual([180, 44, 44, 44, 44, ...Array<number>(9).fill(22)]);
  });

  it('minions absorb all twenty upgraded rockets at full damage', () => {
    const { w, h, e } = duel('heimerdinger', 'ezreal', 'unsealed_spellbook');
    place(w, e, 11000);
    const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: h.position.x + 130, y: h.position.y });
    minion.maxHp = minion.hp = 10000;
    minion.stunned = w.tick + 200;
    h.stats.abilityPower = 100;
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 1);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'W', undefined, minion.position);
    step(w, windup(h, 'W') + 50);
    const hits = trace.mock.calls.filter(([src, target, , , , , token]) => src === h && target === minion && token?.slot === 'W');
    expect(hits).toHaveLength(20);
    for (const [, , raw] of hits) expect(raw).toBeCloseTo(180, 4);
  });
});
