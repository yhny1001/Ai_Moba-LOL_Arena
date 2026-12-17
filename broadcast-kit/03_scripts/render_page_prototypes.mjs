#!/usr/bin/env node
/**
 * Render S16 Royal Cobalt pre-match broadcast page prototypes (1920x1080):
 *   1) Pre-Match Scrim Team Comparison (CNL vs AML)
 *   2) Key Matchup Head-to-Head (any lane: JUG / MID / ADC / TOP / SUP)
 *
 * Uses assets directly from ../02_assets/ — zero hardcoded scratch paths.
 * Pass --out-dir /path/to/dir (defaults to ./out_protos).
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, '../02_assets');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function toDataUrl(filePath) {
  return `data:image/png;base64,${fs.readFileSync(filePath).toString('base64')}`;
}

const outIdx = process.argv.indexOf('--out-dir');
const OUT_DIR = outIdx >= 0 && process.argv[outIdx + 1]
  ? path.resolve(process.argv[outIdx + 1])
  : path.resolve(__dirname, 'out_protos');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---- Edit these blocks when prototyping a new match or lane ----
const TEAM_DATA = {
  sampleText: '样本量：360 场十模型真实对抗（90 代算法迭代）',
  avgDuration: '30:20',
  cnlPct: 30.3, cnlRecord: '109 胜 · 251 负',
  amlPct: 69.7, amlRecord: '251 胜 · 109 负',
  rows: [
    { label: '场均团队击杀', sub: 'AVG TEAM KILLS', cnl: '22.4', aml: '31.1', lPct: 41.9, rPct: 58.1, win: 'aml' },
    { label: '团队分均伤害', sub: 'TEAM DPM', cnl: '2,430', aml: '3,022', lPct: 44.6, rPct: 55.4, win: 'aml' },
    { label: '团队分均经济', sub: 'TEAM GPM', cnl: '1,569', aml: '1,707', lPct: 47.9, rPct: 52.1, win: 'aml' },
    { label: '场均视野得分', sub: 'TEAM VISION SCORE', cnl: '132.1', aml: '119.1', lPct: 52.6, rPct: 47.4, win: 'cnl' },
    { label: 'AI 团队通讯响应率', sub: 'COMMS ACK RATE', cnl: '65.7%', aml: '59.9%', lPct: 52.3, rPct: 47.7, win: 'cnl' },
  ],
  footnote: 'AML 凭借高强度正面输出在训练赛中掌握近七成胜率统治力；CNL 则在视野布置与 AI 团队通讯协同上占据优势。',
};

const MATCHUP_DATA = {
  title: 'KEY MATCHUP · JUNGLE DUEL',
  subLeft: '本场焦点对位 · 野区核心博弈',
  subMid: '赛前 360 场十模型训练赛场均数据',
  subRight: 'CNL QWEN VS AML GROK',
  roleLabel: 'JUNGLE',
  left: { team: 'CNL', name: 'QWEN', portrait: 'portraits_halfbody/halfbody_qwen.png', hero: '本局选用：密蛾 · 锁城暗匠', tag: '穿墙真伤刺客 · 逆风野核刷钱王' },
  right: { team: 'AML', name: 'GROK', portrait: 'portraits_halfbody/halfbody_grok.png', hero: '本局选用：雪递 · 霜线驿使', tag: '机动封路战士 · 高命中先手节奏手' },
  rows: [
    { label: '场均击杀 / 阵亡', l: '4.0 / 5.1', lSub: 'K/D 0.79', r: '4.4 / 3.8', rSub: 'K/D 1.17', lw: 56, rw: 82, win: 'aml' },
    { label: '分均经济', l: '402', lSub: '十人第一', r: '372', rSub: '', lw: 88, rw: 76, win: 'cnl' },
    { label: '分均伤害', l: '447', lSub: '+128', r: '319', rSub: '', lw: 86, rw: 60, win: 'cnl' },
    { label: '场均控野数', l: '56.8', lSub: '+11.3', r: '45.5', rSub: '', lw: 86, rw: 67, win: 'cnl' },
    { label: '场均视野得分', l: '23.3', lSub: '2.3×', r: '10.2', rSub: '', lw: 88, rw: 38, win: 'cnl' },
    { label: '大招 R 命中率', l: '47.9%', lSub: '', r: '75.3%', rSub: '+27.4%', lw: 54, rw: 88, win: 'aml' },
    { label: 'AI 团队协同响应率', l: '92.6%', lSub: '全图最高', r: '77.4%', rSub: '', lw: 93, rw: 76, win: 'cnl' },
  ],
  footer: '<b>绝境野核 vs 顺风开团：</b>全队 30.3% 胜率下 Qwen 仍刷出十人第一经济，Grok 则手握 75.3% 超准大招先手。',
};

const emblemCn = toDataUrl(path.join(ASSETS_DIR, 'identity/emblem_cn.png'));
const emblemUs = toDataUrl(path.join(ASSETS_DIR, 'identity/emblem_us.png'));
const leftArt = toDataUrl(path.join(ASSETS_DIR, MATCHUP_DATA.left.portrait));
const rightArt = toDataUrl(path.join(ASSETS_DIR, MATCHUP_DATA.right.portrait));
const ANTON_URL = `file://${path.join(ASSETS_DIR, 'fonts/anton.ttf')}`;

const COMMON_CSS = `
@font-face { font-family: 'Anton'; src: url('${ANTON_URL}') format('truetype'); }
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  width: 1920px; height: 1080px; overflow: hidden; position: relative;
  background: #02040a; color: #f3f6ff;
  font-family: "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif;
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
}
.wings { position: absolute; inset: 0; pointer-events: none; background:
  radial-gradient(ellipse at 0% 58%, rgba(16,76,255,0.56) 0%, rgba(8,32,128,0.24) 18%, transparent 38%),
  radial-gradient(ellipse at 100% 58%, rgba(16,76,255,0.56) 0%, rgba(8,32,128,0.24) 18%, transparent 38%),
  radial-gradient(ellipse at 50% 0%, rgba(18,66,196,0.34) 0%, transparent 48%),
  radial-gradient(ellipse at 50% 100%, rgba(20,88,255,0.30) 0%, transparent 45%); }
.top-head { position: relative; z-index: 2; height: 112px; background: radial-gradient(ellipse at 50% 130%, #0b2370 0%, #03091d 64%, #010308 100%); display: flex; align-items: center; justify-content: center; }
.top-title { font-family: 'Anton', Impact, sans-serif; font-size: 56px; letter-spacing: 0.08em; color: #fff; }
.sub-band { position: relative; z-index: 2; height: 42px; background: linear-gradient(90deg,#020718,#0a2576 22%,#1139ad 50%,#0a2576 78%,#020718); border-block: 1px solid rgba(90,155,255,0.42); display: flex; align-items: center; justify-content: center; gap: 22px; font-size: 17px; font-weight: 600; letter-spacing: 0.16em; }
.sub-band .sep { color: rgba(154,198,255,0.5); }
.sub-band .hi { color: #ffda80; }
`;

const htmlTeam = `<!doctype html><html><head><meta charset="utf-8"><style>
${COMMON_CSS}
.main { position: relative; z-index: 2; margin: 26px 82px 0; display: flex; flex-direction: column; gap: 22px; }
.wr-card { background: linear-gradient(180deg, rgba(10,24,68,0.78), rgba(4,10,28,0.92)); border: 1px solid rgba(86,148,255,0.42); border-top: 3px solid #2b75ff; padding: 28px 48px 26px; }
.wr-top { display: grid; grid-template-columns: 1fr 300px 1fr; align-items: center; }
.team-box { display: flex; align-items: center; gap: 26px; }
.team-box.right { justify-content: flex-end; text-align: right; }
.team-box img { width: 96px; height: 96px; object-fit: contain; }
.code { font-family: 'Anton', Impact, sans-serif; font-size: 54px; line-height: 0.95; }
.league { margin-top: 6px; font-size: 16px; font-weight: 700; letter-spacing: 0.14em; color: #86c8ff; }
.team-box.right .league { color: #f0b6ba; }
.wr-num { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; }
.team-box.right .wr-num { margin-left: 0; margin-right: auto; align-items: flex-start; }
.pct { font-family: 'Anton', Impact, sans-serif; font-size: 84px; line-height: 0.92; color: #78c8ff; }
.team-box.right .pct { color: #ff8c96; }
.wl { margin-top: 6px; font-size: 19px; font-weight: 700; color: rgba(224,234,252,0.84); }
.center-pill { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.tag { font-size: 15px; font-weight: 700; letter-spacing: 0.18em; color: #9fc4ff; background: rgba(18,56,152,0.45); border: 1px solid rgba(94,156,255,0.45); padding: 5px 16px; }
.big { font-size: 26px; font-weight: 800; margin-top: 4px; }
.dur { font-size: 16px; color: rgba(204,220,248,0.72); }
.wr-bar-wrap { margin-top: 22px; display: flex; gap: 6px; height: 20px; }
.wr-bar-left { width: ${TEAM_DATA.cnlPct}%; background: linear-gradient(90deg,#1b5cff,#58b8ff); }
.wr-bar-right { width: ${TEAM_DATA.amlPct}%; background: linear-gradient(90deg,#ff6c7c,#c9334b); }
.stats-box { background: linear-gradient(180deg, rgba(8,19,54,0.82), rgba(4,9,26,0.94)); border: 1px solid rgba(80,138,255,0.34); padding: 18px 48px 22px; display: flex; flex-direction: column; gap: 16px; }
.srow { display: grid; grid-template-columns: 150px 1fr 290px 1fr 150px; align-items: center; gap: 22px; height: 76px; border-bottom: 1px solid rgba(90,146,255,0.14); }
.srow:last-child { border-bottom: none; }
.val { font-family: 'Anton', Impact, sans-serif; font-size: 42px; color: rgba(226,236,252,0.72); }
.val.left { text-align: right; }
.val.win-cnl { color: #78ceff; }
.val.win-aml { color: #ff949e; }
.track { height: 16px; background: rgba(255,255,255,0.07); display: flex; }
.track.left { justify-content: flex-end; }
.fill-cnl { height: 100%; background: linear-gradient(270deg,#62c4ff,#1d5eff); }
.fill-cnl.dim { opacity: 0.45; }
.fill-aml { height: 100%; background: linear-gradient(90deg,#ff7c8a,#c9374f); }
.fill-aml.dim { opacity: 0.45; }
.mid-label { text-align: center; }
.mid-label .zh { font-size: 23px; font-weight: 700; }
.mid-label .en { font-size: 12px; font-weight: 700; letter-spacing: 0.16em; color: rgba(164,196,246,0.62); margin-top: 3px; }
.foot-note { height: 54px; background: rgba(5,14,38,0.88); border: 1px solid rgba(78,138,255,0.30); border-left: 4px solid #397eff; padding: 0 28px; display: flex; align-items: center; justify-content: space-between; font-size: 18px; }
.foot-note b { color: #ffda80; }
</style></head><body>
  <div class="wings"></div>
  <div class="top-head"><div class="top-title">PRE-MATCH SCRIM COMPARISON</div></div>
  <div class="sub-band"><span>赛前训练赛全量战队对比</span><span class="sep">|</span><span class="hi">${TEAM_DATA.sampleText}</span><span class="sep">|</span><span>CNL VS AML</span></div>
  <div class="main">
    <div class="wr-card">
      <div class="wr-top">
        <div class="team-box"><img src="${emblemCn}"/><div><div class="code">CNL</div><div class="league">CHINA MODEL LEAGUE</div></div><div class="wr-num"><div class="pct">${TEAM_DATA.cnlPct}%</div><div class="wl">${TEAM_DATA.cnlRecord}</div></div></div>
        <div class="center-pill"><div class="tag">SCRIM WIN RATE</div><div class="big">训练赛总胜率</div><div class="dur">场均对局时长 ${TEAM_DATA.avgDuration}</div></div>
        <div class="team-box right"><div class="wr-num"><div class="pct">${TEAM_DATA.amlPct}%</div><div class="wl">${TEAM_DATA.amlRecord}</div></div><div><div class="code">AML</div><div class="league">AMERICAN MODEL LEAGUE</div></div><img src="${emblemUs}"/></div>
      </div>
      <div class="wr-bar-wrap"><div class="wr-bar-left"></div><div class="wr-bar-right"></div></div>
    </div>
    <div class="stats-box">
      ${TEAM_DATA.rows.map(r => `<div class="srow"><div class="val left ${r.win === 'cnl' ? 'win-cnl' : ''}">${r.cnl}</div><div class="track left"><div class="fill-cnl ${r.win === 'cnl' ? '' : 'dim'}" style="width:${Math.round(r.lPct * 1.45)}%"></div></div><div class="mid-label"><div class="zh">${r.label}</div><div class="en">${r.sub}</div></div><div class="track right"><div class="fill-aml ${r.win === 'aml' ? '' : 'dim'}" style="width:${Math.round(r.rPct * 1.45)}%"></div></div><div class="val ${r.win === 'aml' ? 'win-aml' : ''}">${r.aml}</div></div>`).join('')}
    </div>
    <div class="foot-note"><span><b>赛前看点：</b>${TEAM_DATA.footnote}</span><span style="color:rgba(168,200,250,0.78);font-size:16px">已剔除 Baseline 陪练局 · 仅统计十家大模型全员对抗</span></div>
  </div>
</body></html>`;

const htmlMatchup = `<!doctype html><html><head><meta charset="utf-8"><style>
${COMMON_CSS}
.stage { position: relative; z-index: 2; margin: 24px 54px 0; height: 868px; display: grid; grid-template-columns: 450px 1fr 450px; gap: 18px; }
.card { display: flex; flex-direction: column; background: #050b1c; border: 1px solid rgba(82,142,255,0.42); overflow: hidden; }
.card.red { border-color: rgba(226,118,132,0.46); }
.pbox { position: relative; height: 672px; overflow: hidden; background: linear-gradient(180deg,#4b6880,#587892 48%,#3d5870 88%,#2e4459); }
.pbox .art { width: 100%; height: 100%; object-fit: cover; object-position: center 8%; }
.pbox .crest { position: absolute; top: 16px; right: 16px; width: 54px; height: 54px; object-fit: contain; z-index: 3; }
.card.red .pbox .crest { right: auto; left: 16px; }
.pbox .role { position: absolute; top: 16px; left: 16px; z-index: 3; padding: 8px 14px; background: rgba(12,20,34,0.84); border: 1px solid rgba(114,178,255,0.42); font-size: 16px; font-weight: 800; letter-spacing: 0.14em; }
.card.red .pbox .role { left: auto; right: 16px; border-color: rgba(244,132,146,0.48); }
.ped { flex: 1; background: linear-gradient(180deg,#071026,#02050e); border-top: 3px solid #2b76ff; padding: 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; }
.card.red .ped { border-top-color: #d64f62; }
.pname { font-family: 'Anton', Impact, sans-serif; font-size: 52px; line-height: 1; }
.pteam { font-family: 'Anton', Impact, sans-serif; font-size: 26px; color: #7ac8ff; margin-right: 12px; }
.card.red .pteam { color: #ff94a0; }
.ptag { font-size: 14px; font-weight: 600; color: #9fc6ff; background: rgba(28,76,178,0.34); border: 1px solid rgba(90,148,255,0.44); padding: 4px 14px; }
.card.red .ptag { color: #ffc8ce; background: rgba(178,42,66,0.28); border-color: rgba(235,114,130,0.44); }
.cp { background: linear-gradient(180deg, rgba(9,22,62,0.88), rgba(4,10,28,0.96)); border: 1px solid rgba(86,148,255,0.42); border-top: 3px solid #2b75ff; padding: 24px 34px 20px; display: flex; flex-direction: column; justify-content: space-between; }
.cp-head { text-align: center; padding-bottom: 16px; border-bottom: 1px solid rgba(92,152,255,0.24); }
.cp-rows { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; }
.mrow-top { display: grid; grid-template-columns: 1fr 220px 1fr; align-items: baseline; margin-bottom: 7px; }
.mval { display: flex; align-items: baseline; gap: 8px; }
.mval.right { justify-content: flex-end; }
.num { font-family: 'Anton', Impact, sans-serif; font-size: 34px; color: rgba(226,236,252,0.72); }
.win-cnl .num { color: #78ceff; }
.win-aml .num { color: #ff949e; }
.badge { font-size: 13px; font-weight: 700; padding: 2px 7px; color: #a8dcff; background: rgba(28,92,210,0.34); border: 1px solid rgba(96,168,255,0.38); }
.mval.right .badge { color: #ffd0d5; background: rgba(190,46,70,0.30); border-color: rgba(240,118,134,0.40); }
.mlab { text-align: center; font-size: 19px; font-weight: 700; }
.mbars { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; height: 11px; }
.mtrack { background: rgba(255,255,255,0.08); display: flex; }
.mtrack.left { justify-content: flex-end; }
.fl { background: linear-gradient(270deg,#62c4ff,#1d5eff); }
.fl.dim { opacity: 0.38; }
.fr { background: linear-gradient(90deg,#ff7c8a,#c9374f); }
.fr.dim { opacity: 0.38; }
.cp-foot { padding-top: 14px; border-top: 1px solid rgba(92,152,255,0.22); text-align: center; font-size: 15px; color: rgba(204,222,252,0.82); }
.cp-foot b { color: #ffda80; }
</style></head><body>
  <div class="wings"></div>
  <div class="top-head"><div class="top-title">${MATCHUP_DATA.title}</div></div>
  <div class="sub-band"><span>${MATCHUP_DATA.subLeft}</span><span class="sep">|</span><span class="hi">${MATCHUP_DATA.subMid}</span><span class="sep">|</span><span>${MATCHUP_DATA.subRight}</span></div>
  <div class="stage">
    <div class="card"><div class="pbox"><div class="role">${MATCHUP_DATA.roleLabel}</div><img class="crest" src="${emblemCn}"/><img class="art" src="${leftArt}"/></div><div class="ped"><div><span class="pteam">${MATCHUP_DATA.left.team}</span><span class="pname">${MATCHUP_DATA.left.name}</span></div><div>${MATCHUP_DATA.left.hero}</div><div class="ptag">${MATCHUP_DATA.left.tag}</div></div></div>
    <div class="cp">
      <div class="cp-head"><div style="font-size:14px;font-weight:700;letter-spacing:0.24em;color:#ffda80">360 SCRIM MATCHES · HEAD-TO-HEAD</div><div style="margin-top:6px;font-size:32px;font-weight:800">野区七维核心数据对比</div></div>
      <div class="cp-rows">${MATCHUP_DATA.rows.map(r => `<div><div class="mrow-top"><div class="mval ${r.win === 'cnl' ? 'win-cnl' : ''}"><span class="num">${r.l}</span>${r.lSub ? `<span class="badge">${r.lSub}</span>` : ''}</div><div class="mlab">${r.label}</div><div class="mval right ${r.win === 'aml' ? 'win-aml' : ''}">${r.rSub ? `<span class="badge">${r.rSub}</span>` : ''}<span class="num">${r.r}</span></div></div><div class="mbars"><div class="mtrack left"><div class="fl ${r.win === 'cnl' ? '' : 'dim'}" style="width:${r.lw}%"></div></div><div class="mtrack"><div class="fr ${r.win === 'aml' ? '' : 'dim'}" style="width:${r.rw}%"></div></div></div></div>`).join('')}</div>
      <div class="cp-foot">${MATCHUP_DATA.footer}</div>
    </div>
    <div class="card red"><div class="pbox"><div class="role">${MATCHUP_DATA.roleLabel}</div><img class="crest" src="${emblemUs}"/><img class="art" src="${rightArt}"/></div><div class="ped"><div><span class="pteam">${MATCHUP_DATA.right.team}</span><span class="pname">${MATCHUP_DATA.right.name}</span></div><div>${MATCHUP_DATA.right.hero}</div><div class="ptag">${MATCHUP_DATA.right.tag}</div></div></div>
  </div>
</body></html>`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 's16-proto-'));
try {
  for (const [name, html] of [
    ['proto_scrim_team_stats_1080p.png', htmlTeam],
    ['proto_key_matchup_1080p.png', htmlMatchup],
  ]) {
    const hp = path.join(tmpDir, `${name}.html`);
    const op = path.join(OUT_DIR, name);
    fs.writeFileSync(hp, html, 'utf8');
    await new Promise((resolve, reject) => {
      const proc = spawn(CHROME, [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
        '--force-device-scale-factor=1', '--window-size=1920,1080',
        `--user-data-dir=${path.join(tmpDir, 'p-' + name)}`,
        `--screenshot=${op}`, `file://${hp}`,
      ]);
      proc.on('exit', c => (c === 0 ? resolve() : reject(new Error(`Exit ${c}`))));
    });
    console.log('Rendered', op);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
