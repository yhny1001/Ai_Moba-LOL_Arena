import {
  ROLES,
  ROLE_META,
  SVG_ICONS,
  MJ_PLATES,
  CHAMPION_CATALOG,
  TOURNAMENT,
  SERIES_GAMES,
  SCRIM_GAMES,
  TEAMS,
  RADAR_AXES,
  PLAYERS,
  RIVALRIES,
  DRAFT_SEQUENCE,
  GOLD_TIMELINE,
  POST_INTERVIEWS,
} from './data.js';

const PANELS = [
  { id: 'series', act: 'pre', skin: 'light', plate: 'light', duration: 8.5, code: 'PANEL 01 // SERIES 2-2 OVERVIEW', title: '01 系列赛导视板' },
  { id: 'spotlight', act: 'pre', skin: 'light', plate: 'light', duration: 8.5, code: 'PANEL 02 // Z-SANDWICH PLAYER DATA', title: '02 选手立体面板' },
  { id: 'top5', act: 'pre', skin: 'light', plate: 'light', duration: 8.5, code: 'PANEL 03 // SERIES TOP 5 LEADERS', title: '03 系列赛TOP5板' },
  { id: 'rivalry', act: 'pre', skin: 'abyss', plate: 'abyss', duration: 9.5, code: 'PANEL 04 // RIVALRY & TRASH TALK', title: '04 对位狠话板' },
  { id: 'bp', act: 'bp', skin: 'stage', plate: 'stage', duration: 13.0, code: 'PANEL 05 // S16 DOCKED BP OVERLAY', title: '05 挂底实况BP板' },
  { id: 'lineup', act: 'bp', skin: 'abyss', plate: 'abyss', duration: 8.0, code: 'PANEL 06 // 5V5 LINEUP & COMP RADAR', title: '06 五路阵容雷达' },
  { id: 'postgame', act: 'post', skin: 'abyss', plate: 'abyss', duration: 9.0, code: 'PANEL 07 // S16 POST-GAME TELEMETRY', title: '07 S16赛后总览' },
  { id: 'fmvp', act: 'post', skin: 'gold', plate: 'gold', duration: 8.5, code: 'PANEL 08 // FINALS MVP SHOWCASE', title: '08 总决赛FMVP板' },
  { id: 'interviews', act: 'post', skin: 'abyss', plate: 'abyss', duration: 9.5, code: 'PANEL 09 // POST-MATCH INTERVIEWS', title: '09 赛后微访谈板' },
];

let acc = 0;
for (const p of PANELS) {
  p.start = acc;
  acc += p.duration;
  p.end = acc;
}
const TOTAL_DURATION = acc;

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const stage = $('stage');
const bgPlate = $('bg-plate');
const fxCanvas = $('fx-canvas');
const fxCtx = fxCanvas.getContext('2d');
const scene = $('scene');
const wipe = $('wipe');
const scrubber = $('scrubber');
const timeNow = $('time-now');
const timeTotal = $('time-total');
const btnPlay = $('btn-play');
const bgmPlayer = $('bgm-player');
const slotFileInput = $('slot-file-input');
const btnResetSlots = $('btn-reset-slots');

scrubber.max = String(TOTAL_DURATION);
timeTotal.textContent = formatClock(TOTAL_DURATION);

const playerBySeat = Object.fromEntries(PLAYERS.map((p) => [p.seat, p]));
const blueSeats = ['B1', 'B2', 'B3', 'B4', 'B5'];
const redSeats = ['R1', 'R2', 'R3', 'R4', 'R5'];

const state = {
  playing: false,
  time: 0,
  panelIndex: -1,
  viewMode: 'render', // 'render' | 'slots' | 'alpha'
  spotlightSeat: 'R3',
  top5Metric: 'dpm', // 'dpm' | 'kda' | 'gd15'
  top5Layout: 'full', // 'full' | 'dock'
  rivalryIdx: 0,
  manualRivalry: false,
  bpCamLayout: 'split', // '1up' | 'split' | '3up'
  manualDraftStep: null,
  manualHoverTease: null,
  interviewLayout: 'full', // 'full' | 'dock'
  interviewDockSide: 'winners',
  customSlots: {}, // { [slotId]: { url, isVideo, name } }
  pendingSlotId: null,
  renderedSig: '',
  sfxEnabled: true,
  bgmLoaded: false,
};

function fitStage() {
  const clean = document.body.classList.contains('clean-mode') || Boolean(document.fullscreenElement);
  const padX = clean ? 0 : 24;
  const padY = clean ? 0 : 18;
  const rect = viewport.getBoundingClientRect();
  const scale = Math.max(0.2, Math.min((rect.width - padX) / 1600, (rect.height - padY) / 900));
  stage.style.setProperty('--stage-scale', scale.toFixed(4));
}
new ResizeObserver(fitStage).observe(viewport);
window.addEventListener('resize', fitStage);

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// =========================================================
// MINIMAL BROADCAST SFX
// =========================================================
let audioCtx = null;
function playCue(kind = 'wipe') {
  if (!state.sfxEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (kind === 'wipe') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.2);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (kind === 'lock') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(580, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.16);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.19);
    }
  } catch {
    // Ignore prior to user gesture
  }
}

function triggerWipe() {
  wipe.classList.remove('active');
  void wipe.offsetWidth;
  wipe.classList.add('active');
  playCue('wipe');
}

// =========================================================
// SUBTLE AMBIENT DUST / GOLD FOIL PARTICLES
// =========================================================
const PARTICLES = Array.from({ length: 58 }, (_, i) => ({
  seed: i * 17.3,
  x: ((i * 97) % 1000) / 1000,
  y: ((i * 53) % 1000) / 1000,
  size: 3.5 + (i % 6) * 1.4,
  speed: 0.04 + (i % 5) * 0.015,
}));

function drawFxFrame(t, skin) {
  fxCtx.clearRect(0, 0, 1600, 900);
  if (state.viewMode === 'alpha' || skin === 'light') return;

  if (skin === 'gold') {
    for (let i = 0; i < PARTICLES.length; i++) {
      const p = PARTICLES[i];
      const py = ((p.y + t * p.speed * 1.6) % 1.1) * 900 - 30;
      const px = ((p.x + Math.sin(t * 1.4 + p.seed) * 0.03 + 1) % 1) * 1600;
      const w = p.size * 1.9;
      const h = Math.max(2, Math.abs(Math.cos(t * 3.8 + p.seed)) * p.size);
      fxCtx.save();
      fxCtx.translate(px, py);
      fxCtx.rotate(Math.sin(t * 1.2 + p.seed) * 0.8);
      fxCtx.fillStyle = 'rgba(255, 214, 108, 0.78)';
      fxCtx.fillRect(-w / 2, -h / 2, w, h);
      fxCtx.restore();
    }
    return;
  }

  for (let i = 0; i < 28; i++) {
    const p = PARTICLES[i];
    const py = (1.03 - ((p.y + t * p.speed * 0.5) % 1.06)) * 900;
    const px = ((p.x + Math.sin(t * 0.7 + p.seed) * 0.02 + 1) % 1) * 1600;
    fxCtx.beginPath();
    fxCtx.arc(px, py, p.size * 0.36, 0, Math.PI * 2);
    fxCtx.fillStyle = 'rgba(90, 225, 255, 0.22)';
    fxCtx.fill();
  }
}

// =========================================================
// MODULAR REPLACEABLE SLOT HELPERS ("点击任意槽位即可替换素材")
// =========================================================
function renderCutoutSlot(slotId, defaultSrc, altText, specLabel = 'RGBA 立绘槽', extraClass = '') {
  const custom = state.customSlots[slotId];
  const hasCustom = Boolean(custom);
  const mediaHtml = custom
    ? custom.isVideo
      ? `<video class="slot-custom-media" src="${custom.url}" autoplay loop muted playsinline></video>`
      : `<img class="slot-custom-media" src="${custom.url}" alt="${altText}">`
    : `<img class="slot-default-media" src="${defaultSrc}" alt="${altText}">`;

  return `
    <div class="media-slot cutout-slot ${extraClass} ${hasCustom ? 'has-custom' : ''}" data-slot-id="${slotId}" title="点击替换此槽位素材 (${slotId})">
      ${mediaHtml}
      <div class="slot-wire-badge">
        <b>SLOT · ${slotId}</b>
        <small>${specLabel} · 点击上传替换</small>
      </div>
    </div>
  `;
}

function renderCameraSlot(slotId, titleCode, specHint = '1920×1080 MP4 / 实拍镜头槽 · 点击载入本地视频或图片') {
  const custom = state.customSlots[slotId];
  const hasCustom = Boolean(custom);
  const customMedia = custom
    ? custom.isVideo
      ? `<video class="slot-custom-media" src="${custom.url}" autoplay loop muted playsinline></video>`
      : `<img class="slot-custom-media" src="${custom.url}" alt="${titleCode}">`
    : '';

  return `
    <div class="media-slot cam-slot-frame ${hasCustom ? 'has-custom' : ''}" data-slot-id="${slotId}" title="点击载入本地 MP4 视频或镜头图替换此机位 (${slotId})">
      ${customMedia}
      <div class="cam-slot-hud">
        <div class="csh-top">
          <span class="csh-pill">${SVG_ICONS.video}${titleCode}</span>
          <span>16:9 FEED // SAFE FRAME</span>
        </div>
        <div class="csh-center-hint">
          <strong>REPLACEABLE VIDEO SLOT · ${slotId.toUpperCase()}</strong>
          <span>${specHint}</span>
        </div>
        <div class="csh-bot">
          <span>TC 00:36:42:18</span>
          <span>${hasCustom ? `LOADED: ${custom.name}` : 'CLICK TO MOUNT LOCAL MP4 / PNG'}</span>
        </div>
      </div>
    </div>
  `;
}

// Click delegation for replacing any `.media-slot` on the fly
scene.addEventListener('click', (e) => {
  const slotEl = e.target.closest('.media-slot[data-slot-id]');
  if (!slotEl) return;
  state.pendingSlotId = slotEl.dataset.slotId;
  slotFileInput.value = '';
  slotFileInput.click();
});

slotFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.pendingSlotId) return;
  const url = URL.createObjectURL(file);
  state.customSlots[state.pendingSlotId] = {
    url,
    isVideo: file.type.startsWith('video/'),
    name: file.name.slice(0, 18),
  };
  btnResetSlots.hidden = false;
  renderCurrent(true);
});

btnResetSlots.addEventListener('click', () => {
  state.customSlots = {};
  btnResetSlots.hidden = true;
  renderCurrent(true);
});

// =========================================================
// 9 MASTER UI PANEL TEMPLATES
// =========================================================

// PANEL 01: Bo5 Series 2:2 & H2H Multi-Plane Overview Panel
function renderSeriesPanel() {
  const bAce = playerBySeat.B3;
  const rAce = playerBySeat.R3;

  return `
    <div class="p1-watermark">GAME 5 // 2 : 2</div>
    <div class="panel-shell">
      <div class="s15-head anim-rise">
        <div class="s15-cube">BO5</div>
        <h1>决胜局系列赛全局导视</h1>
        <div class="s15-head-right">
          <strong>${TOURNAMENT.code}</strong>
          <span>${TOURNAMENT.stage} · ${TOURNAMENT.patch}</span>
        </div>
      </div>

      <div class="p1-versus-row">
        <article class="p1-team-wing slab-light blue anim-left">
          <div class="p1-wing-head">
            <img class="p1-emblem" src="${TEAMS.blue.emblemImg}" alt="AML">
            <div>
              <span class="p1-seed">${TEAMS.blue.region}</span>
              <div class="p1-fullname">${TEAMS.blue.fullName}</div>
            </div>
          </div>
          <div class="p1-wing-foot">
            <div class="p1-code-giant">${TEAMS.blue.name}</div>
            <span class="p1-style-pill">${TEAMS.blue.styleTag}</span>
          </div>
          ${renderCutoutSlot('series_aml_ace', bAce.portrait, bAce.name, '蓝方王牌立绘', 'p1-ace-slot')}
        </article>

        <div class="p1-series-prism anim-rise">
          <span class="p1-prism-kicker">SERIES TIED</span>
          <div class="p1-prism-score">
            <span>2</span><em>:</em><span>2</span>
          </div>
          <span class="p1-prism-sub">战歌决胜局</span>
        </div>

        <article class="p1-team-wing slab-light red anim-right">
          <div class="p1-wing-head">
            <img class="p1-emblem" src="${TEAMS.red.emblemImg}" alt="CNL">
            <div>
              <span class="p1-seed">${TEAMS.red.region}</span>
              <div class="p1-fullname">${TEAMS.red.fullName}</div>
            </div>
          </div>
          <div class="p1-wing-foot">
            <div class="p1-code-giant">${TEAMS.red.name}</div>
            <span class="p1-style-pill">${TEAMS.red.styleTag}</span>
          </div>
          ${renderCutoutSlot('series_cnl_ace', rAce.portrait, rAce.name, '红方王牌立绘', 'p1-ace-slot')}
        </article>
      </div>

      <div class="p1-bo5-deck anim-rise" style="animation-delay:0.06s">
        ${SERIES_GAMES.map((g) => `
          <article class="p1-gcard ${g.winner === 'live' ? 'live' : `slab-light ${g.winner}`}">
            <div class="p1-gc-top">
              <span>${g.game}</span>
              <b class="p1-gc-win">${g.tag}</b>
            </div>
            <div class="p1-gc-score">
              <strong>${g.score}</strong>
              <span>${g.clock}</span>
            </div>
            <div class="p1-gc-foot">${g.mvp} · ${g.note}</div>
          </article>
        `).join('')}
      </div>

      <div class="p1-telemetry-row anim-rise" style="animation-delay:0.12s">
        <section class="p1-tele-box slab-light">
          <div class="p1-tb-head">
            <b>本赛季正赛交锋</b>
            <span>SEASON H2H</span>
          </div>
          <div class="p1-h2h-big">
            <small>AML</small>
            <span class="blue-acc">2</span>
            <small>:</small>
            <span class="red-acc">4</span>
            <small>CNL</small>
          </div>
          <div class="p1-tb-head">
            <span>瑞士轮 &amp; MSI 常规交手 CNL 占优</span>
            <span>6 MAPS</span>
          </div>
        </section>

        <section class="p1-tele-box slab-light">
          <div class="p1-tb-head">
            <b>总决赛前四局核心胜率指标</b>
            <span>G1–G4 MACRO TELEMETRY</span>
          </div>
          <div class="p1-macro-bars">
            <div class="p1-mbar-row">
              <span>42%</span>
              <div class="p1-mbar-track left"><div class="p1-mbar-fill blue" style="width:42%"></div></div>
              <span class="p1-mbar-label">前15分钟一血塔率</span>
              <div class="p1-mbar-track"><div class="p1-mbar-fill red" style="width:75%"></div></div>
              <span>75%</span>
            </div>
            <div class="p1-mbar-row">
              <span>78%</span>
              <div class="p1-mbar-track left"><div class="p1-mbar-fill blue" style="width:78%"></div></div>
              <span class="p1-mbar-label">30分钟后团战率</span>
              <div class="p1-mbar-track"><div class="p1-mbar-fill red" style="width:46%"></div></div>
              <span>46%</span>
            </div>
            <div class="p1-mbar-row">
              <span>67%</span>
              <div class="p1-mbar-track left"><div class="p1-mbar-fill blue" style="width:67%"></div></div>
              <span class="p1-mbar-label">纳什男爵控制率</span>
              <div class="p1-mbar-track"><div class="p1-mbar-fill red" style="width:33%"></div></div>
              <span>33%</span>
            </div>
          </div>
        </section>

        <section class="p1-tele-box slab-light">
          <div class="p1-tb-head">
            <b>赛前封闭训练赛 (8 : 4)</b>
            <span>12 SCRIMS · AML 67%</span>
          </div>
          <div class="p1-scrim-pills">
            ${SCRIM_GAMES.map((s) => `<div class="p1-sp ${s.win}">${s.g}</div>`).join('')}
          </div>
          <div class="p1-tb-head">
            <span>AML 双大核拖后期体系训练赛胜率极高</span>
            <span>LEAKED</span>
          </div>
        </section>
      </div>
    </div>
  `;
}

// PANEL 02: 5-Layer Z-Sandwich Player Spotlight Panel
function renderSpotlightPanel() {
  const p = playerBySeat[state.spotlightSeat] || playerBySeat.R3;
  const team = TEAMS[p.side];
  const role = ROLE_META[p.role];
  const champ = CHAMPION_CATALOG[p.pick];
  const sideCls = p.side === 'red' ? 'red-side' : 'blue-side';

  return `
    <div class="zposter">
      <div class="zp-z2-bleed">
        <div class="zp-bleed-top">${team.name} // ${role.code}</div>
        <div class="zp-bleed-num">${p.pre.dpm}</div>
      </div>

      <div class="zp-top-header anim-right">
        <div class="zp-kicker-row">
          <span>WORLDS FINALS · G1–G4 SPOTLIGHT</span>
          <span>//</span>
          <span>DMG SHARE ${p.pre.dmgShare}</span>
        </div>
        <h2 class="zp-title-cn">决胜局核心选手档案</h2>
      </div>

      <div class="zp-z3-monolith ${sideCls} anim-rise">
        <div class="zp-mono-metric">
          <div class="zp-mono-label">
            <small>DAMAGE PER MINUTE</small>
            <b>前四局分均伤害</b>
          </div>
          <div class="zp-mono-giant" data-count="${p.pre.dpm}">${p.pre.dpm}</div>
          <div class="zp-mono-rank">#${p.pre.dpmRank}</div>
        </div>
      </div>

      ${renderCutoutSlot(`spotlight_${p.seat}`, p.portrait, p.name, '960×1440 RGBA 半身槽', `zp-z4-figure ${sideCls}`)}

      <div class="zp-z5-nameplate ${sideCls} anim-left">
        <div class="zpn-left">
          <strong>${p.id}</strong>
          <span>${team.name} · ${role.cn}首发 · ${p.archetype}</span>
        </div>
        <div class="zpn-champ">
          <div class="zpn-crest">${champ.svg}</div>
          <div>
            <small>SIGNATURE HERO</small>
            <b>${champ.short}</b>
          </div>
        </div>
      </div>

      <div class="zp-z5-cards anim-rise" style="animation-delay:0.08s">
        <div class="zp-glass-card ${sideCls}">
          <div class="zp-gc-top">
            <span>15分钟经济差</span>
            <b class="zp-gc-rank">#${p.pre.gdRank}</b>
          </div>
          <div class="zp-gc-val">${p.pre.gdText}</div>
        </div>
        <div class="zp-glass-card ${sideCls}">
          <div class="zp-gc-top">
            <span>系列赛单杀</span>
            <b class="zp-gc-rank">#${p.pre.soloRank}</b>
          </div>
          <div class="zp-gc-val">${p.pre.soloKills}</div>
        </div>
        <div class="zp-glass-card ${sideCls}">
          <div class="zp-gc-top">
            <span>前四局 KDA</span>
            <b class="zp-gc-rank">#${p.pre.kdaRank}</b>
          </div>
          <div class="zp-gc-val">${p.pre.kda}</div>
        </div>
        <div class="zp-glass-card ${sideCls}">
          <div class="zp-gc-top">
            <span>场均参团率</span>
            <b class="zp-gc-rank">KP%</b>
          </div>
          <div class="zp-gc-val">${p.pre.kp}</div>
        </div>
      </div>
    </div>
  `;
}

// PANEL 03: Series TOP 5 Leaders Panel (Full Layered Board OR 24% Docked Overlay)
function renderTop5Panel() {
  const metricMeta = {
    dpm: { cn: '前四局分均伤害', en: 'DAMAGE PER MINUTE', unit: 'DPM', get: (p) => p.pre.dpm, fmt: (p) => String(p.pre.dpm) },
    kda: { cn: '前四局场均 KDA', en: 'KILL / DEATH / ASSIST RATIO', unit: 'KDA', get: (p) => p.pre.kda, fmt: (p) => p.pre.kda.toFixed(1) },
    gd15: { cn: '15分钟对位经济差', en: 'GOLD DIFF @ 15 MIN', unit: 'GD15', get: (p) => p.pre.gd15, fmt: (p) => p.pre.gdText },
  }[state.top5Metric];

  const sorted = [...PLAYERS].sort((a, b) => metricMeta.get(b) - metricMeta.get(a)).slice(0, 5);
  const maxVal = Math.max(1, metricMeta.get(sorted[0]));

  if (state.top5Layout === 'dock') {
    return `
      ${renderCameraSlot('cam_caster_desk', 'CAM SLOT // ANALYST DESK 16:9', '解说席/演播室实拍视频槽 · 底部 24% 挂接雀巢 05:47 同款破框 TOP5 横幅')}
      <style>.cam-slot-frame[data-slot-id="cam_caster_desk"]{position:absolute;inset:64px 36px 222px 36px;}</style>
      <div class="caster-top5-dock anim-rise">
        <div class="ct5-title-zone">
          <div class="ct5-shield">${SVG_ICONS.crown}<b>G5</b></div>
          <div class="ct5-headings">
            <small>FINALS G1–G4 LEADERS</small>
            <h2>${metricMeta.cn}</h2>
            <span class="ct5-top5-pill">TOP 5</span>
          </div>
        </div>
        <div class="ct5-lineup">
          ${sorted.map((p, i) => `
            <div class="ct5-slot">
              <span class="ct5-vert-id">${p.id}</span>
              ${renderCutoutSlot(`top5_dock_${p.seat}`, p.portrait, p.name, 'RGBA立绘', 'ct5-art-clip')}
              <div class="ct5-stat-pill">
                <span class="ct5-rank">${i + 1}</span>
                <span class="ct5-val">${metricMeta.fmt(p)}<small>${metricMeta.unit}</small></span>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  const first = sorted[0];
  const rest = sorted.slice(1);

  return `
    <div class="panel-shell">
      <div class="s15-head anim-rise">
        <div class="s15-cube">TOP5</div>
        <h1>${metricMeta.cn}领跑榜</h1>
        <div class="s15-head-right">
          <strong>${metricMeta.en}</strong>
          <span>GAMES 1–4 CUMULATIVE TELEMETRY · 可切换全屏板 / 挂底条</span>
        </div>
      </div>

      <div class="p3-full-grid">
        <article class="p3-hero-card ${first.side} anim-left">
          <div class="p3-hc-top">
            <span class="p3-rank1-stamp">#1 LEADER</span>
            <span class="p3-hc-team">${TEAMS[first.side].name} · ${ROLE_META[first.role].code}</span>
          </div>
          ${renderCutoutSlot(`top5_hero_${first.seat}`, first.portrait, first.name, '榜首立绘槽', 'p3-hc-art')}
          <div class="p3-hc-foot">
            <small>${CHAMPION_CATALOG[first.pick].short} · 参团率 ${first.pre.kp}</small>
            <div class="p3-hc-row">
              <strong>${first.id}</strong>
              <b>${metricMeta.fmt(first)}</b>
            </div>
          </div>
        </article>

        <div class="p3-rest-cols">
          ${rest.map((p, idx) => {
            const pct = Math.max(25, Math.round((metricMeta.get(p) / maxVal) * 100));
            return `
              <article class="p3-col-card slab-light ${p.side} anim-rise" style="margin-top:${idx * 14}px;animation-delay:${(idx * 0.06).toFixed(2)}s">
                <div class="p3-cc-head">
                  <span class="p3-cc-rank">#${idx + 2}</span>
                  <span class="p3-cc-role">${TEAMS[p.side].name} · ${ROLE_META[p.role].code}</span>
                </div>
                <span class="p3-cc-vert">${p.id}</span>
                ${renderCutoutSlot(`top5_col_${p.seat}`, p.portrait, p.name, 'RGBA半身槽', 'p3-cc-art')}
                <div class="p3-cc-foot">
                  <div class="p3-cc-foot-top">
                    <strong>${p.id}</strong>
                    <b>${metricMeta.fmt(p)}</b>
                  </div>
                  <div class="p3-cc-bar"><i style="width:${pct}%"></i></div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

// PANEL 04: Key Rivalry & Trash Talk Prism Panel
function renderRivalryPanel(rIdx) {
  const riv = RIVALRIES[rIdx] || RIVALRIES[0];
  const lp = playerBySeat[riv.leftSeat];
  const rp = playerBySeat[riv.rightSeat];
  const lChamp = CHAMPION_CATALOG[lp.pick];
  const rChamp = CHAMPION_CATALOG[rp.pick];

  return `
    <div class="panel-shell">
      <div class="p4-stage">
        <div class="p4-upper">
          <article class="p4-player-wing bevel-glass blue anim-left">
            <div class="p4-pw-head">
              <small>AML · ${ROLE_META[lp.role].cn} · ${lp.archetype}</small>
              <strong>${lp.id}</strong>
            </div>
            <div class="p4-champ-chip">
              <div class="c-svg">${lChamp.svg}</div>
              <div>
                <b>${lChamp.short}</b>
                <span>招牌英雄 · ${lChamp.title}</span>
              </div>
            </div>
            ${renderCutoutSlot(`riv_${lp.seat}`, lp.portrait, lp.name, '左侧选手槽', 'p4-wing-cutout')}
          </article>

          <section class="p4-spine bevel-glass anim-rise">
            <div class="p4-spine-head">
              <small>${riv.sub}</small>
              <h2>${riv.title}</h2>
            </div>

            <div class="p4-metric-rows">
              ${riv.metrics.map((m) => `
                <div class="p4-mrow">
                  <div class="p4-mrow-top">
                    <span class="p4-mval blue">${m.lVal} <em>${m.lRank}</em></span>
                    <span class="p4-mlabel">${m.label}</span>
                    <span class="p4-mval red"><em>${m.rRank}</em> ${m.rVal}</span>
                  </div>
                  <div class="p4-mtrack-dual">
                    <div class="p4-mhalf left"><i style="width:${m.lPct}%"></i></div>
                    <div class="p4-mhalf right"><i style="width:${m.rPct}%"></i></div>
                  </div>
                </div>
              `).join('')}
            </div>
          </section>

          <article class="p4-player-wing bevel-glass red anim-right">
            <div class="p4-pw-head">
              <small>CNL · ${ROLE_META[rp.role].cn} · ${rp.archetype}</small>
              <strong>${rp.id}</strong>
            </div>
            <div class="p4-champ-chip">
              <div class="c-svg">${rChamp.svg}</div>
              <div>
                <b>${rChamp.short}</b>
                <span>招牌英雄 · ${rChamp.title}</span>
              </div>
            </div>
            ${renderCutoutSlot(`riv_${rp.seat}`, rp.portrait, rp.name, '右侧选手槽', 'p4-wing-cutout')}
          </article>
        </div>

        <div class="p4-quotes-row anim-rise" style="animation-delay:0.1s">
          <article class="p4-quote-plate bevel-glass blue">
            <span class="p4-qmark">“</span>
            <div class="p4-qhead">PRE-GAME TRASH TALK // AML · ${lp.id}</div>
            <p class="p4-qtext">“${riv.leftQuote}”</p>
          </article>

          <article class="p4-quote-plate bevel-glass red">
            <span class="p4-qmark">”</span>
            <div class="p4-qhead">PRE-GAME TRASH TALK // CNL · ${rp.id}</div>
            <p class="p4-qtext">“${riv.rightQuote}”</p>
          </article>
        </div>
      </div>
    </div>
  `;
}

// PANEL 05: Bottom-Docked S16 BP Panel + Modular Replaceable Video Viewport
function renderBpPanel(stepCount, hoverTease = false) {
  const activeSlice = DRAFT_SEQUENCE.slice(0, stepCount);
  const currentAction = activeSlice[activeSlice.length - 1] || DRAFT_SEQUENCE[0];
  const nextAction = hoverTease ? DRAFT_SEQUENCE[14] : DRAFT_SEQUENCE[stepCount];
  const blueBans = activeSlice.filter((d) => d.side === 'blue' && d.action === 'ban');
  const redBans = activeSlice.filter((d) => d.side === 'red' && d.action === 'ban');

  const pickedBySeat = {};
  for (const d of activeSlice) {
    if (d.action === 'pick') pickedBySeat[d.seat] = d;
  }

  let camGridHtml = '';
  if (state.bpCamLayout === '1up') {
    camGridHtml = renderCameraSlot('cam_bp_main', 'CAM A // STAGE BOOTH MAIN 16:9', '主舞台/选手席视频模型镜头槽 · 点击可直接载入 MP4 预览挂底 BP 效果');
  } else if (state.bpCamLayout === '3up') {
    camGridHtml = `
      ${renderCameraSlot('cam_bp_aml', 'ISO 1 // AML BOOTH', '蓝方选手席视频槽')}
      ${renderCameraSlot('cam_bp_coach', 'CAM 2 // COACH & STAGE', '主舞台/教练督战槽')}
      ${renderCameraSlot('cam_bp_cnl', 'ISO 3 // CNL BOOTH', '红方选手席视频槽')}
    `;
  } else {
    camGridHtml = `
      ${renderCameraSlot('cam_bp_left', 'ISO CAM A // AML PLAYER & COACH', '蓝方模型娘选手反应视频槽 · 点击载入本地 MP4/图片')}
      ${renderCameraSlot('cam_bp_right', 'ISO CAM B // CNL PLAYER & COACH', '红方模型娘选手反应视频槽 · 点击载入本地 MP4/图片')}
    `;
  }

  const renderSlot = (seat) => {
    const p = playerBySeat[seat];
    const role = ROLE_META[p.role];
    const lockedEntry = pickedBySeat[seat];
    const isTeasingThis = hoverTease && seat === 'B3' && !lockedEntry;
    const isJustLocked = Boolean(lockedEntry && lockedEntry.step === stepCount && !hoverTease);

    let cls = `bp-slot ${p.side}`;
    if (lockedEntry) cls += ' locked';
    if (isTeasingThis) cls += ' hover-tease';
    if (isJustLocked) cls += ' just-locked';

    let coreHtml = `<div class="bps-empty-wait">STANDBY</div>`;
    let stateLabel = '';

    if (isTeasingThis) {
      const hoverChamp = CHAMPION_CATALOG[p.hoverPick];
      stateLabel = 'HOVER ?';
      coreHtml = `
        <div class="bps-crest">${hoverChamp.svg}</div>
        <div class="bps-model-name">${hoverChamp.short}</div>
        <div class="bps-model-cls">${hoverChamp.cls}</div>
      `;
    } else if (lockedEntry) {
      const champ = CHAMPION_CATALOG[lockedEntry.model];
      stateLabel = isJustLocked ? 'LOCKED!' : 'READY';
      coreHtml = `
        <div class="bps-crest">${champ.svg}</div>
        <div class="bps-model-name">${champ.short}</div>
        <div class="bps-model-cls">${champ.cls}</div>
      `;
    }

    return `
      <div class="${cls}">
        ${isJustLocked ? '<div class="bp-lock-pillar"></div>' : ''}
        <div class="bps-top">
          <span class="bps-role">${SVG_ICONS[p.role]}${role.code}</span>
          <span class="bps-state">${stateLabel}</span>
        </div>
        <div class="bps-champ-core">${coreHtml}</div>
        <div class="bps-player-foot">
          <div class="bps-avatar-dot"><img src="${p.portrait}" alt="${p.name}"></div>
          <span class="bps-player-id">${p.id}</span>
        </div>
      </div>
    `;
  };

  const renderBanCells = (bans) =>
    Array.from({ length: 3 }, (_, idx) => {
      const b = bans[idx];
      if (!b) return `<div class="bp-ban-cell"><span>BAN 0${idx + 1}</span></div>`;
      return `<div class="bp-ban-cell banned"><span>${b.model}</span><i>✕</i></div>`;
    }).join('');

  const isUrgent = hoverTease || stepCount >= 14;
  const turnSide = nextAction ? nextAction.side : currentAction.side;
  const timerText =
    stepCount >= 16 && !hoverTease
      ? 'LOCK'
      : hoverTease
        ? ':05'
        : `:${String(Math.max(8, 27 - (stepCount % 5) * 4)).padStart(2, '0')}`;

  const cueText = hoverTease
    ? '⚡ HOVER TEASE // CLAUDE 预选虚晃 HAIKU 4.5 端侧小号！'
    : currentAction.cue;

  return `
    <div class="bp-cam-viewport layout-${state.bpCamLayout}">
      ${camGridHtml}
    </div>

    <div class="s16-bp-dock">
      <div class="bp-top-lip">
        <div class="bp-ban-group blue">
          <span class="bp-ban-label">AML BANS</span>
          ${renderBanCells(blueBans)}
        </div>

        <div class="bp-cue-pill ${hoverTease ? 'tease' : ''}">${cueText}</div>

        <div class="bp-ban-group red">
          ${renderBanCells(redBans)}
          <span class="bp-ban-label">CNL BANS</span>
        </div>
      </div>

      <div class="bp-main-bar">
        <div class="bp-team-end blue">
          <img src="${TEAMS.blue.emblemImg}" alt="AML">
          <strong>AML</strong>
          <div class="bp-series-dots"><i class="on"></i><i class="on"></i><i></i></div>
        </div>

        <div class="bp-five-slots">${blueSeats.map(renderSlot).join('')}</div>

        <div class="bp-center-core ${isUrgent ? 'urgent' : ''}">
          <span class="bpc-kicker">GAME 5 · ${hoverTease ? '15/16' : `${stepCount}/16`}</span>
          <div class="bpc-timer">${timerText}</div>
          <span class="bpc-turn ${turnSide}">${
            stepCount >= 16 && !hoverTease
              ? 'ALL LOCKED'
              : turnSide === 'blue'
                ? '◀ AML TURN'
                : 'CNL TURN ▶'
          }</span>
        </div>

        <div class="bp-five-slots">${redSeats.map(renderSlot).join('')}</div>

        <div class="bp-team-end red">
          <img src="${TEAMS.red.emblemImg}" alt="CNL">
          <strong>CNL</strong>
          <div class="bp-series-dots"><i class="on"></i><i class="on"></i><i></i></div>
        </div>
      </div>
    </div>
  `;
}

// Build 5-Axis Team Comp SVG Radar Chart
function buildCompRadarSvg() {
  const cx = 190;
  const cy = 148;
  const R = 98;
  const n = RADAR_AXES.length;
  const ptAt = (idx, pct) => {
    const ang = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
    const r = (pct / 100) * R;
    return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
  };

  const rings = [35, 68, 100].map((lvl) => {
    const poly = RADAR_AXES.map((_, i) => ptAt(i, lvl).map((v) => v.toFixed(1)).join(',')).join(' ');
    return `<polygon points="${poly}" fill="none" stroke="rgba(145,190,255,0.18)" stroke-width="1"/>`;
  });

  const spokes = RADAR_AXES.map((label, i) => {
    const [x, y] = ptAt(i, 100);
    const [lx, ly] = ptAt(i, 124);
    return `
      <line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(145,190,255,0.2)"/>
      <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="800">${label}</text>
    `;
  });

  const bluePoly = TEAMS.blue.radar.map((v, i) => ptAt(i, v).map((n0) => n0.toFixed(1)).join(',')).join(' ');
  const redPoly = TEAMS.red.radar.map((v, i) => ptAt(i, v).map((n0) => n0.toFixed(1)).join(',')).join(' ');

  return `
    <svg class="p6-radar-svg" viewBox="0 0 380 290">
      ${rings.join('')}
      ${spokes.join('')}
      <polygon points="${redPoly}" fill="rgba(230, 28, 68, 0.28)" stroke="#ff6b8b" stroke-width="2.4"/>
      <polygon points="${bluePoly}" fill="rgba(0, 240, 255, 0.26)" stroke="#00f0ff" stroke-width="2.6"/>
    </svg>
  `;
}

// PANEL 06: 5v5 Final Lineup & Tactical Comp Radar Panel
function renderLineupPanel() {
  return `
    <div class="panel-shell">
      <div class="p6-grid">
        <div class="p6-lanes">
          ${ROLES.map((roleKey, idx) => {
            const bp = PLAYERS.find((p) => p.side === 'blue' && p.role === roleKey);
            const rp = PLAYERS.find((p) => p.side === 'red' && p.role === roleKey);
            const bChamp = CHAMPION_CATALOG[bp.pick];
            const rChamp = CHAMPION_CATALOG[rp.pick];
            return `
              <div class="p6-lane-row bevel-glass anim-rise" style="animation-delay:${(idx * 0.05).toFixed(2)}s">
                <div class="p6-side blue">
                  ${renderCutoutSlot(`lineup_${bp.seat}`, bp.portrait, bp.name, '头像槽', 'p6-av-slot')}
                  <div class="p6-pmeta">
                    <strong>${bp.id}</strong>
                    <small>AML · ${ROLE_META[roleKey].cn}</small>
                  </div>
                  <div class="p6-champ-box">
                    <div class="c-svg">${bChamp.svg}</div>
                    <div>
                      <b>${bChamp.short}</b>
                      <span>${bChamp.title}</span>
                    </div>
                  </div>
                </div>

                <div class="p6-role-mid">
                  ${SVG_ICONS[roleKey]}
                  <b>${ROLE_META[roleKey].code}</b>
                </div>

                <div class="p6-side red">
                  ${renderCutoutSlot(`lineup_${rp.seat}`, rp.portrait, rp.name, '头像槽', 'p6-av-slot')}
                  <div class="p6-pmeta">
                    <strong>${rp.id}</strong>
                    <small>CNL · ${ROLE_META[roleKey].cn}</small>
                  </div>
                  <div class="p6-champ-box">
                    <div class="c-svg">${rChamp.svg}</div>
                    <div>
                      <b>${rChamp.short}</b>
                      <span>${rChamp.title}</span>
                    </div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <aside class="p6-radar-panel bevel-glass anim-right">
          <div class="pg-sec-title">
            <b>COMP RADAR · 阵容五维对比</b>
            <span>AML vs CNL</span>
          </div>
          ${buildCompRadarSvg()}
          <div class="p6-wincond-box">
            <div class="p6-wc blue">
              <b>AML 决胜致胜点 // LATE-GAME SCALING</b>
              ${TEAMS.blue.winCond}
            </div>
            <div class="p6-wc red">
              <b>CNL 决胜致胜点 // EARLY SNOWBALL</b>
              ${TEAMS.red.winCond}
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;
}

// Dual-Color Zero-Split Gold Reversal SVG Area Chart
function buildGoldChartSvg() {
  const W = 980;
  const H = 184;
  const padL = 52;
  const padR = 24;
  const padT = 22;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const zeroY = padT + plotH * 0.5;
  const maxAbs = 5000;
  const maxMin = GOLD_TIMELINE[GOLD_TIMELINE.length - 1].min;

  const pts = GOLD_TIMELINE.map((d) => ({
    ...d,
    x: padL + (d.min / maxMin) * plotW,
    y: zeroY - (d.diff / maxAbs) * (plotH * 0.46),
  }));

  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${zeroY} L${pts[0].x.toFixed(1)},${zeroY} Z`;

  const lowPt = pts.find((p) => p.min === 28);
  const turnPt = pts.find((p) => p.min === 35.3);
  const endPt = pts[pts.length - 1];

  return `
    <svg class="pg-gold-svg" viewBox="0 0 ${W} ${H}">
      <defs>
        <clipPath id="aboveZeroClip"><rect x="0" y="0" width="${W}" height="${zeroY}"/></clipPath>
        <clipPath id="belowZeroClip"><rect x="0" y="${zeroY}" width="${W}" height="${H - zeroY}"/></clipPath>
        <linearGradient id="amlCyanFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#00f0ff" stop-opacity="0.62"/>
          <stop offset="100%" stop-color="#00f0ff" stop-opacity="0.04"/>
        </linearGradient>
        <linearGradient id="cnlCrimsonFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ff6b88" stop-opacity="0.06"/>
          <stop offset="100%" stop-color="#ff6b88" stop-opacity="0.52"/>
        </linearGradient>
      </defs>

      <line x1="${padL}" y1="${padT + 8}" x2="${W - padR}" y2="${padT + 8}" stroke="rgba(145,190,255,0.12)" stroke-dasharray="4 4"/>
      <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="rgba(255,255,255,0.38)" stroke-width="1.4"/>
      <line x1="${padL}" y1="${H - padB - 8}" x2="${W - padR}" y2="${H - padB - 8}" stroke="rgba(145,190,255,0.12)" stroke-dasharray="4 4"/>

      <text x="6" y="${padT + 12}" fill="#00f0ff" font-family="Rajdhani" font-size="13" font-weight="700">+4K AML</text>
      <text x="18" y="${zeroY + 4}" fill="#97add6" font-family="Rajdhani" font-size="13" font-weight="700">EVEN</text>
      <text x="6" y="${H - padB - 4}" fill="#ff758f" font-family="Rajdhani" font-size="13" font-weight="700">+4K CNL</text>

      <path d="${areaD}" fill="url(#amlCyanFill)" clip-path="url(#aboveZeroClip)"/>
      <path d="${areaD}" fill="url(#cnlCrimsonFill)" clip-path="url(#belowZeroClip)"/>
      <path d="${lineD}" fill="none" stroke="#00f0ff" stroke-width="3.2" clip-path="url(#aboveZeroClip)"/>
      <path d="${lineD}" fill="none" stroke="#ff758f" stroke-width="3" clip-path="url(#belowZeroClip)"/>

      <circle cx="${lowPt.x}" cy="${lowPt.y}" r="5" fill="#ff4d6d" stroke="#fff" stroke-width="1.8"/>
      <text x="${lowPt.x - 130}" y="${lowPt.y + 18}" fill="#ffc2d1" font-size="12.5" font-weight="800">${lowPt.tag}</text>

      <circle cx="${turnPt.x}" cy="${turnPt.y}" r="5.5" fill="#ffd166" stroke="#fff" stroke-width="2"/>
      <text x="${turnPt.x - 196}" y="${turnPt.y + 18}" fill="#ffd166" font-size="12.5" font-weight="800">${turnPt.tag}</text>

      <circle cx="${endPt.x}" cy="${endPt.y}" r="6" fill="#00f0ff" stroke="#fff" stroke-width="2"/>
      <text x="${endPt.x - 140}" y="${endPt.y - 12}" fill="#ffffff" font-size="12.5" font-weight="900">+4.1K 捧杯终结</text>

      ${[0, 10, 20, 30, 36.7]
        .map((m) => {
          const x = padL + (m / maxMin) * plotW;
          const label = m === 36.7 ? '36:42' : `${m}:00`;
          return `<text x="${x}" y="${H - 5}" text-anchor="middle" fill="#97add6" font-family="Rajdhani" font-size="13" font-weight="700">${label}</text>`;
        })
        .join('')}
    </svg>
  `;
}

// PANEL 07: S16 Smoked-Glass Post-Game Breakdown Panel
function renderPostgamePanel() {
  const maxDmg = Math.max(...PLAYERS.map((p) => p.post.damage));

  return `
    <div class="pg-wrap">
      <header class="pg-scorebar bevel-glass anim-rise">
        <div class="pgs-side blue">
          <img class="pgs-emblem" src="${TEAMS.blue.emblemImg}" alt="AML">
          <span class="pgs-team-code">AML</span>
          <span class="pgs-badge win">WIN · SERIES 3 - 2</span>
          <b class="pgs-kills" data-count="${TEAMS.blue.kills}">${TEAMS.blue.kills}</b>
        </div>

        <div class="pgs-clock-box">
          <small>GAME 5 FINAL // DURATION</small>
          <strong>${TOURNAMENT.duration}</strong>
        </div>

        <div class="pgs-side red">
          <b class="pgs-kills" data-count="${TEAMS.red.kills}">${TEAMS.red.kills}</b>
          <span class="pgs-badge loss">LOSS · SERIES 2 - 3</span>
          <span class="pgs-team-code">CNL</span>
          <img class="pgs-emblem" src="${TEAMS.red.emblemImg}" alt="CNL">
        </div>
      </header>

      <div class="pg-body">
        <section class="pg-left-panel bevel-glass anim-left">
          <div class="pg-sec-title">
            <b>TEAM OBJECTIVES · 全局资源对比</b>
            <span>GAME 5</span>
          </div>

          <div class="pg-obj-rows">
            <div class="pg-obj-row">
              <b class="pg-obj-val lead">15 / 13 / 45</b>
              <span class="pg-obj-mid">K / D / A</span>
              <b class="pg-obj-val right">13 / 15 / 33</b>
            </div>
            <div class="pg-obj-row">
              <b class="pg-obj-val lead">${TEAMS.blue.gold}</b>
              <span class="pg-obj-mid">TOTAL GOLD</span>
              <b class="pg-obj-val right">${TEAMS.red.gold}</b>
            </div>
            <div class="pg-obj-row">
              <b class="pg-obj-val lead">${TEAMS.blue.towers}</b>
              <span class="pg-obj-mid">TOWERS 推塔</span>
              <b class="pg-obj-val right">${TEAMS.red.towers}</b>
            </div>
            <div class="pg-obj-row">
              <b class="pg-obj-val lead">${TEAMS.blue.drakes}</b>
              <span class="pg-obj-mid">DRAKES 小龙</span>
              <b class="pg-obj-val right">${TEAMS.red.drakes}</b>
            </div>
            <div class="pg-obj-row">
              <b class="pg-obj-val">1</b>
              <span class="pg-obj-mid">BARONS 男爵</span>
              <b class="pg-obj-val right">1</b>
            </div>
          </div>

          <div class="pg-turning-note">
            决胜转折：28:10 CNL 破掉下路高地领先 4.3K；35:20 远古巨龙河道团 Claude 闪现双杀，AML 一波反推捧杯！
          </div>
        </section>

        <div class="pg-right-col">
          <section class="pg-dmg-panel bevel-glass anim-right">
            <div class="pg-sec-title">
              <b>DAMAGE TO CHAMPIONS · 五路对位伤害与全局排名</b>
              <span>GLOBAL #1–#10</span>
            </div>

            <div class="pg-dmg-list">
              ${ROLES.map((roleKey) => {
                const bp = PLAYERS.find((p) => p.side === 'blue' && p.role === roleKey);
                const rp = PLAYERS.find((p) => p.side === 'red' && p.role === roleKey);
                const bPct = ((bp.post.damage / maxDmg) * 100).toFixed(1);
                const rPct = ((rp.post.damage / maxDmg) * 100).toFixed(1);
                const bChamp = CHAMPION_CATALOG[bp.pick];
                const rChamp = CHAMPION_CATALOG[rp.pick];

                return `
                  <div class="pg-dmg-lane">
                    <div class="pg-dmg-unit blue">
                      <div class="pg-mini-av"><img src="${bp.portrait}" alt="${bp.name}"></div>
                      <div class="pg-bar-col">
                        <div class="pg-bar-meta">
                          <span>${bp.id} <em>· ${bChamp.short}</em></span>
                          <span><i class="pg-rank-chip ${bp.post.dmgRank === 1 ? 'top1' : ''}">#${bp.post.dmgRank}</i> <b>${bp.post.dmgText}</b></span>
                        </div>
                        <div class="pg-bar-track"><div class="pg-bar-fill" style="width:${bPct}%"></div></div>
                      </div>
                    </div>

                    <div class="pg-lane-icon">${SVG_ICONS[roleKey]}</div>

                    <div class="pg-dmg-unit red">
                      <div class="pg-mini-av"><img src="${rp.portrait}" alt="${rp.name}"></div>
                      <div class="pg-bar-col">
                        <div class="pg-bar-meta">
                          <span><em>${rChamp.short} ·</em> ${rp.id}</span>
                          <span><b>${rp.post.dmgText}</b> <i class="pg-rank-chip ${rp.post.dmgRank === 1 ? 'top1' : ''}">#${rp.post.dmgRank}</i></span>
                        </div>
                        <div class="pg-bar-track"><div class="pg-bar-fill" style="width:${rPct}%"></div></div>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>

          <section class="pg-gold-panel bevel-glass anim-rise">
            <div class="pg-sec-title">
              <b>GOLD ADVANTAGE OVER TIME · 决胜局经济差反转曲线</b>
              <span>ZERO-SPLIT S16 TELEMETRY</span>
            </div>
            ${buildGoldChartSvg()}
          </section>
        </div>
      </div>
    </div>
  `;
}

// PANEL 08: Finals MVP Gold × Sapphire Showcase Panel
function renderFmvpPanel() {
  const mvp = playerBySeat.B3;
  const champ = CHAMPION_CATALOG[mvp.pick];

  return `
    <div class="p8-bleed">FINALS MVP</div>
    <div class="panel-shell">
      <div class="p8-grid">
        <div class="p8-visual-prism anim-left">
          <img class="p8-medal-float" src="../assets/ui/broadcast/mvp-medal.png" alt="FMVP Medal">
          ${renderCutoutSlot('fmvp_claude', mvp.portrait, mvp.name, 'FMVP 选手主立绘/视频槽')}
          <div class="p8-nameplate">
            <strong>${mvp.id}</strong>
            <span>AML · MID · WORLD CHAMPION</span>
          </div>
        </div>

        <div class="p8-right anim-right">
          <div>
            <div class="p8-kicker">WORLDS 2026 GRAND FINALS // PLAYER OF THE SERIES</div>
            <div class="p8-giant-word">FINALS MVP</div>
          </div>

          <div class="p8-champ-strip bevel-glass">
            <div class="p8-cs-left">
              <div class="c-svg">${champ.svg}</div>
              <div>
                <b>${mvp.pick}</b>
                <span>决胜局选用基础模型英雄 · ${champ.title}</span>
              </div>
            </div>
            <div class="p8-items">
              ${mvp.post.items.map((it) => `<i>${it}</i>`).join('')}
            </div>
          </div>

          <div class="p8-stat-grid">
            <div class="p8-stat-box bevel-glass">
              <small>GAME 5 KDA</small>
              <b>6 / 1 / 7</b>
            </div>
            <div class="p8-stat-box bevel-glass">
              <small>决胜局伤害</small>
              <b>35.9K #2</b>
            </div>
            <div class="p8-stat-box bevel-glass">
              <small>参团率 KP%</small>
              <b>86.7%</b>
            </div>
            <div class="p8-stat-box bevel-glass">
              <small>FMVP 评分</small>
              <b>9.9</b>
            </div>
          </div>

          <div class="p8-bo5-traj bevel-glass">
            <div class="p8-bt-bars">
              ${mvp.post.bo5Ratings.map((r, i) => `
                <div class="p8-bt-col ${i === 4 ? 'last' : ''}">
                  <b>${r.toFixed(1)}</b>
                  <div class="p8-bt-bar" style="height:${Math.round((r - 7) * 26)}px"></div>
                  <small>G${i + 1}</small>
                </div>
              `).join('')}
            </div>
            <div class="p8-clutch-text">
              G4 绝境抢下大龙将比分扳回 2:2；G5 35:20 远古巨龙河道闪现大招瞬秒双人，一锤定音加冕总决赛 FMVP！
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// PANEL 09: Post-Match Winner Stage & Loser Press Interviews (Split Board OR 22% Docked Subtitle Bar)
function renderInterviewsPanel() {
  if (state.interviewLayout === 'dock') {
    const side = state.interviewDockSide;
    const list = POST_INTERVIEWS[side];
    const headline = side === 'winners' ? 'AML 3 : 2 CNL · 胜方舞台夺冠采访' : 'CNL 2 : 3 AML · 败方媒体赛后群访';
    return `
      ${renderCameraSlot(`cam_press_${side}`, `CAM SLOT // ${side === 'winners' ? 'WINNER STAGE' : 'PRESS ROOM'} 16:9`, '赛后舞台/群访室视频模型镜头槽 · 底部 22% 挂接精炼采访字幕条')}
      <style>.cam-slot-frame[data-slot-id^="cam_press_"]{position:absolute;inset:64px 36px 220px 36px;}</style>
      <div class="press-dock bevel-glass ${side} anim-rise">
        <div class="press-head">
          <strong>${headline}</strong>
          <span>LOWER-THIRD SUBTITLE OVERLAY // 22% DOCK</span>
        </div>
        <div class="press-quotes-grid">
          ${list.map((q) => {
            const p = playerBySeat[q.seat];
            return `
              <article class="pq-card">
                <div class="pq-meta">
                  <strong>${p.id}</strong>
                  <span class="p9-qbadge">${q.badge}</span>
                </div>
                <p class="pq-text">“${q.quote}”</p>
              </article>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  const renderWing = (sideKey, titleCn, subEn) => {
    const quotes = POST_INTERVIEWS[sideKey];
    return `
      <section class="p9-wing bevel-glass ${sideKey} ${sideKey === 'winners' ? 'anim-left' : 'anim-right'}">
        <div class="p9-whead">
          <h2>${titleCn}</h2>
          <span>${subEn}</span>
        </div>
        <div class="p9-cards">
          ${quotes.map((q) => {
            const p = playerBySeat[q.seat];
            const champ = CHAMPION_CATALOG[p.pick];
            return `
              <article class="p9-qcard">
                ${renderCutoutSlot(`press_${p.seat}`, p.portrait, p.name, '采访半身/视频槽', 'p9-qslot')}
                <div class="p9-qmeta">
                  <strong>${p.id}</strong>
                  <span class="p9-qbadge">${q.badge}</span>
                  <span class="p9-qbadge">${champ.short}</span>
                </div>
                <div class="p9-qtopic">${q.topic}</div>
                <p class="p9-qquote">“${q.quote}”</p>
              </article>
            `;
          }).join('')}
        </div>
      </section>
    `;
  };

  return `
    <div class="panel-shell">
      <div class="p9-split-grid">
        ${renderWing('winners', '🎤 胜方舞台 · 冠军采访 (AML)', 'CHAMPIONSHIP STAGE')}
        ${renderWing('losers', '🎙️ 败方席位 · 赛后群访 (CNL)', 'POST-MATCH PRESS ROOM')}
      </div>
    </div>
  `;
}

// =========================================================
// SUB-CONTROLS & DIRECTOR TIMELINE ENGINE
// =========================================================
function updateSubControls(panel) {
  const box = $('sub-controls');
  if (panel.id === 'spotlight') {
    box.innerHTML = PLAYERS.map(
      (p) =>
        `<button type="button" class="chip-btn ${state.spotlightSeat === p.seat ? 'active' : ''}" data-seat="${p.seat}">${p.name}</button>`
    ).join('');
    box.querySelectorAll('[data-seat]').forEach((b) => {
      b.addEventListener('click', () => {
        state.spotlightSeat = b.dataset.seat;
        renderCurrent(true);
      });
    });
  } else if (panel.id === 'top5') {
    box.innerHTML = `
      <button type="button" class="chip-btn ${state.top5Metric === 'dpm' ? 'active' : ''}" data-m="dpm">分均伤害</button>
      <button type="button" class="chip-btn ${state.top5Metric === 'kda' ? 'active' : ''}" data-m="kda">场均KDA</button>
      <button type="button" class="chip-btn ${state.top5Metric === 'gd15' ? 'active' : ''}" data-m="gd15">15分钟经济差</button>
      <button type="button" class="chip-btn ${state.top5Layout === 'full' ? 'active' : ''}" data-lay="full">全屏面板</button>
      <button type="button" class="chip-btn ${state.top5Layout === 'dock' ? 'active' : ''}" data-lay="dock">24%挂底条</button>
    `;
    box.querySelectorAll('[data-m]').forEach((b) => {
      b.addEventListener('click', () => {
        state.top5Metric = b.dataset.m;
        renderCurrent(true);
      });
    });
    box.querySelectorAll('[data-lay]').forEach((b) => {
      b.addEventListener('click', () => {
        state.top5Layout = b.dataset.lay;
        renderCurrent(true);
      });
    });
  } else if (panel.id === 'rivalry') {
    box.innerHTML = RIVALRIES.map(
      (r, idx) =>
        `<button type="button" class="chip-btn ${state.rivalryIdx === idx ? 'active' : ''}" data-ridx="${idx}">${r.title.slice(0, 4)}</button>`
    ).join('');
    box.querySelectorAll('[data-ridx]').forEach((b) => {
      b.addEventListener('click', () => {
        pausePlayback();
        state.manualRivalry = true;
        state.rivalryIdx = Number(b.dataset.ridx);
        renderCurrent(true);
      });
    });
  } else if (panel.id === 'bp') {
    box.innerHTML = `
      <button type="button" class="chip-btn ${state.bpCamLayout === '1up' ? 'active' : ''}" data-cam="1up">单机位槽</button>
      <button type="button" class="chip-btn ${state.bpCamLayout === 'split' ? 'active' : ''}" data-cam="split">双分屏槽</button>
      <button type="button" class="chip-btn ${state.bpCamLayout === '3up' ? 'active' : ''}" data-cam="3up">三窗槽</button>
      <button type="button" class="chip-btn ${state.manualHoverTease ? 'active' : ''}" data-bp="tease">⚡ 尾楼亮标</button>
      <button type="button" class="chip-btn ${state.manualDraftStep === 15 && !state.manualHoverTease ? 'active' : ''}" data-bp="15">🔥 锁OPUS</button>
      <button type="button" class="chip-btn ${state.manualDraftStep === 16 ? 'active' : ''}" data-bp="16">🔒 全锁定</button>
    `;
    box.querySelectorAll('[data-cam]').forEach((b) => {
      b.addEventListener('click', () => {
        state.bpCamLayout = b.dataset.cam;
        renderCurrent(true);
      });
    });
    box.querySelectorAll('[data-bp]').forEach((b) => {
      b.addEventListener('click', () => {
        pausePlayback();
        const v = b.dataset.bp;
        state.manualHoverTease = v === 'tease';
        state.manualDraftStep = v === 'tease' ? 14 : Number(v);
        renderCurrent(true);
      });
    });
  } else if (panel.id === 'interviews') {
    box.innerHTML = `
      <button type="button" class="chip-btn ${state.interviewLayout === 'full' ? 'active' : ''}" data-ilay="full">双席对比大板</button>
      <button type="button" class="chip-btn ${state.interviewLayout === 'dock' && state.interviewDockSide === 'winners' ? 'active' : ''}" data-idock="winners">胜方22%挂底条</button>
      <button type="button" class="chip-btn ${state.interviewLayout === 'dock' && state.interviewDockSide === 'losers' ? 'active' : ''}" data-idock="losers">败方22%挂底条</button>
    `;
    box.querySelectorAll('[data-ilay]').forEach((b) => {
      b.addEventListener('click', () => {
        state.interviewLayout = 'full';
        renderCurrent(true);
      });
    });
    box.querySelectorAll('[data-idock]').forEach((b) => {
      b.addEventListener('click', () => {
        state.interviewLayout = 'dock';
        state.interviewDockSide = b.dataset.idock;
        renderCurrent(true);
      });
    });
  } else {
    box.innerHTML = '';
  }
}

function resolveBpProgress(localT, duration) {
  if (state.manualHoverTease !== null || state.manualDraftStep !== null) {
    return {
      stepCount: state.manualDraftStep ?? 14,
      hoverTease: Boolean(state.manualHoverTease),
    };
  }
  const p = Math.min(0.999, Math.max(0, localT / duration));
  if (p < 0.72) {
    return { stepCount: 1 + Math.floor((p / 0.72) * 14), hoverTease: false };
  }
  if (p < 0.82) {
    return { stepCount: 14, hoverTease: true };
  }
  if (p < 0.92) {
    return { stepCount: 15, hoverTease: false };
  }
  return { stepCount: 16, hoverTease: false };
}

function renderCurrent(force = false) {
  let idx = PANELS.findIndex((p) => state.time >= p.start && state.time < p.end);
  if (idx === -1) idx = PANELS.length - 1;
  const panel = PANELS[idx];
  const localT = Math.max(0, state.time - panel.start);
  const panelChanged = idx !== state.panelIndex;

  if (panelChanged) {
    const prev = state.panelIndex;
    state.panelIndex = idx;
    if (prev !== -1) triggerWipe();
    document.querySelectorAll('.board-tab').forEach((btn, i) => btn.classList.toggle('active', i === idx));
    document.querySelectorAll('.act-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.act === panel.act));
  }

  // Dynamic skin override for lower-third dock modes
  const effectiveSkin =
    panel.id === 'top5' && state.top5Layout === 'dock'
      ? 'stage'
      : panel.id === 'interviews' && state.interviewLayout === 'dock'
        ? 'stage'
        : panel.skin;

  const effectivePlate =
    effectiveSkin === 'light'
      ? MJ_PLATES.light
      : effectiveSkin === 'gold'
        ? MJ_PLATES.gold
        : effectiveSkin === 'stage'
          ? MJ_PLATES.stage
          : MJ_PLATES.abyss;

  stage.dataset.skin = effectiveSkin;
  stage.dataset.viewMode = state.viewMode;
  if (bgPlate.getAttribute('src') !== effectivePlate) {
    bgPlate.setAttribute('src', effectivePlate);
  }

  const isPost = panel.act === 'post';
  $('bug-panel-code').textContent = panel.code;
  $('bug-stage-tag').textContent = isPost ? 'FINAL · AML 3 - 2 CNL' : 'GAME 5 · SERIES TIED 2 - 2';
  $('bug-score-blue').textContent = isPost ? '3' : '2';
  $('bug-score-red').textContent = '2';
  stage.dataset.hideSeriesBug = String(panel.id === 'series' || panel.id === 'postgame');

  let subKey = '';
  let bpState = null;

  if (panel.id === 'spotlight') subKey = state.spotlightSeat;
  else if (panel.id === 'top5') subKey = `${state.top5Metric}:${state.top5Layout}`;
  else if (panel.id === 'rivalry') {
    if (!state.manualRivalry && state.playing) {
      state.rivalryIdx = Math.min(2, Math.floor((localT / panel.duration) * 3));
    }
    subKey = String(state.rivalryIdx);
  } else if (panel.id === 'bp') {
    bpState = resolveBpProgress(localT, panel.duration);
    subKey = `${state.bpCamLayout}:${bpState.stepCount}:${bpState.hoverTease ? 'H' : 'L'}`;
  } else if (panel.id === 'interviews') {
    subKey = `${state.interviewLayout}:${state.interviewDockSide}`;
  }

  const customCount = Object.keys(state.customSlots).length;
  const sig = `${panel.id}|${subKey}|${state.viewMode}|${customCount}`;

  if (force || sig !== state.renderedSig) {
    state.renderedSig = sig;

    if (panel.id === 'series') scene.innerHTML = renderSeriesPanel();
    else if (panel.id === 'spotlight') scene.innerHTML = renderSpotlightPanel();
    else if (panel.id === 'top5') scene.innerHTML = renderTop5Panel();
    else if (panel.id === 'rivalry') scene.innerHTML = renderRivalryPanel(state.rivalryIdx);
    else if (panel.id === 'bp') {
      scene.innerHTML = renderBpPanel(bpState.stepCount, bpState.hoverTease);
      if (state.playing && !bpState.hoverTease) playCue('lock');
    } else if (panel.id === 'lineup') scene.innerHTML = renderLineupPanel();
    else if (panel.id === 'postgame') scene.innerHTML = renderPostgamePanel();
    else if (panel.id === 'fmvp') scene.innerHTML = renderFmvpPanel();
    else if (panel.id === 'interviews') scene.innerHTML = renderInterviewsPanel();

    updateSubControls(panel);
  }

  drawFxFrame(state.time, effectiveSkin);
  scrubber.value = state.time.toFixed(2);
  timeNow.textContent = formatClock(state.time);
}

// =========================================================
// PLAYBACK & CONTROLS
// =========================================================
let rafId = 0;
let prevNow = null;

function tick(now) {
  if (!state.playing) return;
  if (prevNow !== null) {
    state.time = Math.min(TOTAL_DURATION, state.time + (now - prevNow) / 1000);
  }
  prevNow = now;
  renderCurrent(false);
  if (state.time >= TOTAL_DURATION) pausePlayback();
  else rafId = requestAnimationFrame(tick);
}

function startPlayback() {
  if (state.time >= TOTAL_DURATION - 0.1) state.time = 0;
  state.playing = true;
  state.manualRivalry = false;
  state.manualDraftStep = null;
  state.manualHoverTease = null;
  prevNow = null;
  btnPlay.textContent = '⏸ 暂停连播';
  if (state.bgmLoaded) {
    bgmPlayer.currentTime = state.time % (bgmPlayer.duration || 9999);
    bgmPlayer.play().catch(() => {});
  }
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

function pausePlayback() {
  state.playing = false;
  prevNow = null;
  cancelAnimationFrame(rafId);
  btnPlay.textContent = state.time >= TOTAL_DURATION - 0.1 ? '↻ 重新连播' : '▶ 连播面板';
  if (state.bgmLoaded) bgmPlayer.pause();
}

function jumpToPanel(index, autoPlay = false) {
  const clamped = Math.max(0, Math.min(PANELS.length - 1, index));
  state.manualDraftStep = null;
  state.manualHoverTease = null;
  state.time = PANELS[clamped].start + (autoPlay ? 0.02 : 0.4);
  if (autoPlay) startPlayback();
  else {
    pausePlayback();
    renderCurrent(true);
  }
}

// Mount Panel Tabs
const strip = $('board-strip');
PANELS.forEach((p, idx) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'board-tab';
  btn.textContent = p.title;
  btn.addEventListener('click', () => jumpToPanel(idx, state.playing));
  strip.appendChild(btn);
});

document.querySelectorAll('.act-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const idx = PANELS.findIndex((p) => p.act === btn.dataset.act);
    if (idx >= 0) jumpToPanel(idx, state.playing);
  });
});

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.viewMode = btn.dataset.vmode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderCurrent(true);
  });
});

btnPlay.addEventListener('click', () => {
  if (state.playing) pausePlayback();
  else startPlayback();
});

$('btn-replay').addEventListener('click', () => jumpToPanel(Math.max(0, state.panelIndex), true));

scrubber.addEventListener('input', () => {
  pausePlayback();
  state.manualDraftStep = null;
  state.manualHoverTease = null;
  state.time = Number(scrubber.value);
  renderCurrent(false);
});

$('bgm-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  bgmPlayer.src = URL.createObjectURL(file);
  state.bgmLoaded = true;
  $('bgm-label').textContent = `🎵 ${file.name.slice(0, 12)}`;
});

$('btn-sfx').addEventListener('click', (e) => {
  state.sfxEnabled = !state.sfxEnabled;
  e.currentTarget.setAttribute('aria-pressed', String(state.sfxEnabled));
  e.currentTarget.textContent = state.sfxEnabled ? '🔊 音效' : '🔇 静音';
});

function toggleCleanMode() {
  const next = !document.body.classList.contains('clean-mode');
  document.body.classList.toggle('clean-mode', next);
  $('restore-hud').hidden = !next;
  fitStage();
}
$('btn-clean').addEventListener('click', toggleCleanMode);
$('restore-hud').addEventListener('click', toggleCleanMode);

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (state.playing) pausePlayback();
    else startPlayback();
  } else if (e.code === 'ArrowRight') {
    jumpToPanel(Math.min(PANELS.length - 1, state.panelIndex + 1), false);
  } else if (e.code === 'ArrowLeft') {
    jumpToPanel(Math.max(0, state.panelIndex - 1), false);
  } else if (e.key === 'h' || e.key === 'H') {
    toggleCleanMode();
  }
});

// Deterministic QA helper
window.__worldsJump = (panelId, opts = {}) => {
  pausePlayback();
  const idx = PANELS.findIndex((p) => p.id === panelId);
  if (idx >= 0) state.time = PANELS[idx].start + (opts.offset ?? 0.5);
  if (opts.viewMode) {
    state.viewMode = opts.viewMode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.vmode === opts.viewMode));
  }
  if (opts.spotlightSeat) state.spotlightSeat = opts.spotlightSeat;
  if (opts.top5Metric) state.top5Metric = opts.top5Metric;
  if (opts.top5Layout) state.top5Layout = opts.top5Layout;
  if (opts.rivalryIdx !== undefined) {
    state.manualRivalry = true;
    state.rivalryIdx = opts.rivalryIdx;
  }
  if (opts.bpCamLayout) state.bpCamLayout = opts.bpCamLayout;
  if (opts.draftStep !== undefined) state.manualDraftStep = opts.draftStep;
  if (opts.hoverTease !== undefined) state.manualHoverTease = opts.hoverTease;
  if (opts.interviewLayout) state.interviewLayout = opts.interviewLayout;
  if (opts.interviewDockSide) state.interviewDockSide = opts.interviewDockSide;
  if (opts.clean !== undefined) {
    document.body.classList.toggle('clean-mode', Boolean(opts.clean));
    $('restore-hud').hidden = !opts.clean;
    fitStage();
  }
  renderCurrent(true);
  return { panel: PANELS[state.panelIndex]?.id, viewMode: state.viewMode };
};

fitStage();
renderCurrent(true);
