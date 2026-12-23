import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queueAnnouncerLine, type ExportAudioPlan } from '@arena/protocol';
import { ffmpeg, writePipe } from './export-process.js';

const rate = 48000, halfPi = Math.PI / 2;
const music = { early: 'bgm/bgm_calm.mp3', mid: 'bgm/bgm_mid.mp3', late: 'bgm/bgm_late.mp3', fight: 'bgm/bgm_fight.mp3' };
const sampleAt = (seconds: number) => Math.round(seconds * rate);
type Samples = ReadonlyMap<string, Float32Array>;

async function decode(asset: string, directory: string, signal: AbortSignal) {
  if (!/^(bgm|ambience|sfx|voice)\/[a-z0-9_]+\.mp3$/.test(asset)) throw Error('未知音频素材路径 ' + asset);
  const proc = ffmpeg(['-i', join(directory, asset), '-f', 'f32le', '-ac', '2', '-ar', String(rate), 'pipe:1'], signal);
  const parts: Buffer[] = [];
  proc.child.stdout.on('data', (part: Buffer) => parts.push(part));
  await proc.done;
  const bytes = Buffer.concat(parts);
  if (!bytes.length || bytes.length % 8) throw Error('无效的立体声音频 ' + asset);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

/** Mix bounded blocks so even a multi-hour replay never allocates a match-length PCM buffer. */
export function* mixAudioBlocks(plan: ExportAudioPlan, assets: Samples): Generator<Float32Array> {
  const total = sampleAt(plan.durationSec), cuts = plan.segmentCutsSec.map(sampleAt);
  const tracks = plan.bgmSamples.map(s => ({ ...s, at: sampleAt(s.tSec), pcm: assets.get(music[s.phase]) }));
  const fightBed = assets.get(music.fight);
  const weather = plan.ambienceSegments.map(s => ({ start: sampleAt(s.startSec), end: sampleAt(s.endSec), pcm: assets.get(s.asset)! }));
  const cutSet = new Set(cuts);
  let cut = 0;
  type Cue = ExportAudioPlan['cues'][number];
  const pending: Cue[] = [];
  function shotFor(cue: Cue, start: number) {
    const pcm = assets.get(cue.asset)!;
    const end = Math.min(start + pcm.length / 2, cuts[cut] ?? total, total);
    const voice = cue.layer === 'voice', angle = (Math.max(-1, Math.min(1, cue.pan)) + 1) * Math.PI / 4;
    return { pcm, start, end, voice, left: cue.gain * (voice ? .92 : .72 * Math.cos(angle)),
      right: cue.gain * (voice ? .92 : .72 * Math.sin(angle)) };
  }
  const shots: ReturnType<typeof shotFor>[] = [];
  let voiceEnd = 0;
  function speak(cue: Cue, start: number) {
    const shot = shotFor(cue, start);
    shots.push(shot);
    voiceEnd = shot.end;
  }
  function drain(until: number) {
    const boundary = cuts[cut] ?? total;
    while (pending.length && voiceEnd <= until && voiceEnd < boundary) speak(pending.shift()!, voiceEnd);
  }
  for (const cue of plan.cues) {
    const start = sampleAt(cue.tSec);
    drain(start);
    while (cut < cuts.length && cuts[cut]! <= start) { pending.length = 0; cut++; }
    if (cue.layer !== 'voice') shots.push(shotFor(cue, start));
    else if (start >= voiceEnd) speak(cue, start);
    else queueAnnouncerLine(pending, cue, line => line.priority ?? 0);
  }
  drain(total);
  shots.sort((a, b) => a.start - b.start);
  const dips = (plan.hitstopDucks ?? []).map(({ tSec, durationSec }) => ({
    start: sampleAt(tSec), end: sampleAt(tSec + durationSec),
  }));
  let dipIndex = 0, impactGain = 1;
  const impactAttack = 1 - Math.exp(-1 / (.012 * rate)), impactRelease = 1 - Math.exp(-1 / (.095 * rate));
  const tail = .45 * rate, dip = .015 * rate, transform = 1.5 * rate;
  const attack = 1 - Math.exp(-1 / (.025 * rate)), release = 1 - Math.exp(-1 / (.16 * rate));
  const active: typeof shots = [];
  let shot = 0, bgm = 0, bed = 0, duck = 1;
  cut = 0;
  function limit(value: number) {
    const peak = Math.abs(value);
    return peak <= .92 ? value : Math.sign(value) * (.92 + .08 * Math.tanh((peak - .92) / .08));
  }
  for (let first = 0; first < total; first += 8192) {
    const size = Math.min(8192, total - first), pcm = new Float32Array(size * 2), speaking = new Uint8Array(size);
    while (shot < shots.length && shots[shot]!.start < first + size) active.push(shots[shot++]!);
    for (let j = active.length - 1; j >= 0; j--) {
      const s = active[j]!, from = Math.max(first, s.start), to = Math.min(first + size, s.end);
      if (s.voice && from < to) speaking.fill(1, from - first, to - first);
      for (let i = from; i < to; i++) {
        const src = 2 * (i - s.start), dst = 2 * (i - first);
        const mono = (s.pcm[src]! + s.pcm[src + 1]!) * .5;
        pcm[dst] = pcm[dst]! + (s.voice ? s.pcm[src]! : mono) * s.left;
        pcm[dst + 1] = pcm[dst + 1]! + (s.voice ? s.pcm[src + 1]! : mono) * s.right;
      }
      if (s.end <= first + size) active.splice(j, 1);
    }
    for (let n = 0; n < size; n++) {
      const i = first + n, dst = n * 2;
      let left = pcm[dst]!, right = pcm[dst + 1]!;
      const addLoop = (buffer: Float32Array | undefined, gain: number) => {
        if (!buffer || !gain) return;
        const src = (i * 2) % buffer.length;
        left += buffer[src]! * gain;
        right += buffer[src + 1]! * gain;
      };
      duck += speaking[n] ? (.60 - duck) * attack : (1 - duck) * release;
      while (dips[dipIndex] && dips[dipIndex]!.end <= i) dipIndex++;
      impactGain += dips[dipIndex] && dips[dipIndex]!.start <= i ? (.36 - impactGain) * impactAttack : (1 - impactGain) * impactRelease;
      while (tracks[bgm + 1] && tracks[bgm + 1]!.at <= i) bgm++;
      const a = tracks[bgm], b = tracks[bgm + 1];
      if (a && i >= a.at) {
        const blend = b && !cutSet.has(b.at) ? (i - a.at) / (b.at - a.at) : 0;
        const fight = (a.fight + ((b?.fight ?? a.fight) - a.fight) * blend) * halfPi;
        const gain = .30 * duck * impactGain, base = gain * Math.cos(fight);
        addLoop(fightBed, gain * Math.sin(fight));
        if (b && a.phase !== b.phase) {
          addLoop(a.pcm, base * Math.cos(blend * halfPi));
          addLoop(b.pcm, base * Math.sin(blend * halfPi));
        } else addLoop(a.pcm, base);
      }
      while (weather[bed + 1] && weather[bed + 1]!.start <= i) bed++;
      const w = weather[bed], previous = weather[bed - 1];
      if (w && i >= w.start && i < w.end) {
        const blend = (i - w.start) / transform;
        if (previous && previous.end === w.start && previous.pcm !== w.pcm && blend < 1 && !cutSet.has(w.start)) {
          addLoop(previous.pcm, .24 * Math.cos(blend * halfPi));
          addLoop(w.pcm, .24 * Math.sin(blend * halfPi));
        } else addLoop(w.pcm, .24);
      }
      while (cut < cuts.length && cuts[cut]! < i) cut++;
      const distance = Math.min((cuts[cut] ?? Infinity) - i, i - (cuts[cut - 1] ?? -Infinity));
      const fade = Math.sin(halfPi * Math.min(1, distance / dip, (total - 1 - i) / tail));
      pcm[dst] = limit(left * fade);
      pcm[dst + 1] = limit(right * fade);
    }
    yield pcm;
  }
}

export async function renderAudioTrack(plan: ExportAudioPlan, tempDir: string, signal: AbortSignal,
  assetDirectory?: string) {
  const root = fileURLToPath(new URL('../../arena-web/', import.meta.url));
  const publicAssets = join(root, 'public/assets/audio');
  const directory = assetDirectory ?? await access(publicAssets).then(() => publicAssets, () => join(root, 'dist/assets/audio'));
  const referenced = new Set([...plan.cues.map(s => s.asset), ...plan.ambienceSegments.map(s => s.asset)]);
  for (const s of plan.bgmSamples) {
    referenced.add(music[s.phase]);
    if (s.fight > 0) referenced.add(music.fight);
  }
  const assets = new Map<string, Float32Array>();
  for (const asset of referenced) assets.set(asset, await decode(asset, directory, signal));
  const output = join(tempDir, 'audio.m4a');
  async function encode(codec: string) {
    // Preserve transient headroom through AAC reconstruction, even on hard-panned effects.
    const proc = ffmpeg(['-f', 'f32le', '-ac', '2', '-ar', String(rate), '-i', 'pipe:0', '-af', 'volume=-1.5dB',
      '-c:a', codec, '-b:a', '320k', output], signal);
    try {
      for (const block of mixAudioBlocks(plan, assets)) {
        signal.throwIfAborted();
        await writePipe(proc.child.stdin, Buffer.from(block.buffer, block.byteOffset, block.byteLength), signal);
      }
      proc.child.stdin.end();
      await proc.done;
    } finally { await proc.stop(); }
  }
  if (process.platform === 'darwin') {
    try { await encode('aac_at'); return output; }
    catch { signal.throwIfAborted(); }
  }
  await encode('aac');
  return output;
}
