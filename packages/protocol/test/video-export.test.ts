import { expect, expectTypeOf, it } from 'vitest';
import { ExportAudioPlanSchema, VideoExportRequestSchema, type ExportAudioPlan } from '../src/index.js';

it('accepts legacy export requests and preserves each supported UI scale', () => {
  const request = { replayId: 'demo', mode: 'full', fps: 60, resolution: '1080p', speed: 1, hud: 'full', board: 'auto' };
  expect(VideoExportRequestSchema.parse(request)).toEqual(request);
  for (const uiScale of ['compact', 'balanced', 'native']) {
    const scaled = { ...request, uiScale };
    expect(VideoExportRequestSchema.parse(scaled)).toEqual(scaled);
  }
  expect(VideoExportRequestSchema.safeParse({ ...request, uiScale: 'large' }).success).toBe(false);
});

const bgmSample = { tSec: 0, phase: 'early', fight: 0.5 } as const;
const ambience = { startSec: 0, endSec: 2.5, asset: 'ambience/rift_wind.mp3' };
const cue = { tSec: 1.25, layer: 'voice', asset: 'voice/triple_kill.mp3', gain: 1, pan: 0, priority: 6.1 } as const;
const duck = { tSec: 1.5, durationSec: 0.12 };
const plan = {
  durationSec: 2.5, bgmSamples: [bgmSample], ambienceSegments: [ambience], segmentCutsSec: [1.5], hitstopDucks: [duck],
  cues: [cue, { tSec: 2, layer: 'sfx', asset: 'sfx/skill_hit.mp3', gain: 2, pan: -1 }],
} satisfies ExportAudioPlan;

it('round trips audio plans through the public schema, including empty plans without hitstop', () => {
  const parsed = ExportAudioPlanSchema.parse(plan);
  expectTypeOf(parsed).toEqualTypeOf<ExportAudioPlan>();
  expect(parsed).toEqual(plan);
  const empty = { durationSec: 0, bgmSamples: [], ambienceSegments: [], cues: [], segmentCutsSec: [] };
  expect(ExportAudioPlanSchema.parse(empty)).toEqual(empty);
  expect(ExportAudioPlanSchema.safeParse({ ...empty, durationSec: 18_600, segmentCutsSec: [18_000] }).success).toBe(true);
});

it.each([
  '../escape.mp3', 'voice/../escape.mp3', 'voice/line..mp3', '/voice/line.mp3', 'voice\\line.mp3',
  'https://example.test/line.mp3', 'a'.repeat(129),
])('rejects the unsafe asset path %s in both ambience and cues', asset => {
  expect(ExportAudioPlanSchema.safeParse({ ...plan, ambienceSegments: [{ ...ambience, asset }] }).success).toBe(false);
  expect(ExportAudioPlanSchema.safeParse({ ...plan, cues: [{ ...cue, asset }] }).success).toBe(false);
});

it.each([
  { durationSec: -1 }, { durationSec: 18_601 }, { durationSec: NaN }, { durationSec: Infinity },
  { bgmSamples: [{ ...bgmSample, tSec: -1 }] }, { bgmSamples: [{ ...bgmSample, fight: 1.1 }] },
  { ambienceSegments: [{ ...ambience, startSec: -Infinity }] }, { ambienceSegments: [{ ...ambience, endSec: -1 }] },
  { ambienceSegments: [{ ...ambience, startSec: 2, endSec: 1 }] },
  { cues: [{ ...cue, tSec: Infinity }] }, { cues: [{ ...cue, gain: 4.1 }] },
  { cues: [{ ...cue, pan: -1.1 }] }, { cues: [{ ...cue, priority: 101 }] },
  { segmentCutsSec: [NaN] }, { segmentCutsSec: [18_601] },
  { hitstopDucks: [{ ...duck, tSec: NaN }] }, { hitstopDucks: [{ ...duck, durationSec: 11 }] },
])('rejects invalid audio timing and mix values %o', fields => {
  expect(ExportAudioPlanSchema.safeParse({ ...plan, ...fields }).success).toBe(false);
});

it.each([
  { extra: true }, { bgmSamples: [{ ...bgmSample, extra: true }] }, { ambienceSegments: [{ ...ambience, extra: true }] },
  { cues: [{ ...cue, extra: true }] }, { hitstopDucks: [{ ...duck, extra: true }] },
  { bgmSamples: [{ ...bgmSample, phase: 'overtime' }] }, { cues: [{ ...cue, layer: 'music' }] },
])('rejects unknown audio fields and enum values %o', fields => {
  expect(ExportAudioPlanSchema.safeParse({ ...plan, ...fields }).success).toBe(false);
});

it.each([
  ['bgmSamples', 4 * 18_600 + 4_096, bgmSample], ['ambienceSegments', 8_192, ambience], ['cues', 200_000, cue],
  ['segmentCutsSec', 4_095, 1.5], ['hitstopDucks', 16_384, duck],
] as const)('enforces the %s entry limit', (field, limit, entry) => {
  const entries = Array.from({ length: limit }, () => entry);
  expect(ExportAudioPlanSchema.safeParse({ ...plan, [field]: entries }).success).toBe(true);
  entries.push(entry);
  expect(ExportAudioPlanSchema.safeParse({ ...plan, [field]: entries }).success).toBe(false);
});
