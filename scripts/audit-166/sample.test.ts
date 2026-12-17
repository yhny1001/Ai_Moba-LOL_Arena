import { expect, it } from 'vitest';
import { lolArena } from '../../packages/rift-sim/test/fixtures.js';
import { MatchSampler } from './sample.js';

it('attributes a placed farsight ward and its destruction to the respective seats', () => {
  const { w, h, e } = lolArena('ashe', 'orianna');
  const sampler = new MatchSampler(w);
  e.trinket = 'farsight_alteration';
  e.wardCharges = 1;
  expect(w.skills.cast(e, { slot: 'WARD', targetPos: e.position })).toBe(true);
  const beacon = [...w.units.values()].find(u => u.type === 'ward' && u.kind === 'beacon')!;
  expect(w.damage(h, beacon, 100, 'true', 'attack')).toBe(1);
  const { seats } = sampler.snapshot(w);
  expect(seats[e.seatId]).toMatchObject({ visionScore: 0, wardsPlaced: 1, wardsCleared: 0 });
  expect(seats[h.seatId]).toMatchObject({ visionScore: 2, wardsPlaced: 0, wardsCleared: 1 });
});

it('samples successful support shares only at the ten-minute checkpoint', () => {
  const {w,h} = lolArena('ashe', 'orianna');
  const sampler = new MatchSampler(w);
  h.cs = 17;
  h.supportMinionsShared = 11;
  w.tick = 12000;
  expect(sampler.snapshot(w).seats[h.seatId]).toMatchObject({cs:17,supportMinionsShared:11});
  w.tick = 24000;
  expect(sampler.snapshot(w).seats[h.seatId]).not.toHaveProperty('supportMinionsShared');
});
