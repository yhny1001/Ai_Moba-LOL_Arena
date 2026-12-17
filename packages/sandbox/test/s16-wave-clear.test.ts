import { SEAT_FUEL_STEPS, SKILL_SLOTS } from '@arena/protocol';
import type { SkillSlot, TickAction, Vec2 } from '@arena/protocol';
import { expect, it } from 'vitest';
import { spawnMinion } from '../../rift-sim/src/battlefield.js';
import type { Minion, Structure } from '../../rift-sim/src/entities.js';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { createLolBaselineWorkspace, SeatRuntime } from '../src/index.js';

const workspace = createLolBaselineWorkspace();

function seat(champion: string, tick: number, ranks: Partial<Record<SkillSlot, number>>) {
  const { w, h, e } = lolArena(champion, 'lux', 'maokai');
  w.tick = tick;
  h.gold = 0;
  for (const slot of SKILL_SLOTS) h.skills[slot].rank = ranks[slot] ?? 0;
  for (const [i, enemy] of w.teams.red.entries()) w.place(enemy, { x: 13000 + i * 60, y: 13000 });
  for (const [i, ally] of w.teams.blue.entries()) if (ally !== h) w.place(ally, { x: 3000 + i * 60, y: 9000 });
  const vm = new SeatRuntime(workspace);
  const init = w.observation(h.seatId);
  expect(vm.onMatchStart({ matchId: 'wave-clear', seatId: h.seatId, championId: h.spec.slug,
    myHeroSpec: init.myHeroSpec, playbook: init.playbook }).error).toBeUndefined();
  const spent = { fuel: 0 };
  function turn() {
    w.fog.refresh();
    let action: TickAction = {};
    w.step({ onTick(id, ctx) {
      if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
      const result = vm.onTick(ctx);
      action = result.action;
      spent.fuel = result.fuelUsed ?? 0;
      return result;
    } });
    expect(h.bill.faults).toEqual([]);
    return action;
  }
  return { w, h, e, spent, turn, close: () => vm.close() };
}
const toward = (from: Vec2, to: Vec2, d: number) => {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: Math.round(from.x + (to.x - from.x) * d / len), y: Math.round(from.y + (to.y - from.y) * d / len) };
};

it.each(['ziggs', 'jhin'])('clears a siege wave with the correct area spell target for %s', async champion => {
  const { w, h, turn, close } = seat(champion, 30000, { Q: 3 });
  try {
    const crystal = w.units.get('blue-mid-crystal') as Structure;
    const front = toward(crystal.position, { x: 14000, y: 14000 }, 160);
    const wave: Minion[] = (['melee', 'melee', 'siege', 'super'] as const)
      .map((kind, i) => spawnMinion(w, 'red', 'mid', kind, { x: front.x + (i % 2) * 70, y: front.y + Math.floor(i / 2) * 70 }));
    for (const m of wave) { m.target = crystal; m.nextScan = w.tick + 200; }
    w.place(h, toward(crystal.position, { x: 400, y: 400 }, champion === 'jhin' ? 250 : 420));
    const action = turn();
    expect(action.cast?.slot).toBe('Q');
    expect(action.intentTag).toBe('技能守家清兵');
    if (champion === 'jhin') expect(wave.map(m => m.id)).toContain(action.cast?.targetUnitId);
    expect(w.observation(h.seatId).acceptedCasts).toContain('Q');
  } finally { await close(); }
});

it('stays well inside the tick fuel budget against three stacked siege waves', async () => {
  const { w, h, spent, turn, close } = seat('ziggs', 30000, { Q: 3, W: 3, E: 3, R: 1 });
  try {
    const crystal = w.units.get('blue-mid-crystal') as Structure;
    const front = toward(crystal.position, { x: 14000, y: 14000 }, 260);
    const kinds = ['melee', 'melee', 'melee', 'ranged', 'ranged', 'siege'] as const;
    for (let i = 0; i < 18; i++) {
      const m = spawnMinion(w, 'red', 'mid', i === 17 ? 'super' : kinds[i % 6]!, { x: front.x + (i % 6) * 55 - 140, y: front.y + Math.floor(i / 6) * 55 });
      m.target = crystal; m.nextScan = w.tick + 200;
    }
    w.place(h, toward(crystal.position, { x: 400, y: 400 }, 420));
    const action = turn();
    expect(action.intentTag).toBe('技能守家清兵');
    expect(spent.fuel).toBeLessThan(SEAT_FUEL_STEPS / 2);
  } finally { await close(); }
});

it('secures a low cannon with a targeted spell during laning, but keeps the mana it needs', async () => {
  const { w, h, turn, close } = seat('annie', 2400, { Q: 1 });
  try {
    w.place(h, { x: 6600, y: 6600 });
    const cannon = spawnMinion(w, 'red', 'mid', 'siege', { x: 7000, y: 6800 });
    cannon.hp = 60;
    cannon.nextScan = w.tick + 200;
    const action = turn();
    expect(action.cast).toMatchObject({ slot: 'Q', targetUnitId: cannon.id });
    expect(action.intentTag).toBe('技能补刀');
  } finally { await close(); }
  const dry = seat('annie', 2400, { Q: 1 });
  try {
    dry.w.place(dry.h, { x: 6600, y: 6600 });
    const cannon = spawnMinion(dry.w, 'red', 'mid', 'siege', { x: 7000, y: 6800 });
    cannon.hp = 60;
    dry.h.mana = Math.floor(dry.h.maxMana * 0.2);
    expect(dry.turn().cast?.slot).not.toBe('Q');
  } finally { await dry.close(); }
});

it('hits the siege minion on its inhibitor before a champion standing in range', async () => {
  const { w, h, e, turn, close } = seat('caitlyn', 30000, {});
  try {
    const crystal = w.units.get('blue-mid-crystal') as Structure;
    const sieger = spawnMinion(w, 'red', 'mid', 'super', toward(crystal.position, { x: 14000, y: 14000 }, 150));
    sieger.target = crystal; sieger.nextScan = w.tick + 200;
    w.place(h, toward(sieger.position, { x: 400, y: 400 }, 300));
    w.place(e, toward(h.position, { x: 14000, y: 6000 }, 600));
    const action = turn();
    expect(action.cast).toMatchObject({ slot: 'AA', targetUnitId: sieger.id });
  } finally { await close(); }
});

it('vaults away from a minion swarm at low health when no champion is near', async () => {
  const { w, h, turn, close } = seat('caitlyn', 30000, { E: 1 });
  try {
    w.place(h, { x: 7400, y: 7400 });
    h.hp = Math.floor(h.maxHp * 0.2);
    const swarm = [0, 1, 2].map(i => spawnMinion(w, 'red', 'mid', 'melee', { x: 7500 + i * 40, y: 7500 - i * 40 }));
    for (const m of swarm) { m.target = h; m.nextScan = w.tick + 200; }
    const action = turn();
    expect(action.cast?.slot).toBe('E');
    expect(swarm.map(m => m.id)).toContain(action.cast?.targetUnitId);
    expect(action.intentTag).toBe('脱离兵线围攻');
  } finally { await close(); }
});
