import type { ChampionProfile } from '../data/champion-profile.js';
import type { ExportAudioSegment, MatchReplayPackage, SeatId } from '@arena/protocol';
import { createDemoReplay } from '../data/demo-replay.js';
import { ReplayIndex } from '../services/replayIndex.js';
import { extractAudioPlan, type AudioOptions } from './exportAudioPlan.js';
import { planCheckpoints, type CheckpointOptions } from './exportCheckpoints.js';

export interface PlanningRequest {
  replay?: MatchReplayPackage;
  champions: Record<SeatId, ChampionProfile>;
  segments: readonly ExportAudioSegment[];
  options: CheckpointOptions & AudioOptions;
  starts?: readonly number[];
}

self.onmessage = ({ data }: MessageEvent<PlanningRequest>) => {
  const { replay, champions, segments, starts, options } = data;
  const index = new ReplayIndex(replay ?? createDemoReplay());
  if (starts) {
    planCheckpoints(index, champions, segments, starts, options, (start, frames) => self.postMessage({ start, frames }));
    self.close();
  } else self.postMessage(extractAudioPlan(index, champions, segments, { ...options, aspect: options.width / options.height }));
};
