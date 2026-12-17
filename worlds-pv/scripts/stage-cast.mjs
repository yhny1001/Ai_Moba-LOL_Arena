// Rebuild from worlds-pv with the local arena (ports 5173/3001) running for capture.
// npm run render:pulse && npm run capture:cast && npm run score:cast && npm run render:cast
import {readFileSync, writeFileSync, linkSync, existsSync, mkdirSync, statSync, unlinkSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const work = root + 'out/live-work/',
  assets = work + 'public/';
mkdirSync(assets + 'fonts', {recursive: true});
function stage(source, target) {
  if (existsSync(assets + target)) unlinkSync(assets + target);
  linkSync(source, assets + target);
}
for (const font of ['anton.ttf', 'rajdhani-semibold.ttf', 'rajdhani-bold.ttf'])
  stage(root + 'public/fonts/' + font, 'fonts/' + font);
stage(root + 'out/pulse/AI-MOBA-Pulse.mp4', 'film.mp4');
const films = {};
for (const key of ['burst', 'turn', 'steal', 'raid', 'siege']) {
  const file = work + 'shots/' + key;
  const {from, players, ledger, events} = JSON.parse(readFileSync(file + '.json', 'utf8'));
  const news = events
    .filter((e) => e.kind === 'kill' || e.kind === 'epic_objective')
    .map((e) => ({
      f: ledger.findIndex(([tick]) => tick >= e.tick),
      who: e.killer ?? e.slayer,
      target: e.victim ?? e.monster,
      kind: e.kind,
    }));
  films[key] = {key, from, players, ledger, news};
  stage(file + '.mp4', key + '.mp4');
}
writeFileSync(assets + 'live.json', JSON.stringify(films));
if (
  !existsSync(assets + 'reverse.mp4') ||
  statSync(assets + 'reverse.mp4').mtimeMs < statSync(assets + 'turn.mp4').mtimeMs
)
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-nostdin',
    '-y',
    '-i',
    assets + 'turn.mp4',
    '-vf',
    'fps=19.3,scale=1280:720,reverse,setpts=N/60/TB',
    '-r',
    '60',
    '-frames:v',
    '269',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'h264_videotoolbox',
    '-b:v',
    '20M',
    assets + 'reverse.mp4',
  ]);
stage(work + 'calls.json', 'calls.json');
stage(work + 'mix.m4a', 'mix.m4a');
