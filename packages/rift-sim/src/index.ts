import type { MatchSimulationOutput } from '@arena/protocol';
import type { RiftRequest } from './entities.js';
import { RiftWorld } from './world.js';
export { EMERGENCY_MAX_TICKS, RiftWorld } from './world.js';
export { headingFromDelta } from './entities.js';
export { HOMING_P01_CHAMPIONS } from './hooks/index.js';
export { SplitMix64 } from './random.js';
export { getBakedRiftMap, RiftNavigation } from './navigation.js';
export { createBenchmarkSeatController } from './benchmark.js';
export { isRiftTickContext } from './vision.js';
export { createShopHelper } from './shop.js';
export { intercept as predictIntercept } from './combat.js';
export type { RiftRequest, SynchronousSeatController } from './entities.js';
export function createRiftSimulator(): { runMatch(request: RiftRequest): MatchSimulationOutput } {
  return { runMatch(request) { const world = new RiftWorld(request); while (world.step()) { /* fixed step */ } return world.output(); } };
}
