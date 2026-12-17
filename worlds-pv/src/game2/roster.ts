export type Side = 'blue' | 'red';
export type Role = 'TOP' | 'JUNGLE' | 'MID' | 'ADC' | 'SUPPORT';
export type Seat = 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5';

export type Player = {
  seat: Seat;
  role: Role;
  name: string;
  portrait: string;
  hero: string;
  tag: string;
  kit: readonly string[];
};

export const teams = {
  blue: {code: 'CNL', league: 'CHINA MODEL LEAGUE', emblem: 'identity/emblem_cn.png'},
  red: {code: 'AML', league: 'AMERICAN MODEL LEAGUE', emblem: 'identity/emblem_us.png'},
} as const;

export const roster: Record<Side, Player[]> = {
  blue: [
    {
      seat: "B1", role: "TOP", name: "GLM", portrait: "portraits/halfbody_glm.png",
      hero: "垣极 · 天穹垒主", tag: "重装控场坦克",
      kit: ["常驻魔抗", "蓄力远射石桩", "正面挡弹拱墙", "拴链定身", "范围塌陷减速缚地"],
    },
    {
      seat: "B2", role: "JUNGLE", name: "Qwen", portrait: "portraits/halfbody_qwen.png",
      hero: "密蛾 · 锁城暗匠", tag: "穿墙真伤刺客",
      kit: ["普攻附真伤", "直线腕针", "部署自动射针匣", "立锁墙遮挡潜行", "穿墙突进+真伤斩杀刷新R"],
    },
    {
      seat: "B3", role: "MID", name: "DeepSeek", portrait: "portraits/halfbody_deepseek.png",
      hero: "烛衡 · 天火测算师", tag: "超远狙击法师",
      kit: ["周期延迟火斑", "穿透火线", "测角锁链定身", "后跃+挡弹镜盾", "预判轰炸+全图贯穿热束"],
    },
    {
      seat: "B4", role: "ADC", name: "Kimi", portrait: "portraits/halfbody_kimi.png",
      hero: "炭鸦 · 灰巷弹弓手", tag: "持续魔伤射手",
      kit: ["普攻溅射魔伤", "直线飞炭", "放反隐真视炭眼", "斜穿薄墙位移", "扇形减速火星+延迟引爆"],
    },
    {
      seat: "B5", role: "SUPPORT", name: "Seed", portrait: "portraits/halfbody_seed.png",
      hero: "万象 · 玄甲督军", tag: "跨区护盾开团辅",
      kit: ["受击爆发加甲", "扇形击退戟扫", "宽幅截弹塔盾", "冲阵锁链禁锢", "半图空降护友+震飞四周"],
    },
  ],
  red: [
    {
      seat: "R1", role: "TOP", name: "Gemini", portrait: "portraits/halfbody_gemini.png",
      hero: "铜角 · 叩城兽将", tag: "吸血重装战士",
      kit: ["受击减伤甲", "冲阵碾压", "延迟碎砖击飞", "加速重击吸血", "外环汲血横扫+升墙封路"],
    },
    {
      seat: "R2", role: "JUNGLE", name: "Grok", portrait: "portraits/halfbody_grok.png",
      hero: "雪递 · 霜线驿使", tag: "机动封路战士",
      kit: ["周期疾行加速", "直线冰筒投掷", "跃穿薄墙强普", "后翻风筝拉扯", "扇形沉默+冰障封退路"],
    },
    {
      seat: "R3", role: "MID", name: "Claude", portrait: "portraits/halfbody_claude.png",
      hero: "绮舆 · 天路绘师", tag: "全图支援法师",
      kit: ["常驻移速加成", "墨沼持续伤+缚地", "反隐界标+短墙", "穿薄墙划伤", "半图折跃护盾+震飞"],
    },
    {
      seat: "R4", role: "ADC", name: "GPT", portrait: "portraits/halfbody_gpt.png",
      hero: "回翎 · 回声巡猎者", tag: "潜行全图狙射手",
      kit: ["常驻移速提升", "穿透音矢", "潜行+留反隐信标", "反冲后翻拉开", "极窄全图贯穿声浪"],
    },
    {
      seat: "R5", role: "SUPPORT", name: "Muse", portrait: "portraits/halfbody_muse.png",
      hero: "磐钟 · 镇寺罗汉", tag: "沉默团控辅助",
      kit: ["受击结护盾", "扇形钟声沉默", "韧性免控推近敌", "余音连线禁锢", "巨钟坠地大范围击飞"],
    },
  ],
};
