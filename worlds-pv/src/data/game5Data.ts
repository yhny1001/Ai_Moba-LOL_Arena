// Authoritative Dataset & Frame-Exact Storyboard for WORLDS 2026 GAME 5 (2:2 Decider) PV
// Resolution: 1920x1080 @ 60fps | Total Duration: 3360 frames (56.0s)
// Replaceable Shot Contract: Change `mediaType: 'video'` and `src: 'shots/xxx.mp4'` when real video clips are generated!

export const FPS = 60;
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const TOTAL_FRAMES = 3360; // 56.0 seconds @ 60fps

export type CameraMotion = 'push-in' | 'pull-out' | 'pan-right' | 'pan-left' | 'tight-push';

export interface ShotSlotSpec {
  id: string;
  mediaType: 'image' | 'video';
  src: string; // relative to public/, used via staticFile(src)
  motion: CameraMotion;
  focalPoint?: string;
  label: string;
}

// Single-Camera Full-Bleed Shot Pool ("一个照一个照，推拉远近景，严禁切半屏")
export const SHOT_SLOTS: Record<string, ShotSlotSpec> = {
  arenaWide: {
    id: 'shot_01_arena',
    mediaType: 'image',
    src: 'shots/shot_01_arena.webp',
    motion: 'push-in',
    focalPoint: '50% 42%',
    label: 'CAM 01 // ARENA CRANE WIDE',
  },
  casterDesk: {
    id: 'shot_02_casters',
    mediaType: 'image',
    src: 'shots/shot_02_casters.webp',
    motion: 'push-in',
    focalPoint: '50% 24%',
    label: 'CAM 02 // ANALYST DESK',
  },
  promoDpsk: {
    id: 'shot_03_promo_dpsk',
    mediaType: 'image',
    src: 'shots/shot_03_promo_dpsk.webp',
    motion: 'pull-out',
    focalPoint: '50% 22%',
    label: 'CAM 03 // TUNNEL PROMO · DEEPSEEK',
  },
  promoClaude: {
    id: 'shot_04_promo_claude',
    mediaType: 'image',
    src: 'shots/shot_04_promo_claude.webp',
    motion: 'push-in',
    focalPoint: '50% 22%',
    label: 'CAM 04 // STAGE WALK · CLAUDE',
  },
  bpCoachDario: {
    id: 'shot_05_coach_dario',
    mediaType: 'image',
    src: 'shots/shot_05_coach_dario.webp',
    motion: 'push-in',
    focalPoint: '50% 26%',
    label: 'CAM 05 // AML BOOTH · COACH DARIO',
  },
  bpCoachLiang: {
    id: 'shot_06_coach_liang',
    mediaType: 'image',
    src: 'shots/shot_06_coach_liang.webp',
    motion: 'pull-out',
    focalPoint: '50% 24%',
    label: 'CAM 06 // CNL BOOTH · COACH LIANG WENFENG',
  },
  bpCnlIso: {
    id: 'shot_07_bp_cnl_iso',
    mediaType: 'image',
    src: 'shots/shot_07_bp_cnl_iso.webp',
    motion: 'push-in',
    focalPoint: '50% 24%',
    label: 'CAM 07 // CNL PLAYER ISO',
  },
  bpClaudeLock: {
    id: 'shot_08_bp_claude_lock',
    mediaType: 'image',
    src: 'shots/shot_08_bp_claude_lock.webp',
    motion: 'tight-push',
    focalPoint: '50% 24%',
    label: 'CAM 08 // AML MID ISO · CLAUDE LOCK-IN',
  },
  victoryCup: {
    id: 'shot_09_victory_cup',
    mediaType: 'image',
    src: 'shots/shot_09_victory_cup.webp',
    motion: 'push-in',
    focalPoint: '50% 28%',
    label: 'CAM 09 // GOLDEN RAIN CHAMPIONSHIP STAGE',
  },
  pressDefeat: {
    id: 'shot_10_press_defeat',
    mediaType: 'image',
    src: 'shots/shot_10_press_defeat.webp',
    motion: 'push-in',
    focalPoint: '50% 24%',
    label: 'CAM 10 // POST-MATCH PRESS CONFERENCE',
  },
};

export const SERIES_MATCHES = [
  { code: 'GAME 1 · FINAL', time: '28:14', blueTeam: 'AML', blueScore: 0, redTeam: 'CNL', redScore: 1, winner: 'red' as const, note: 'DeepSeek 游走穿线先拔头筹' },
  { code: 'GAME 2 · FINAL', time: '33:05', blueTeam: 'AML', blueScore: 1, redTeam: 'CNL', redScore: 1, winner: 'blue' as const, note: 'GPT 无尽三件套接管团战扳平' },
  { code: 'GAME 3 · FINAL', time: '30:42', blueTeam: 'AML', blueScore: 1, redTeam: 'CNL', redScore: 2, winner: 'red' as const, note: 'Kimi 河道四杀收割率先夺赛点' },
  { code: 'GAME 4 · FINAL', time: '39:18', blueTeam: 'AML', blueScore: 2, redTeam: 'CNL', redScore: 2, winner: 'blue' as const, note: 'Claude 绝境抢大龙拖入战歌局' },
];

// Exhausted Models in Games 1–4 under S15/S16 Fearless Draft (全局无畏征召)
export const FEARLESS_EXHAUSTED = [
  'GPT-5.4 Turbo', 'Claude Sonnet 5', 'Gemini 3.5 Pro', 'Grok 2.5', 'Llama 4 Maverick',
  'DeepSeek V3.2', 'Qwen 3 Max', 'Kimi K2.5', 'GLM-4.5 Plus', 'Seed 2.0 Pro',
];

export interface Top5LeaderItem {
  rank: number;
  id: string;
  team: 'AML' | 'CNL';
  role: string;
  dpm: number;
  portrait: string;
}

export const TOP5_DPM_LEADERS: Top5LeaderItem[] = [
  { rank: 1, id: 'DEEPSEEK', team: 'CNL', role: 'MID', dpm: 864, portrait: 'portraits/dpsk.webp' },
  { rank: 2, id: 'GPT', team: 'AML', role: 'ADC', dpm: 792, portrait: 'portraits/gpt.webp' },
  { rank: 3, id: 'CLAUDE', team: 'AML', role: 'MID', dpm: 758, portrait: 'portraits/claude.webp' },
  { rank: 4, id: 'KIMI', team: 'CNL', role: 'ADC', dpm: 724, portrait: 'portraits/kimi.webp' },
  { rank: 5, id: 'GEMINI', team: 'AML', role: 'TOP', dpm: 645, portrait: 'portraits/gemini.webp' },
];

export const SPOTLIGHT_PLAYER = {
  id: 'DEEPSEEK',
  team: 'CNL',
  role: 'MID',
  portrait: 'portraits/dpsk.webp',
  heroLabelEn: 'Damage per minute',
  heroLabelCn: '分均伤害：',
  heroValue: 864,
  subLeftEn: 'Gold diff @ 15 min',
  subLeftCn: '15分钟经济差：',
  subLeftValue: '+640',
  subRightEn: 'Series solo kills',
  subRightCn: '正赛单杀数：',
  subRightValue: '9',
};

export interface BpSlotData {
  seat: string;
  side: 'blue' | 'red';
  role: 'TOP' | 'JUG' | 'MID' | 'ADC' | 'SUP';
  player: string;
  portrait: string;
  championModel: string;
  championShort: string;
  championCode: string;
  hoverShort?: string;
  lockAtFrame: number; // relative to Act III start (0..900)
}

// Relative to BP Montage sequence start (0..900 frames = 15.0s)
export const BP_SLOTS_BLUE: BpSlotData[] = [
  { seat: 'B1', side: 'blue', role: 'TOP', player: 'GEMINI', portrait: 'portraits/gemini.webp', championModel: 'Gemma 4 · 8B', championShort: 'GEMMA 8B', championCode: 'GM8', lockAtFrame: 520 },
  { seat: 'B2', side: 'blue', role: 'JUG', player: 'GROK', portrait: 'portraits/grok.webp', championModel: 'Grok 3', championShort: 'GROK 3', championCode: 'GK3', lockAtFrame: 150 },
  { seat: 'B3', side: 'blue', role: 'MID', player: 'CLAUDE', portrait: 'portraits/claude.webp', championModel: 'Claude Opus 5.5', championShort: 'OPUS 5.5', championCode: 'OP5', hoverShort: 'HAIKU 4.5 ?', lockAtFrame: 696 },
  { seat: 'B4', side: 'blue', role: 'ADC', player: 'GPT', portrait: 'portraits/gpt.webp', championModel: 'GPT-6.1 Sol', championShort: '6.1 SOL', championCode: 'SOL', lockAtFrame: 60 },
  { seat: 'B5', side: 'blue', role: 'SUP', player: 'MUSE', portrait: 'portraits/muse.webp', championModel: 'Llama 4 Scout', championShort: 'SCOUT 4', championCode: 'SCT', lockAtFrame: 310 },
];

export const BP_SLOTS_RED: BpSlotData[] = [
  { seat: 'R1', side: 'red', role: 'TOP', player: 'GLM', portrait: 'portraits/glm.webp', championModel: 'GLM-5', championShort: 'GLM-5', championCode: 'GLM', lockAtFrame: 795 },
  { seat: 'R2', side: 'red', role: 'JUG', player: 'QWEN', portrait: 'portraits/qwen.webp', championModel: 'Qwen 3.5 · 4B', championShort: 'QWEN 4B', championCode: 'QW4', lockAtFrame: 240 },
  { seat: 'R3', side: 'red', role: 'MID', player: 'DEEPSEEK', portrait: 'portraits/dpsk.webp', championModel: 'DeepSeek V4.1 Flash', championShort: 'V4.1 FLASH', championCode: 'V4F', lockAtFrame: 195 },
  { seat: 'R4', side: 'red', role: 'ADC', player: 'KIMI', portrait: 'portraits/kimi.webp', championModel: 'Kimi K3.1 Pro', championShort: 'K3.1 PRO', championCode: 'KM3', lockAtFrame: 370 },
  { seat: 'R5', side: 'red', role: 'SUP', player: 'SEED', portrait: 'portraits/seed.webp', championModel: 'Seed 2.1 Turbo', championShort: 'SEED 2.1', championCode: 'SD2', lockAtFrame: 465 },
];

export const BP_BANS = {
  blue: ['DeepSeek R2', 'Qwen 3.5 Max', 'GLM-5 Pro', 'Doubao Pro', 'Yi-Lightning'],
  red: ['Gemini 4 Ultra', 'Grok 4.7', 'GPT-o3 Pro', 'Claude 4.5 Thk', 'Mistral Large'],
};

export const POST_GAME_DATA = {
  gametime: '36:42',
  slogan: 'WORLDS 2026 | THIS IS OUR MOMENT',
  blue: {
    seed: 'WEST #1',
    code: 'AML',
    outcome: 'WIN' as const,
    kills: 15,
    isWinner: true,
  },
  red: {
    seed: 'EAST #1',
    code: 'CNL',
    outcome: 'LOSS' as const,
    kills: 13,
    isWinner: false,
  },
  rows: [
    { label: 'KDA', blue: '15/13/45', red: '13/15/33' },
    { label: 'GOLD', blue: '71.4K', red: '67.3K' },
    { label: 'TURRETS', blue: '10', red: '8' },
    { label: 'DRAKES', blue: '3', red: '3' },
    { label: 'ELDER DRAGONS', blue: '1', red: '0' },
    { label: 'BARONS', blue: '1', red: '1' },
    { label: 'RIFT HERALDS', blue: '1', red: '0' },
    { label: 'VOIDGRUBS', blue: '4', red: '2' },
  ],
  damageByLane: [
    { role: 'TOP', bluePlayer: 'GEMINI', blueHero: 'GM8', bluePortrait: 'portraits/gemini.webp', blueDmg: 24.1, redPlayer: 'GLM', redHero: 'GLM', redPortrait: 'portraits/glm.webp', redDmg: 21.6 },
    { role: 'JUG', bluePlayer: 'GROK', blueHero: 'GK3', bluePortrait: 'portraits/grok.webp', blueDmg: 18.4, redPlayer: 'QWEN', redHero: 'QW4', redPortrait: 'portraits/qwen.webp', redDmg: 14.8 },
    { role: 'MID', bluePlayer: 'CLAUDE', blueHero: 'OP5', bluePortrait: 'portraits/claude.webp', blueDmg: 35.9, redPlayer: 'DEEPSEEK', redHero: 'V4F', redPortrait: 'portraits/dpsk.webp', redDmg: 36.8 },
    { role: 'ADC', bluePlayer: 'GPT', blueHero: 'SOL', bluePortrait: 'portraits/gpt.webp', blueDmg: 34.2, redPlayer: 'KIMI', redHero: 'KM3', redPortrait: 'portraits/kimi.webp', redDmg: 31.5 },
    { role: 'SUP', bluePlayer: 'MUSE', blueHero: 'SCT', bluePortrait: 'portraits/muse.webp', blueDmg: 9.4, redPlayer: 'SEED', redHero: 'SD2', redPortrait: 'portraits/seed.webp', redDmg: 10.7 },
  ],
  // Positive = AML (Winner Cyan #00E5FF), Negative = CNL (Loser White #FFFFFF), matching s16-ig-gen2.jpg
  goldTimeline: [
    { min: 0, diff: 0 },
    { min: 4, diff: -450 },
    { min: 8, diff: -1280 },
    { min: 12, diff: -960 },
    { min: 15, diff: -2180 },
    { min: 19, diff: -1740 },
    { min: 23, diff: -3120 },
    { min: 28, diff: -4320 },
    { min: 31, diff: -2690 },
    { min: 33, diff: -1480 },
    { min: 35.3, diff: 2840 },
    { min: 36.7, diff: 4100 },
  ],
};
