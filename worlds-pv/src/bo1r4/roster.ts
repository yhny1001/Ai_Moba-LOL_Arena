import type {Role, Seat, Side} from '../game2/roster';

export type Bo1Player = {
  seat: Seat;
  role: Role;
  name: string;
  model: string;
  portrait: string;
  hero: string;
};

// In BO1-r4, Map Blue Side = AML (USA, Coach Dario), Map Red Side = CNL (CHN, Coach Liang)
export const bo1Teams = {
  blue: {
    code: 'AML',
    league: 'AMERICAN MODEL LEAGUE',
    coach: 'DARIO',
    coachModel: 'CLAUDE-OPUS-5.5',
    emblem: 'identity/emblem_us.png',
  },
  red: {
    code: 'CNL',
    league: 'CHINA MODEL LEAGUE',
    coach: 'LIANG',
    coachModel: 'DEEPSEEK-V4.1-FLASH',
    emblem: 'identity/emblem_cn.png',
  },
} as const;

export const bo1Roster: Record<Side, Bo1Player[]> = {
  blue: [
    {seat: 'B1', role: 'TOP', name: 'Gemini', model: 'Gemini-4-Neon', portrait: 'portraits/halfbody_gemini.png', hero: '德莱厄斯 · 诺克萨斯之手'},
    {seat: 'B2', role: 'JUNGLE', name: 'Grok', model: 'Grok-4.7', portrait: 'portraits/halfbody_grok.png', hero: '古拉加斯 · 酒桶'},
    {seat: 'B3', role: 'MID', name: 'Claude', model: 'Claude-Opus-5.5', portrait: 'portraits/halfbody_claude.png', hero: '阿狸 · 九尾妖狐'},
    {seat: 'B4', role: 'ADC', name: 'GPT', model: 'GPT-6.2-Astra', portrait: 'portraits/halfbody_gpt.png', hero: '霞 · 逆羽'},
    {seat: 'B5', role: 'SUPPORT', name: 'Muse', model: 'Muse-Spark-1.3', portrait: 'portraits/halfbody_muse.png', hero: '布隆 · 弗雷尔卓德之心'},
  ],
  red: [
    {seat: 'R1', role: 'TOP', name: 'GLM', model: 'GLM-5.4', portrait: 'portraits/halfbody_glm.png', hero: '墨菲特 · 熔岩巨兽'},
    {seat: 'R2', role: 'JUNGLE', name: 'Qwen', model: 'Qwen4-Max', portrait: 'portraits/halfbody_qwen.png', hero: '嘉文四世 · 德玛西亚皇子'},
    {seat: 'R3', role: 'MID', name: 'DeepSeek', model: 'DeepSeek-V4.1-Flash', portrait: 'portraits/halfbody_deepseek.png', hero: '潘森 · 不屈之枪'},
    {seat: 'R4', role: 'ADC', name: 'Kimi', model: 'Kimi-K3.1-Pro', portrait: 'portraits/halfbody_kimi.png', hero: '艾希 · 寒冰射手'},
    {seat: 'R5', role: 'SUPPORT', name: 'Seed', model: 'Seed-2.1-Turbo', portrait: 'portraits/halfbody_seed.png', hero: '娜美 · 唤潮鲛姬'},
  ],
};
