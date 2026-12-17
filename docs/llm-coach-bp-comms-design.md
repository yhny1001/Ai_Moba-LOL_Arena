# 下一版本设计文档：LLM 主教练 BP 博弈与队内模拟语音通讯（Mic Check）

> **状态**：核心架构已实装落地（实现位于 `packages/scrim-runner/src/bp-war-room.ts`，已在 `worlds-s16-v5-coach-10bo5` 完成 9 轮真实 BO5 演训与 `bo1-r1～r4` 展示赛验证；实盘演训与运维流程见 [`evolution-training-sop.md`](./evolution-training-sop.md)）  
> **适用仓库**：`ai_moba_arena`（基于 S16 112 英雄体系、`role-pool.ts` Wiki 分路注册表与 `CoachPlaybook` 契约）  
> **红线约束**：严格遵守 `AGENTS.md` 红线三（主教练仅在赛前 BP 与战术部署阶段工作，进入 `tick 0` 后彻底闭麦；严禁跨队偷窥敌方源码或迷雾）与红线四（保留本地确定性桩教练，零密钥离线 100% 可跑）。

---

## 1. 设计背景与核心动机

当前十席选手采用「**基本功（通用引擎 + 10 原型）+ 有限英雄池（15 槽 `heroes/*.js` 专精 + 真实历史熟练度）**」三层代码进化体系，各模型已经分化出真实的绝活池、打法偏好与短板（例如偏向专精单核的席位 vs 偏向泛化英雄海的席位）。

现有本地规则主教练（`packages/hero-catalog/src/local-coach.ts`）已能稳定输出符合 LoL Wiki 分路规范、具备 AD/AP 与前排互补和可控赛场奇招的 5v5 阵容，但它无法做到两件事：
1. **读懂选手本版的隐性底牌与心态**：主教练只看到聚合战绩，不知道某席位这轮刚精修了哪位英雄的微操、上局对位被打爆的真实原因、或更倾向拿线权强侧还是抗压弱侧。
2. **呈现真实电竞 BP 室的博弈与反驳**：真实职业赛场中教练的判断并不总是对的——选手会据理力争要绝活、反对被康特的盲选、要求打野补前排控图，教练再做**采纳（`ADOPT`）**或**强硬否决（`OVERRIDE`）**。

本版本目标是在不拖慢比赛、不引爆 API 成本的前提下，引入 **1 名主教练 + 5 名选手大模型** 的赛前 BP 语音通讯系统，并同步接入前台 BP 演播室的「英雄麦克疯（Mic Check）」弹幕/字幕回放。

---

## 2. 信息隔离与权威护栏（反作弊 & 防抽象）

### 2.1 严格信息不对称契约

| 信息源 | 己方主教练 | 己方 5 名选手 | 敌方主教练 / 敌方选手 |
| :--- | :---: | :---: | :---: |
| 己方 5 席 `specialists.js` 绝活清单与最近进化摘要 | 可见 | 各自可见自身 | **严禁可见** |
| 己方队内 BP 语音室对话（`bpComms`） | 可见 | 仅己方可见 | **严禁可见** |
| 历史公开战绩、系列赛已打局数、全局 BP 锁定池 | 可见 | 可见 | 可见（公开侦察） |
| 敌方未公布源码 / 敌方当前语音频道 | **严禁可见** | **严禁可见** | 仅敌方可见 |

### 2.2 复用现有 Wiki 分路表作为硬护栏

LLM 主教练与选手提议**不靠模型凭空背诵 112 英雄分路**，而是直接复用 `packages/hero-catalog/src/lol/role-pool.ts` 提供的结构化能力：
- 传入每个可选候选英雄的 `primary / flex / pocket` 标签及 `JungleStyle`（`tank_control` / `bruiser_engage` / `ap_carry` / `marksman_carry` / `assassin_skirmish`）。
- 传入由 `bestPlacement` 与 `compositionGain` 计算出的实时队伍体检（空缺分路、AD/AP 占比、前排数、开团数）。
- **合法性校验**：任何提议或最终锁选都必须落在当前 `available` 合法池内，且默认拒绝 `off_role`（除非显式开启“实验奇招”开关且目标属于 `pocket` 层），彻底杜绝幻觉选出“阿卡丽打野”或已锁定的全局 BP 英雄。

---

## 3. BP 模拟通讯协议：三节点短回合博弈

为避免 20 步 BP 变成冗长闲聊（每局调用数十次、耗时过长），语音室聚焦在一局比赛最有火药味的 **3 个关键节点**：

### 节点 A · 赛前摸底与一轮定调（Step 0 → Round 1 Ban/Pick）
1. **5 席选手并发报状态卡**（1 轮并发轻量调用，或直读策略库自动摘要 + 一句请战台词）：
   - 上报本版最自信的 2–3 个绝活、本局倾向风格（如“想打上半区单带强侧”/“愿意拿坦野控图保下”）、以及明确希望 Ban 掉的克星。
2. **主教练批处理一轮 3 Ban + 一选方向**：
   - 结合敌方公开战绩侦察簿、己方选手报点与全局 BP 剩余池，单次输出首轮 3 个 Ban 位候选顺位与开局体系思路（含一句简短中文语音）。

### 节点 B · 二轮摇摆与康特位焦点交锋（最核心的「反驳教练」环节，Round 2 Pick / 第 4–5 选）
针对最容易产生战术分歧的 1–2 手关键选人（例如打野要补前排还是野核、上中 Counter 位要抗压还是拿绝活奇招），执行 **3 拍短回合通讯**：
1. **`PROPOSE`（教练提议）**：主教练给出首选英雄 A、备选 B、拟分配位置及 1 句理由（例如：“缺开团前排，上单锁奥恩抗压？”）。
2. **`PUSHBACK` / `ENDORSE`（1–2 名相关席位选手并发回应）**：
   - 使用该席位对应的**真实选手大模型**（如 USA 的 Gemini/Grok/Claude/GPT/Muse，CHN 的 GLM/Qwen/DeepSeek/Kimi/Seed）发言。
   - **破除“好好先生”机制**：选手 Prompt 注入其真实私密筹码（本席绝活池、上局被打爆的惨痛对位、本位置职责诉求），并显式规定：**若教练提议会导致对线被压烂、无法发挥自身代码强项或阵容缺关键要素，必须直接提出反驳（`PUSHBACK`）并给出合法替代英雄与理由**；若认同则简短附议（`ENDORSE`）或提出联动条件（如打野回应：“你拿青钢影，我补猪妹/蝎子扛前排”）。
3. **`LOCK`（主教练最终拍板）**：
   - 主教练阅读选手反馈后做出最终决策：`ADOPT`（采纳选手方案并调整分路/后续选人）或 `OVERRIDE`（否决选手、坚持团队阵容原案），输出最终锁选 `championId` 与一句拍板台词。

### 节点 C · 锁阵容后战术部署（Playbook 确认 → `tick 0` 闭麦）
- 阵容锁定后，主教练输出结构化 `CoachPlaybook`（强弱侧、先锋/小龙节奏、团战核心、针对装建议）并附一句战前动员；
- 队长或核心 C 位回一句确认（不改规则，仅作播报记录）；进入 `tick 0` 后主教练彻底退出实时控制。

---

## 4. 数据契约与模块边界草案

### 4.1 协议层（`packages/protocol/src/draft.ts`）

```ts
export const BpCommStanceSchema = z.enum([
  'BRIEF',      // 赛前摸底 / 选手请战
  'PROPOSE',    // 教练提议
  'ENDORSE',    // 选手附议 / 联动配合
  'PUSHBACK',   // 选手反驳教练并提替代方案
  'ADOPT',      // 教练采纳选手建议并锁选
  'OVERRIDE',   // 教练否决选手并坚持锁选
  'PLAYBOOK',   // 锁阵后战前战术部署
]);

export const BpCommMessageSchema = z.object({
  id: z.string(),
  step: z.number().int().min(0).max(21), // 0=赛前摸底, 1..20=BP步数, 21=Playbook动员
  side: SideSchema,
  speaker: z.union([z.literal('COACH'), SeatIdSchema]),
  modelId: z.string(),
  stance: BpCommStanceSchema,
  suggestedChampion: z.string().optional(),
  targetRole: LaneRoleSchema.optional(),
  text: z.string().max(160),             // 精炼中文语音字幕，供演播室直出
});
```

- 在 `LockedDraft` 或 `SeriesGameRecord` 中作为可选字段 `bpComms?: BpCommMessage[]` 落盘，**完全向后兼容既有回放与录像**。

### 4.2 调度层（`packages/scrim-runner/src/coach-comms.ts` 规划）

- 新增 `LlmVoiceRoomCoach` 实现现有 `EvolutionProvider` 的 `selectChampion` 与 `createPlaybook` 接口，内部组合：
  - **主教练通道**：独立可配置模型（可指定强推理或快模型），维护跨局记忆（`CoachScoutingBook`）。
  - **选手发言回调**：复用各席位已绑定的模型通道（或本地离线桩 `StubVoiceRoomCoach`），确保零密钥环境下也能生成结构化对话用于前端调试和单测。
  - **降级兜底**：任意单次 LLM 超时或非法输出自动回退到 `selectLocalRuleChampion`（Wiki 本地规则教练），保证 BO5 永不因 BP 网络抖动中断。

---

## 5. 成本与延迟控制预算

| 阶段 | 调用次数（单局/单队） | 并发方式 | 说明 |
| :--- | :---: | :---: | :--- |
| 赛前摸底（可选） | 0–5 次（极短输出） | 5 席并发 | 可通过配置开关控制，或直接由策略库摘要生成省去调用 |
| Ban 阶段 | 2 次（R1 批出 3 Ban + R2 批出 2 Ban） | 串行 | 相比逐手调用减少 60% 请求数 |
| Pick 阶段 | 3–5 次教练 + 2–4 次关键手选手反驳 | 选手并发 | 仅在关键摇摆/康特手触发队内争论 |
| Playbook | 1 次 | 与锁阵合并 | 直接产出 `CoachPlaybook` JSON + 动员台词 |
| **单局合计** | **~8–12 次短上下文调用 / 队** | — | 提示词仅传结构化候选摘要（不传 JS 源码），单局耗时可控在 15–25 秒内 |

---

## 6. 前台 BP 演播室观赛联动（`apps/arena-web`）

- 在现有 10 Ban / 10 Pick 演播室界面增加 **「队内麦克疯（Blue / Red Voice Room）」分栏**（支持切换只看蓝方、只看红方或双视角同屏）。
- 回放 BP 进度条推进到对应 `step` 时，按时间轴弹出气泡：
  - 教练提议标注 `PROPOSE`；
  - 选手反驳高亮红色/琥珀色 `PUSHBACK` 徽章并展示替代英雄头像；
  - 教练最终锁选标注 `ADOPT`（听劝）或 `OVERRIDE`（硬锁）。
- 结合赛后真实胜负与 MVP 战绩，观众能直观复盘“**到底是选手强行抢绝活带飞，还是教练一意孤行 BP 暴雷**”。

---

## 7. 赛后双轨自进化展望（Next+1）

1. **选手进化轨道（现有）**：BO5 局间与赛后均允许依据客观录像事实修 JS 策略代码（已移除“局间不改选手代码”旧限制；`interGameHotfix` 默认为 `'both'`，局间 `quick` 热修限改 ≤ 2 个代码文件且总变更 ≤ 120 行，仅做冒烟校验不设胜率门禁）。
2. **主教练进化轨道（已扩展为赛间复盘会）**：
   - **纯事实录像证据提取（`extractReviewEvidence`）**：从回放包提取每名队员自己视角时间线（死亡前后、参与团战、史诗怪刷新前 60 秒、关键施法与通信）、全局事实及对手录像事实（对方打野路线采样、插眼点位、Gank 时间分布、召唤师技能使用），**只列客观事实，严禁任何评分或打分字段**。
   - **四轮复盘会（`packages/scrim-runner/src/review-room.ts`）**：支持 `mode: 'quick' | 'full'` 与零密钥本地确定性桩（`StubReviewCoach` / `StubReviewPlayer` / `createStubReviewClient`）。开场先对照上局 `team_notes.md` 核对客观录像计数（`accountabilityAudit`），随后经 **R1 队员自述 → R2 教练对照录像点名追问矛盾 → R3 队员回应（`insist | compromise | yield` + 拟定约定；`quick` 模式精简 R3 以省调用）→ R4 教练定案四件套**（只读 `team_notes.md`、每人代码行动项、下局 `IntermissionPlan` 战术与 BP 调整、逐席 `SeatCodeReview` 及 `CoachMemory`）。
   - **双笔记机制**：`team_notes.md` 由教练下发至己方五席且对选手严格只读（任何修改/删除均被忽略并强制还原）；`notes.md` 为各席私人笔记，跨局、跨 BO5 持久化保留。

---

## 8. 建议实施里程碑

1. **M1（契约与离线桩）**：`protocol` 增加 `BpCommMessageSchema`；`scrim-runner` 实现离线确定性 `StubVoiceRoomCoach` 与降级回退单测。
2. **M2（真实多模型语音室）**：接入主教练 + 5 席真实模型并发交锋（绑定 `role-pool.ts` 硬护栏 + 四渠道费用审计账本）。
3. **M3（BP 演播室 UI）**：前端演播室接入 `bpComms` 同步播放「英雄麦克疯」字幕与 `PUSHBACK / ADOPT / OVERRIDE` 标签。
4. **M4（教练侦察簿与赛间复盘会）**：落地 `extractReviewEvidence`、`review-room.ts`（`quick` / `full`）、双方默认局间小规模热修与 `team_notes.md` / `notes.md` 双笔记闭环。
