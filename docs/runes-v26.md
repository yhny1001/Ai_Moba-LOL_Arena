# AI MOBA Arena 符文系统（LoL Wiki V26.24 还原）

- **权威数据源**：League of Legends Wiki（`Template:Rune data <Name>`、Notes、Patch History、Rune page shard table、Substitutions），当前基线版本 **`V26.24`**（`LOL_RUNES_PATCH = '26.24'`）。
- **机器可读表与代码生成**：原始提取表见 [`docs/runes-v26.json`](./runes-v26.json)，经 [`scripts/gen-rune-values.mjs`](../scripts/gen-rune-values.mjs) 生成 [`packages/protocol/src/rune-values.generated.ts`](../packages/protocol/src/rune-values.generated.ts)。
- **仿真约定**：`20 Hz` 确定性引擎（`1 tick = 50 ms`），距离与 LoL 单位 `1:1`，比例采用整数基点 `bps`（`10000 = 100%`），逐级连续小数采用 `×1000` 整数 `*Milli`。

---

## 1. 五系 62 颗符文总览（17 基石 + 45 小符文）

> 注：中文名标注 `*` 者为按国服常见译名补充、尚未经国服官网文本逐条核对的条目；所有英文名与数值均按 Wiki V26.24 模板编码。

### 精密 Precision

| 行位 | ID | 英文名 | 中文名 | 核心机制 / 数值摘要 |
| --- | --- | --- | --- | --- |
| 基石 | `press_the_attack` | Press the Attack | 强攻 | 4s 内普攻同一英雄 3 次触发 `40–160` 自适应伤害，增伤 `8%` 至脱离与英雄交战 `5s`（`6s` 冷却） |
| 基石 | `lethal_tempo` | Lethal Tempo | 致命节奏 | 普攻英雄叠最多 6 层（`6%/4.8%` 攻速/层，满层 `36%/28.8%`），满层普攻附带 `9–30 / 6.003–20.01`（受额外攻速加成）自适应伤害，到期按 `0.3s` 逐层衰减 |
| 基石 | `fleet_footwork` | Fleet Footwork | 迅捷步法 | 移动每 `25` 单位 +1 充能、普攻 +6（上限 100），满层普攻治疗 `15–160 / 9–96 (+10%/6% 额外AD, +5%/3% AP)`（对小兵 `15%`）并加速 `20%/15%` 持续 `1s` |
| 基石 | `conqueror` | Conqueror | 征服者 | 普攻近战 2/远程 1、技能等 2 层（同施法实例每 `4s` 至多 1 次），最多 12 层，每层 `1.8–4` AP / `1.08–2.4` AD，满层治疗造成伤害的 `8%/5%` |
| 第1行 | `absorb_life` | Absorb Life | 吸取生命力* | 击杀任意敌方单位治疗 `1–23`（L1–18） |
| 第1行 | `triumph` | Triumph | 凯旋 | 参与击杀英雄 `1s` 后治疗 `2.5%` 最大生命 + `5%` 已损失生命，额外 `+20` 金币 |
| 第1行 | `presence_of_mind` | Presence of Mind | 气定神闲 | 参与击杀 `1s` 后回 `15%` 最大法力/能量；伤害英雄回 `6–44 / 4.8–35.2` 法力或 `6` 能量（`8s` 冷却） |
| 第2行 | `legend_alacrity` | Legend: Alacrity | 传说：欢欣 | 基础 `3%` 攻速，每层传说（每 `100` 点数 1 层，最多 10 层）`+1.5%`（满 `18%`） |
| 第2行 | `legend_haste` | Legend: Haste | 传说：急速* | 每层传说 `+1.5` 基础技能（Q/W/E）急速，最多 10 层（满 `15`） |
| 第2行 | `legend_bloodline` | Legend: Bloodline | 传说：血统 | 每层传说 `+0.45%` 生命偷取，最多 15 层（满 `6.75%`），满层额外 `+85` 生命值 |
| 第3行 | `coup_de_grace` | Coup de Grace | 致命一击 | 对生命值 `< 40%` 英雄造成伤害 `+8%`（惩戒除外） |
| 第3行 | `cut_down` | Cut Down | 砍倒 | 对生命值 `> 60%` 英雄造成伤害 `+8%`（惩戒除外） |
| 第3行 | `last_stand` | Last Stand | 坚毅不倒 | 自身生命 `< 60%` 起对英雄增伤 `5%–11%`（`< 30%` 满额 `11%`） |

### 主宰 Domination

| 行位 | ID | 英文名 | 中文名 | 核心机制 / 数值摘要 |
| --- | --- | --- | --- | --- |
| 基石 | `electrocute` | Electrocute | 电刑 | 3s 内（首层起不刷新）3 次独立命中同一英雄，`0.25s` 后落雷造成 `70–240 (+10% 额外AD + 5% AP)` 可变伤害（`20s` 冷却） |
| 基石 | `dark_harvest` | Dark Harvest | 黑暗收割 | 对 `< 50%` 生命值英雄造成 ≥2 伤害触发 `30 + 11×灵魂 (+10% 额外AD + 5% AP)` 自适应伤害，`1.75s` 后收割灵魂；`35s` 冷却，参与击杀重置为 `1s`；冷却外他杀记功亦收割 |
| 基石 | `hail_of_blades` | Hail of Blades | 丛刃 | 普攻英雄强化 3 次（重置普攻最多再 +2），提供 `90%/60%` 攻速、放开攻速上限至 `90/s`、附带 `2–20 (+12% 额外AD + 10% AP)` 真实伤害（结束后 `10s` 冷却） |
| 第1行 | `cheap_shot` | Cheap Shot | 恶意中伤 | 对已受控英雄造成 `10–45` 额外真实伤害（`4s` 冷却） |
| 第1行 | `taste_of_blood` | Taste of Blood | 血之滋味 | 伤害英雄治疗 `16–40 (+10% 额外AD + 5% AP)`（`20s` 冷却，满血不触发） |
| 第1行 | `sudden_impact` | Sudden Impact | 猛然冲击 | 位移、闪烁或脱离潜行后 `4s` 内伤害英雄造成 `20–80` 额外真实伤害（`10s` 冷却） |
| 第2行 | `sixth_sense` | Sixth Sense | 第六感* | 靠近 `900` 内未追踪敌方守卫自动标记；11 级起真视显形 `10s`（`250s` 冷却） |
| 第2行 | `grisly_mementos` | Grisly Mementos | 骇人战利品* | 参与击杀获 1 层纪念品（上限 18），每层 `+6` 饰品急速（满 `108`） |
| 第2行 | `deep_ward` | Deep Ward | 深入守卫* | 敌方野区（9 级起含河道）守卫 `+1` 生命值并延长 `30–45s`（图腾 `45–150s`） |
| 第3行 | `treasure_hunter` | Treasure Hunter | 寻宝猎人 | 每个独特英雄击杀获得 `50 + 20×层数` 金币（上限 5 层，合计 `450`） |
| 第3行 | `relentless_hunter` | Relentless Hunter | 无情猎手 | 脱战 `5s` 后每层赏金猎人 `+8` 固定移速（满 `40`） |
| 第3行 | `ultimate_hunter` | Ultimate Hunter | 终极猎人 | 基础 `+6` 大招急速，每层赏金猎人 `+5`（满 `31`） |

### 巫术 Sorcery

| 行位 | ID | 英文名 | 中文名 | 核心机制 / 数值摘要 |
| --- | --- | --- | --- | --- |
| 基石 | `summon_aery` | Summon Aery | 召唤：艾黎 | 伤害英雄造成 `10–50 (+10% 额外AD + 5% AP)` 自适应伤害；援护友军提供 `20–100 (+10% 额外AD + 5% AP)` 护盾（`2.5s`）；往返与停留按距离和等级计算 |
| 基石 | `arcane_comet` | Arcane Comet | 奥术彗星 | 技能/宠物伤害英雄 `0.8s` 后对 `140` 半径造成 `15–100 (+10% 额外AD + 5% AP)` 伤害，按距离最高翻倍（V26.09 已移除减冷却，冷却 `20–8s`） |
| 基石 | `stormraiders_surge` | Stormraider's Surge | 风暴掠夺者之涌* | V26.09 取代 `phase_rush`；`3s` 内对同一英雄造成其最大生命 `25%` 伤害，获 `48%/36%` 移速与 `50%` 减速抵抗持续 `4s`（冷却 `20–10s`） |
| 基石 | `deathfire_touch` | Deathfire Touch | 死火之触* | 技能/宠物伤害灼烧目标（`4s` 单体 / `2s` 范围 / `1s` 持续或宠物），每 `0.5s` 造成 `1.5–6 (+3.5% 额外AD + 1.25% AP)` 魔法伤害，持续满 `3s` 后伤害 `+75%` |
| 第1行 | `axiom_arcanist` | Axiom Arcanist | 公理秘术师* | 大招增幅 `12%`（范围 `8%`）；参与击杀缩短大招当前冷却 `7%` |
| 第1行 | `manaflow_band` | Manaflow Band | 法力流系带 | 技能伤害英雄 `+25` 最大法力（`15s` 冷却，上限 `250`），满后每 `5s` 回复 `1%` 已损失法力 |
| 第1行 | `nimbus_cloak` | Nimbus Cloak | 灵光披风 | 施放召唤师技能获幽灵与 `15%/35%/45%`（按冷却分档，传送最高档）`2s` 衰减移速 |
| 第2行 | `transcendence` | Transcendence | 超然 | 5/8 级各 `+5` 技能急速；11 级起参与击杀缩短基础技能当前冷却 `20%` |
| 第2行 | `celerity` | Celerity | 迅捷 | 额外移速效果 `+7%`，另获 `+1%` 移速 |
| 第2行 | `absolute_focus` | Absolute Focus | 绝对专注 | 生命值 `> 70%` 时获 `3–30` AP（或 `1.8–18` AD）自适应之力 |
| 第3行 | `scorch` | Scorch | 焦灼 | 技能伤害英雄 `1s` 后额外 `20–40` 魔法伤害（`10s` 冷却） |
| 第3行 | `waterwalking` | Waterwalking | 水上行走 | 河道中 `+10` 固定移速与 `13–30` AP（或 `7.8–18` AD）；离河移速保持 `1s` 衰减窗口 |
| 第3行 | `gathering_storm` | Gathering Storm | 风暴聚集 | 每 `10` 分钟提升自适应之力：`AP = 4m(m-1)`（`AD = 0.6×`） |

### 坚决 Resolve

| 行位 | ID | 英文名 | 中文名 | 核心机制 / 数值摘要 |
| --- | --- | --- | --- | --- |
| 基石 | `grasp_of_the_undying` | Grasp of the Undying | 不灭之握 | 战斗中每秒 1 层（3s 刷新，4 层后保持 5s 强化窗），强化普攻造成 `3.5%/1.4%` 最大生命魔法伤害、治疗 `1.3%/0.52%` 最大生命并永久 `+5/+2` 生命值 |
| 基石 | `aftershock` | Aftershock | 余震 | 定身英雄后 `2.5s` 内获 `45 + 75%` 额外护甲/魔抗（上限 `80–150`），结束时对 `350` 半径造成 `25–120 (+8% 额外生命)` 魔法伤害（`20s` 冷却） |
| 基石 | `guardian` | Guardian | 守护者 | 守护 `350` 内友军或 `3s` 内指向援护对象；`2.5s` 内承受达 `50–165` 或致命伤害时双盾 `40–150 (+20% AP + 6% 额外生命)` 持续 `2s`（冷却 `75–40s`） |
| 第1行 | `demolish` | Demolish | 爆破 | V26.01 重做：普攻防御塔叠 3 层造成 `85/50 (+28%/20% 最大生命)` 额外物理伤害；同塔 `3s` 队伍共享锁、全局 `30s` 冷却 |
| 第1行 | `font_of_life` | Font of Life | 生命源泉 | 减速或定身英雄时治疗自己及 `1000` 内最受伤友军各 `10–50 / 7–35`（`20s` 冷却） |
| 第1行 | `shield_bash` | Shield Bash | 护盾猛击 | 获护盾后（持续至消失后 `2s`）下次普攻英雄造成 `5–30 (+2.5% 额外生命 + 15% 护盾量)` 自适应伤害 |
| 第2行 | `conditioning` | Conditioning | 调节 | `12:00` 后 `+8` 护甲/魔抗且总护甲/魔抗 `+3%` |
| 第2行 | `second_wind` | Second Wind | 复苏之风 | 受敌方英雄伤害后 `10s` 内回复 `4%` 已损失生命值 |
| 第2行 | `bone_plating` | Bone Plating | 骸骨镀层 | 受英雄伤害激活 `1.5s`，来自该英雄的后 3 次伤害各减少 `30–60`（含真实伤害，`55s` 冷却） |
| 第3行 | `overgrowth` | Overgrowth | 过度生长 | `1400` 内每阵亡 8 个敌方小兵或野怪永久 `+3` 生命值；15 层后生命值 `+3.5%` |
| 第3行 | `revitalize` | Revitalize | 复苏 | `+5%` 治疗与护盾强度；对 `< 40%` 生命值目标或自身 `< 40%` 生命时额外 `+10%` |
| 第3行 | `unflinching` | Unflinching | 坚定 | 受控制时及结束后 `2s` 内 `+10` 护甲与魔抗 |

### 启迪 Inspiration

| 行位 | ID | 英文名 | 中文名 | 核心机制 / 数值摘要 |
| --- | --- | --- | --- | --- |
| 基石 | `glacial_augment` | Glacial Augment | 冰川增幅 | 定身英雄发出 3 道 `700×80` 冰霜带持续 `3s + 定身时长`，减速 `20%`（随额外AD/AP/治疗护盾强度提高）且区域内敌人对己方队友伤害 `-15%`（`25s` 冷却） |
| 基石 | `unsealed_spellbook` | Unsealed Spellbook | 启封的秘籍 | `6:00` 起脱战 `5s` 可置换单次召唤师技能（`270s` 起每换不同技能 `-25s` 至 `120s`，须换 3 个不同技能才可复用；换后 `5s` 不可用、用后 `10s` 冷却；换惩戒伤害 `600/600/1000`） |
| 基石 | `first_strike` | First Strike | 先攻 | 先手命中英雄获 `10` 金币与 `3s` 先攻（额外 `7%` 真实伤害并按其 `50%/35%` 返金），先被打进入冷却（`25–15s`） |
| 第1行 | `hextech_flashtraption` | Hextech Flashtraption | 海克斯科技闪现罗网* | 闪现冷却 `> 2s` 时可蓄力 `1–2s`（移速为 0）替代闪现跳跃 `200–320` 单位并短暂加速 `50%`（`20s` 冷却；受击/中断 `10s` 冷却） |
| 第1行 | `magical_footwear` | Magical Footwear | 神奇之鞋 | `12:00`（每次参与击杀 `-45s`）免费获得鞋子，持有前禁止买鞋，拥有鞋子额外 `+10` 移速 |
| 第1行 | `cash_back` | Cash Back | 现金返还* | 购买传说装备（`tier === 'finished'`）返还 `7.5%` 金币，出售扣回 |
| 第2行 | `triple_tonic` | Triple Tonic | 三重药剂* | 3/6/9 级自动触发贪婪（`60s` 对小兵普攻 `+5` 真伤、到期 `+60` 金）、力量（`60s` `+25` AP / `+15` AD）、技巧（`+1` 技能点） |
| 第2行 | `time_warp_tonic` | Time Warp Tonic | 时间扭曲补药 | 服用生命/复用型药水额外立即治疗其总回复量的 `40%` |
| 第2行 | `biscuit_delivery` | Biscuit Delivery | 饼干配送 | `2:00 / 4:00 / 6:00` 自动消耗饼干：永久 `+30` 最大生命值并在 `5s` 内按已损失生命值回复 |
| 第3行 | `cosmic_insight` | Cosmic Insight | 宇宙洞悉 | `+18` 召唤师技能急速，`+10` 道具主动急速 |
| 第3行 | `approach_velocity` | Approach Velocity | 行近速率 | 朝 `1000` 内可见受移动限制敌人移动 `+7.5%` 移速；自己施加限制的目标 `+15%` 且无距离视野限制 |
| 第3行 | `jack_of_all_trades` | Jack of All Trades | 万事通* | 装备每提供 1 种不同属性 `+1` 技能急速（上限 10）；5/10 层额外 `+8/+20` 自适应 AP（或 `4.8/12` AD） |

---

## 2. 九项属性碎片（Stat Shards）

| 行 | ID | 中文名 | 数值 |
| --- | --- | --- | --- |
| 进攻 | `adaptive_force` | 适应之力 | `9` AP 或 `5.4` AD |
| 进攻 | `attack_speed` | 攻击速度 | `+10%` 额外攻速（`1000 bps`） |
| 进攻 | `ability_haste` | 技能急速 | `+8` 技能急速 |
| 灵活 | `adaptive_force` | 适应之力 | `9` AP 或 `5.4` AD |
| 灵活 | `move_speed` | 移动速度 | `+2.5%` 额外移速（`250 bps`） |
| 灵活 | `health_scaling` | 成长生命值 | `10 × 等级`（L1–18：`10–180`） |
| 防御 | `health` | 生命值 | `+65` 生命值 |
| 防御 | `tenacity_slow_resist` | 韧性与减速抵抗 | `+15%` 韧性与减速抵抗（`1500 bps`） |
| 防御 | `health_scaling` | 成长生命值 | `10 × 等级`（L1–18：`10–180`） |

---

## 3. 组页校验、自动替换规则与历史兼容

- **组页结构**（`RunePageSchema`）：
  - `primaryTree` + 属于该系的 `keystone` + `primary: [row1, row2, row3]`（每行 1 颗）。
  - `secondaryTree`（必须不同于 `primaryTree`）+ `secondary: [a, b]`（必须来自副系不同的两行）。
  - `shards: [offense, flex, defense]`（每行从对应 3 项中选 1）。
  - `SeatAssignment.runes` 缺省或非法时，由 `defaultRunePage` / `resolveRunePage` 按英雄定位、攻击距离与伤害类型生成确定性默认符文页，并同步修正 `keystone`。
- **自动替换规则**（`RUNE_SUBSTITUTION_RULES`，按 Wiki V26.06 顺序执行，且同栏位平替）：
  1. 无河道模式：`waterwalking -> scorch`
  2. 无建筑模式：`demolish -> font_of_life`
  3. 无守卫模式：`deep_ward / sixth_sense -> grisly_mementos`
  4. 无法力值英雄：`manaflow_band -> axiom_arcanist`
  5. 既无法力也无能量英雄：`presence_of_mind -> triumph`
  6. 无定身效果英雄（约里克特例视为无）：`aftershock -> grasp_of_the_undying`、`glacial_augment -> first_strike`
  7. 未装备闪现：`hextech_flashtraption -> cash_back`
  8. 特定英雄：`belveth` 的 `ultimate_hunter -> relentless_hunter`、`samira` 的 `ultimate_hunter -> treasure_hunter`、`elise / jayce / nidalee / zoe` 的 `axiom_arcanist -> nimbus_cloak`
- **历史 `phase_rush` 兼容**：
  - `phase_rush` 已于 V26.09 从游戏移除并由 `stormraiders_surge` 取代。
  - `LEGACY_KEYSTONE_ALIASES = { phase_rush: 'stormraiders_surge' }` 与 `KeystoneIdSchema` 的 `z.preprocess(normalizeLegacyKeystone, ...)` 确保历史草稿、战术纲领与旧回放 JSON 均可无崩溃解析并映射到 `stormraiders_surge`。

---

## 4. 近似清单（Approximations）

以下机制因当前 `rift-sim` 抽象粒度与 LoL 完整客户端存在差异，已在源码注释与本节明确列出，**不存在静默跳过**：

1. **死火之触（`deathfire_touch`）伤害形式判定**：引擎暂无独立的 AoE vs 单体或持续 DoT 伤害子标签，现按 `pet -> 20 tick`、`hit === 'spell'` 且 `(unitTarget || maxHits === 1) -> 80 tick`（单体）、其余 `spell -> 40 tick`（范围）、`hit === 'effect' -> 20 tick`（持续触发）映射。
2. **公理秘术师（`axiom_arcanist`）单体 vs 范围大招**：同上，`root?.slot === 'R'` 时以 `root.unitTarget` 区分 `12%`（单体）与 `8%`（其余范围大招），且只放大对敌方英雄的大招伤害（现有 `P17` 友军治疗/护盾链不走伤害增幅）。
3. **电刑（`electrocute`）与征服者（`conqueror`）同施法实例判重**：通过 `CastToken.credit` 与 `CastToken.conquerorAt` 在单次技能多段命中之间判重或施加 4s 锁；无 `CastToken` 的 `effect` 伤害统一共享一个 `conquerorEffectAt` 冷却锁。
4. **先攻（`first_strike`）0.25s 先手窗口**：未另设 5 tick 缓冲态；冷却就绪且尚未激活时被敌方英雄命中直接进入完整冷却，先命中敌方英雄则立即激活（与原先攻实现一致）。
5. **饼干配送（`biscuit_delivery`）与三重药剂（`triple_tonic`）消耗品**：引擎背包仅存放商城 `ItemId`，不占用独立消耗品栏位；饼干到点与药剂达级时立即自动使用并结算回复/属性/技能点（故无 5 金出售饼干分支）。
6. **现金返还（`cash_back`）出售扣回**：出售传说装备时按 `min(fx.cashBack, floor(price * 7.5%))` 扣回返还金币，假设该装备是在当前符文页期间购买。
7. **水上行走（`waterwalking`）离河衰减**：离开河道后在 `20 tick`（1s）衰减窗口内保持 `+10` 固定移速（每 `5 tick` 刷新一次状态签名），而非逐 tick 线性连续插值衰减。
8. **传说层数（`legend_*`）史诗野怪助攻范围**：击杀史诗野怪时以「击杀者及 `1400` 单位内存活友方英雄」近似参与击杀（`pointsEpicMonster = 100`）。
9. **冰川增幅（`glacial_augment`）区域几何**：从目标位置向施法者与至多 2 名 `700` 单位内最近存活友军各投射一条长度 `700`、半宽 `40`（总宽 `80`）的线段带状区域，使用 `segmentDistance2 <= (40 + HERO_COLLISION_RADIUS)^2` 判定。
10. **宇宙洞悉（`cosmic_insight`）道具急速范围**：`runeItemCooldown` 作用于主动道具冷却（`activate`）；被动装备内置冷却（如耀光/救生索/法术护盾）未接入道具急速。
11. **第六感（`sixth_sense`）追踪与显形**：守卫剩余时长对己方已暴露给 `sense.wards`；未追踪敌方守卫触发后在 `Deployable.trackedBy` 记录该阵营防止重复消耗冷却，且 11 级起通过 `Deployable.revealedSide / revealedUntil` 为己方提供 `10s` 真视显形。
12. **迅捷（`celerity`）7% 加成方式**：对非基础移速的所有额外固定移速（含装备固定移速）与额外百分比移速（含技能/召唤师/符文百分比）分别乘以 `1.07`（近似 LoL 三类移速分别放大，未复刻其加乘混算的已知客户端 bug）。
13. **海克斯科技闪现罗网（`hextech_flashtraption`）蓄力移动与中断**：在闪现剩余冷却 `> 40 tick` 时复用 `SUMMONER_1 / SUMMONER_2` 栏位进入蓄力（移速置 `0` 并计入 `channeling`），再次释放或蓄满 `40 tick` 施放，受伤或受控立即中断进入 `200 tick` 冷却；射程按 `200 + 40 * floor((channel - 20) / 6)` 推算（2s 最长蓄力约 `320` 单位）。
14. **万事通（`jack_of_all_trades`）属性统计**：统计英雄当前 `h.items` 中数值 `> 0` 的非零属性键数量作为不同属性种类数（上限 10）。
