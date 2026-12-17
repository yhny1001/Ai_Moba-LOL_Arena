import { expect, it } from 'vitest';
import { SEAT_IDS, SkillPrimitiveSpecSchema } from '@arena/protocol';
import type { MatchInitContext, SeatId } from '@arena/protocol';
import { RiftWorld } from '../src/world.js';
import { advance, idle, lolArena, primitives } from './fixtures.js';

it('shares the complete public draft kit and power profile with all ten seats at init', () => {
  const fixture = lolArena('orianna', 'darius').w;
  const starts = new Map<SeatId, MatchInitContext>();
  const world = new RiftWorld({ ...fixture.request, seats: { ...idle, onMatchStart(id, init) {
    starts.set(id, init);
    return { elapsedMs: 0 };
  } } });
  expect([...starts.keys()]).toEqual(SEAT_IDS);
  for (const { roster } of starts.values()) {
    expect(Object.keys(roster!)).toEqual(SEAT_IDS);
    for (const hero of world.heroList) {
      const entry = roster![hero.seatId];
      expect(entry.kit).toBe(hero.spec.kit);
      expect(Object.isFrozen(entry.kit)).toBe(true);
      expect(entry.powerSpike).toBe(hero.spec.powerSpike);
      expect(entry.archetype).toBe(hero.spec.archetype);
    }
  }
});

it('shows active control durations only on currently visible enemies', () => {
  const { w, h, e } = lolArena('orianna', 'darius');
  w.tick = 100;
  Object.assign(e, { stunned: 111, rooted: 112, silenced: 113, suppressed: 114, taunted: 115,
    polymorphed: 116, stasis: 117, nearsightUntil: 118 });
  const observe = () => {
    w.fog.refresh();
    return w.observation(h.seatId).sense;
  };
  const enemy = () => observe().visibleEnemies.find(u => u.seatId === e.seatId);
  const timers = { stunnedTicks: 11, rootedTicks: 12, silencedTicks: 13, suppressedTicks: 14,
    tauntedTicks: 15, polymorphedTicks: 16, stasisTicks: 17, nearsightedTicks: 18 };
  expect(enemy()).toMatchObject(timers);
  for (const mode of ['fear', 'charm', 'berserk'] as const) {
    e.tauntMode = mode;
    const view = enemy()!;
    expect(view.tauntedTicks).toBeUndefined();
    expect(view.fearedTicks).toBe(mode === 'fear' ? 15 : undefined);
    expect(view.charmedTicks).toBe(mode === 'charm' ? 15 : undefined);
  }
  h.nearsightUntil = 120;
  h.nearsightRadius = 100;
  expect(enemy()).toBeUndefined();
  h.nearsightUntil = 0;
  const position = { ...e.position };
  w.place(e, w.heroes.R5.position);
  const fog = observe();
  expect(fog.visibleEnemies.some(u => u.seatId === e.seatId)).toBe(false);
  expect(Object.keys(fog.lastSeenEnemies[e.seatId]!).sort()).toEqual(['elapsedTicks', 'lastSeenTick', 'position']);
  w.place(e, position);
  w.tick = 118;
  const expired = enemy();
  expect(expired).toBeDefined();
  for (const field of [...Object.keys(timers), 'fearedTicks', 'charmedTicks', 'grounded']) expect(expired).not.toHaveProperty(field);
});

it('reports active grounding without consuming a spell shield or changing deterministic state', () => {
  const runs = [false, true].map(read => {
    const { w, h, e } = lolArena('orianna', 'darius');
    const zone = SkillPrimitiveSpecSchema.parse({ ...primitives.find(p => p.id === 'P19'), castDelayTicks: 0 });
    w.skills.schedule(h, zone, e.position, null, 1, null);
    if (read) expect(w.observation(h.seatId).sense.visibleEnemies.find(u => u.seatId === e.seatId)?.grounded).toBe(true);
    e.passives.add('spell_shield');
    w.fog.refresh();
    if (read) expect(w.observation(h.seatId).sense.visibleEnemies.find(u => u.seatId === e.seatId)).not.toHaveProperty('grounded');
    expect(e.spellShieldReady).toBe(0);
    advance(w, 25);
    return w.finalStateHash;
  });
  expect(runs[0]).toBe(runs[1]);
});

it.each(['CROSS_MAP_SYNC', 'WOMBO_ENGAGE', 'PEEL_CARRY', 'BAIT_TRAP'] as const)(
  '%s validates the anchor team and releases at the deadline or on anchor or target death', tactic => {
    for (const cause of ['deadline', 'anchor death', 'target death'] as const) {
      const { w, h, ally, e } = lolArena('orianna', 'darius');
      const proposal = { kind: 'PROPOSE', intent: 'GANK', tactic, rallyPos: h.position, etaTicks: 20, invitedSeats: [ally.seatId] } as const;
      w.bus.deliver(h, { ...proposal, anchorSeat: e.seatId });
      expect(w.bus.contracts.blue).toBeNull();
      expect(w.bus.next[h.seatId]).toBe(0);
      w.bus.deliver(h, { ...proposal, anchorSeat: 'B3', ...(cause === 'target death' && { targetId: e.id }) });
      const pending = w.bus.view(ally).activeContract!;
      expect(pending.status).toBe('PENDING');
      w.tick++;
      w.bus.deliver(ally, { kind: 'ACK', proposalId: pending.proposalId, readyInTicks: 3 });
      expect(w.bus.view(h).activeContract).toMatchObject({ status: 'LOCKED_CONTRACT', executeTick: 20 });
      if (cause === 'target death') {
        w.damage(h, e, 99_999, 'true');
        expect(e.hp).toBe(0);
        expect(w.heroes.B3.hp).toBeGreaterThan(0);
        w.bus.endResolution(w.tick);
      } else if (cause === 'anchor death') {
        w.heroes.B3.hp = 0;
        w.bus.endResolution(w.tick);
      } else {
        w.bus.endResolution(119);
        expect(w.bus.view(h).activeContract?.status).toBe('LOCKED_CONTRACT');
        w.bus.endResolution(120);
      }
      expect(w.bus.view(h).activeContract).toBeNull();
    }
  });
