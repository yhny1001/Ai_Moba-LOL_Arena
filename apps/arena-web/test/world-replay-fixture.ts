import { DRAFT_STEPS, LockedDraftSchema, SEAT_IDS, SKILL_SLOTS, type SeatId, type SkillSlot } from '@arena/protocol';
import { LOL_M1_CATALOG } from '../../../packages/hero-catalog/src/index.js';
import { RiftWorld } from '../../../packages/rift-sim/src/index.js';
import { bySeat, CATALOG, seatFamily } from '../src/data/catalog.js';
import { playbooks } from '../src/data/draft.js';

const first = ['zed', 'orianna', 'lux', 'caitlyn', 'thresh', 'malphite', 'yasuo', 'aatrox', 'lee_sin', 'vayne'];
const second = ['darius', 'pyke', 'lux', 'caitlyn', 'thresh', 'malphite', 'yasuo', 'aatrox', 'lee_sin', 'vayne'];

/** Two ten-seat exhibition games cover all twelve stars. Only the setup and seat orders are scripted.
 * Every frame, entity descriptor and event is written by RiftWorld's own recorder. */
export function recordStarGame(game: 1 | 2) {
  const pool = game === 1 ? first : second;
  const assignments = bySeat((_, i) => ({ championId: pool[i]!, summonerSpells: ['flash', 'cleanse'] as const }));
  const picks = { blue: 0, red: 5 };
  const selections = DRAFT_STEPS.map((step, i) => ({ ...step, championId:
    step.action === 'ban' ? CATALOG[i]!.slug : pool[picks[step.side]++]! }));
  const w = new RiftWorld({ matchId: 's16-stars-game-' + game, seriesId: 's16-stars', seed: 16231 + game,
    catalogVersion: 'lol-' + LOL_M1_CATALOG[0]!.lolPatch, catalog: LOL_M1_CATALOG,
    draft: LockedDraftSchema.parse({ gameNumber: game, fearlessDraft: false,
      history: game === 1 ? [] : [{ gameNumber: 1, picks: { blue: first.slice(0, 5), red: first.slice(5) } }],
      selections, assignments }), playbooks,
    participants: bySeat(id => ({ family: seatFamily[id], modelId: 'stub/' + seatFamily[id] })),
    seats: { onTick: () => ({ action: {}, elapsedMs: 0 }) }, recordReplay: true });
  const near = { x: 7880, y: 8000 }, far = { x: 8180, y: 8000 };
  function advance(ticks: number) { for (let i = 0; i < ticks; i++) w.step(); }
  function cast(id: SeatId, slot: SkillSlot, target?: SeatId, position = target ? w.heroes[target].position : near) {
    const h = w.heroes[id];
    if (!w.skills.cast(h, { slot, targetUnitId: target, targetPos: position }))
      throw new Error('Rejected ' + h.spec.slug + ' ' + slot + ' at tick ' + w.tick);
  }
  for (const [i, h] of w.heroList.entries()) {
    w.place(h, { x: 7800 + (i % 5) * 90, y: 7870 + Math.floor(i / 5) * 360 });
    h.level = 11;
    h.hp = h.maxHp = 8000;
    h.skills.W.charges = h.skills.W.maxCharges;
    for (const slot of SKILL_SLOTS) h.skills[slot].rank = 1;
  }
  advance(1);
  if (game === 1) {
    cast('B1', 'W', undefined, far);
    cast('B2', 'Q', undefined, near);
    cast('B4', 'W', undefined, { x: 7930, y: 7780 });
    cast('B5', 'W', undefined, near);
    // The twelve M1 kits do not summon these three. Use the same deployment entry point as P10/P27.
    for (const [i, kind] of (['pet', 'turret', 'pillar'] as const).entries())
      w.deploy(w.heroes.B4, kind, { x: near.x + i * 125, y: near.y - 180 }, 500, 36);
    w.emote(w.heroes.B5, 'mastery');
  }
  advance(3);
  const propsTick = w.tick;
  // Place the shooter and wall on the river centerline so the missile meets the wall before its owner.
  w.place(w.heroes.B3, { x: 7600, y: 8000 });
  w.place(w.heroes.R2, { x: 7900, y: 8000 });
  w.fog.refresh();
  cast('R2', 'W', undefined, w.heroes.B3.position);
  cast('B3', 'Q', 'R2');
  advance(88);

  const ultimateTicks = new Map<SeatId, number>();
  for (const id of SEAT_IDS) {
    const h = w.heroes[id], target = h.side === 'blue' ? 'R3' : 'B3';
    w.place(h, near); w.place(w.heroes[target], far);
    w.fog.refresh();
    // Malphite (R1) knocks up B3 immediately before Yasuo (R2) issues Last Breath.
    cast(id, 'R', target);
    ultimateTicks.set(id, w.tick);
    advance(id === 'R1' ? 10 : 43);
  }
  advance(70);
  const pyke = w.heroList.find(h => h.spec.slug === 'pyke');
  const execute = pyke?.spec.kit.R.primitives.find(p => p.id === 'P15');
  const pykePower = pyke && execute && w.skills.executePower(pyke, w.heroes.R4, execute, pyke.skills.R.rank);
  const output = w.output();
  return { replay: output.replay!, telemetry: output.telemetry, ultimateTicks, propsTick, pykePower };
}
