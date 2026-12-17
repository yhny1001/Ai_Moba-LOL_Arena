import { exportDuration, exportSegmentTiming, type ExportAudioSegment } from '@arena/protocol';
export { curateExportSegments } from '@arena/protocol';

export interface RenderFrame {
  tick: number;
  dtSec: number;
  cinematicStrength: number;
  finaleSeconds?: number;
  isCutBoundary: boolean;
  segment: ExportAudioSegment;
}

/** Start every lane near the opening. Later ranges grow while the CPU planner
 * prepares their exact presentation checkpoints ahead of the encoders. */
export function scheduleRenderChunks(segments: readonly ExportAudioSegment[], fps: number, workers: number) {
  const limits = splitRenderChunks(segments, fps, workers);
  const lanes = limits.map((): typeof limits => []);
  let cursor = 0, completedPerLane = 0, block = 2 * fps;
  while (cursor < (limits.at(-1)?.endFrame ?? 0)) {
    for (const [i, limit] of limits.entries()) {
      const size = Math.min(block, limit.endFrame - limit.startFrame - completedPerLane);
      if (size <= 0) continue;
      lanes[i]!.push({ startFrame: cursor, endFrame: cursor + size, frameAt: limit.frameAt });
      cursor += size;
    }
    completedPerLane += block;
    block = Math.min(block * 2, 60 * fps);
  }
  return lanes;
}

/** Index the whole output on one clock. Rounding each clip independently would drift from the audio. */
export function splitRenderChunks(segments: readonly ExportAudioSegment[], fps: number, workerCount: number) {
  const firstFrame = (seconds: number) => Math.ceil(seconds * fps - 1e-9);
  const totalFrames = firstFrame(exportDuration(segments));
  const timings = segments.map(exportSegmentTiming);
  const starts = segments.map(s => firstFrame(s.outputStartSec));
  const count = Math.min(totalFrames, workerCount);
  function frameAt(index: number): RenderFrame {
    if (!Number.isInteger(index) || index < 0 || index >= totalFrames) throw new RangeError('Frame outside export');
    let left = 0, right = starts.length;
    while (left + 1 < right) {
      const mid = (left + right) >>> 1;
      if (starts[mid]! <= index) left = mid;
      else right = mid;
    }
    const segment = segments[left]!;
    const elapsed = Math.max(0, index / fps - segment.outputStartSec);
    return { ...timings[left]!.sample(elapsed), dtSec: 1 / fps, isCutBoundary: index === starts[left], segment };
  }
  return Array.from({ length: count }, (_, i) => ({
    startFrame: Math.floor(i * totalFrames / count), endFrame: Math.floor((i + 1) * totalFrames / count), frameAt,
  }));
}
