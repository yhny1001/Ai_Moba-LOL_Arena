import {linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const dir = fileURLToPath(new URL('..', import.meta.url));
const cast = process.argv.includes('--cast');
const file = cast ? 'AI-MOBA-Cast.mp4' : 'AI-MOBA-Pulse.mp4';
const out = dir + (cast ? 'out/cast/' : 'out/pulse/');
mkdirSync(out, {recursive: true});
let html = readFileSync(dir + 'src/pulse/viewer.html', 'utf8').replace(/asset:(anton|raj)/g, (_, font) => {
  const filename = font === 'anton' ? 'anton.ttf' : 'rajdhani-bold.ttf';
  return 'data:font/ttf;base64,' + readFileSync(dir + 'public/fonts/' + filename).toString('base64');
});
if (cast) {
  // Carry just the timed results into the offline viewer. Team sides change between replays.
  const films = JSON.parse(readFileSync(dir + 'out/live-work/public/live.json', 'utf8'));
  const highlights = Object.values(films).flatMap(({from, ledger, players, news}) => {
    const name = (seat) => players[(seat[0] === 'B' ? 0 : 5) + Number(seat[1]) - 1];
    return news.map(({f, who, target}) => [
      (from + f) / 60,
      (from + Math.min(ledger.length, f + 192)) / 60,
      name(who),
      target === 'baron' ? '惩戒抢下大龙' : '击杀 ' + name(target),
    ]);
  });
  html = html
    .replace('<body>', '<body data-edition="cast">')
    .replace('const highlights = [];', 'const highlights = ' + JSON.stringify(highlights) + ';')
    .replaceAll('AI-MOBA-Pulse.mp4', file)
    .replace('项目宣传片，音乐版', '项目宣传片，英语解说，中文字幕')
    .replace('1080P　60 FPS', 'EN　/　中文字幕　　1080P　60 FPS')
    .replace('策略为剧情演绎', '四场实战回放混剪　·　策略为示意')
    .replace(
      'League of Legends Music &amp; Pentakill</small>',
      'League of Legends Music &amp; Pentakill</small><small>峡谷配乐 · Summoner’s Rift — Mid Game / Late Game　　英文解说 · Fish Audio Drama 3</small>',
    )
    .replace('PLAY MATCHUPS', '选名字看特写')
    .replace('<a href="Cover.png"', '<a href="AI-MOBA-Cast.zh-CN.srt" download>字幕</a><a href="Cover.png"');
}
writeFileSync(out + 'index.html', html);
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-nostdin',
  '-y',
  '-ss',
  '140.43',
  '-i',
  out + file,
  '-frames:v',
  '1',
  '-update',
  '1',
  out + 'Cover.png',
]);

// The portable player opens the smaller encode under the original relative filename.
if (cast && process.argv.includes('--share')) {
  const share = out + 'AI-MOBA-Cast-Share.mp4';
  execFileSync('ffmpeg', [
    '-y', '-nostdin', '-v', 'error', '-threads', '3', '-i', out + file,
    '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'h264_videotoolbox', '-b:v', '9900k',
    '-maxrate', '16500k', '-bufsize', '23000k', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    // Start the master’s silent black tail on a fresh keyframe to clear residual colour.
    '-g', '120', '-force_key_frames', 'expr:eq(n,8987)',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:a', 'copy', '-movflags', '+faststart', share,
  ], {stdio: 'inherit'});
  const bundle = mkdtempSync(dir + 'out/live-work/bundle-');
  try {
    linkSync(share, bundle + '/' + file);
    execFileSync('zip', ['-j', '-0', dir + 'out/AI-MOBA-Cast.zip', bundle + '/' + file,
      out + 'index.html', out + 'Cover.png', out + 'AI-MOBA-Cast.zh-CN.srt'], {stdio: 'inherit'});
  } finally {
    rmSync(bundle, {recursive: true});
  }
}
