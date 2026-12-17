import { sideOf } from '@arena/protocol';
import type { MatchSimulationRequest, SeatControllerMap } from '@arena/protocol';
import { WORKSPACE_TEMPLATES, createMatchSeatController } from '@arena/sandbox';
import type { TemplateName } from '@arena/sandbox';
import { RiftWorld } from '@arena/rift-sim';
import { bySeat } from '../src/common.js';
import {
  StubEvolutionProvider,
  draftGame,
  resolveChampionCatalog,
} from '../src/index.js';

export async function request(seed = 1, maxTicks = 7): Promise<MatchSimulationRequest> {
  const catalog = await resolveChampionCatalog(),
    p = new StubEvolutionProvider();
  return {
    seed,
    maxTicks,
    matchId: 'match-' + seed,
    campaignId: 'test',
    generation: 0,
    catalog,
    ...(await draftGame(catalog, { blue: p, red: p }, { seed, gameNumber: 1, reports: [] })),
    seats: { onTick: () => ({ action: {}, elapsedMs: 0.25 }) },
    recordReplay: false,
  };
}
export async function play(blue: TemplateName, red: TemplateName, seed: number) {
  const req = await request(seed);
  const seats = createMatchSeatController(bySeat((id) => WORKSPACE_TEMPLATES[sideOf(id) === 'blue' ? blue : red]));
  try {
    const world = new RiftWorld({ ...req, seats, maxTicks: undefined });
    const clearedBuff = { B2: false, R2: false };
    while (world.step()) {
      // Only the camp's actual slayer gets its buff. Death clears it again.
      for (const id of ['B2','R2'] as const) {
        const jungler = world.heroes[id];
        if (jungler.blueBuff || jungler.redBuff) clearedBuff[id] = true;
      }
    }
    const nexusHp = { blue: world.units.get('blue-nexus')!.hp, red: world.units.get('red-nexus')!.hp };
    return { ...world.output(), events: world.events, draft: req.draft, clearedBuff, nexusHp };
  } finally {
    await seats.close();
  }
}
export const fixedSeats: SeatControllerMap = {
  onMatchStart: () => ({ elapsedMs: 0.125 }),
  onTick: () => ({ action: { move: { mode: 'stop' } }, elapsedMs: 0.25 }),
};
