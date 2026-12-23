# AI 大模型算法自进化多轮实盘演训与运维 SOP

> **适用仓库**：`ai_moba_arena`（基于 S16 112 英雄体系、`packages/rift-sim` 20 Hz 确定性内核、`packages/sandbox` 十席隔离沙箱与 `scripts/run-s16-bo5-evolution.ts` 演训编排器）  
> **宪法边界**：严格遵守 [`AGENTS.md`](../AGENTS.md) 红线一（100% 确定性）、红线三（十席隔离、主教练 `tick 0` 闭麦、**只防崩溃活锁，严禁设人工胜率守门员**）与红线四（无用户显式实盘授权严禁发起外部付费 API 请求）。

本 SOP 沉淀自 `worlds-s16-v2-2bo5 → v3-2bo5 → v4-50bo5 → v5-coach-10bo5` 多轮真金白银实盘演训（累计超 70 轮 BO5）的工程实战经验，覆盖**零密钥预演 → 多通道实盘演训 → 工程预检防崩 → 典型 AI 顽疾诊断 → 展示赛抽签 → 赛季 Vault 归档**全周期。

---

## 一、演训核心架构与四通道路由规范

### 1.1 十席模型分配与严格四通道护栏
主训练入口为 [`scripts/run-s16-bo5-evolution.ts`](../scripts/run-s16-bo5-evolution.ts)，内置 `assertStrictFourChannelBindings` 通道白名单护栏（严禁误走未授权外部域名）：

| 通道 (`FourChannel`) | 允许主机 / 方式 | 凭据环境变量 | 负责席位（默认配置） |
| --- | --- | --- | --- |
| `openai_api` | `api.openai.com`（支持 `OPENAI_BASE_URL` 覆盖） | `OPENAI_API_KEY` | **`B1`（Gemini 4 Neon 主通道，禁 `ai_studio`/`hydrogen`）**、`B5`（Muse）、`R2`（Qwen）、`R3`（DeepSeek）、`R4`（Kimi） |
| `cursor_cli` | 本地 Cursor CLI 代理 | 本机 Cursor 登录态 | `B2`（Grok）、`B3`（Claude）及蓝方 USA 主教练主通道 |
| `agy_subagent` | AGY 子代理读取 `b1-debrief.md` 并提交 `b1-reply.json` | 无需 API key | **`B1`（Gemini）唯一兜底通道**（HTTP 网关故障时自动交接 `validate-b1`） |
| `codex_subagent` | 本地 Codex CLI 代理 | 本机 Codex 登录态 | **`B4`（GPT）** |
| `openrouter` | `openrouter.ai`（支持 `OPENROUTER_BASE_URL` 覆盖） | `OPENROUTER_API_KEY` | `R1`（GLM）、`R5`（Seed）及跨通道 HTTP 兜底 |

- **双队 LLM 主教练（适用于 `coach_only`、`team_scrim` 和 `tournament_bo5`）**：
  - 蓝方 USA 主教练：`BO5_USA_COACH_MODEL`（默认 `cursor/claude-opus-5-5-high`，HTTP 兜底 `anthropic/claude-opus-5.5`）
  - 红方 CHN 主教练：`BO5_CHN_COACH_MODEL`（默认 `deepseek/deepseek-v4.1-flash`）
  - Route B 可将两名主教练都配置为 `deepseek/deepseek-v4.1-flash`，主通道读取 `OPENAI_API_KEY` / `OPENROUTER_API_KEY`。在 `coach_only` 下，主教练根据席位专精与历史战绩直接征召，仍执行局间快诊、战术板、赛后复盘和逐席审码。
  - 在队员参与的模式下，主教练与 5 席选手在赛前执行 `packages/scrim-runner/src/bp-war-room.ts` 三节点 BP 语音室博弈并产出 `CoachPlaybook`；进入 `tick 0` 后彻底闭麦。

### 1.2 核心环境变量速查

| 变量名 | 默认值 / 可选值 | 用途说明 |
| --- | --- | --- |
| `BO5_TARGET` | `10` | 目标总轮次（如 10 轮或 50 轮 BO5） |
| `BO5_CAMPAIGN_ID` | `worlds-s16-${BO5_TARGET}bo5` | 本季训练营唯一 ID（如 `worlds-s16-v5-coach-10bo5`） |
| `BO5_SEED_VAULT` | `worlds-s16-10gen` | 继承起始策略代码的种子库目录（位于 `data/base-strategies/`） |
| `BO5_SEED_MODE` | `best` \| `latest` | 从种子库继承各席 `best-checkpoint` 或 `latest` |
| `BO5_BP_MODE` | `rank_scrim` \| `coach_only` \| `team_scrim` \| `tournament_bo5` | BP 模式；**跑 50 轮低成本纯策略训练推荐 `rank_scrim`，带 LLM 教练战情室选 `tournament_bo5`** |
| `BO5_INTER_GAME_HOTFIX` | `both` \| `loser` \| `false` | 局间复盘与进化范围；**默认 `'both'`（双方都进化）**，支持 `--inter-game-hotfix` 覆盖 |
| `BO5_BENCHMARK_TARGET` | `lol_sparring` \| `lol_baseline` | 基准测试陪练对手（默认 `lol_sparring` 为 6.7 Hz 人类反应节拍基准，对 `lol_baseline` 实测 62.5% 胜率） |
| `BO5_BASE_SEED` | `20261203` | 确定性主种子 |

---

## 二、外部 API 成本、超时与熔断防坑铁律

基于 `packages/scrim-runner/src/providers.ts` 与 `bp-war-room.ts` 的实盘教训，跑大轮次实盘前必须确认以下配置：

1. **防默认值过早熔断**：
   - `ExternalApiEvolutionProvider` 默认软上限较低（`maxRequests = 1000`、`maxTokens = 10_000_000`、`timeoutMs = 30_000`），跑 10～50 轮 10 席并发极易中途撞阀。
   - **大轮次实盘推荐值**：`maxRequests >= 1500`、`maxTokens >= 80_000_000`，深度思考模型单次输出上限 `maxOutputTokens` 放宽至 `24_000～64_000`，请求超时 `timeoutMs = 0`（不限硬总时，配合 `idleTimeoutMs` 防死连）或 `180_000～300_000 ms`。
2. **输入上下文裁剪降本法**：
   - 调用 `evolveSeat` 构造演化 Prompt 时，**严禁把全部 112 个英雄或未出场专精模块一股脑塞进 Context**；仅注入核心通用文件（`index.js / base.js / jungle.js / lane-safety.js / macro.js / comms.js / priorities.js`）+ 本轮真实登场的 `heroes/*.js` 全文，其余休眠英雄仅列文件名与体积，可将单席单轮 Input 稳稳压在 **`20K～28K` tokens**，避免成本爆炸与注意力分散。
3. **教练成本隔离**：
   - 纯打磨选手底层微操与补刀（如 50 轮大练兵）时，保持 `BO5_BP_MODE=rank_scrim`（走本地免费规则教练 `local-coach.ts`），把昂贵的 `tournament_bo5` LLM 教练战情室（如 `v5-coach-10bo5` 9 轮 BO5 中战情室占了总花费 `\$67` 里的 `\$45.6`）集中花在精炼赛季与正赛展示局上。
4. **永远先跑零费用 `dry-run`**：
   - 任何新赛季脚本改动或开跑前，先执行 `dry-run` 验证沙箱、BP、引擎确定性与目录落盘全绿，再显式接入真实凭据。

---

## 三、标准演训执行流程与断点续训

所有命令均通过 `node --conditions=development --import tsx scripts/run-s16-bo5-evolution.ts <cmd>` 执行：

```bash
# 0. 零费用离线预演（改代码后必跑）
node --conditions=development --import tsx scripts/run-s16-bo5-evolution.ts dry-run

# 1. 初始化新赛季（读取 BO5_SEED_VAULT 生成 Gen 0）
BO5_CAMPAIGN_ID=worlds-s16-v6-10bo5 BO5_TARGET=10 BO5_BP_MODE=coach_only \
  node --conditions=development --import tsx scripts/run-s16-bo5-evolution.ts init

# 2. 单轮完整推进流水线（第 R 轮，从 1 开始）
#   2a. 准备第 R 轮 BO5 比赛、收集战损遥测与赛后教练复盘
... prepare --bo5 1
#   2b. prepare 已完成逐席审码。显式重审会再次调用主教练。
# ... code-review --bo5 1
#   2c. Route B。AGY 根据 b1-debrief.md 和 b1-prompt.txt 产出同目录的 b1-reply.json。
... validate-b1 --bo5 1
... evolve-remote --bo5 1
#   2d. 汇总并落盘第 R 轮新代次快照至 generations/R/ 并刷新 Vault
... commit --bo5 1

# 3. 工程预检（零费用 20Hz 活锁与崩溃探测，默认跑 14 分钟）
... preflight --gen 9 --games 1 --minutes 14

# 4. 独立基准评测 & 导出策略 Vault & 打印赛季总览
... benchmark --gen 9
# 覆盖该代旧口径的记录，固定种子，每队四局，使用本地桩
... benchmark --gen 9 --force
... export-vault
... summary
```

### 赛间快速复盘、BO5 后完整复盘与双笔记机制
- **赛间复盘会（`packages/scrim-runner/src/review-room.ts`）**：
  - `extractReviewEvidence(match, replay)` 纯事实提取每席自己视角时间线、全局录像事实及对手录像事实（打野动线、插眼点位、Gank 时间分布、召唤师技能使用），严禁任何打分字段。
  - **BO5 局间（`mode: 'quick'`）**：核对上局 `team_notes.md` 执行事实（`accountabilityAudit`） → R1 五席各自模型发言 → R2 教练对照录像点名追问矛盾（精简 R3 以省调用）→ R4 定案 `team_notes.md`、代码行动项与下局 `IntermissionPlan`；配套**小规模热修限制**（默认 ≤ 2 个代码文件、总变更 ≤ 120 行，不含 `notes.md`，超限自动回退并记录原因，仅做冒烟校验不设胜率门禁）。
  - **BO5 结束（`mode: 'full'`）**：完整四轮复盘（R1 → R2 → R3 `insist | compromise | yield` → R4 四件套）并刷新 `coach-memory.json`。
- **双笔记持久化与权限边界**：
  - `team_notes.md`：教练定案后下发至己方 5 席工作区，对选手**严格只读**（`enforceWorkspaceNotesPolicy` 会忽略并还原选手对 `team_notes.md` 的任何修改或删除）。
  - `notes.md`：各席私人跨局笔记，随工作区快照跨局、跨 BO5（含 `generations/` 与 `data/base-strategies/` 继承）持久化保留；`workspaceDiagnostics` 与沙箱编译器均安全跳过 `.md` 文件。

### 断点续训与展示赛（Showcase BO1）抽签
- **断点续训**：训练营全部状态持久化在 `data/showcase/campaigns/<CAMPAIGN_ID>/generations/<N>/`（含 `record.json`、`matches.json`、`drafts.json`、`seats/`）以及 `bo5-history.json`、`coach-memory.json`。只要保留该 `generations/<N>` 目录，随时可以从下一轮 `--bo5 (N+1)` 无缝接续，或用 `evolve-remote --bo5 R --seat <SeatId>` 单独补跑某一个失败席位。
- **赛后挑选封神展示局（BO1 Showcase）**：演训收官后，可冻结某一成熟代次（如 `Gen 9`）搭配真实 LLM 教练战情室跑多场独立随机种子 BO1 挑选最具观赏性的正片对局：
  ```bash
  # 跑 Gen 9 展示赛 r4（自动落盘至 data/showcase/series/<CAMPAIGN_ID>-gen9-showcase-bo1-r4/）
  ... showcase-bo1 --gen 9 --tag r4 --seed 20261213
  # 本地 BP 展示赛，无需密钥，生成同样的回放、series.json 和转播资料
  ... showcase-bo1 --gen 9 --tag local-r4 --seed 20261213 --local-bp
  # 双教练展示赛
  ... showcase-bo1 --gen 9 --tag coach-r4 --bp-mode coach_only
  # 可选：针对展示赛做赛后教练复盘或定向微调
  ... showcase-debrief --series <seriesId> --gen 9
  ... showcase-evolve --series <seriesId> --gen 9
  ```

展示赛的 `--bp-mode` 接受上述四种模式，`--local-bp` 等同于显式指定 `rank_scrim`。省略这两个参数时，展示赛沿用 `BO5_BP_MODE`。若环境为 `rank_scrim` 或未设置，展示赛保留原来的 `tournament_bo5` 默认值，该路径会调用外部模型。

---

## 四、三道纯工程预检门禁与「烂就是烂」边界

严格守住 `AGENTS.md` 红线三：**严禁写胜率/KDA/补刀守门员替模型拦截“改菜了”的代码！** 我们的预检脚本 [`scripts/seat-preflight-gates.ts`](../scripts/seat-preflight-gates.ts) 只拦**物理崩溃与死循环活锁**：

| 门禁 | 实现函数 | 拦截对象 | 默认红线阈值 |
| --- | --- | --- | --- |
| **Gate 1 静态 AST 检查** | `staticCheckWorkspace` | 语法错误、未定义变量、误调沙箱禁用全局（`process / fetch / console / Buffer / Date / performance / Promise / eval / Math.random` 等 20 项） | `0` 错误（`< 20 ms/席`） |
| **Gate 2 运行时崩溃探测** | `probeSeatWorkspaceLiveSim` | 真实 20 Hz 对局前 14 分钟内任意未捕获异常、CPU 单步预算超限（`32,768` 步） | `maxFaults: 0` |
| **Gate 3 泉水活锁探测** | `preflightTenSeatRoster` | 英雄卡在泉水门口反复折返、长时间滞留泉水环、异常高频无效回城 | `maxDoorBounces: 30`、`maxRingStalls15s: 2`、`maxRecallsBefore14m: 16` |

### 典型顽疾排障准则：「修引擎」vs「让模型自己吃败仗」
1. **必须修引擎/基线框架的问题**：
   - 确定性破坏（双跑同种子 `stateHash` 不一致）、防御塔/小兵仇恨死锁、野怪拉脱无限回血卡死、地图阻挡与 3D 渲染坐标不同源、沙箱 SDK 缺关键只读字段（如缺敌方当前血量、缺失冷却/护甲魔抗暴露导致模型变瞎）。
2. **必须放手让模型承受后果的问题**：
   - 模型自己改坏补刀阈值、贪残血不回城被单杀、中单全剧倔强不出中娅沙漏、大优放小龙、团战走位脱节或泉水门前犹豫（未触发硬活锁阈值）——**原样保留并在下一轮把真实战损遥测喂给模型，考验模型自身的工程排障与自我进化能力**。

---

### Bad case · 连续回城导致无法正常参赛

十席统一按完整回放检查。一次回城成功到店后，一秒内再次开始回城并成功到店，连续发生至少三次，记录为 `recall_loop`。普通回防、读条取消、死亡复活和正常购物离开不算。记录写入赛后 `health.json` 的 `recallLoops` 和战报的 `qualityAudit.flags`。旧版泉水门口折返统计仅看穿越边界，无法识别刚走出泉水就从外面读条回家的情况。

这条记录只触发复核。逐次检查原始指令、回城完成时间、金币、背包和商店拒单，确认重复动作已经持续阻断正常参赛。正常的判断失误、差出装、漏资源、低评分、对局时长或胜负都不构成自修复理由。

确认活锁后，保留异常局和原始工作区。经授权，给命中异常的原席位模型各自提供事实记录，通过 `repair-class2` 自修复。留存调用、差异和前后版本。不得人工改写选手策略、补造迭代记录或按赛果筛选补丁。冻结其他席位、教练战术、BP、赛训和原种子，重新执行全局并复核。赛后检测不得改写场上指令。

## 五、赛季归档与仓库防膨胀规范

每完成一季大演训后，按以下分层固化资产：

| 资产路径 | 典型体积 | Git 策略 | 云盘归档建议 |
| --- | --- | --- | --- |
| `data/base-strategies/<CAMPAIGN_ID>/`（十席 `latest/`、`best-checkpoint/`、`evolution-log.json`、`MANIFEST.json`、`SUMMARY.md`） | `15～45 MB` | **提交进 Git**（策略代码结晶） | 随赛季打包备份 |
| `data/showcase/campaigns/<CAMPAIGN_ID>/{campaign,bo5-history,coach-memory}.json` + `benchmarks.jsonl` + `*-calls.jsonl` | `0.1～2 MB` | **提交进 Git**（轻量战报与成本账单） | 随赛季打包备份 |
| `data/showcase/series/<CAMPAIGN_ID>-genN-showcase-bo1-r*/{replays/,*.json,*.md,*.png,*.srt}` | `10～25 MB` | **提交进 Git**（代表局 3D 回放与字幕，严禁把 `.mp4` 进 Git） | 必传冷存 |
| `data/showcase/campaigns/<CAMPAIGN_ID>/generations/`（全代次断点续训快照） | `35～105 MB` | **`.gitignore` 忽略** | **强烈建议传云盘**（删本地前保留即可随时断点续训） |
| `data/showcase/campaigns/<CAMPAIGN_ID>/series/`（训练营过程全量 3D 回放） | `300 MB～1.2 GB` | **`.gitignore` 忽略** | 按需冷存，确认不复盘旧训练局后本地可直接清理 |

每次清理废弃老赛季策略库（`data/base-strategies/`）或旧训练营目录后，先检查 `git status` 确认无误，单独做一笔 `chore(evolution): ...` 瘦身提交即可。
