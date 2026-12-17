// Run with node --conditions=development --import tsx from the repository root.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { designedCues, synthesizeCue, synthRate } from '../src/stage/designedSound.js';
const selected = new Set(process.argv.slice(2));
for (const name of selected) {
  if (!designedCues.some(cue => cue === name)) throw Error('Unknown designed cue: ' + name);
}
for (const cue of designedCues) {
  if (selected.size && !selected.has(cue)) continue;
  const pcm = synthesizeCue(cue),
    output = fileURLToPath(new URL('../public/assets/audio/sfx/' + cue + '.mp3', import.meta.url));
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'f32le',
      '-ar',
      String(synthRate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-codec:a',
      'libmp3lame',
      '-b:a',
      '80k',
      '-map_metadata',
      '-1',
      output,
    ],
    { input: Buffer.from(pcm.buffer) },
  );
}
