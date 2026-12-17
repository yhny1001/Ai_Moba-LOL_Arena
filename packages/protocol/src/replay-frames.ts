import { z } from 'zod';
import { MAP_SIZE, TickSchema } from './ids.js';

export const REPLAY_FRAME_ENCODING = 'arena-delta-varint-v1';
export const REPLAY_FRAME_ENCODING_V2 = 'arena-delta-varint-v2';
export const ReplayFrameEncodingSchema = z.enum([REPLAY_FRAME_ENCODING, REPLAY_FRAME_ENCODING_V2]);
type Encoding = z.infer<typeof ReplayFrameEncodingSchema>;
export const REPLAY_POSES = ['idle', 'move', 'attack', 'cast', 'channel', 'recall', 'stunned', 'dead'] as const;
export type ReplayPose = typeof REPLAY_POSES[number];
export interface ReplayFrameState {
  readonly x: number; readonly y: number; readonly hp: number; readonly mana: number;
  readonly shield: number; readonly headingDeg: number; readonly pose: ReplayPose;
}
export type ReplayFrameChange =
  | { readonly kind: 'spawn'; readonly entity: number; readonly state: ReplayFrameState }
  | { readonly kind: 'update'; readonly entity: number; readonly state: Partial<ReplayFrameState> }
  | { readonly kind: 'remove'; readonly entity: number };
export const ReplayChunkEnvelopeSchema = z.strictObject({
  startTick: TickSchema, tickCount: z.int().positive(), data: z.instanceof(Uint8Array),
});
export type ReplayFrameChunk = Readonly<z.infer<typeof ReplayChunkEnvelopeSchema>>;
const numericFields = ['x', 'y', 'hp', 'mana', 'shield', 'headingDeg'] as const;
const fields = [...numericFields, 'pose'] as const;
const FULL_MASK = (1 << fields.length) - 1;
const SPAWN = FULL_MASK + 1;
const UINT32_MAX = 0xffff_ffff;

/** v1 wire order, all values unsigned LEB128. Each tick starts with its number of changes.
 * Each change is (entity table index, tag, values in field-bit order). Tag 0 removes,
 * 255 spawns all seven fields, 1..127 replaces just the selected absolute values.
 * Indices strictly increase within a tick. The first tick of every chunk is a full keyframe.
 * Pose is an index into REPLAY_POSES. Empty ticks cost one byte. */
function appendUint(bytes: number[], value: number, max = UINT32_MAX) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError('Invalid replay integer');
  while (value >= 128) {
    bytes.push((value % 128) + 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
}
function checkValue(field: typeof fields[number], value: number) {
  if (!Number.isInteger(value) || value < 0 || value > UINT32_MAX ||
      ((field === 'x' || field === 'y') && value > MAP_SIZE) ||
      (field === 'headingDeg' && value >= 360) || (field === 'pose' && value >= REPLAY_POSES.length))
    throw new RangeError('Invalid replay field ' + field);
}
// A noncanonical v1 integer marks a self-describing v2 range. The next four bytes give
// the uncompressed size (little endian). Tokens copy 1..128 literals or 3..130 prior bytes.
function packBlock(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = [128, 0, raw.length & 255, raw.length >>> 8 & 255, raw.length >>> 16 & 255, raw.length >>> 24];
  const head = new Int32Array(65536), previous = new Int32Array(raw.length);
  let literal = 0, i = 0;
  function flush(end: number) {
    while (literal < end) {
      const count = Math.min(128, end - literal);
      bytes.push(count - 1, ...raw.subarray(literal, literal + count));
      literal += count;
    }
  }
  while (i + 3 <= raw.length) {
    const key = ((raw[i]! * 251 + raw[i + 1]!) * 251 + raw[i + 2]!) & 65535;
    previous[i] = head[key]!; head[key] = i + 1;
    const limit = Math.min(130, raw.length - i);
    let count = 0, distance = 0, link = previous[i]!;
    for (let depth = 0; link && depth < 12; depth++) {
      const prev = link - 1;
      if (i - prev > 65535) break;
      let n = 0;
      while (n < limit && raw[prev + n] === raw[i + n]) n++;
      if (n > count) { count = n; distance = i - prev; }
      if (count === limit) break;
      link = previous[prev]!;
    }
    if (count < 4) { i++; continue; }
    flush(i);
    bytes.push(128 + count - 3, distance & 255, distance >>> 8);
    i += count; literal = i;
  }
  flush(raw.length);
  return Uint8Array.from(bytes);
}
function unpackBlock(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 7) throw new RangeError('Truncated replay block');
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(2, true);
  if (size > (bytes.length - 6) * 130 / 3) throw new RangeError('Invalid replay block size');
  const raw = new Uint8Array(size);
  let i = 6, out = 0;
  while (i < bytes.length) {
    const token = bytes[i++]!, count = token < 128 ? token + 1 : token - 128 + 3;
    if (out + count > size) throw new RangeError('Replay block overrun');
    if (token < 128) {
      if (i + count > bytes.length) throw new RangeError('Truncated replay literals');
      raw.set(bytes.subarray(i, i + count), out); i += count;
    } else {
      if (i + 2 > bytes.length) throw new RangeError('Truncated replay match');
      const distance = bytes[i++]! + bytes[i++]! * 256;
      if (!distance || distance > out) throw new RangeError('Invalid replay match');
      for (let j = out; j < out + count; j++) raw[j] = raw[j - distance]!;
    }
    out += count;
  }
  if (out !== size) throw new RangeError('Truncated replay block');
  return raw;
}

type State = { -readonly [K in keyof ReplayFrameState]?: ReplayFrameState[K] };
function beginChange(entity: number, previous: number, kind: ReplayFrameChange['kind'], live: Map<number, number[]>) {
  if (entity <= previous || !Number.isSafeInteger(entity) || entity > UINT32_MAX) throw new RangeError('Unordered or invalid entity index');
  if (kind === 'spawn') {
    if (live.has(entity)) throw new RangeError('Entity already live');
    const values: number[] = [];
    live.set(entity, values);
    return values;
  }
  const values = live.get(entity);
  if (!values) throw new RangeError('Change references an absent entity');
  if (kind === 'remove') live.delete(entity);
  return values;
}

// Spawns and poses are absolute in both formats. V2 updates use signed zigzag offsets
// from the last value for that entity, reset by each spawn and at every chunk boundary.
export function encodeReplayChunk(startTick: number, frames: readonly (readonly ReplayFrameChange[])[],
  encoding: Encoding = REPLAY_FRAME_ENCODING): ReplayFrameChunk {
  TickSchema.parse(startTick);
  if (!frames.length) throw new RangeError('A replay chunk needs a keyframe');
  const delta = encoding === REPLAY_FRAME_ENCODING_V2;
  const bytes: number[] = [], live = new Map<number, number[]>();
  for (const frame of frames) {
    appendUint(bytes, frame.length);
    let previous = -1;
    for (const change of frame) {
      const prior = beginChange(change.entity, previous, change.kind, live);
      appendUint(bytes, delta ? change.entity - previous - 1 : change.entity);
      previous = change.entity;
      if (change.kind === 'remove') { appendUint(bytes, 0); continue; }
      const mask = fields.reduce((bits, field, bit) => change.state[field] === undefined ? bits : bits | (1 << bit), 0);
      if (!mask || (change.kind === 'spawn' && mask !== FULL_MASK)) throw new RangeError('Invalid replay field mask');
      appendUint(bytes, mask + (change.kind === 'spawn' ? SPAWN : 0));
      for (let bit = 0; bit < fields.length; bit++) {
        const field = fields[bit]!;
        if (change.state[field] === undefined) continue;
        const value = field === 'pose' ? REPLAY_POSES.indexOf(change.state.pose!) : change.state[field]!;
        checkValue(field, value);
        if (delta && field !== 'pose') {
          const diff = value - (prior[bit] ?? 0);
          prior[bit] = value;
          if (change.kind === 'update') {
            appendUint(bytes, diff < 0 ? -2 * diff - 1 : 2 * diff, 2 * UINT32_MAX);
            continue;
          }
        }
        appendUint(bytes, value);
      }
    }
  }
  const raw = Uint8Array.from(bytes);
  return { startTick, tickCount: frames.length, data: delta ? packBlock(raw) : raw };
}

export function* decodeReplayChunk(chunk: ReplayFrameChunk, encoding?: Encoding): Generator<readonly ReplayFrameChange[]> {
  const delta = chunk.data[0] === 128 && chunk.data[1] === 0;
  if (encoding !== undefined && delta !== (encoding === REPLAY_FRAME_ENCODING_V2)) throw new RangeError('Replay encoding mismatch');
  const data = delta ? unpackBlock(chunk.data) : chunk.data;
  if (!Number.isSafeInteger(chunk.tickCount) || chunk.tickCount < 1 || chunk.tickCount > data.length)
    throw new RangeError('Invalid replay tick count');
  let offset = 0;
  function uint(maxLastByte = 15) {
    const first = data[offset++];
    if (first === undefined) throw new RangeError('Truncated replay integer');
    if (first < 128) return first;
    let value = first & 127;
    for (let shift = 7; shift <= 28; shift += 7) {
      const byte = data[offset++];
      if (byte === undefined || (shift === 28 && byte > maxLastByte)) throw new RangeError('Truncated or overflowing replay integer');
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) {
        if (byte === 0) throw new RangeError('Noncanonical replay integer');
        return value;
      }
    }
    throw new RangeError('Invalid replay integer');
  }
  const live = new Map<number, number[]>();
  for (let i = 0; i < chunk.tickCount; i++) {
    const count = uint(), changes: ReplayFrameChange[] = [];
    let previous = -1;
    for (let row = 0; row < count; row++) {
      const entity = uint() + (delta ? previous + 1 : 0), tag = uint();
      const kind = tag === 0 ? 'remove' : tag === SPAWN + FULL_MASK ? 'spawn' : 'update';
      if (kind === 'update' && tag > FULL_MASK) throw new RangeError('Invalid replay tag');
      const prior = beginChange(entity, previous, kind, live);
      previous = entity;
      if (kind === 'remove') { changes.push({ entity, kind }); continue; }
      const state: State = {};
      for (let bit = 0; bit < fields.length; bit++) {
        if (!(tag & (1 << bit))) continue;
        const field = fields[bit]!, relative = delta && kind === 'update' && field !== 'pose';
        let value = uint(relative ? 31 : 15);
        if (relative) value = prior[bit]! + (value % 2 ? -(value + 1) / 2 : value / 2);
        checkValue(field, value);
        if (field === 'pose') state.pose = REPLAY_POSES[value]!;
        else {
          state[field] = value;
          if (delta) prior[bit] = value;
        }
      }
      if (kind === 'spawn') changes.push({ kind, entity, state: state as ReplayFrameState });
      else changes.push({ kind, entity, state });
    }
    if (i + 1 === chunk.tickCount && offset !== data.length) throw new RangeError('Trailing replay bytes');
    yield changes;
  }
}
export const ReplayFrameChunkSchema = ReplayChunkEnvelopeSchema.superRefine((chunk, ctx) => {
  try { for (const changes of decodeReplayChunk(chunk)) void changes; }
  catch (error) { ctx.addIssue({ code: 'custom', path: ['data'], message: String(error) }); }
});

/** Seek to an inclusive world tick in a validated, contiguous stream. Only its chunk is decoded. */
export function readReplaySnapshot(chunks: readonly ReplayFrameChunk[], tick: number): ReadonlyMap<number, ReplayFrameState> {
  const chunk = chunks.find(c => tick >= c.startTick && tick < c.startTick + c.tickCount);
  if (!chunk || !Number.isSafeInteger(tick)) throw new RangeError('Tick outside replay');
  const state = new Map<number, ReplayFrameState>();
  let current = chunk.startTick;
  for (const changes of decodeReplayChunk(chunk)) {
    for (const change of changes) {
      if (change.kind === 'remove') state.delete(change.entity);
      else if (change.kind === 'spawn') state.set(change.entity, change.state);
      else state.set(change.entity, { ...state.get(change.entity)!, ...change.state });
    }
    if (current++ === tick) break;
  }
  return state;
}
