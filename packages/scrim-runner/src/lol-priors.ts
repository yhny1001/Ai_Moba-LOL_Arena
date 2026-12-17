import { readFileSync } from 'node:fs';
import { DEFAULT_LOL_PATCH, LolSnapshotSchema, SKILL_SLOTS } from '@arena/protocol';
import type { LolChampionSpec } from '@arena/protocol';
import { M1_ARCHETYPES } from '@arena/sandbox';

type Snapshot = ReturnType<typeof LolSnapshotSchema.parse>;
let snapshot: Snapshot | undefined;
export function frozenLolSnapshot(): Snapshot {
  const url = new URL('../../hero-catalog/data/lol-patch-' + DEFAULT_LOL_PATCH + '.snapshot.json', import.meta.url);
  return snapshot ??= LolSnapshotSchema.parse(JSON.parse(readFileSync(url, 'utf8')));
}

export const CHAMPION_SDK_MECHANICS: Readonly<Record<string, string>> = Object.freeze({
  // M1 Star Roster + Updated Two-Stage Lifecycle
  darius: 'E 拉回破甲接普攻与 W 重置，走位打外圈 Q 回血叠 enemy.marks.hemorrhage；满 5 层触发血怒巨额加 AD，R 按层数放大真伤且斩杀刷新。',
  malphite: '脱战生成花岗岩护盾；Q 偷移速，W 重置普攻并顺劈加护甲，E 减敌方攻速（enemy.marks.ground_slam），R 不可阻挡群体击飞可接亚索 R。',
  aatrox: '三段 Q（skill.stage 0..2）甜点距离逐段递变击飞增伤，E 可在 Q 施法中微调落点并提供全能吸血，R 大灭加速加 AD 且参与击杀延长并恐惧附近小兵。',
  lee_sin: '每次施法充能 2 刀疾风骤雨加攻速回能量；Q1 命中挂 enemy.marks.lee_sin_q 后可 Q2 斩杀飞踢，W1 摸队友/守卫位移获盾，R 猛龙摆尾击退并沿途击飞。',
  pyke: '额外生命转化为 AD，脱战脱离敌方视野快速回复灰血；Q 点按减速/蓄力钩回，E 留魅影延迟回拉眩晕，R 十字斩杀阈值内无视护盾处决并发放赏金刷新再施放。',
  yasuo: '移动积攒剑意护盾且暴击率翻倍；Q3 吹风，W 风墙挡弹，E 踏前斩穿兵突进，任意敌将 airborneTicks > 0 时可接 R 狂风绝息斩获额外护甲穿透。',
  orianna: 'Q/E 操控魔偶位置（sense.companions {kind:"orb"}），W 加速/减速场与 R 冲击波聚怪击飞均以魔偶当前坐标为圆心；普攻同一目标叠发条协奏额外魔伤。',
  zed: '对 <50% 生命目标普攻附最大生命魔伤（内置冷却）；W1/R1 留下影分身（sense.companions {kind:"shadow"}）同步复制 Q/E 并在二段窗口内支持无目标换位，R 记录期间总伤害到期引爆。',
  vayne: '朝敌将移动加速；Q 翻滚强化普攻，连续 3 次攻击同一目标引爆圣银弩箭最大生命真伤，E 恶魔审判击退若撞不可行走墙体（!nav.isWalkable）则额外眩晕；R 强化 Q 进隐身。',
  caitlyn: '普攻叠爆头（草丛内双倍叠层），W 夹子或 E 绳网后跳命中敌将立即获得超远距离强化爆头普攻；R 让子弹飞锁定引导期间可被其他敌将挡在弹道上拦截。',
  thresh: '附近敌军阵亡掉落灵魂永久加护甲与 AP；Q1 钩中束缚拉扯并可按 Q2 飞身（dash_to_mark），W 投出灯笼（sense.companions {kind:"lantern"}）套盾救援友军，E 厄运钟摆推/拉打断突进。',
  lux: '技能命中挂光芒印记，普攻或 R 终极闪光引爆额外魔伤；Q 穿透禁锢 2 目标；E1 投出光球（飞行途中按 E2 预约落地即爆，不会半空提前炸），落地展开减速场，按 E2 引爆后按 on_finish 起算冷却。',

  // Ground Pickups & Deployable Micro (sense.companions)
  draven: 'Q 强化普攻命中后在飞斧反弹落点生成 sense.companions {kind:"orb", variant:"spell_shard", radius:110}；到期前走入 <=110 码自动接斧重置 Q、刷新 W 血性冲刺冷却并叠 self.stacks.adoration，击杀敌将兑现崇拜额外赏金。',
  zac: '技能命中敌方在附近弹出粘液块 sense.companions {kind:"orb", variant:"spell_shard", radius:115}；扎克走入回复最大生命并缩减 W 冷却（敌方英雄踩中销毁）；致命伤且被动就绪时分裂 4 块 variant:"spirit" 细胞 6s 后聚拢重生。',
  dr_mundo: '被动免除首次定身/位移硬控，扣除当前生命并在附近弹出化学罐 sense.companions {kind:"orb", variant:"spell_shard", radius:120}；蒙多走入回复最大生命并大幅缩减被动冷却（敌方英雄踩中销毁）。',
  zoe: '敌方施放召唤师技能/主动装或气球兵(minions[].spellShardCarrier)阵亡掉落法术碎片 sense.companions {kind:"orb", variant:"spell_shard"}，走入拾取装填 W（self.stacks.spellShard=1）；Q1→Q2 按飞行距离增伤；E 困倦后昏睡，首击唤醒附加真伤。',
  xayah: '施放技能获最多 5 发锐切穿透普攻并在终点留下羽毛 sense.companions {kind:"orb", variant:"spell_shard"}（持续 6s）；施放 E 倒钩召回场上所有自身羽毛对沿途敌人造成伤害，同一目标吃满 >=3 羽触发禁锢；R 跃空不可选中并扇形撒羽。',
  zyra: '被动周期在附近刷种子 sense.companions {kind:"orb", variant:"brush"}，W 主动充能播种；Q 或 E 命中区域扫过种子时立即将其催化为远程荆棘喷射者或近程藤蔓鞭击者植物炮台自动攻击敌人，R 狂野生长强化范围内植物攻速与血量。',
  belveth: '参与击杀敌将或史诗野怪在原地留下虚空珊瑚 sense.companions {variant:"void_coral"}，走近 <=500 码施放 R 吞噬珊瑚对周围造成已损生命真伤并进入真形态（加射程、血量、脱战移速与穿墙 Q）。',
  senna: '对敌将双次攻击或单位阵亡收集黑雾 self.stacks.mist，每 20 层永久提升普攻与 Q 射程、攻击力及暴击率（溢出暴击转生命偷取）；Q 可选友军/敌军/守卫治疗兼伤害。',

  // Directional, Ring, Heat & Combo-Alternation Micro
  fiora: '可见敌将暴露破绽 enemy.marks.fiora_vital（.payload 指示象限 0:北/+y, 1:东/+x, 2:南/-y, 3:西/-x）；R 无双挑战挂 enemy.marks.fiora_r_vitals（.payload 为 4 位剩余象限位掩码 1..15）。从对应象限扇区（相对目标方向与法线点积 >=0.35）用普攻/Q/E 命中触发最大生命真伤、回血与加速，打穿 R 全部 4 破绽或目标阵亡展开群体回血阵；W 劳伦特心眼刀格挡一切伤害与硬控，若格挡硬控则反晕目标。',
  akali: '技能命中敌将在目标处展开 500 码潜龙印圆环（未出圈时圆心坐标暴露在 self.stacks.akali_ring_x 与 self.stacks.akali_ring_y，朝环外走获移速加成）；跨出 >=500 码圆环激活 self.stacks.swinging_kama_until（+125 射程、朝敌加速、下发普攻附高额魔伤并回 15 能量）；E1 后跳投掷手里剑命中标记后可按 E2 全图突进；R1 越过敌将后须等 R.recastReadyAt（2.5s=50t 最小锁定期）才可按 R2 斩杀冲刺。',
  rumble: 'self.resource 为热量(0..100)：50..99 危险温度区使 Q/W/E 获得 50% 强化效果；热量达 100 触发 5.25s 过热自沉默（期间禁放技能，但获得攻速加成且普攻附带目标最大生命百分比魔法伤害）。',
  samira: '普攻与技能交替命中敌将（不可与上一击同源，记录于 self.stacks.samira_last_source：1=普攻, 2=技能）叠加风格评级 self.stacks.style（0..6 对应 E→S，每层加移速，近战距离附已损生命魔伤）；W 两段旋风拦截飞行物；E 突进参与击杀刷新；仅当 self.stacks.style >= 6（S 评）时解锁 R 炼狱扳机。',
  graves: '双发霰弹弹仓（self.mana 为当前子弹 0..2，普攻发射 4 弹丸扇形可被前排单位/建筑阻挡并击退普通野怪，打空自动装填）；E 突进立即补 1 发子弹并叠 self.stacks.true_grit（最多 8 层护甲）；W 烟幕弹令 250 码圈内敌将陷入近视（视野缩至 250 码且减速）。',
  sett: '普攻左右重拳交替（右拳 8 倍攻速并附额外物理伤害），按已损生命比例提升基础回血；挨打积攒豪意值 self.resource，W 蓄意轰拳将全部豪意转为护盾并在中心线打出高额真伤。',
  camille: '普攻敌将按其主伤害类型获自适应物理/魔法护盾；Q1 加速后等强化窗口打真伤 Q2；E1 必须瞄准不可行走墙体（!nav.isWalkable）钩墙挂壁，挂墙二段窗口内再朝敌将按 E2 远距扑击眩晕并获高额攻速（on_finish 起算冷却）。',

  // Moving-Missile Recasts (trackMissile), Lockouts (recastReadyAt) & Auto-Pulls
  lissandra: '敌将阵亡在原地生成冰封奴仆 sense.companions {kind:"shadow", variant:"spirit"} 自动追敌减速 4s 后高伤自爆；Q 命中首目标向后碎裂延伸至 850 码；W 瞬发周围禁锢；E1 发射 1.25s 平滑减速冰爪（实时位置见 sense.companions {kind:"shadow"}），在 E.recastUntil 内按 E2 瞬移至冰爪当前实时坐标并按 on_finish 起算冷却；R 对敌施放 1.5s 眩晕，对自己施放（targetUnitId=self.id）进入 2.5s 无敌凝滞并按已损生命高额回血，均展开 550 码黑冰减速场。',
  anivia: '致命伤且被动就绪时变形寒霜冰蛋 6s 破壳复活；Q1 发射穿透冰球（实时位置见 sense.activeSkillshots 中自身 P02 弹道），过 Q.recastReadyAt(3t) 后按 Q2 在冰球当前实时坐标引爆范围眩晕并挂冰冻（on_finish 起算冷却）；W 生成实体冰墙阻挡路径；E 寒霜刺骨命中被 Q 眩晕或满大招冰冻目标造成双倍暴击魔伤。',
  gragas: '施放技能周期回复最大生命；Q1 滚出酒桶（飞行途中按 Q2 仅预约落地即爆），落地后在地面最多发酵 2.0s 将伤害与减速线性放大至 150%，按 Q2 引爆后按 on_finish 起算冷却；E 肉弹冲击碰撞首目标击飞减冷却；R 爆破酒桶范围击退。',
  ornn: '被动提升额外护甲/魔抗/生命；Q 延迟升起熔岩柱；W 不可阻挡喷火与 R 均挂 enemy.marks.ornn_brittle（易碎），奥恩下次普攻易碎目标触发重锤击退与最大生命百分比魔伤（硬控亦可引爆易碎并延长控制时长）；E 撞击地形或熔岩柱范围击飞；R1 从 2200 码远端唤来火羊，等火羊奔入奥恩身边 <=440 码解锁窗口时朝目标方向按 R2 头槌顶羊折返击飞。',
  jax: '普攻叠 self.stacks.relentless_assault（最高 8 层攻速）；Q 跳斩可跳友/敌/守卫；E1 开启 2.0s 普攻全闪避与 25% 范围减伤（每闪避一次普攻叠 self.stacks.counter_strike_dodges 增伤 20%，最高 +100%），须满 E.recastReadyAt（1.0s=20t 最小锁定期）才可按 E2 提前震晕，收口后按 on_finish 转冷却。',
  sion: '击杀单位永久加最大生命；W1 开启护盾须满 W.recastReadyAt（3.0s=60t 锁定期）才可按 W2 主动引爆百分比魔伤（护盾被打破立即关闭二段）；阵亡后触发死亡荣耀尸变复活狂暴加速，普攻附 10% 目标最大生命物理伤害。',
  riven: '每次施法充能 self.stacks.runic_blade（上限 3 层）使普攻附额外物理伤害；Q 三段折翼之舞（Q3 穿小墙击飞）；R1 放逐之锋提升 20% 总 AD 与攻击/技能距离，过 R.recastReadyAt（0.5s=10t）后解锁 R2 疾风斩按目标已损生命放大斩杀。',
  swain: '定身/拉拽敌将或附近敌将阵亡收集魂屑 self.stacks.soul_fragments 回血并永久 +12 最大生命；E1 恶魔之手飞出最远端折返爆炸禁锢目标，禁锢命中后动态开启 E2 二段将所有被禁锢敌将朝乌鸦拉拽；R 恶魔升华持续吸血。',
  leblanc: '生命跌破 40% 触发 1s 隐身并生成持续 8s 的镜像分身（内置冷却）；Q 挂印记由下个技能引爆；W1 魔影迷踪突进留下回城魔印，过 W.recastReadyAt(4t) 后 4s 内可按 W2 无目标瞬回原点；R 故技重施复制技能。',
  renekton: '怒气 self.resource >= 50 时自动消耗 50 怒气强化 Q 高额回血、W 三连击破盾长晕或 E2 碎甲；E1 横冲命中任意非建筑敌方单位后解锁 4s 内 E2 直撞。',
  amumu: '被动使受阿木木攻击的目标吃到的所有魔法伤害额外附带 10% 真实伤害；Q 绷带牵引拥有 2 层充能（3s 充能间隔），命中目标自动飞身拉近并眩晕（一段自动位移，无需按二段）；E 被物理普攻命中缩减冷却。',
  nautilus: '被动首刀对每个目标造成额外物理伤害并定身（内置冷却）；Q 疏通航道命中敌方时双方对半拉近，若钩中不可行走墙体（!nav.isWalkable）则将泰坦拉至墙边并返还 50% 冷却与法力（一段自动位移）。',
  leona: '技能命中为敌人挂日光印记供友军伤害引爆额外魔伤；W 日蚀获高双抗减伤延迟爆炸；E 天顶之刃穿透路径敌人并自动冲刺至最后一名命中的敌方英雄身后禁锢（一段自动位移）。',
  jarvan_iv: '被动战争律动对目标首刀附带当前生命百分比物理伤害；E 德邦军旗提供范围攻速光环，Q 巨龙撞击刺穿己方军旗时自动将皇子拉向军旗并沿途全部击飞（EQ 二连）且破甲；R 天崩地裂环形地形框人。',

  // Stack Evolutions & Behavioral CC (Charm / Fear / Berserk / Sleep)
  syndra: '升级与对敌将技能连击收集怒气碎片 self.stacks.transcendent_splinters：40 层 Q 获 2 层充能，60 层 W 附额外真伤，80 层 E 弱者退散锥形加宽并减速，100 层 R 斩杀 <15% 生命敌将，120 层 +15% 总 AP。',
  smolder: '技能命中敌将或 Q 超级灼热龙息击杀单位叠加龙之研习 self.stacks.dragon_practice：25 层 Q 变为范围溅射爆炸，125 层向目标身后分裂额外弹幕，225 层附带目标最大生命持续真伤灼烧并直接处决低血线敌将。',
  viktor: '补刀、炮车与参与击杀收集海克斯碎片 self.stacks.hex_fragments：每满 100 层依次自动进化 Q（加速与双倍护盾）、W（基础技能均附减速）、E（死亡射线轨迹延迟触发二段余震爆炸），满 300 层进化 R 混乱风暴移速加快。',
  kayn: '伤害近战敌将攒暗裔能量、伤害远程敌将攒暗影能量，攒满自动进化：暗裔化身(self.stacks.kayn_form=1)技能造成伤害按最大生命百分比并转化为高额治疗且 W 附击飞；暗影刺客(self.stacks.kayn_form=2)脱战进场前 3s 所有伤害额外附加高比例魔法伤害。',
  pantheon: '普攻与施法叠矢志不退 self.stacks.mortal_will（上限 5 层），满 5 层时下次 Q（高额额外伤害与斩杀）、W（跃击眩晕后自动接三连击叠回 3 层）或 E（护盾冲刺完成后获双抗与爆发加速）消耗层数获得强化。',
  sona: '施放基础技能叠能量和弦 self.stacks.power_chord（满 3 层强化下次普攻，按最后施放的 Q/W/E 分别附额外爆发伤害、降低目标输出或施加减速）。',
  seraphine: 'self.stacks.echo_counter 满 2 时（出门与回泉水自动预充至 2）下次基础技能自动触发双重回响施放（W 在自身已有护盾时触发群体已损生命治疗）；施法为附近友军叠音符 self.stacks.seraphine_notes 增加下次普攻射程与魔伤；E 对减速目标禁锢、对定身目标眩晕；R 炫音返场触碰友方或敌方英雄均自动延伸 +1200 射程并施加魅惑（敌将以 -65% 移速无害走向施法者）。',
  sejuani: '脱战获免减速高双抗冰霜护甲；猪妹与附近近战友军普攻及 W 为目标叠 enemy.marks.sejuani_frost，叠满 4 层才可对目标施放 E 永冻眩晕，冰冻目标被猪妹下次攻击敲碎造成目标最大生命百分比魔法伤害。',
  ahri: '参与击杀敌将触发摄魂夺魄回血，若处于 R 灵魄突袭窗口内还额外延长持续时间并补 +1 段突进次数；Q 欺诈宝珠去程魔伤返程真伤；E 魅惑妖术命中敌将施加魅惑（charmedTicks：打断读条并以 -65% 移速走向阿狸）。',
  rakan: '周期生成异色羽裳护盾；W 盛大登场延迟范围击飞；E 轻舞成双护盾突进友军；R 惊鸿过隙开启 4s 加速，期间触碰每名敌人造成魔伤并施加魅惑（-65% 移速走向洛），首次触碰敌将额外爆发 +75% 移速。',
  renata_glasc: '普攻为目标挂 enemy.marks.renata_leverage 百分比魔伤并供友军引爆二段伤害；W 及时救难提升攻速移速并在致死时延缓死亡、期间参与击杀复活；R 恶意收购发射 500 宽化学波令命中敌将陷入狂暴（berserkedTicks：+100% 攻速，强制优先追击并普攻其身边最近的自家队友，击杀归属烈娜塔）。',
  hecarim: '被动按当前额外移速比例转化为额外 AD；Q 暴走命中叠层缩减 CD 增伤；E 毁灭冲锋加速击退；R 暗影冲击不可阻挡冲至目标点，按实际冲锋距离对终点 315 范围敌人施加 0.75..2.0s 恐惧（fearedTicks：-60% 移速背向逃跑）。',
  lillia: '技能命中挂 enemy.marks.dream_dust 造成 3s 最大生命百分比魔伤并持续治疗莉莉娅，Q 外圈附真实伤害；对带梦尘的敌将施放 R 夜阑谣施加 1.5s 渐强困倦减速后进入 2.0..2.5s 昏睡，昏睡期间被友方非周期伤害攻击立即惊醒并引爆高额额外魔法伤害。',
  ezreal: '技能命中叠咒能高涨 self.stacks.rising_spell_force（最高 5 层攻速）；Q 秘术射击命中任意目标使全部技能（含 Q/W/E/R）剩余冷却缩减 1.5s，并可引爆 W 精华跃动印记返还法力。',
  zeri: '移动与施法积蓄电荷 self.stacks.charge_pct（满 100 时普攻附带目标最大生命百分比魔伤），获得护盾时爆发加速；E 翻越地形时获得穿透整条直线的强化弹道。',
});

export function championSdkMechanicsBlock(slugs: Iterable<string>): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const raw of slugs) {
    const slug = raw.trim().toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const spec = CHAMPION_SDK_MECHANICS[slug];
    if (spec) lines.push(`- \`${slug}\`: ${spec}`);
  }
  if (!lines.length) return '';
  return ['【本席出场/对位英雄专属引擎 SDK 机制契约（真实可观测字段与物理规则）】', ...lines].join('\n');
}
const defaults = { Fighter:'juggernaut', Tank:'diver', Assassin:'assassin_shadow', Mage:'artillery_mage',
  Marksman:'hyper_adc', Support:'enchanter' } as const;
const brief = (value: string) => value.replace(/<[^>]+>/g,'').replace(/\s+/g,' ').slice(0,140);
export function lolPrior(h: LolChampionSpec) {
  if (!h.lolPatch && !h.lolChampionKey) return undefined;
  const official = frozenLolSnapshot().champions.find(
    s => s.slug === h.slug || s.key === h.lolChampionKey || s.id === h.lolChampionKey);
  const samePatch = !h.lolPatch || h.lolPatch === DEFAULT_LOL_PATCH ? official : undefined;
  const star = (official?.slug ?? h.slug) as keyof typeof M1_ARCHETYPES;
  return {
    season: 'S' + (h.lolPatch ?? DEFAULT_LOL_PATCH).split('.')[0], patch: h.lolPatch ?? DEFAULT_LOL_PATCH,
    slug: h.slug, name: samePatch?.name ?? h.name,
    englishId: official?.id ?? (h.lolChampionKey && !/^\d+$/.test(h.lolChampionKey) ? h.lolChampionKey : h.slug),
    lolChampionKey: h.lolChampionKey, resourceType: h.resourceType ?? samePatch?.resourceType ?? 'mana',
    archetype: h.archetype ?? M1_ARCHETYPES[star] ?? defaults[h.class],
    synergy: CHAMPION_SDK_MECHANICS[h.slug] ?? CHAMPION_SDK_MECHANICS[star],
    passive: brief(samePatch?.passive.description ?? h.kit.passive.description),
    skills: SKILL_SLOTS.map(slot => {
      const s = h.kit[slot];
      return { slot, name: samePatch?.spells[slot].name ?? s.name,
        features: s.primitives.map(p => 'markId' in p ? p.kind + '/' + p.markId :
          'followup' in p ? p.kind + '/' + p.followup.kind : 'companionKind' in p ? p.kind + '/' + p.companionKind : p.kind),
        recastWindowTicks:s.recastWindowTicks, charges:s.charges, resetsAutoAttack:s.resetsAutoAttack };
    }),
  };
}
