import { z } from 'zod';
import type { Side } from './catalog';
import { sessionSchema, sideSchema, slugSchema } from './session';

const asset = z.string().regex(/^\/media\/[\w/-]+(?:\.png)?$/);
const actor = z.object({
  id: z.string(), name: z.string(), code: z.string(), model: z.string(),
  side: sideSchema, team: z.string(), role: z.string(), seat: z.string().optional(),
  portraitDir: asset.optional(), avatar: asset.optional(), card: asset.optional(),
});
const ms = z.number().int().nonnegative();
const cue = z.object({
  cueId: z.string(), index: ms, side: sideSchema, speaker: z.string(),
  stepIndex: z.number().int().min(-1).max(20), startMs: ms, endMs: ms,
  avatarUrl: asset, expression: z.enum(['normal', 'think', 'smug', 'shock', 'angry', 'cry']),
  badge: z.string().nullable(), subtitleZh: z.string(), ttsText: z.string(),
  env60: z.array(z.number().min(0).max(1)).nonempty(),
});
const team = z.object({ team: z.string(), coach: z.string(), pickOrder: z.string() });
export const voiceTimelineSchema = z.object({
  fps: z.literal(60), totalFrames: ms, totalDurationMs: ms, swapAtMs: ms,
  cast: z.record(z.string(), actor), sides: z.object({ blue: team, red: team }),
  cues: z.array(cue).nonempty(), session: sessionSchema,
  locksMs: z.array(ms).length(20), stepCountdowns: z.array(z.number().positive()).length(20),
  hoverEvents: z.array(z.object({ stepIndex: ms, startMs: ms, endMs: ms, slug: slugSchema })),
}).refine(t => t.cues.every((c, i) =>
  c.index === i && c.side === t.cast[c.speaker]?.side &&
  c.startMs >= (t.cues[i - 1]?.endMs ?? 0) && c.endMs > c.startMs &&
  c.env60.length === Math.ceil((c.endMs - c.startMs) * 60 / 1000)
) && t.locksMs.every((v, i) => v === t.session.desk.locks[i]) &&
  Object.values(t.sides).every(s => t.cast[s.coach]?.card && t.cast[s.coach]?.avatar),
'Inconsistent voice cues, cast or desk locks');

export type VoiceTimeline = z.infer<typeof voiceTimelineSchema>;
export type VoiceActor = z.infer<typeof actor>;
export type VoiceCue = z.infer<typeof cue>;

export async function loadVoiceTimeline(path: string): Promise<VoiceTimeline> {
  const url = new URL(path, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/media/') || !url.pathname.endsWith('.json'))
    throw Error('Voice timelines must be local /media/ JSON files');
  const res = await fetch(url);
  if (!res.ok) throw Error('Voice timeline HTTP ' + res.status);
  return voiceTimelineSchema.parse(await res.json());
}

export function voiceDeskAt(tl: VoiceTimeline, tMs: number) {
  const cursor = tl.locksMs.findIndex(lock => lock > tMs);
  const hover = tl.hoverEvents.find(h => h.stepIndex === cursor && h.startMs <= tMs && tMs < h.endMs);
  return { cursor: cursor < 0 ? 20 : cursor, hover: hover?.slug ?? null, countdownSec: tl.stepCountdowns[cursor] };
}

function phaseLabel(step: number) {
  if (step < 0) return 'STAGE 0 · PRE-DRAFT DEPLOYMENT';
  if (step < 6) return 'PHASE 1 · BAN ' + (step + 1) + '/6';
  if (step < 12) return 'PHASE 1 · PICK ' + (step - 5) + '/6';
  if (step < 16) return 'PHASE 2 · BAN ' + (step - 5) + '/10';
  if (step < 20) return 'PHASE 2 · PICK ' + (step - 9) + '/10';
  return 'STAGE 5 · SWAP & LINEUP LOCK';
}

function smoothstep(t: number) {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

// Recompute from the cue prefixes so seeking backwards restores every seat independently.
export function resolveVoiceRoomState(tl: VoiceTimeline, tMs: number) {
  const seats: Record<string, VoiceCue> = {};
  const latest: Partial<Record<Side, VoiceCue>> = {};
  let prev: VoiceCue | undefined, next: VoiceCue | undefined;
  for (const c of tl.cues) {
    if (c.startMs > tMs) { next = c; break; }
    seats[c.speaker] = latest[c.side] = prev = c;
  }
  const active = prev && tMs < prev.endMs ? prev : undefined;
  const desk = voiceDeskAt(tl, tMs);
  const step = tMs >= tl.swapAtMs ? 20
    : Math.max(prev?.stepIndex ?? -1, desk.cursor - 1, desk.hover ? desk.cursor : -1);
  const stepLabel = step < 0 ? 'PRE' : step < 20 ? String(step + 1).padStart(2, '0')
    : tMs >= (tl.session.desk.revealAt ?? Infinity) ? 'LOCK' : 'SWAP';
  for (const [id, cue] of Object.entries(seats)) {
    const transient = cue.expression === 'cry' || cue.expression === 'shock' || cue.expression === 'angry';
    if (transient && (step >= cue.stepIndex + 2 || (step === 20 && cue.stepIndex < 20))) {
      // An absent seat cue uses the same neutral portrait as before the player's first line.
      delete seats[id];
    }
  }
  const side = prev?.side ?? tl.cues[0]!.side;
  let focus = side === 'blue' ? 1 : 0;
  if (!active && prev && next && prev.side !== next.side) {
    const span = Math.min(240, next.startMs - prev.endMs);
    const mix = smoothstep((tMs - (prev.endMs + next.startMs)/2) / span + .5);
    focus = side === 'blue' ? 1 - mix : mix;
  }
  const idle = !active && prev && !next ? smoothstep((tMs - prev.endMs)/240) : 0;
  function light(amount: number) {
    return {
      brightness: (.58 + .42 * amount) * (1 - idle) + .94 * idle,
      saturation: 1 - .16 * (1 - amount) * (1 - idle),
    };
  }
  const lights = { blue: light(focus), red: light(1 - focus) };
  const number = (prev?.index ?? -1) + 1;
  // These are all the changing inputs of a clean upper plate; the audio traces are separate.
  const plateKey = [number, active?.speaker ?? '-', stepLabel, focus.toFixed(6), idle.toFixed(6)].join('|');
  return { seats, latest, active, lights, step, stepLabel, phase: phaseLabel(step), number, plateKey };
}
export type VoiceRoomState = ReturnType<typeof resolveVoiceRoomState>;
