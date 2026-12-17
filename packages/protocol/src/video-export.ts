import { z } from 'zod';
import { CountSchema, SeatIdSchema, TICK_RATE_HZ } from './ids.js';
import type { HighlightMarker, ReplayHeader } from './replay-and-telemetry.js';

const resourceId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/);
// Stored match IDs append a game or generation/match suffix to a valid series/campaign ID.
const replayId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/);
export const VideoExportRequestSchema = z.strictObject({
  replayId, mode: z.enum(['full', 'highlights']), fps: z.union([z.literal(60), z.literal(30)]),
  resolution: z.enum(['1080p', '720p']), speed: z.union([z.literal(1), z.literal(2)]),
  uiScale: z.enum(['compact', 'balanced', 'native']).optional(),
  hud: z.enum(['full', 'clean']), board: z.enum(['auto', 'equipment', 'detail']),
  camera: z.enum(['auto', 'aerial', 'follow']).optional(), audio: z.boolean().optional(),
  seat: SeatIdSchema.optional(), zoom: z.number().min(0.45).max(2.2).optional(),
  seriesId: resourceId.optional(), campaignId: resourceId.optional(), webUrl: z.url().optional(),
  previewSeconds: z.number().positive().optional(), startTick: CountSchema.optional(),
});
export type VideoExportRequest = z.infer<typeof VideoExportRequestSchema>;
export const VideoExportJobSchema = z.object({
  id: z.string(), replayId: z.string(), status: z.enum(['running', 'completed', 'cancelled', 'failed']),
  stage: z.enum(['preparing', 'rendering', 'muxing', 'completed', 'cancelled', 'failed']),
  renderedFrames: CountSchema, totalFrames: CountSchema, percent: z.number(), effectiveFps: z.number(),
  etaSeconds: z.number().nullable(), outputPath: z.string().optional(), error: z.string().optional(),
});
export type VideoExportJob = z.infer<typeof VideoExportJobSchema>;

export interface ExportAudioSegment {
  startTick: number;
  endTick: number;
  speed: number;
  outputStartSec: number;
  finaleHoldSec?: number;
  hitstopTicks?: readonly number[];
  /** A requested preview can end partway through a freeze. */
  playSeconds?: number;
}
// Speech stays in replay order. A full queue surrenders its oldest lowest-priority line.
export function queueAnnouncerLine<T>(pending: T[], line: T, priority: (line: T) => number) {
  if (pending.length >= 2) {
    const lowest = priority(pending[0]!) <= priority(pending[1]!) ? 0 : 1;
    if (priority(line) < priority(pending[lowest]!)) return;
    pending.splice(lowest, 1);
  }
  pending.push(line);
}
export interface ExportAudioPlan {
  durationSec: number;
  /** Equal-power crossfade input after the director's peak hold. */
  bgmSamples: { tSec: number; phase: 'early' | 'mid' | 'late'; fight: number }[];
  /** All asset names are relative to public/assets/audio/. */
  ambienceSegments: { startSec: number; endSec: number; asset: string }[];
  cues: { tSec: number; layer: 'voice' | 'sfx'; asset: string; gain: number; pan: number; priority?: number }[];
  segmentCutsSec: number[];
  hitstopDucks?: { tSec: number; durationSec: number }[];
}

// Allow 18,000 seconds of match time plus up to 600 seconds for the finale.
const maxAudioDurationSec = 18_600;
const maxAudioSegments = 4_096;
const audioTimeSec = z.number().nonnegative().max(maxAudioDurationSec);
const audioAsset = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,127}$/)
  .refine(path => !path.includes('..'), 'Audio asset paths cannot contain ".."');

export const ExportAudioPlanSchema = z.strictObject({
  durationSec: audioTimeSec,
  // BGM samples restart at each cut and continue at 4 Hz within the segment.
  bgmSamples: z.array(z.strictObject({
    tSec: audioTimeSec, phase: z.enum(['early', 'mid', 'late']), fight: z.number().min(0).max(1),
  })).max(4 * maxAudioDurationSec + maxAudioSegments),
  // Each segment can span the rift's ambience change.
  ambienceSegments: z.array(z.strictObject({
    startSec: audioTimeSec, endSec: audioTimeSec, asset: audioAsset,
  }).refine(s => s.startSec <= s.endSec, { path: ['endSec'], message: 'Ambience ends before it starts' })).max(2 * maxAudioSegments),
  cues: z.array(z.strictObject({
    tSec: audioTimeSec, layer: z.enum(['voice', 'sfx']), asset: audioAsset,
    gain: z.number().min(0).max(4), pan: z.number().min(-1).max(1), priority: z.number().min(0).max(100).optional(),
  })).max(200_000),
  segmentCutsSec: z.array(audioTimeSec).max(maxAudioSegments - 1),
  hitstopDucks: z.array(z.strictObject({
    tSec: audioTimeSec, durationSec: z.number().nonnegative().max(10),
  })).max(16_384).optional(),
}) satisfies z.ZodType<ExportAudioPlan>;

export const HITSTOP_MS = 120, SLOW_MO_MS = 520, SLOW_MO_RATE = .35;

export function impactEnvelope(elapsedMs: number) {
  const x = Math.max(0, Math.min(1, elapsedMs / 65, 1 - (elapsedMs - HITSTOP_MS) / SLOW_MO_MS));
  return x * x * (3 - 2 * x);
}

/** Index hitstop on output time. Audio events use the first sample of a freeze, and a
 * second major beat can interrupt recovery without shortening either freeze. */
export function exportSegmentTiming(segment: ExportAudioSegment) {
  const { startTick, endTick, speed } = segment, rate = TICK_RATE_HZ * speed;
  const freeze = HITSTOP_MS / 1000, slow = SLOW_MO_MS / 1000, slowTicks = rate * SLOW_MO_RATE * slow;
  const beats: { tick: number; sec: number }[] = [];
  function secondsAfter(beat: typeof beats[number] | undefined, tick: number) {
    if (!beat) return (tick - startTick) / rate;
    const delta = tick - beat.tick;
    return delta <= 0 ? beat.sec : beat.sec + freeze + Math.min(delta, slowTicks) / (rate * SLOW_MO_RATE)
      + Math.max(0, delta - slowTicks) / rate;
  }
  for (const tick of segment.hitstopTicks ?? []) beats.push({ tick, sec: secondsAfter(beats.at(-1), tick) });
  function latest(value: number, key: 'tick' | 'sec') {
    let lo = 0, hi = beats.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (beats[mid]![key] <= value) lo = mid + 1;
      else hi = mid;
    }
    return beats[lo - 1];
  }
  const timeAt = (tick: number) => secondsAfter(latest(tick, 'tick'), tick);
  const playSec = segment.playSeconds ?? (timeAt(endTick) + (beats.at(-1)?.tick === endTick ? freeze : 0));
  function sample(sec: number) {
    const beat = latest(sec, 'sec');
    const age = beat ? sec - beat.sec : 0, moving = Math.max(0, age - freeze);
    const tick = beat ? beat.tick + rate * (Math.min(moving, slow) * SLOW_MO_RATE + Math.max(0, moving - slow))
      : startTick + sec * rate;
    return { tick: Math.min(endTick, tick), cinematicStrength: beat ? impactEnvelope(age * 1000) : 0,
      finaleSeconds: sec >= playSec - 1e-9 ? Math.max(0, sec - playSec) : undefined };
  }
  return { timeAt, sample, playSec };
}

export function exportDuration(segments: readonly ExportAudioSegment[]) {
  const last = segments.at(-1);
  return last ? last.outputStartSec + exportSegmentTiming(last).playSec + (last.finaleHoldSec ?? 0) : 0;
}

/** Shared by the modal's clip estimate and the capture engine. Windows are centred on the highlight peak. */
export function curateExportSegments({ durationTicks, tickRateHz }: Pick<ReplayHeader, 'durationTicks' | 'tickRateHz'>,
  highlights: readonly Pick<HighlightMarker, 'tick' | 'kind'>[],
  { mode, speed = 1, previewSeconds, startTick = 0 }: Pick<VideoExportRequest, 'mode' | 'previewSeconds' | 'startTick'> & { speed?: 1 | 2 },
  hitstopTicks: readonly number[] = [],
): ExportAudioSegment[] {
  if (mode === 'full') {
    const preview = previewSeconds !== undefined && previewSeconds > 0;
    const start = preview ? Math.min(startTick, durationTicks) : 0;
    const end = preview ? Math.min(durationTicks, start + Math.round(previewSeconds * tickRateHz * speed)) : durationTicks;
    const segment: ExportAudioSegment = { startTick: start, endTick: end, speed, outputStartSec: 0, finaleHoldSec: preview ? 0 : 4.5 };
    const beats = hitstopTicks.filter(t => t >= start && t <= end);
    if (beats.length) {
      segment.hitstopTicks = beats;
      const timing = exportSegmentTiming(segment);
      if (preview && previewSeconds < timing.playSec) {
        segment.endTick = timing.sample(previewSeconds).tick;
        segment.playSeconds = previewSeconds;
        segment.hitstopTicks = beats.filter(t => t <= segment.endTick);
      }
    }
    return [segment];
  }
  const windows = highlights.filter(h => h.kind !== 'contract').map(({ tick }) => ({
    start: Math.max(0, tick - 90), end: Math.min(durationTicks, tick + 70),
  }));
  windows.push({ start: Math.max(0, durationTicks - 140), end: durationTicks });
  windows.sort((a, b) => a.start - b.start);
  const segments: ExportAudioSegment[] = [];
  for (const { start, end } of windows) {
    const last = segments.at(-1);
    if (last && start - last.endTick <= 80) last.endTick = Math.max(last.endTick, end);
    else segments.push({ startTick: start, endTick: end, speed, outputStartSec: 0, finaleHoldSec: 0 });
  }
  let elapsed = 0;
  for (const segment of segments) {
    segment.outputStartSec = elapsed;
    const beats = hitstopTicks.filter(t => segment.startTick <= t && t <= segment.endTick);
    if (beats.length) segment.hitstopTicks = beats;
    elapsed += exportSegmentTiming(segment).playSec;
  }
  segments.at(-1)!.finaleHoldSec = 4.5;
  return segments;
}
