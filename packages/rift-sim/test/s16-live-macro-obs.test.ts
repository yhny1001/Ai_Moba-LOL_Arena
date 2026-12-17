import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import type { SeatId } from '@arena/protocol';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { spellbookSwap } from '../src/keystones.js';
import { lolArena, statParityArena } from './fixtures.js';

it('hides an unseen Flash after the caster comes back into view within the same tick', () => {
  const { w, h, e } = lolArena('lux', 'zed');
  w.place(e, { x: 12600, y: 8100 });
  w.fog.refresh();
  expect(w.skills.cast(e, { slot: 'SUMMONER_1', targetPos: { x: 12500, y: 8100 } })).toBe(true);
  w.place(e, { x: h.position.x + 50, y: h.position.y });
  w.fog.refresh();
  expect(w.observation(h.seatId).sense.visibleEnemies.find(v => v.id === e.id)?.observedCasts).toEqual([]);
});

it('keeps an unseen ultimate hidden when the caster re-enters sight in the cast tick', () => {
  const { w, e, h } = lolArena('zed', 'lux');
  w.place(e, { x: 12600, y: 8100 });
  w.fog.refresh();
  expect(w.skills.cast(e, { slot: 'R', targetPos: h.position })).toBe(true);
  w.place(e, { x: h.position.x + 50, y: h.position.y });
  w.fog.refresh();
  expect(w.observation('B1').sense.visibleEnemies.find(v => v.id === e.id)?.observedCasts).toEqual([]);
});

it('records the spell before spellbook restoration and respects each witness for both casts', () => {
  const { w, h, e, ally } = statParityArena('lux', 'zed');
  w.tick = 7200;
  spellbookSwap(w, e, { slot: 'SUMMONER_2', spell: 'barrier' });
  w.tick += 100;
  e.summoners[1].cooldownTicks = 0;
  ally.nearsightUntil = w.tick + 10;
  expect(w.skills.cast(e, { slot: 'SUMMONER_1', targetPos: h.position })).toBe(true);
  w.place(ally, { x: h.position.x + 10, y: h.position.y });
  expect(w.skills.cast(e, { slot: 'SUMMONER_2' })).toBe(true);
  expect(e.summoners[1].spell).toBe('cleanse');
  w.fog.refresh();
  const casts = (seat: SeatId) => w.observation(seat).sense.visibleEnemies.find(v => v.id === e.id)?.observedCasts;
  const flash = { tick: 7300, slot: 'SUMMONER_1', summonerSpell: 'flash' };
  const barrier = { tick: 7300, slot: 'SUMMONER_2', summonerSpell: 'barrier' };
  expect(casts(h.seatId)).toEqual([flash, barrier]);
  expect(casts(ally.seatId)).toEqual([barrier]);
});

it('reports remaining Baron ticks to self and allies until expiry or death', () => {
  const { w, h, e, ally } = lolArena('lux', 'zed');
  const check = (value?: number) => {
    w.fog.refresh();
    expect(w.observation(h.seatId).self.baronBuffTicksRemaining).toBe(value);
    expect(w.observation(ally.seatId).allies.find(a => a.id === h.id)?.baronBuffTicksRemaining).toBe(value);
  };
  h.baronBuff = 3; check(3);
  w.tick = 2; check(1);
  w.tick++; check();
  h.baronBuff = 50; w.damage(e, h, h.hp + h.shield, 'true'); check();
});

it('keeps turret heat through minion shots until exactly five seconds after the last champion hit', () => {
  const { w, h } = lolArena('darius', 'lux');
  const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
  const at = (dx: number) => ({ x: tower.position.x - dx, y: tower.position.y });
  w.place(h, at(300)); h.maxHp = h.hp = 100000;
  const heat = () => {
    w.fog.refresh();
    const seen = w.observation('R1').sense.structures.find(s => s.id === tower.id);
    return seen?.kind === 'turret' ? seen.towerHeatStacks : undefined;
  };
  for (const stacks of [1, 2, 3]) {
    w.tick += 24; updateBattlefield(w);
    expect(heat()).toBe(stacks);
  }
  const lastHeroHit = w.tick;
  w.place(h, at(1800));
  const minion = spawnMinion(w, 'blue', 'mid', 'siege', at(100));
  w.tick += 24; updateBattlefield(w);
  expect(minion.hp).toBeLessThan(minion.maxHp);
  expect(heat()).toBe(3);
  w.tick = lastHeroHit + 99; updateBattlefield(w);
  expect(heat()).toBe(3);
  w.tick++; updateBattlefield(w);
  expect(heat()).toBeUndefined();
  expect(tower.heroShots).toBe(0);
});

it('keeps an unannounced hidden epic death out of proposal binding and termination', () => {
  const { w, h } = lolArena('lux', 'zed');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  w.tick = 7000; updateBattlefield(w);
  w.damage(null, dragon, dragon.hp, 'true');
  expect(dragon.hp).toBe(0);
  expect(w.fog.visible(h.side, dragon)).toBe(false);
  expect(w.observation('B1').sense.monsters.find(m => m.id === dragon.id)?.hp).toBeNull();
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'CONTEST_DRAGON', rallyPos: dragon.home, etaTicks: 0, invitedSeats: ['B2'] });
  expect(w.bus.contracts.blue?.request).toMatchObject({ targetId: dragon.id });
  w.bus.endResolution(w.tick);
  expect(w.bus.contracts.blue?.status).toBe('PENDING');
});

it('repeats the state hash in two independent processes after a witnessed Flash', () => {
  const program = `
    import { lolArena } from './test/fixtures.ts';
    const { w, h, e } = lolArena('lux', 'zed');
    if (!w.skills.cast(e, { slot: 'SUMMONER_1', targetPos: h.position })) throw Error('Flash failed');
    w.fog.refresh();
    if (!w.observation('B1').sense.visibleEnemies.some(v => v.observedCasts.some(c => c.summonerSpell === 'flash'))) throw Error('missing Flash');
    for (let i = 0; i < 40; i++) w.step();
    console.log(w.finalStateHash);
  `;
  const run = () => execFileSync(process.execPath, ['--conditions=development', '--import', 'tsx', '--input-type=module', '-e', program],
    { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim();
  const first = run();
  expect(first).toMatch(/^[a-f\d]+$/i);
  expect(run()).toBe(first);
}, 60000);
