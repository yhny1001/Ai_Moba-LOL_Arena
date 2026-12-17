import { open, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { root } from './runtime.mjs';

function resolveBgmPath(src) {
  if (!src || typeof src !== 'string') return null;
  if (src.startsWith('/')) {
    const pub = path.join(root, 'public', src);
    if (existsSync(pub)) return pub;
    if (existsSync(src)) return src;
  }
  const rel = path.resolve(root, src);
  return existsSync(rel) ? rel : null;
}

// Match the live WebAudio lock/hover/swap tones on a 48 kHz sample clock, plus optional BGM and VO.
export async function audioInputs(file, cues, session, from, length) {
  const bgmFile = resolveBgmPath(session.bgm?.src);
  const bgmVol = typeof session.bgm?.volume === 'number' ? session.bgm.volume : 0.82;
  const wantUi = Boolean(session.sound);
  const wantVoice = Boolean(session.voice);

  if (!wantUi && !wantVoice && !bgmFile) return { inputs: [], map: [] };

  const inputs = [];
  const filters = [];
  const channels = [];
  let nextIdx = 1;

  if (bgmFile) {
    const idx = nextIdx++;
    inputs.push('-i', bgmFile);
    const fadeOutStart = Math.max(0, length - 2.4).toFixed(2);
    const fadeOutDur = Math.min(2.4, Math.max(0.2, length * 0.25)).toFixed(2);
    filters.push(
      `[${idx}:a]atrim=start=${Math.max(0, from).toFixed(3)}:duration=${length.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${bgmVol.toFixed(3)},afade=t=in:st=0:d=0.45,afade=t=out:st=${fadeOutStart}:d=${fadeOutDur}[bgm]`,
    );
    channels.push('[bgm]');
  }

  if (wantUi) {
    const hz = 48000,
      samples = Math.round(length * hz);
    const header = Buffer.alloc(44);
    header.write('RIFF');
    header.writeUInt32LE(36 + samples * 2, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(hz, 24);
    header.writeUInt32LE(hz * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(samples * 2, 40);

    const notes = [];
    for (const cue of cues) {
      const baseSec = cue.at / 1000 / session.speed - from;
      if (baseSec < -0.5 || baseSec >= length) continue;
      if (cue.kind === 'hover') {
        notes.push({ freq: 1180, start: Math.round(baseSec * hz), dur: 0.042, peak: 0.042, decay: 72 });
      } else if (cue.kind === 'swap-init') {
        [760, 1020].forEach((freq, i) =>
          notes.push({
            freq,
            start: Math.round((baseSec + 0.045 * i) * hz),
            dur: 0.14,
            peak: bgmFile ? 0.068 : 0.09,
            decay: 42,
          }),
        );
      } else if (cue.kind === 'swap') {
        [540, 810, 1180].forEach((freq, i) =>
          notes.push({
            freq,
            start: Math.round((baseSec + 0.038 * i) * hz),
            dur: 0.19,
            peak: bgmFile ? 0.084 : 0.11,
            decay: 34,
          }),
        );
      } else {
        const frequencies =
          cue.kind === 'ban' ? [310, 190] : cue.kind === 'pick' ? [620, 930] : [440, 660, 880, 1100];
        frequencies.forEach((freq, i) =>
          notes.push({
            freq,
            start: Math.round((baseSec + 0.052 * i) * hz),
            dur: cue.kind === 'final' ? 0.34 : 0.24,
            peak: bgmFile ? 0.09 : 0.12,
            decay: cue.kind === 'final' ? 24 : 32,
          }),
        );
      }
    }

    const wav = await open(file, 'wx');
    try {
      await wav.write(header);
      for (let offset = 0; offset < samples; offset += hz) {
        const n = Math.min(hz, samples - offset),
          mix = new Float32Array(n);
        for (const note of notes) {
          const lo = Math.max(offset, note.start),
            hi = Math.min(offset + n, note.start + Math.round(note.dur * hz));
          for (let j = lo; j < hi; j++) {
            const t = (j - note.start) / hz;
            const gain = t < 0.005 ? (note.peak * t) / 0.005 : note.peak * Math.exp(-note.decay * (t - 0.005));
            mix[j - offset] += gain * Math.sin(2 * Math.PI * note.freq * t);
          }
        }
        const pcm = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++)
          pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[i])) * 32767), i * 2);
        await wav.write(pcm);
      }
    } finally {
      await wav.close();
    }

    const idx = nextIdx++;
    inputs.push('-i', file);
    filters.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo[ui]`);
    channels.push('[ui]');
  }

  if (wantVoice) {
    for (const cue of cues) {
      if (cue.kind !== 'pick' || !cue.slug) continue;
      const at = cue.at / 1000 / session.speed - from;
      if (at >= length || at < -30) continue;
      const vo = path.join(root, 'public/cdragon/vo', cue.slug + '.ogg');
      try {
        await access(vo);
      } catch {
        continue;
      }
      const idx = nextIdx++;
      inputs.push('-i', vo);
      filters.push(
        `[${idx}:a]atrim=start=${Math.max(0, -at)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(Math.max(0, at) * 1000)}:all=1[v${idx}]`,
      );
      channels.push(`[v${idx}]`);
    }
  }

  if (channels.length === 1) {
    return {
      inputs,
      map: ['-filter_complex', `${filters[0]};${channels[0]}alimiter=limit=0.95[a]`, '-map', '[a]'],
    };
  }
  return {
    inputs,
    map: [
      '-filter_complex',
      filters
        .concat(`${channels.join('')}amix=inputs=${channels.length}:duration=longest:normalize=0,alimiter=limit=0.95[a]`)
        .join(';'),
      '-map',
      '[a]',
    ],
  };
}
