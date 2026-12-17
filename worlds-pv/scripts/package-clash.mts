import {readFileSync, writeFileSync, mkdirSync, linkSync, mkdtempSync, renameSync, rmSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from '@playwright/test';
import {roster, portrait} from '../src/clash/stage.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = join(root, 'src/clash');
const out = join(root, 'out/clash-v8');
const work = join(root, 'out/clash-work');
const pdf = join(out, 'output/pdf');
const tmp = join(work, 'tmp/pdfs');
const title = 'AML-VS-CNL';
const script = JSON.parse(readFileSync(join(src, 'script.json'), 'utf8'));
const instructions = process.argv.slice(2);
for (const dir of [pdf, tmp]) mkdirSync(dir, {recursive: true});

function transcode(...args: string[]) {
  return execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', ...args], {
    maxBuffer: 20 * 1024 * 1024,
  });
}
function media(path: string, kind: string) {
  return 'data:' + kind + ';base64,' + readFileSync(path).toString('base64');
}
const font = (name: string) => media(join(root, 'public/fonts', name + '.ttf'), 'font/ttf');
function still(key: string, width: number) {
  const file = join(root, 'public/clash/art/' + key + '.png');
  return (
    'data:image/jpeg;base64,' +
    transcode(
      '-i',
      file,
      '-vf',
      'scale=' + width + ':-2:flags=lanczos',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-',
    ).toString('base64')
  );
}
const keyArt = roster.map((p, i) => ({
  ...p,
  art: still(portrait(p.id), 512),
  leave: roster[i + 1]?.at ?? 142.4,
}));
function assemble(file: string, fields: Record<string, string>) {
  const html = readFileSync(join(src, file), 'utf8');
  return html.replace(/\[\[([a-zA-Z]+)\]\]/g, (_, key) => {
    if (!Object.hasOwn(fields, key)) throw new Error('Missing template field ' + key);
    return fields[key];
  });
}
const displayFonts = {anton: font('anton'), rajdhani: font('rajdhani-bold')};

async function printScript() {
  const html = assemble('script.html', {
    ...displayFonts,
    data: JSON.stringify(script),
    people: JSON.stringify(keyArt),
    headers: JSON.stringify(['throne', 'deepseek', 'stadium', 'kimi', 'focus'].map((key) => still(key, 1100))),
  });
  const source = join(tmp, 'clash.html');
  writeFileSync(source, html);
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 912, height: 1290}});
    await page.goto(pathToFileURL(source).href);
    await page.emulateMedia({media: 'print'});
    await page.evaluate(async () => {
      await Promise.all([...document.images].map((i) => i.decode()));
      await document.fonts.ready;
    });
    console.log(
      'Page content and available space',
      await page.locator('.body').evaluateAll((nodes) => nodes.map((el) => [el.scrollHeight, el.clientHeight])),
    );
    await page.pdf({
      path: join(pdf, title + '.pdf'),
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
    });
  } finally {
    await browser.close();
  }
}

if (instructions.includes('--paper')) await printScript();

const master = join(out, title + '.mp4');
const alternate = join(out, title + '-OriginalScore.mp4');
const share = join(out, title + '-Share.mp4');
const shareAlt = join(work, title + '-OriginalScore-Share.mp4');
const altMix = join(work, 'mix-alt.m4a');
function addSound(input: string, destination: string) {
  transcode(
    '-i',
    input,
    '-i',
    altMix,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c',
    'copy',
    '-t',
    '179',
    '-metadata',
    'title=AML VS CNL | AI MOBA ARENA · Original Score',
    '-movflags',
    '+faststart',
    destination,
  );
}

if (instructions.includes('--encode')) {
  transcode('-ss', '174.7', '-i', master, '-frames:v', '1', '-q:v', '1', '-update', '1', join(out, 'Cover.jpg'));
  addSound(master, alternate);
  transcode(
    '-threads',
    '3',
    '-i',
    master,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0',
    '-c:v',
    'h264_videotoolbox',
    '-b:v',
    '9900k',
    '-maxrate',
    '16500k',
    '-bufsize',
    '23000k',
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '120',
    '-force_key_frames',
    'expr:eq(n,10727)',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    share,
  );
  addSound(share, shareAlt);
}

type Excerpt = {from: number; to: number; offset: number};
type CastEntry = {id: string; voice: string; direction: string; source: string};
type Cue = {who: string; edits: number[][]; captions: [number, number, string][]};

// Both modes use the same time map. Leave the real pauses between adjacent phrases
// and add a short break when jumping to a new scene by the same performer.
function audition(spans: Excerpt[], dry: boolean) {
  const edits = spans.map(({from, to}, i) => {
    const fade = (to - from - 0.025).toFixed(5);
    const tail = i < spans.length - 1 ? ',apad=pad_dur=0.38' : '';
    return (
      '[0:a]atrim=' +
      from +
      ':' +
      to +
      ',asetpts=PTS-STARTPTS,afade=t=in:d=0.013,afade=t=out:st=' +
      fade +
      ':d=0.025' +
      tail +
      '[v' +
      i +
      ']'
    );
  });
  const filter =
    edits.join(';') +
    ';' +
    spans.map((_, i) => '[v' + i + ']').join('') +
    'concat=n=' +
    spans.length +
    ':v=0:a=1' +
    (dry ? ',volume=-2.5dB' : '') +
    '[out]';
  const bytes = transcode(
    '-i',
    join(work, dry ? 'dialogue.flac' : 'mix.m4a'),
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-ar',
    '48000',
    '-c:a',
    'libmp3lame',
    '-b:a',
    dry ? '144k' : '192k',
    '-f',
    'mp3',
    '-',
  );
  return 'data:audio/mpeg;base64,' + bytes.toString('base64');
}

function buildCast() {
  const voices: Record<string, CastEntry> = JSON.parse(readFileSync(join(src, 'cast.json'), 'utf8'));
  const lines: Cue[] = JSON.parse(readFileSync(join(src, 'lines.json'), 'utf8'));
  const dry = transcode('-i', join(work, 'dialogue.flac'), '-ac', '1', '-ar', '8000', '-f', 's16le', '-');
  const profiles = Object.entries(voices).map(([name, entry]) => {
    const actor = roster.find((p) => p.name === name);
    const spans: Excerpt[] = [];
    const words: [number, string][] = [];
    for (const [i, cue] of lines.entries()) {
      if (cue.who !== name) continue;
      const start = cue.edits[0][2],
        end = cue.edits.at(-1)![3];
      const from = Math.max(start - 0.1, i === 0 ? 0 : lines[i - 1].edits.at(-1)![3]);
      const to = Math.min(end + 0.14, lines[i + 1]?.edits[0][2] ?? 179);
      const last = spans.at(-1);
      if (last && lines[i - 1].who === name) last.to = to;
      else spans.push({from, to, offset: last ? last.offset + last.to - last.from + 0.38 : 0});
      const span = spans.at(-1)!;
      for (const [frame, , text] of cue.captions) words.push([span.offset + frame / 60 - span.from, text]);
    }
    const last = spans.at(-1)!;
    const duration = last.offset + last.to - last.from;
    const wave = new Array(164).fill(0);
    for (const {from, to, offset} of spans) {
      for (let sample = Math.round(from * 8000); sample < Math.round(to * 8000); sample += 3) {
        const col = Math.min(wave.length - 1, Math.floor(((sample / 8000 - from + offset) / duration) * wave.length));
        wave[col] = Math.max(wave[col], Math.abs(dry.readInt16LE(sample * 2)));
      }
    }
    const peak = Math.max(...wave);
    return {
      ...entry,
      name,
      display: name === 'VO' ? '旁白' : name === 'OB' ? '解说' : name,
      club: actor?.club ?? 'CAST',
      role: actor?.role ?? (name === 'VO' ? '英文旁白' : '现场解说'),
      x: actor?.x ?? 0.5,
      y: actor?.y ?? 0.5,
      image: still(actor ? portrait(actor.id) : name === 'VO' ? 'press' : 'stadium', 1220),
      wave: wave.map((v) => Math.round(37 * Math.sqrt(v / peak))),
      dry: audition(spans, true),
      mixed: audition(spans, false),
      words,
      duration,
    };
  });
  writeFileSync(join(out, 'voices.html'), assemble('voices.html', {...displayFonts, cast: JSON.stringify(profiles)}));
}

if (instructions.includes('--viewer') || instructions.includes('--voices')) buildCast();

if (instructions.includes('--viewer')) {
  const timeline = JSON.parse(
    readFileSync(join(work, 'public/cut.json'), 'utf8'),
  ) as import('../src/clash/stage.ts').Timeline;
  const labels: Record<string, string> = {
    reign: '7.15 秒四杀',
    comeback: '上野阵亡后双杀',
    gemini: '单杀 GLM',
    glm: '单杀 Gemini',
    grok: '惩戒抢下大龙',
    qwen: '进场三杀',
    muse: '团战五助攻',
    seed: '辅助单杀 GPT',
    mid: '中路单杀 DeepSeek',
    claude: '再杀 DeepSeek',
    deepseek: '单杀 Claude',
    edge: '残血单杀 Kimi',
    burst: '1.40 秒三杀',
    kimi: '5.30 秒四杀',
    answer: '0.75 秒双杀',
    rival: '单杀 DeepSeek',
    strike: '5.45 秒三杀',
  };
  const battles = timeline.takes.map((t) => ({
    from: t.from / 60,
    end: (t.from + t.ledger.length) / 60,
    id: t.focus,
    label: labels[t.key],
    points: [...new Set(t.news.map((e) => (t.from + e.f) / 60))],
  }));
  const keys = ['press', 'deepseek', 'stadium', 'keys', 'kimi', 'versus'];
  writeFileSync(
    join(out, 'index.html'),
    assemble('viewer.html', {
      ...displayFonts,
      people: JSON.stringify(keyArt),
      plays: JSON.stringify(battles),
      chapters: JSON.stringify(keys.map((k) => still(k, 420))),
    }),
  );
}

if (instructions.includes('--zip')) {
  // Use the same filenames in the offline player, with the lightweight encodes for both soundtracks.
  const scratch = mkdtempSync(join(work, 'portable-'));
  const zip = join(root, 'out', title + '-V8.zip');
  const archive = join(scratch, title + '.zip');
  try {
    mkdirSync(join(scratch, 'output/pdf'), {recursive: true});
    for (const [file, srcFile] of [
      [title + '.mp4', share],
      [title + '-OriginalScore.mp4', shareAlt],
      ['Cover.jpg', join(out, 'Cover.jpg')],
      ['index.html', join(out, 'index.html')],
      ['voices.html', join(out, 'voices.html')],
      [title + '.zh.srt', join(out, title + '.zh.srt')],
      ['output/pdf/' + title + '.pdf', join(pdf, title + '.pdf')],
    ]) {
      linkSync(srcFile, join(scratch, file));
    }
    execFileSync(
      '/usr/bin/zip',
      [
        '-q',
        '-0',
        '-r',
        archive,
        'index.html',
        'voices.html',
        title + '.mp4',
        title + '-OriginalScore.mp4',
        'Cover.jpg',
        title + '.zh.srt',
        'output',
      ],
      {cwd: scratch},
    );
    renameSync(archive, zip);
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}
