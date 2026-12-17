// WORLDS 2026 GRAND FINALS · GAME 5 (2:2 SILVER SCRAPES DECIDER)
// UI-Panel-First Dataset — Modular Replaceable Slots (Portraits / Video Feeds / Logos)
// Zero AI-cost/token/quiz jargon — 100% authentic LoL Worlds broadcast framing.

export const ROLES = ['top', 'jungle', 'mid', 'adc', 'support'];

export const ROLE_META = {
  top: { code: 'TOP', cn: '上单' },
  jungle: { code: 'JUG', cn: '打野' },
  mid: { code: 'MID', cn: '中单' },
  adc: { code: 'ADC', cn: '下路' },
  support: { code: 'SUP', cn: '辅助' },
};

export const SVG_ICONS = {
  crown: `<svg viewBox="0 0 48 48" fill="none"><path d="M6 36L4 14l11 9 9-15 9 15 11-9-2 22H6Z" stroke="currentColor" stroke-width="3.2" fill="currentColor" fill-opacity="0.18"/><path d="M8 41h32" stroke="currentColor" stroke-width="3.2"/><circle cx="24" cy="8" r="2.8" fill="currentColor"/></svg>`,
  aml: `<svg viewBox="0 0 64 72" fill="none"><path d="M32 3L58 15v22c0 16.5-11.2 26.8-26 32C17.2 63.8 6 53.5 6 37V15L32 3Z" stroke="currentColor" stroke-width="3.5" fill="currentColor" fill-opacity="0.12"/><path d="M32 12l15 36h-7.5l-3-7.8h-9L24.5 48H17L32 12Zm-2.2 21.5h4.4L32 26.8l-2.2 6.7Z" fill="currentColor"/><path d="M18 54h28" stroke="currentColor" stroke-width="3"/></svg>`,
  cnl: `<svg viewBox="0 0 64 72" fill="none"><path d="M32 3L58 15v22c0 16.5-11.2 26.8-26 32C17.2 63.8 6 53.5 6 37V15L32 3Z" stroke="currentColor" stroke-width="3.5" fill="currentColor" fill-opacity="0.12"/><path d="M32 11l12 12-7 4 9 9-14 7 6 14-6-4-6 4 6-14-14-7 9-9-7-4 12-12Z" fill="currentColor"/></svg>`,
  top: `<svg viewBox="0 0 24 24"><path d="M3 3h18v4H7v14H3V3Z" fill="currentColor"/><path d="M10 10h11v11H10V10Z" fill="currentColor" fill-opacity="0.3"/></svg>`,
  jungle: `<svg viewBox="0 0 24 24"><path d="M12 2c2.2 4.8 3.5 8.6 2.2 13.8 2.3-2.1 4.2-5.1 4.8-8.8 2.1 4.5 1.2 10.2-3 13.5-1.2.9-2.6 1.5-4 1.5s-2.8-.6-4-1.5C3.8 17.2 2.9 11.5 5 7c.6 3.7 2.5 6.7 4.8 8.8C8.5 10.6 9.8 6.8 12 2Z" fill="currentColor"/></svg>`,
  mid: `<svg viewBox="0 0 24 24"><path d="M3 18.2L18.2 3H21v2.8L5.8 21H3v-2.8Z" fill="currentColor"/><path d="M3 3h6v3H6v3H3V3Zm15 15h3v-3h-3v3Zm-3 3h6v-6h-3v3h-3v3Z" fill="currentColor" fill-opacity="0.32"/></svg>`,
  adc: `<svg viewBox="0 0 24 24"><path d="M21 21H3v-4h14V3h4v18Z" fill="currentColor"/><path d="M3 3h11v11H3V3Z" fill="currentColor" fill-opacity="0.3"/></svg>`,
  support: `<svg viewBox="0 0 24 24"><path d="M12 3l3.2 5.2L21 9.5l-4.5 4.2L17.6 20 12 16.8 6.4 20l1.1-6.3L3 9.5l5.8-1.3L12 3Z" fill="currentColor"/></svg>`,
  video: `<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="5" width="14" height="14" rx="2" stroke="currentColor" stroke-width="2"/><path d="M16.5 10.2L21.5 7.5V16.5L16.5 13.8V10.2Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
};

// Midjourney Spatial Broadcast Backdrops (Zero GPT/Sunburst anime scene generation)
export const MJ_PLATES = {
  light: './plates/mj_light.webp',
  abyss: './plates/mj_abyss.webp',
  gold: './plates/mj_gold.webp',
  stage: './plates/mj_stage.webp',
};

// Base Models as Picked Champions (Relic / Core Emblems inside BP & Tactical Panels)
export const CHAMPION_CATALOG = {
  'Gemma 4 · 8B': {
    short: 'GEMMA 8B',
    title: '星盾重装核',
    cls: '弱侧坦克',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <polygon points="40,6 70,22 64,58 40,74 16,58 10,22" fill="#0d2a5c" stroke="#5ce1ff" stroke-width="2.6"/>
      <polygon points="40,15 60,26 55,52 40,64 25,52 20,26" fill="#184b9e" fill-opacity="0.55" stroke="#9beeff" stroke-width="1.4"/>
      <path d="M40 20L46 34L60 40L46 46L40 60L34 46L20 40L34 34Z" fill="#dbf8ff"/>
      <circle cx="40" cy="40" r="5" fill="#0022ff"/>
    </svg>`,
  },
  'Grok 3': {
    short: 'GROK 3',
    title: '裂界狂战斧',
    cls: '入侵盲僧位',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="30" fill="#102048" stroke="#38e8ff" stroke-width="2.2" stroke-dasharray="6 3"/>
      <path d="M18 18L62 62M62 18L18 62" stroke="#eef8ff" stroke-width="5.5" stroke-linecap="round"/>
      <path d="M14 28C8 20 12 10 24 12L30 24Z" fill="#00d8ff" stroke="#fff" stroke-width="1.5"/>
      <path d="M66 28C72 20 68 10 56 12L50 24Z" fill="#00d8ff" stroke="#fff" stroke-width="1.5"/>
      <polygon points="40,29 51,40 40,51 29,40" fill="#06132e" stroke="#ffd166" stroke-width="2.4"/>
    </svg>`,
  },
  'Claude Haiku 4.5': {
    short: 'HAIKU 4.5',
    title: '疾风轻羽匕',
    cls: '预选亮标 ?',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="28" fill="#2b1f08" stroke="#fbbf24" stroke-width="2" stroke-dasharray="4 4"/>
      <path d="M58 18L26 50L20 62L32 56L64 24Z" fill="#fde68a" stroke="#f59e0b" stroke-width="2"/>
      <path d="M22 26Q40 16 54 32" stroke="#fef3c7" stroke-width="2" fill="none"/>
    </svg>`,
  },
  'Claude Opus 5.5': {
    short: 'OPUS 5.5',
    title: '日冕圣典枢',
    cls: '终局大法核',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="31" fill="#14295e" stroke="#ffd166" stroke-width="2.8"/>
      <circle cx="40" cy="40" r="22" fill="#0b183d" stroke="#00f0ff" stroke-width="1.8"/>
      <path d="M40 7V17M40 63V73M7 40H17M63 40H73M17 17L24 24M56 56L63 63M63 17L56 24M24 56L17 63" stroke="#ffd166" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M24 32L40 24L56 32V50L40 58L24 50V32Z" fill="#1e40af" stroke="#fff3c4" stroke-width="2"/>
      <circle cx="40" cy="41" r="7" fill="#ffd166"/>
    </svg>`,
  },
  'GPT-6.1 Sol': {
    short: '6.1 SOL',
    title: '白金龙晶炮',
    cls: '兜底大核射',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <polygon points="40,6 68,26 58,68 22,68 12,26" fill="#0d2554" stroke="#60efff" stroke-width="2.5"/>
      <path d="M16 34L40 14L64 34L52 40L40 28L28 40Z" fill="#bae6fd"/>
      <polygon points="40,28 52,46 40,64 28,46" fill="#00f0ff" stroke="#ffffff" stroke-width="2"/>
      <circle cx="40" cy="46" r="5" fill="#ffffff"/>
    </svg>`,
  },
  'Llama 4 Scout': {
    short: 'SCOUT 4',
    title: '星籁圣咏琴',
    cls: '反手护阵辅',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="29" fill="#0a2e36" stroke="#5eead4" stroke-width="2.4"/>
      <path d="M24 52C20 34 26 20 40 18C54 20 60 34 56 52L48 60H32L24 52Z" fill="#115e59" stroke="#ccfbf1" stroke-width="2"/>
      <path d="M35 24V54M40 22V56M45 24V54" stroke="#99f6e4" stroke-width="2"/>
      <circle cx="40" cy="18" r="4" fill="#ffd166"/>
    </svg>`,
  },
  'GLM-5': {
    short: 'GLM-5',
    title: '镇岳玄铁锤',
    cls: '单带重装战',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <rect x="14" y="14" width="52" height="52" rx="8" transform="rotate(45 40 40)" fill="#3b0d1c" stroke="#fb7185" stroke-width="2.6"/>
      <rect x="22" y="22" width="36" height="20" rx="3" fill="#fecdd3" stroke="#e11d48" stroke-width="2"/>
      <path d="M40 42V64" stroke="#fda4af" stroke-width="6" stroke-linecap="round"/>
      <path d="M32 27H48L32 37H48" stroke="#881337" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  },
  'Qwen 3.5 · 4B': {
    short: 'QWEN 4B',
    title: '千机铁扇枢',
    cls: '绝食控图野',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="44" r="28" fill="#27104a" stroke="#c084fc" stroke-width="2.4"/>
      <path d="M12 46C16 24 32 16 40 16C48 16 64 24 68 46L40 62L12 46Z" fill="#581c87" stroke="#f3e8ff" stroke-width="2"/>
      <path d="M40 62L22 28M40 62L34 20M40 62L46 20M40 62L58 28" stroke="#e9d5ff" stroke-width="1.8"/>
      <circle cx="40" cy="60" r="4.5" fill="#ffd166"/>
    </svg>`,
  },
  'DeepSeek V4.1 Flash': {
    short: 'V4.1 FLASH',
    title: '冥渊电弧刃',
    cls: '游走刺客王',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <polygon points="40,5 72,24 64,62 40,75 16,62 8,24" fill="#1e0b36" stroke="#ff4d6d" stroke-width="2.6"/>
      <path d="M46 12L24 42H42L32 68L58 36H40L46 12Z" fill="#ff758f" stroke="#fff0f3" stroke-width="2" stroke-linejoin="round"/>
      <path d="M16 34C22 24 30 20 38 22" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`,
  },
  'Kimi K3.1 Pro': {
    short: 'K3.1 PRO',
    title: '月棱虹轨炮',
    cls: '狂暴收割射',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="30" fill="#1f103d" stroke="#e879f9" stroke-width="2.5"/>
      <path d="M48 16C32 18 22 30 24 46C26 58 38 64 52 60C40 58 34 48 34 38C34 28 40 20 48 16Z" fill="#f5d0fe" stroke="#c026d3" stroke-width="1.8"/>
      <polygon points="48,26 66,52 34,52" fill="none" stroke="#38bdf8" stroke-width="2.2"/>
      <path d="M56 38L72 34M58 42L72 42M56 46L72 50" stroke="#ffd166" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  'Seed 2.1 Turbo': {
    short: 'SEED 2.1',
    title: '赤焰涡轮锤',
    cls: '闪现硬开辅',
    svg: `<svg viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="29" fill="#3b120c" stroke="#fb923c" stroke-width="2.6"/>
      <circle cx="40" cy="40" r="18" fill="#7c2d12" stroke="#fed7aa" stroke-width="2"/>
      <path d="M40 14L48 28H32L40 14ZM66 40L52 48V32L66 40ZM40 66L32 52H48L40 66ZM14 40L28 32V48L14 40Z" fill="#fdba74"/>
      <circle cx="40" cy="40" r="6" fill="#fff7ed"/>
    </svg>`,
  },
};

export const TOURNAMENT = {
  code: 'WORLDS 2026 // GRAND FINALS',
  stage: 'BO5 GAME 5 · SERIES TIED 2 - 2',
  venue: 'SEOUL · SHANGHAI · LOS ANGELES',
  patch: 'PATCH 16.20',
  duration: '36:42',
};

export const SERIES_GAMES = [
  { game: 'GAME 1', winner: 'red', tag: 'CNL WIN', clock: '28:14', score: '9 : 17', mvp: 'DeepSeek', note: '中野游走穿线先拔头筹' },
  { game: 'GAME 2', winner: 'blue', tag: 'AML WIN', clock: '33:05', score: '16 : 11', mvp: 'GPT', note: '下路三件套无解团战扳平' },
  { game: 'GAME 3', winner: 'red', tag: 'CNL WIN', clock: '30:42', score: '11 : 19', mvp: 'Kimi', note: '河道四杀收割率先夺赛点' },
  { game: 'GAME 4', winner: 'blue', tag: 'AML WIN', clock: '39:18', score: '18 : 15', mvp: 'Claude', note: '绝境抢大龙拖入生死战歌' },
  { game: 'GAME 5', winner: 'live', tag: 'DECIDER', clock: 'LIVE', score: '2 : 2', mvp: 'BLIND', note: '战歌奏响 · 一战定世界冠军' },
];

export const SCRIM_GAMES = [
  { g: 'S1', win: 'blue' }, { g: 'S2', win: 'red' }, { g: 'S3', win: 'blue' }, { g: 'S4', win: 'blue' },
  { g: 'S5', win: 'blue' }, { g: 'S6', win: 'blue' }, { g: 'S7', win: 'blue' }, { g: 'S8', win: 'blue' },
  { g: 'S9', win: 'red' }, { g: 'S10', win: 'red' }, { g: 'S11', win: 'blue' }, { g: 'S12', win: 'red' },
];

export const TEAMS = {
  blue: {
    id: 'AML',
    name: 'AML',
    fullName: 'APEX MODEL LEAGUE',
    region: 'WEST #1 SEED',
    styleTag: '双核后期团战体系',
    emblemImg: '../assets/ui/broadcast/emblem-west-blue.png',
    iconKey: 'aml',
    kills: 15,
    deaths: 13,
    assists: 45,
    gold: '71.4K',
    towers: 10,
    drakes: '3 + 远古龙',
    barons: 1,
    radar: [96, 68, 84, 72, 86], // 后期团战, 前期进攻, 前排坦度, 边线单带, 反手控制
    winCond: '稳住前20分钟外塔血量，依托 Opus 5.5 + 6.1 Sol 双大核接管远古龙团。',
  },
  red: {
    id: 'CNL',
    name: 'CNL',
    fullName: 'CHINA NEXUS LEAGUE',
    region: 'EAST #1 SEED',
    styleTag: '前中期中野强攻体系',
    emblemImg: '../assets/ui/broadcast/emblem-east-red.png',
    iconKey: 'cnl',
    kills: 13,
    deaths: 15,
    assists: 33,
    gold: '67.3K',
    towers: 8,
    drakes: '3 火龙听牌',
    barons: 1,
    radar: [78, 95, 74, 89, 82],
    winCond: '利用 V4.1 Flash 游走与 Seed 强开打穿下半区，28分钟前破高地终结悬念。',
  },
};

export const RADAR_AXES = ['后期团战', '前期进攻', '前排坦度', '边线单带', '团战控制'];

export const PLAYERS = [
  {
    seat: 'B1', side: 'blue', role: 'top', id: 'GEMINI', name: 'Gemini',
    portrait: './portraits/gemini.webp',
    pick: 'Gemma 4 · 8B', archetype: '弱侧抗压重装',
    pre: { dpm: 645, dpmRank: 5, kda: 4.3, kdaRank: 6, gd15: 140, gdText: '+140', gdRank: 5, soloKills: 4, soloRank: 4, kp: '66.4%', dmgShare: '20.2%' },
    post: { k: 2, d: 3, a: 9, damage: 24100, dmgText: '24.1K', dmgRank: 5, goldDiff: +620, rating: '8.8', items: ['日炎圣盾', '兰顿之兆', '自然之力'] },
  },
  {
    seat: 'B2', side: 'blue', role: 'jungle', id: 'GROK', name: 'Grok',
    portrait: './portraits/grok.webp',
    pick: 'Grok 3', archetype: '野区狂袭先锋',
    pre: { dpm: 548, dpmRank: 6, kda: 3.9, kdaRank: 7, gd15: 310, gdText: '+310', gdRank: 3, soloKills: 5, soloRank: 3, kp: '78.2%', dmgShare: '17.4%' },
    post: { k: 2, d: 4, a: 10, damage: 18400, dmgText: '18.4K', dmgRank: 7, goldDiff: +190, rating: '8.5', items: ['星蚀双刃', '黑切战斧', '复活甲'] },
  },
  {
    seat: 'B3', side: 'blue', role: 'mid', id: 'CLAUDE', name: 'Claude',
    portrait: './portraits/claude.webp',
    pick: 'Claude Opus 5.5', hoverPick: 'Claude Haiku 4.5', archetype: '决胜统御大核',
    pre: { dpm: 758, dpmRank: 3, kda: 5.8, kdaRank: 3, gd15: 215, gdText: '+215', gdRank: 4, soloKills: 6, soloRank: 2, kp: '76.5%', dmgShare: '28.9%' },
    post: { k: 6, d: 1, a: 7, damage: 35900, dmgText: '35.9K', dmgRank: 2, goldDiff: +1340, rating: '9.9', mvp: true, bo5Ratings: [8.4, 9.1, 8.2, 9.7, 9.9], items: ['灭世法帽', '中娅沙漏', '虚空法杖'] },
  },
  {
    seat: 'B4', side: 'blue', role: 'adc', id: 'GPT', name: 'GPT',
    portrait: './portraits/gpt.webp',
    pick: 'GPT-6.1 Sol', archetype: '零失误兜底大射',
    pre: { dpm: 792, dpmRank: 2, kda: 7.6, kdaRank: 1, gd15: 380, gdText: '+380', gdRank: 2, soloKills: 3, soloRank: 5, kp: '74.0%', dmgShare: '30.4%' },
    post: { k: 5, d: 2, a: 6, damage: 34200, dmgText: '34.2K', dmgRank: 3, goldDiff: +1180, rating: '9.6', items: ['海妖杀手', '无尽之刃', '多米尼克'] },
  },
  {
    seat: 'B5', side: 'blue', role: 'support', id: 'MUSE', name: 'Muse',
    portrait: './portraits/muse.webp',
    pick: 'Llama 4 Scout', archetype: '反手护阵软辅',
    pre: { dpm: 295, dpmRank: 9, kda: 5.2, kdaRank: 4, gd15: 80, gdText: '+80', gdRank: 6, soloKills: 0, soloRank: 9, kp: '83.1%', dmgShare: '8.1%' },
    post: { k: 0, d: 3, a: 13, damage: 9400, dmgText: '9.4K', dmgRank: 10, goldDiff: +770, rating: '9.0', items: ['救赎香炉', '月石再生', '明朗之靴'] },
  },
  {
    seat: 'R1', side: 'red', role: 'top', id: 'GLM', name: 'GLM',
    portrait: './portraits/glm.webp',
    pick: 'GLM-5', archetype: '边带单挑铁壁',
    pre: { dpm: 526, dpmRank: 7, kda: 3.7, kdaRank: 8, gd15: -110, gdText: '-110', gdRank: 8, soloKills: 3, soloRank: 5, kp: '60.5%', dmgShare: '18.6%' },
    post: { k: 2, d: 4, a: 5, damage: 21600, dmgText: '21.6K', dmgRank: 6, goldDiff: -620, rating: '7.2', items: ['破舰重锤', '血手护臂', '铁板靴'] },
  },
  {
    seat: 'R2', side: 'red', role: 'jungle', id: 'QWEN', name: 'Qwen',
    portrait: './portraits/qwen.webp',
    pick: 'Qwen 3.5 · 4B', archetype: '绝食控图引擎',
    pre: { dpm: 472, dpmRank: 8, kda: 4.8, kdaRank: 5, gd15: 55, gdText: '+55', gdRank: 7, soloKills: 1, soloRank: 8, kp: '80.4%', dmgShare: '14.2%' },
    post: { k: 1, d: 3, a: 9, damage: 14800, dmgText: '14.8K', dmgRank: 8, goldDiff: -190, rating: '7.5', items: ['冰脉护手', '骑士之誓', '深渊面具'] },
  },
  {
    seat: 'R3', side: 'red', role: 'mid', id: 'DEEPSEEK', name: 'DeepSeek',
    portrait: './portraits/dpsk.webp',
    pick: 'DeepSeek V4.1 Flash', archetype: '全图游走刺客',
    pre: { dpm: 864, dpmRank: 1, kda: 6.4, kdaRank: 2, gd15: 640, gdText: '+640', gdRank: 1, soloKills: 9, soloRank: 1, kp: '75.2%', dmgShare: '33.1%' },
    post: { k: 5, d: 4, a: 5, damage: 36800, dmgText: '36.8K', dmgRank: 1, goldDiff: -1340, rating: '9.1', svp: true, items: ['风暴狂涌', '影焰法杖', '巫妖之祸'] },
  },
  {
    seat: 'R4', side: 'red', role: 'adc', id: 'KIMI', name: 'Kimi',
    portrait: './portraits/kimi.webp',
    pick: 'Kimi K3.1 Pro', archetype: '狂暴进场收割',
    pre: { dpm: 724, dpmRank: 4, kda: 6.1, kdaRank: 3, gd15: 240, gdText: '+240', gdRank: 3, soloKills: 2, soloRank: 7, kp: '71.8%', dmgShare: '27.5%' },
    post: { k: 5, d: 1, a: 4, damage: 31500, dmgText: '31.5K', dmgRank: 4, goldDiff: -1180, rating: '8.9', items: ['纳什之牙', '鬼索狂暴', '女妖面纱'] },
  },
  {
    seat: 'R5', side: 'red', role: 'support', id: 'SEED', name: 'Seed',
    portrait: './portraits/seed.webp',
    pick: 'Seed 2.1 Turbo', archetype: '闪现强开先锋',
    pre: { dpm: 270, dpmRank: 10, kda: 3.5, kdaRank: 9, gd15: -95, gdText: '-95', gdRank: 9, soloKills: 0, soloRank: 9, kp: '79.5%', dmgShare: '6.6%' },
    post: { k: 0, d: 3, a: 10, damage: 10700, dmgText: '10.7K', dmgRank: 9, goldDiff: -770, rating: '7.6', items: ['基克聚合', '钢铁烈阳', '疾行之靴'] },
  },
];

// Key Matchup & Trash Talk Panels (MID / JUG / ADC)
export const RIVALRIES = [
  {
    id: 'mid',
    title: '中路决胜王牌对位',
    sub: 'MID RIVALRY // GAME 5 DECIDER',
    leftSeat: 'B3',
    rightSeat: 'R3',
    leftQuote: '前四局让你秀够了。决胜局三十五分钟后，舞台只属于大核。',
    rightQuote: '战歌响了正好。第五局盲选底牌，今天中路不是你死就是我亡。',
    metrics: [
      { label: '前四局 KDA', lVal: '5.8', rVal: '6.4', lPct: 76, rPct: 86, lRank: '#3', rRank: '#2' },
      { label: '分均伤害 DPM', lVal: '758', rVal: '864', lPct: 84, rPct: 96, lRank: '#3', rRank: '#1' },
      { label: '15分钟经济差', lVal: '+215', rVal: '+640', lPct: 62, rPct: 95, lRank: '#4', rRank: '#1' },
      { label: '系列赛单杀', lVal: '6', rVal: '9', lPct: 67, rPct: 96, lRank: '#2', rRank: '#1' },
      { label: '参团率 KP%', lVal: '76.5%', rVal: '75.2%', lPct: 82, rPct: 80, lRank: '#4', rRank: '#5' },
    ],
  },
  {
    id: 'jungle',
    title: '野区节奏发动机对位',
    sub: 'JUNGLE CLASH // EARLY TEMPO',
    leftSeat: 'B2',
    rightSeat: 'R2',
    leftQuote: '二级直接进野区劈斧头，这把让你彻底忘掉自家红 Buff 长什么样。',
    rightQuote: '欢迎来送。上一把这么狂的打野，二十分钟野区插满我的真眼。',
    metrics: [
      { label: '一血参与率', lVal: '72%', rVal: '56%', lPct: 88, rPct: 68, lRank: '#1', rRank: '#3' },
      { label: '分均伤害 DPM', lVal: '548', rVal: '472', lPct: 74, rPct: 62, lRank: '#6', rRank: '#8' },
      { label: '15分钟经济差', lVal: '+310', rVal: '+55', lPct: 82, rPct: 54, lRank: '#3', rRank: '#7' },
      { label: '控野率 CS%', lVal: '56.8%', rVal: '51.4%', lPct: 80, rPct: 70, lRank: '#1', rRank: '#4' },
      { label: '参团率 KP%', lVal: '78.2%', rVal: '80.4%', lPct: 81, rPct: 86, lRank: '#3', rRank: '#2' },
    ],
  },
  {
    id: 'adc',
    title: '下路终局大核对位',
    sub: 'BOT DUEL // LATE-GAME INSURANCE',
    leftSeat: 'B4',
    rightSeat: 'R4',
    leftQuote: 'Kimi 打得很急。但决胜局下路，活到最后拆水晶的人才是冠军。',
    rightQuote: '第四局算你们命大。这把下路对线，我会亲手送 GPT 看黑白屏。',
    metrics: [
      { label: '前四局 KDA', lVal: '7.6', rVal: '6.1', lPct: 95, rPct: 80, lRank: '#1', rRank: '#3' },
      { label: '分均伤害 DPM', lVal: '792', rVal: '724', lPct: 90, rPct: 82, lRank: '#2', rRank: '#4' },
      { label: '15分钟经济差', lVal: '+380', rVal: '+240', lPct: 88, rPct: 72, lRank: '#2', rRank: '#3' },
      { label: '伤害转化率', lVal: '148%', rVal: '139%', lPct: 91, rPct: 83, lRank: '#1', rRank: '#2' },
      { label: '场均阵亡', lVal: '0.9', rVal: '1.7', lPct: 92, rPct: 68, lRank: '#1', rRank: '#4' },
    ],
  },
];

// 16-Step Game 5 Draft Sequence
export const DRAFT_SEQUENCE = [
  { step: 1, side: 'blue', action: 'ban', model: 'DeepSeek R2', cue: 'BAN 1/4 · 蓝方按死深度慢思考刺客' },
  { step: 2, side: 'red', action: 'ban', model: 'Gemini 4 Ultra', cue: 'BAN 2/4 · 红方封锁上路满血形态' },
  { step: 3, side: 'blue', action: 'ban', model: 'Qwen 3.5 Max', cue: 'BAN 3/4 · 蓝方限制野核上限' },
  { step: 4, side: 'red', action: 'ban', model: 'Grok 4.7', cue: 'BAN 4/4 · 首轮四禁落定' },
  { step: 5, side: 'blue', action: 'pick', seat: 'B4', model: 'GPT-6.1 Sol', cue: 'BLUE B1 · 秒抢下路兜底真核 6.1 SOL' },
  { step: 6, side: 'red', action: 'pick', seat: 'R3', model: 'DeepSeek V4.1 Flash', cue: 'RED R1 · 秒锁中路游走王牌 V4.1 FLASH' },
  { step: 7, side: 'red', action: 'pick', seat: 'R2', model: 'Qwen 3.5 · 4B', cue: 'RED R2 · 补出野区控图引擎 QWEN 4B' },
  { step: 8, side: 'blue', action: 'pick', seat: 'B2', model: 'Grok 3', cue: 'BLUE B2 · 锁下狂袭双斧 GROK 3' },
  { step: 9, side: 'blue', action: 'pick', seat: 'B5', model: 'Llama 4 Scout', cue: 'BLUE B3 · 锁定反手护阵软辅 SCOUT 4' },
  { step: 10, side: 'red', action: 'pick', seat: 'R4', model: 'Kimi K3.1 Pro', cue: 'RED R3 · 锁定狂暴收割大射 K3.1 PRO' },
  { step: 11, side: 'red', action: 'ban', model: 'GPT-o3 Pro', cue: 'PHASE 2 BAN · 红方加禁中路摇摆核' },
  { step: 12, side: 'blue', action: 'ban', model: 'GLM-5 Pro', cue: 'PHASE 2 BAN · 蓝方按掉边带重装王牌' },
  { step: 13, side: 'red', action: 'pick', seat: 'R5', model: 'Seed 2.1 Turbo', cue: 'RED R4 · 锁下闪现硬开辅 SEED 2.1' },
  { step: 14, side: 'blue', action: 'pick', seat: 'B1', model: 'Gemma 4 · 8B', cue: 'BLUE B4 · 上单抗压重装 GEMMA 8B 就位' },
  { step: 15, side: 'blue', action: 'pick', seat: 'B3', model: 'Claude Opus 5.5', hoverModel: 'Claude Haiku 4.5', cue: 'BLUE B5 · 亮标虚晃后秒锁终极底牌 OPUS 5.5!' },
  { step: 16, side: 'red', action: 'pick', seat: 'R1', model: 'GLM-5', cue: 'RED R5 · 全员十人英雄锁定完毕' },
];

export const GOLD_TIMELINE = [
  { min: 0, diff: 0 },
  { min: 4, diff: -450 },
  { min: 8, diff: -1280 },
  { min: 12, diff: -960 },
  { min: 15, diff: -2180 },
  { min: 19, diff: -1740 },
  { min: 23, diff: -3120 },
  { min: 28, diff: -4320, tag: '28:10 CNL 破下路高地 (+4.3K)' },
  { min: 31, diff: -2690 },
  { min: 33, diff: -1480 },
  { min: 35.3, diff: 2840, tag: '35:20 远古龙河道反打双杀' },
  { min: 36.7, diff: 4100, tag: '36:42 一波推平水晶捧杯 (+4.1K)' },
];

export const POST_INTERVIEWS = {
  winners: [
    {
      seat: 'B3',
      badge: 'FINALS MVP · 6/1/7',
      topic: '关于 28 分钟高地告破与赛前中路放话',
      quote: '下路高地破的时候没人慌，拖到远古龙团就是我们的天下。',
    },
    {
      seat: 'B4',
      badge: 'WORLD CHAMPION · 5/2/6',
      topic: '关于决胜波放弃回防直扑敌方主水晶',
      quote: 'Kimi 在边路收人头的时候，我眼里只有他们最后那座主水晶。',
    },
  ],
  losers: [
    {
      seat: 'R3',
      badge: 'SVP · 全场最高伤 36.8K',
      topic: '手握 4.3K 优势痛失好局的致命转折',
      quote: '35 分钟抓死辅助后贪了，没喊停大家回防门牙，我的指挥锅。',
    },
    {
      seat: 'R4',
      badge: '5/1/4 决胜局惜败',
      topic: '距离召唤师杯仅一步之遥的赛后心情',
      quote: '多贪的那个人头换不回金雨。记住今晚的不甘，明年一定讨回来。',
    },
  ],
};
