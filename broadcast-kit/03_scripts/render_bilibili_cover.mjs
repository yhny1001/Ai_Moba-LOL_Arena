#!/usr/bin/env node
/**
 * Render clean non-WordArt Bilibili 1920x1080 cover (Anton + Noto Sans SC Black 900)
 * plus optional Bilibili feed card safe-zone preview.
 *
 * Example:
 *   node render_bilibili_cover.mjs \
 *     --bg ../04_reference_gallery/10_cover_qwen_pure_1080p.png \
 *     --out /tmp/my_cover_1080p.png \
 *     --preview /tmp/my_cover_feed_qa.png \
 *     --mode low
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '..');
const ANTON_FONT = path.join(KIT_DIR, '02_assets/fonts/anton.ttf');
const NOTO_BLACK = path.join(os.homedir(), 'Library/Fonts/NotoSansSC-VariableFont_wght.ttf');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function parseArgs(argv) {
  const out = {
    bg: path.join(KIT_DIR, '04_reference_gallery/10_cover_qwen_pure_1080p.png'),
    out: path.join(os.tmpdir(), 'bilibili_cover_1080p.png'),
    preview: '',
    enLeft: 'AI',
    zhMid: '打',
    enRight: 'MOBA',
    sub: '十个大模型',
    subAccent: '5V5',
    mode: 'low', // 'low' (preserves full downward fingertips) or 'mid' (larger center title)
    durationText: '36:47',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--bg') { out.bg = path.resolve(next); i++; }
    else if (a === '--out') { out.out = path.resolve(next); i++; }
    else if (a === '--preview') { out.preview = path.resolve(next); i++; }
    else if (a === '--en-left') { out.enLeft = next; i++; }
    else if (a === '--zh-mid') { out.zhMid = next; i++; }
    else if (a === '--en-right') { out.enRight = next; i++; }
    else if (a === '--sub') { out.sub = next; i++; }
    else if (a === '--sub-accent') { out.subAccent = next; i++; }
    else if (a === '--mode') { out.mode = next; i++; }
    else if (a === '--duration') { out.durationText = next; i++; }
  }
  return out;
}

async function screenshotHtml(html, outPath, width, height, tmpDir, tag) {
  const hp = path.join(tmpDir, `${tag}.html`);
  fs.writeFileSync(hp, html, 'utf8');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await new Promise((resolve, reject) => {
    const proc = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
      '--force-device-scale-factor=1', `--window-size=${width},${height}`,
      `--user-data-dir=${path.join(tmpDir, 'p-' + tag)}`,
      `--screenshot=${outPath}`, `file://${hp}`,
    ]);
    proc.on('exit', c => (c === 0 ? resolve() : reject(new Error(`Chrome exited ${c}`))));
  });
}

const cfg = parseArgs(process.argv.slice(2));
const bgMime = cfg.bg.toLowerCase().endsWith('.jpg') || cfg.bg.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'image/png';
const bgData = `data:${bgMime};base64,${fs.readFileSync(cfg.bg).toString('base64')}`;

const preset = cfg.mode === 'high'
  ? { bottomPx: 112, enSize: 144, zhSize: 120, subSize: 38, shadeH: 410, ruleW: 56, gap: 13 }
  : cfg.mode === 'mid'
    ? { bottomPx: 50, enSize: 138, zhSize: 114, subSize: 38, shadeH: 300, ruleW: 56, gap: 14 }
    : { bottomPx: 24, enSize: 118, zhSize: 98, subSize: 32, shadeH: 240, ruleW: 48, gap: 10 };

const coverHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoBlack'; src: url('file://${NOTO_BLACK}') format('truetype'); font-weight: 100 900; }
@font-face { font-family: 'AntonFont'; src: url('file://${ANTON_FONT}') format('truetype'); font-weight: 400 900; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { width: 1920px; height: 1080px; overflow: hidden; position: relative; background: #060410; -webkit-font-smoothing: antialiased; font-family: 'NotoBlack', "PingFang SC", sans-serif; }
.bg { width: 1920px; height: 1080px; object-fit: cover; display: block; }
.bot-shade { position: absolute; left: 0; right: 0; bottom: 0; height: ${preset.shadeH}px; background: linear-gradient(180deg, transparent 0%, rgba(4,3,14,0.54) 50%, rgba(4,3,14,0.92) 100%); }
.center-block { position: absolute; left: 0; right: 0; bottom: ${preset.bottomPx}px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: ${preset.gap}px; }
.moba-row { display: flex; align-items: baseline; justify-content: center; gap: 9px; line-height: 0.94; text-shadow: 0 10px 30px rgba(0,0,0,0.96), 0 3px 10px rgba(0,0,0,0.98); }
.moba-row .en { font-family: 'AntonFont', Impact, sans-serif; font-size: ${preset.enSize}px; letter-spacing: 0.03em; color: #56c8ff; }
.moba-row .zh { font-size: ${preset.zhSize}px; font-weight: 900; color: #ffffff; }
.moba-row .en2 { font-family: 'AntonFont', Impact, sans-serif; font-size: ${Math.round(preset.enSize * 0.97)}px; letter-spacing: 0.03em; color: #ffffff; }
.sub-row { display: flex; align-items: center; justify-content: center; gap: 18px; text-shadow: 0 4px 16px rgba(0,0,0,0.96); }
.sub-row i { width: ${preset.ruleW}px; height: 3.5px; background: #56c8ff; display: block; box-shadow: 0 2px 10px rgba(86,200,255,0.55); }
.sub-row span { font-size: ${preset.subSize}px; font-weight: 900; letter-spacing: 0.22em; color: rgba(242,246,255,0.96); }
.sub-row b { font-family: 'AntonFont', Impact, sans-serif; font-size: ${Math.round(preset.subSize * 1.12)}px; font-weight: 400; letter-spacing: 0.08em; color: #ffe64d; margin-left: 5px; }
</style></head><body>
  <img class="bg" src="${bgData}"/><div class="bot-shade"></div>
  <div class="center-block">
    <div class="moba-row"><span class="en">${cfg.enLeft}</span><span class="zh">${cfg.zhMid}</span><span class="en2">${cfg.enRight}</span></div>
    <div class="sub-row"><i></i><span>${cfg.sub}<b>${cfg.subAccent}</b></span><i></i></div>
  </div>
</body></html>`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-kit-'));
try {
  await screenshotHtml(coverHtml, cfg.out, 1920, 1080, tmpDir, 'cover');
  console.log('Rendered cover:', cfg.out);

  if (cfg.preview) {
    const cData = `data:image/png;base64,${fs.readFileSync(cfg.out).toString('base64')}`;
    const feedHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { width: 540px; height: 420px; background: #f1f2f3; font-family: "PingFang SC", sans-serif; display: flex; align-items: center; justify-content: center; }
      .card { width: 472px; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
      .thumb { position: relative; width: 472px; height: 265.5px; overflow: hidden; }
      .thumb img { width: 100%; height: 100%; object-fit: cover; }
      .thumb .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 40px; background: linear-gradient(180deg, transparent, rgba(0,0,0,0.72)); display: flex; align-items: center; justify-content: space-between; padding: 8px 12px 6px; color: #fff; font-size: 13px; font-weight: 600; }
      .meta { padding: 14px 16px 16px; }
      .title { font-size: 17px; font-weight: 700; color: #18191c; line-height: 1.45; }
      .up { margin-top: 8px; font-size: 13px; color: #9499a0; }
    </style></head><body>
      <div class="card">
        <div class="thumb"><img src="${cData}"/><div class="bar"><span>▶ 58.1万  💬 4480</span><span>${cfg.durationText}</span></div></div>
        <div class="meta"><div class="title">B站首页信息流小卡防遮挡实测（mode=${cfg.mode}）</div><div class="up">AI MOBA Broadcast Kit</div></div>
      </div>
    </body></html>`;
    await screenshotHtml(feedHtml, cfg.preview, 540, 420, tmpDir, 'feed');
    console.log('Rendered feed QA preview:', cfg.preview);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
