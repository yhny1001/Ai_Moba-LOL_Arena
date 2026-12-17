import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, renameSync, rmSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';

const [movie, wav] = process.argv.slice(2);
// Fixed track gains measured for -16.0 LUFS after 48 kHz / 256 kbps AAC encoding.
const {gainDb} = JSON.parse(readFileSync(new URL('../src/game2/mastering.json', import.meta.url), 'utf8'));
const temporary = mkdtempSync(join(dirname(movie), '.game2-mux-'));
const output = join(temporary, basename(movie));
try {
  // Remotion 4.0.436 can retain extra AAC packets after the last video frame.
  // Encode from the sample-accurate WAV and let the MP4 muxer write its edit list.
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', movie, '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
    '-ar', '48000', '-af', 'volume=' + gainDb[basename(wav)] + 'dB', '-movflags', '+faststart', '-shortest', output,
  ], {stdio: 'inherit'});
  renameSync(output, movie);
} finally {
  rmSync(temporary, {recursive: true, force: true});
}
