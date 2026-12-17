import type { ChampionProfile } from '../data/champion-profile.js';
import { exportSegmentTiming, type ExportAudioSegment, type SeatId, type VideoExportRequest } from '@arena/protocol';
import { resolveBoard, type BoardMode } from '../hud/autoBoard.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import { StagePresentation } from './stagePresentation.js';

export interface WarmFrame {
  tick: number;
  dt: number;
  cinematicStrength: number;
  finaleSeconds?: number;
  state: ReturnType<StagePresentation['checkpoint']>;
}

export interface CheckpointOptions extends Pick<VideoExportRequest, 'seat' | 'zoom'> {
  fps: number; width: number; height: number; board: BoardMode; camera: NonNullable<VideoExportRequest['camera']>;
}

/** Walk each continuous shot once. A fresh GPU needs the exact last shadow-casting frame,
 * which can precede a freeze, and the last HUD frame. All other history is scalar CPU state. */
export function planCheckpoints(index: ReplayIndex, champions: Record<SeatId, ChampionProfile>,
  segments: readonly ExportAudioSegment[], starts: readonly number[], options: CheckpointOptions,
  emit: (start: number, frames: WarmFrame[]) => void) {
  const { fps, width, height, camera, board } = options;
  const stage = new StagePresentation(index, champions);
  stage.framing.camera.aspect = width / height;
  stage.framing.camera.updateProjectionMatrix();
  let next = 0;
  for (const segment of segments) {
    const timing = exportSegmentTiming(segment);
    const first = Math.ceil(segment.outputStartSec * fps - 1e-9);
    const end = Math.ceil((segment.outputStartSec + timing.playSec + (segment.finaleHoldSec ?? 0)) * fps - 1e-9);
    if (next === starts.length || starts[next]! >= end) continue;
    if (starts[next]! <= first) throw new RangeError('Checkpoint must follow the first frame of a shot');
    stage.reset();
    if (options.zoom !== undefined) stage.framing.zoom = options.zoom;
    const sample = (i: number) => timing.sample(Math.max(0, i / fps - segment.outputStartSec));
    let previousShadow: WarmFrame | undefined;
    let boundaryTick = sample(starts[next]!).tick;
    for (let i = first; i < end && next < starts.length && starts[next]! < end; i++) {
      const start = starts[next]!, { tick, cinematicStrength, finaleSeconds } = sample(i);
      const dt = i === first ? 0 : 1 / fps;
      // Shadow refreshes are at most seven moving ticks apart, even if output time is frozen.
      const before = boundaryTick - tick <= 9 ? stage.checkpoint() : undefined;
      const seat = resolveBoard(board, index, tick, options.seat, camera).seat;
      const { shadow } = stage.sample(tick, dt, camera, seat, index.frame(tick), width, height,
        { offline: true, cinematic: true, cinematicStrength, finaleSeconds });
      if (!before) continue;
      const frame = { state: before, tick, dt, cinematicStrength, finaleSeconds };
      if (shadow) previousShadow = frame;
      if (i + 1 === start) {
        if (!previousShadow) throw Error('Missing shadow frame at export boundary');
        emit(start, previousShadow === frame ? [frame] : [previousShadow, frame]);
        next++;
        if (next < starts.length) boundaryTick = sample(starts[next]!).tick;
      }
    }
  }
  if (next !== starts.length) throw new RangeError('Unreachable export checkpoint');
}
