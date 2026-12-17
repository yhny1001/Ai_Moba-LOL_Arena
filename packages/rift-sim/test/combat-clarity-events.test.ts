import { HERO_STATUS_BITS as B, MatchReplayPackageSchema, RUNE_VALUES } from '@arena/protocol';
import { expect, it } from 'vitest';
import { activate, ignite } from '../src/combat.js';
import { onImmobilize, onRuneHit } from '../src/keystones.js';
import { bonePlatingReduce } from '../src/rune-effects.js';
import { RiftWorld } from '../src/world.js';
import { advance, lolArena, statParityArena } from './fixtures.js';

function castIgnite(w: RiftWorld) {
  const h = w.heroes.B1, e = w.heroes.R1;
  h.summoners[0].spell = 'ignite';
  expect(activate(w, h, { slot: 'SUMMONER_1', targetUnitId: e.id }, e, e.position)).toBe(true);
}

it.each([false, true])('records Ignite ticks and the status transition, cleanse=%s', cleanse => {
  const { w, e } = statParityArena('ahri', 'lux');
  castIgnite(w);
  advance(w, 21);
  if (cleanse) {
    w.step({ onTick: id => ({ elapsedMs: 0, action: id === e.seatId ? { cast: { slot: 'SUMMONER_2' } } : {} }) });
  }
  advance(w, 90);
  const statuses = w.events.filter(x => x.kind === 'hero_status' && x.seatId === e.seatId);
  expect(statuses).toContainEqual(expect.objectContaining({ tick: 1, bits: B.IGNITED | B.GRIEVOUS, sourceSeat: 'B1' }));
  expect(statuses).toContainEqual(expect.objectContaining({ tick: cleanse ? 22 : 100, bits: 0 }));
  const burns = w.events.filter(x => x.kind === 'combat_proc' && x.proc === 'ignite_tick');
  expect(burns.map(x => x.tick)).toEqual(cleanse ? [20] : [20, 40, 60, 80, 100]);
  for (const x of burns) expect(x).toMatchObject({ sourceSeat: 'B1', targetId: e.id, amount: 15, damageType: 'true' });
  const replay = MatchReplayPackageSchema.parse(w.output().replay);
  expect(replay.events.every((x, i, a) => x.tick <= replay.header.durationTicks && (!i || x.tick >= a[i - 1]!.tick))).toBe(true);
});

it('records Ahri E charm at impact', () => {
  const { w, h, e } = lolArena('ahri', 'lux');
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  advance(w, 12);
  expect(w.events.some(x => x.kind === 'hero_status' && x.seatId === e.seatId && x.sourceSeat === h.seatId && (x.bits & B.CHARMED))).toBe(true);
});

it('records delayed Electrocute and Scorch and preserves the headless state hash', () => {
  const request = lolArena('ahri', 'lux', undefined, undefined, 'electrocute').w.request;
  const hashes = [true, false].map(recordReplay => {
    const w = new RiftWorld({ ...request, recordReplay });
    const h = w.heroes.B1, e = w.heroes.R1;
    w.place(h, { x: 7600, y: 8000 }); w.place(e, { x: 7900, y: 8000 });
    h.runeFx = { ...h.runeFx!, runes: new Set(['scorch']) };
    castIgnite(w);
    for (let i = 0; i < 3; i++) w.damage(h, e, 10, 'true', 'spell');
    advance(w, 105);
    if (recordReplay) {
      for (const [proc, tick] of [['electrocute', RUNE_VALUES.electrocute.delayTicks], ['scorch', RUNE_VALUES.scorch.delayTicks]] as const) {
        const event = w.events.find(x => x.kind === 'combat_proc' && x.proc === proc);
        expect(event).toMatchObject({ tick, targetId: e.id, sourceSeat: h.seatId });
        expect(event?.kind === 'combat_proc' && event.amount).toBeGreaterThan(0);
      }
    } else expect(w.events.some(x => x.kind === 'hero_status' || x.kind === 'combat_proc')).toBe(false);
    return w.finalStateHash;
  });
  expect(hashes[0]).toBe(hashes[1]);
});

it('records unoccupied Comet and Aftershock impact centers', () => {
  for (const rune of ['arcane_comet', 'aftershock'] as const) {
    const { w, h, e } = lolArena('ahri', 'lux', undefined, undefined, rune);
    const center = { ...(rune === 'aftershock' ? h.position : e.position) };
    if (rune === 'arcane_comet') w.damage(h, e, 10, 'true', 'spell');
    else { e.stunned = 10; onImmobilize(w, h, e); }
    w.place(e, { x: 12500, y: 8000 });
    advance(w, rune === 'arcane_comet' ? RUNE_VALUES.arcane_comet.landDelayTicks : RUNE_VALUES.aftershock.durationTicks);
    const impacts = w.events.filter(x => x.kind === 'combat_proc' && x.proc === (rune === 'aftershock' ? 'aftershock_burst' : rune));
    expect(impacts).toHaveLength(1);
    expect(impacts[0]).toMatchObject({ position: center, sourceSeat: h.seatId });
    expect(impacts[0]).not.toHaveProperty('targetId');
  }
});

it('records fully charged Fleet at full HP, Bone Plating absorption and magic burn damage', () => {
  const { w, h, e } = lolArena('ahri', 'lux', undefined, undefined, 'fleet_footwork');
  h.rune!.stacks = RUNE_VALUES.fleet_footwork.maxCharges;
  onRuneHit(w, h, e, 'attack', 1, e.hp);
  e.runeFx = { ...e.runeFx!, runes: new Set(['bone_plating']) };
  bonePlatingReduce(w, e, h, 7);
  expect(bonePlatingReduce(w, e, h, 7)).toBe(0);
  ignite(w, h, e, 100, 1, true);
  advance(w, 20);
  expect(w.events).toContainEqual(expect.objectContaining({ proc: 'fleet_footwork', amount: 0, damageType: 'heal' }));
  expect(w.events).toContainEqual(expect.objectContaining({ proc: 'bone_plating', amount: 7, damageType: 'shield' }));
  expect(w.events).toContainEqual(expect.objectContaining({ proc: 'red_burn', tick: 20, damageType: 'magic' }));
});

it('separates Elder execute from the triggering Ignite and rune damage', () => {
  for (const proc of ['ignite_tick', 'electrocute'] as const) {
    const { w, h, e } = lolArena('ahri', 'lux');
    h.elderBuff = 150;
    e.hp = 80;
    if (proc === 'ignite_tick') {
      ignite(w, h, e, 20, 1, false, false, true);
      advance(w, 20);
    } else expect(w.procDamage(proc, h, e, 20, 'true')).toBe(80);
    expect(e.hp).toBe(0);
    expect(w.events).toContainEqual(expect.objectContaining({ proc, targetId: e.id, amount: 20 }));
    expect(w.events).toContainEqual(expect.objectContaining({ proc: 'elder_execute', targetId: e.id, amount: proc === 'ignite_tick' ? 61 : 60 }));
  }
});

it('records a zero-damage First Strike opening once without a damage number', () => {
  const { w, h, e } = lolArena('ahri', 'lux', undefined, undefined, 'first_strike');
  for (let i = 0; i < 2; i++) onRuneHit(w, h, e, 'spell', 1, e.hp);
  const events = w.events.filter(x => x.kind === 'combat_proc' && x.proc === 'first_strike');
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ sourceSeat: h.seatId, targetId: e.id });
  expect(events[0]).not.toHaveProperty('amount');
});
