import type {CalculateMetadataFunction} from 'remotion';
import type reportFile from '../../public/game2/data/g12_postgame_data.json';
import type {Role, Seat, Side} from '../game2/roster';
import {asset} from '../game2/graphics';

export type G12Report = typeof reportFile;
export type G12ReplayDetails = {
  matchId: string;
  tickRateHz: number;
  inventory: Record<Seat, (string | null)[]>;
  items: Record<string, {name: string; icon: string}>;
  banNames: Record<string, string>;
  soulTicks: number[];
  clutchTicks: number[];
};

export type G12Match = {report: G12Report; replay: G12ReplayDetails};
export type G12OutroProps = {
  match?: G12Match;
  stingerCutFrame?: number;
  endingStartFrame?: number;
  endingFrames?: number;
  muteDefaultAudio?: boolean;
};

export type G12Player = {
  seat: Seat;
  role: Role;
  name: string;
  model: string;
  portrait: string;
  hero: string;
};

export const g12Teams = {
  blue: {
    code: 'CNL',
    league: 'CHINA MODEL LEAGUE',
    emblem: 'identity/emblem_cn.png',
  },
  red: {
    code: 'AML',
    league: 'AMERICAN MODEL LEAGUE',
    emblem: 'identity/emblem_us.png',
  },
} as const;

export const g12MatchRoster: Record<Side, G12Player[]> = {
  blue: [
    {seat: 'B1', role: 'TOP', name: 'GLM', model: 'GLM-5.4', portrait: 'portraits/halfbody_glm.png', hero: '菲奥娜 · 无双剑姬'},
    {seat: 'B2', role: 'JUNGLE', name: 'Qwen', model: 'Qwen4-Max', portrait: 'portraits/halfbody_qwen.png', hero: '阿木木 · 殇之木乃伊'},
    {seat: 'B3', role: 'MID', name: 'DeepSeek', model: 'DeepSeek-V4.1-Flash', portrait: 'portraits/halfbody_deepseek.png', hero: '奥莉安娜 · 发条魔灵'},
    {seat: 'B4', role: 'ADC', name: 'Kimi', model: 'Kimi-K3.1-Pro', portrait: 'portraits/halfbody_kimi.png', hero: '艾希 · 寒冰射手'},
    {seat: 'B5', role: 'SUPPORT', name: 'Seed', model: 'Seed-2.1-Turbo', portrait: 'portraits/halfbody_seed.png', hero: '阿利斯塔 · 牛头酋长'},
  ],
  red: [
    {seat: 'R1', role: 'TOP', name: 'Gemini', model: 'Gemini-4-Neon', portrait: 'portraits/halfbody_gemini.png', hero: '格温 · 灵罗娃娃'},
    {seat: 'R2', role: 'JUNGLE', name: 'Grok', model: 'Grok-4.7', portrait: 'portraits/halfbody_grok.png', hero: '茂凯 · 扭曲树精'},
    {seat: 'R3', role: 'MID', name: 'Claude', model: 'Claude-Opus-5.5', portrait: 'portraits/halfbody_claude.png', hero: '崔斯特 · 卡牌大师'},
    {seat: 'R4', role: 'ADC', name: 'GPT', model: 'GPT-6.3-Astra', portrait: 'portraits/halfbody_gpt.png', hero: '凯特琳 · 皮城女警'},
    {seat: 'R5', role: 'SUPPORT', name: 'Muse', model: 'Muse-Spark-1.3', portrait: 'portraits/halfbody_muse.png', hero: '布隆 · 弗雷尔卓德之心'},
  ],
};

export const loadG12Outro: CalculateMetadataFunction<G12OutroProps> = async ({props, abortSignal}) => {
  const read = async <T,>(name: string): Promise<T> => {
    const result = await fetch(asset('data/' + name), {signal: abortSignal});
    if (!result.ok) throw new Error(name + ' returned HTTP ' + result.status);
    return result.json();
  };
  const [report, replay] = await Promise.all([
    read<G12Report>('g12_postgame_data.json'),
    read<G12ReplayDetails>('g12_replay_details.json'),
  ]);
  const stingerCutFrame = props.stingerCutFrame ?? 1976;
  const endingStartFrame = props.endingStartFrame ?? 2954;
  const endingFrames = props.endingFrames ?? 346;
  return {
    durationInFrames: endingStartFrame + endingFrames,
    props: {
      ...props,
      match: {report, replay},
      stingerCutFrame,
      endingStartFrame,
      endingFrames,
    },
  };
};
