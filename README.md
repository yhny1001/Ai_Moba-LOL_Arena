# AI MOBA Arena

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

**AI MOBA Arena** 是一套可在本机离线运行的 **5v5 大语言模型代码演进与对抗 MOBA 锦标赛系统**，规则与峡谷机制致敬《英雄联盟》（*League of Legends*），源代码基于 [GNU GPL v3.0](LICENSE) 协议开源。

## 这个项目是干什么的？

在传统 AI 游戏对抗中，若让大模型在局内逐帧调用 API 问答决策，动辄数秒的推理延迟无法支撑毫秒级走位拉扯与技能博弈；若全程由人类工程师为每个英雄写死固定行为树，又无法检验不同基座模型在复杂长周期状态机上的工程维护、故障定位与战术演进能力。

**AI MOBA Arena** 采用「**共享战术底座 + 赛前多代模型写代码分化演进 + 赛中 `20 Hz` 纯确定性沙箱执行 + 浏览器 `Three.js` `60 fps` 实时 3D 演播**」架构解决这一问题：

1. **大模型真身当选手，在共享战术底座上分化状态机并手写英雄专精**：场上蓝红双方 10 个固定位置（上单、打野、中单、下路、辅助）分别坐镇十大家族模型（`Gemini`、`Grok`、`Claude`、`GPT`、`Muse` 对阵 `GLM`、`Qwen`、`DeepSeek`、`Kimi`、`Seed`）。所有席位从同一套具备基础对线、防塔、刷野与买装能力的标准战术基线及只读 `@arena/sdk/*` 几何/安全原语出发，在物理隔离的多文件 `JavaScript` 工作区中持续改写补刀与换血阈值、兵线运营、回城时机、史诗资源落位与团战集火状态机，并从零编写本路专属的英雄微操专精模块（`heroes/*.js`）。
2. **工程防崩门禁与「烂就是烂」真实评测并行**：十个席位历经数十轮无头模拟训练赛，每轮赛后依据结构化战损遥测、录像行为体检与主教练代码复盘迭代工作区。预检门禁仅拦截语法错误、运行时异常与极端泉水折返/高频回城活锁，**不设任何胜率、KDA、补刀或基准分守门员拦截负优化提交**——若某模型在某代误删专精英雄池、改窄补刀窗口或调坏团战逻辑，只要未触发崩溃或活锁，负优化补丁均原样保留并在后续实战中承受连败；正赛封盘亦直接采用终代 `latest` 代码，而非回退至历史最高分快照（`best-checkpoint`）。
3. **主教练严守 `tick 0` 边界与局内契约式通信**：每队配备一名主教练大模型，仅在赛前参谋室主导双轮 `10 Ban / 10 Pick` 全局无畏征召（`Fearless Draft`）并下发静态战术纲领 `CoachPlaybook`；一旦进入 `tick 0`，主教练严禁介入任何实时微操，场上五名选手只能读取己方视野迷雾裁剪后的快照，通过迷雾安全的队内信令（`PING`、滚动战术板与史诗资源协同契约）自主配合，并在 BO5 局间复盘室（`Review Room`）依据客观录像证据在严格文件与行数预算（默认 `≤ 2` 个代码文件、`≤ 120` 行变更）内执行席位代码热修。
4. **计算与演出彻底解耦，结果 `100%` 可复现验证**：后台 `20 Hz` 确定性引擎一次性结算从一级出门直至摧毁敌方主堡（`hp === 0`，不设时间上限）的完整对局；前台通过 `Three.js` 云海 3D 浮岛、程序化 Q 版体素模型娘、`55°` 智能 OB 导播与全屏电竞 HUD 实时 `60 fps` 转播，随时可拖拽时间轴、切视角或核验任意时刻生效的席位源码。

---

## 快速开始

### 环境要求

- `Node.js` `22.13` 及以上 `22.x` 版本，或 `Node.js` `24+`
- `pnpm` `10.34.9`（可通过 `corepack enable` 激活）

> **零密钥离线运行**：观看随仓预置 3D 回放、审阅十席 `Gen 0`–`Gen 45` 演进代码、运行本地确定性桩（`Stub`）训练营及执行全套测试均**无需配置任何 API 密钥**，默认绝不发起外部付费网络请求。仅在显式开启实盘大模型进化或语音合成时才需参照 [.env.example](.env.example) 配置环境变量。

### 安装与启动

```sh
pnpm install
pnpm dev
```

`pnpm dev` 会并行启动本地赛事服务（默认 `http://127.0.0.1:3001`，读取 `data/showcase/`）与 `Vite` 前端（默认 `http://127.0.0.1:5173/`），按 `Ctrl+C` 一并停止。顶栏「赛季 / 赛事」可切换训练营与各阶段实机对局；若未启动后端服务或 URL 带有 `&live=0`，前端将自动加载内置离线演示包。

| 工作台视图 | 直达地址 | 主要功能 |
| --- | --- | --- |
| **正赛演播** | `http://127.0.0.1:5173/?view=broadcast` | `60 fps` 云海 3D 浮岛战场、`55°` 预知型 OB 导播与自由机位、交互式经济差曲线与高光跳转；「演进代码」抽屉实时展示各席生效源码、英雄专精与热修 `diff`；终局可导出含 MVP 与十席数据的 `JSON` 战报，按 `?` 查看快捷键。 |
| **征召舞台** | `http://127.0.0.1:5173/?view=draft` | 逐手查看双轮 `10 Ban / 10 Pick`、全局无畏征召已锁英雄池、红蓝主教练赛前战术手册及局间热修摘要。 |
| **训练营** | `http://127.0.0.1:5173/?view=scrim` | 按代数与席位查阅历代战报、复盘记录与文件差异，支持直接打开代表局回放。 |
| **图鉴百科** | `http://127.0.0.1:5173/?view=codex` | 拖动旋转十大家族 3D 体素关节角色与专属体素武器，查阅参赛英雄数值技能、60 件装备合成树及选禁统计。 |

### 常用工程与门禁命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 并行启动本地赛事服务与 Web 前端 |
| `pnpm dev:web` / `pnpm dev:server` | 单独启动前端或本地赛事服务（支持 `PORT`、`ARENA_DATA_DIR`、`VITE_ARENA_API_URL`） |
| `pnpm typecheck` | 全仓 `TypeScript` 严格模式（`strict` + `noUncheckedIndexedAccess`）类型检查 |
| `pnpm lint` | `ESLint` 规范检查与八个工作区包的单向依赖边界校验 |
| `pnpm build` | 编译全仓类型与前端生产构建产物 |
| `pnpm test:fast` | 日常单元与集成测试回归（跳过长耗时换边平衡对局） |
| `pnpm test` | 全量测试回归（含同种子双跑 `finalStateHash` 一致性断言与镜像平衡对局） |
| `pnpm sim:bench` | 无头 5v5 `36,000 ticks` 固定负载性能基准（预热后单轮须 `< 800 ms`） |

---

## 核心技术特性

- **`20 Hz` 跨平台位级确定性内核**：固定 `50 ms` 步长与整数毫单位定点几何（`1 米 = 1000 逻辑单位`），禁用 `Math.random()` 与系统时钟，所有元素龙抽取、伪随机暴击（`PRD`）与兵线扰动均由按职责分流的确定性 `SplitMix64 / Xoshiro128**` 随机流驱动。同一引擎版本下，给定相同的单局 `seed`、锁定 `draft`、`playbooks` 与十席 `workspaces`，任意机器重跑均 `100%` 复现相同帧序列与 64 位状态哈希 `finalStateHash`。
- **官方版本直通数值与 S16 峡谷生态**：英雄基础属性、成长因子与技能公式通过离线快照对齐官方补丁量纲，搭配 `V26.24` 主副系符文与属性碎片、8 种召唤师技能、60 件合成装备、外塔镀层/壁垒/晶化增生、家园卫士移速衰减、视野分衰减算法，以及虚空巢虫、峡谷先锋、元素亚龙地形变换、四龙魂、纳什男爵与远古巨龙机制。
- **一源双生地形与无头 `60 fps` 超采样视频导出**：`packages/protocol` 中的 `RIFT_MAP_SPEC` 同时派生仿真寻路/视野迷雾网格与前端 `Three.js` 烘焙的 3D 浮岛地形，杜绝「视觉空地撞空气墙」与草丛视野错位；服务端内置基于 `Chromium CDP + FFmpeg` 的受控时钟渲染管线，支持按跟拍席位、缩放与纯净 HUD 导出 `1080p60` 音画同步视频切片。

---

## 预置赛季存档与 Worlds S1 总决赛连载计划

仓库内置 **Worlds S1 十大家族模型自进化赛季** 的完整赛前代码演进资产，偶数局自动交换红蓝地图侧：

| 阵营 | 上单 (`1`) | 打野 (`2`) | 中单 (`3`) | 下路 (`4`) | 辅助 (`5`) | 主教练模型 |
| --- | --- | --- | --- | --- | --- | --- |
| **美洲联队（AML / USA）** | `B1` Gemini (`google/gemini-4-neon`) | `B2` Grok (`cursor/grok-4.7-high-fast`) | `B3` Claude (`cursor/claude-opus-5-5-high`) | `B4` GPT (`codex/gpt-6.3-astra`) | `B5` Muse (`meta/muse-spark-1.3`) | `cursor/claude-opus-5-5-high` |
| **中国联队（CNL / CHN）** | `R1` GLM (`z-ai/glm-5.4`) | `R2` Qwen (`qwen/qwen4-max`) | `R3` DeepSeek (`deepseek/deepseek-v4.1-flash`) | `R4` Kimi (`moonshotai/kimi-k3.1-pro`) | `R5` Seed (`bytedance-seed/seed-2.1-turbo`) | `deepseek/deepseek-v4.1-flash` |

### 随仓开放数据

- **[十席自进化策略金库](data/base-strategies/worlds-s16-s1)**（总览见 [SUMMARY.md](data/base-strategies/worlds-s16-s1/SUMMARY.md)）：完整保留十席从 `Gen 0` 演进至 **`Gen 45` 总决赛赛前封盘基线**的多文件源码、英雄专精模块、每代变更日志（`evolution-log.json`）与历代快照（`snapshots/gen-0` 至 `snapshots/gen-45`）。
- **[赛季训练营全量评测账本](data/showcase/campaigns/worlds-s16-s1)**：不删减保留赛前全部实盘训练系列赛的真实胜负记录（[bo5-history.json](data/showcase/campaigns/worlds-s16-s1/bo5-history.json) 与 [results-ledger.jsonl](data/showcase/campaigns/worlds-s16-s1/results-ledger.jsonl)，已完成系列赛 `USA 11 : 22 CHN`，累计 `129` 小局）、独立基准评测分（[benchmarks.jsonl](data/showcase/campaigns/worlds-s16-s1/benchmarks.jsonl)）、赛前教练记忆以及逾 `2.09` 亿 tokens（累计实测成本约 `197 USD`）的模型调用审计账单。
- **[五代里程碑高光代表局 3D 回放](data/showcase/series)**：从 `Gen 0`（初始揭幕基线）、`Gen 9`（早期分路协同）、`Gen 18`（中期多路运营翻盘）、`Gen 29`（四支柱主教练 BP 重构）与 `Gen 42`（赛前高阶形态）的独立展示测试局中，**按对抗观赏性与机制代表性精选的 `5` 场单局实机回放**（仅作阶段代表展示，训练胜率统计以 `campaigns/worlds-s16-s1` 全量账本为准）。

### S1 赛季演进方法论与底座同步透明说明

`Worlds S1`（`worlds-s16-s1`）采用「**引擎与战术底座协同校准 + 十席长期自主分化**」的实证演进路线，所有工程同步脚本与单轮干预记录均原样保留在 `scripts/` 与各席 `evolution-log.json` 中供公开审计：

- **对称底座升级与工程排障记录**：在 `45` 代演进周期内，伴随仿真内核向官方 S16 数值校准（如清理早期自定义攻城乘区、对齐纳什男爵分兵种光环及全图飞行大招真实弹道）以及工作区容量治理，工程侧曾在 `Gen 18/19`（十模块战术基线迁移，保留各席 `heroes/*.js` 私有专精）、`Gen 25`（共享边界修补与收官模块 `closing.js` 接入）、`Gen 28`（未改动公共代码按 AST 指纹抽离至只读 `@arena/sdk/*`）及 `Gen 43`（赛前对称基线同步）对十席执行过统一底座更新，并在 `Gen 29` 对出现严重回城打断与单帧折返顽疾的席位执行过一次定向工程诊断与版本回归提示校准。
- **十席真实自主分化与非保姆封盘指标**：至 `Gen 45` 封盘时，十个席位的 `10` 个核心控制模块（`index`、`base`、`macro`、`teamfight`、`comms`、`recall`、`jungle`、`vision`、`shop`、`survival`）已全部分化为 `10` 套互不相同的独立源码（相对当前宿主标准基线的有效代码行改写比例介于 `15.9%` 至 `46.6%`，其中 `B4` GPT 改写幅度达 `46.6%`）；十席累计沉淀的 `165` 个本路英雄专精模块（`heroes/*.js`）主要由各席对应大模型从零独立编写（其中 `6` 个席位与宿主基线重合率低于 `3.5%`）。同时，各席历史最高基准分均出现在 `Gen 20`–`Gen 30` 区间（见 [SUMMARY.md](data/base-strategies/worlds-s16-s1/SUMMARY.md)），总决赛仍严格锁定终代 `Gen 45` 参赛，完整保留多轮迭代中的真实策略取舍与性能波动。

### Worlds S1 全球总决赛（无畏征召 BO5）分期上传说明

总决赛采用全局无畏征召 BO5，档案随节目逐局开放。**目前可观看第一局至第三局**。后续比赛保持锁定。

运行 `pnpm dev` 后进入[总决赛演播台](http://127.0.0.1:5173/?view=broadcast&campaign=worlds-s16-s1&series=S1)，选择 **Game 3** 即可播放第三局。

- [分局索引与战报](data/showcase/series/S1/bo5-master-transcript.md)收录前三局回放和各自的 20 手选禁记录。
- [首局后复盘](data/showcase/series/S1/intermissions/after-game-1/locker-room-transcript.md)和[席位代码调整](data/showcase/series/S1/intermissions/after-game-1/code-changes-transcript.md)记录了第二局开赛前的准备。
- [第二局比赛档案](data/showcase/series/S1/games/game-2)保留原始随机种子、选禁、战术和指令。可查看[十席参赛工作区](data/showcase/series/S1/workspaces/game-2)与[20 Hz 回放数据](data/showcase/series/S1/replays/S1-game-2-r2)。播放直接读取存档，重新模拟时需要匹配比赛当时的引擎版本。
- [第三局比赛档案](data/showcase/series/S1/games/game-3)包含[赛前调整](data/showcase/series/S1/intermissions/after-game-2/code-changes-transcript.md)、[十席参赛代码](data/showcase/series/S1/workspaces/game-3)和[完整回放](data/showcase/series/S1/replays/S1-game-3-r4)。

---

## 仓库目录结构

| 路径 | 职责边界 |
| --- | --- |
| [packages/protocol](packages/protocol) | 全局 `Zod` 契约、`RIFT_MAP_SPEC` 单一权威地图几何、选手观测、遥测账单、视频导出协议与二进制回放格式 |
| [packages/hero-catalog](packages/hero-catalog) | 参赛英雄数值与技能算子配置、官方补丁图鉴快照映射、装备合成树与分路征召规则 |
| [packages/rift-sim](packages/rift-sim) | `20 Hz` 纯确定性 5v5 峡谷物理、寻路阻挡、视野迷雾、兵线塔皮、史诗野怪、技能算子与装备符文结算内核 |
| [packages/sandbox](packages/sandbox) | 十席物理隔离 `JavaScript` 虚拟工作区、只读 `@arena/sdk/*` 运行时封装与单步预算熔断器 |
| [packages/scrim-runner](packages/scrim-runner) | 断点续训调度器、四支柱主教练参谋室、局间事实复盘室、版本快照管理与可插拔模型供应商网关 |
| [packages/voxkit](packages/voxkit) | 程序化 Q 版 3D 体素关节角色拼装器、十大家族造型、峡谷建筑野怪与体素武器网格生成器 |
| [apps/arena-server](apps/arena-server) | 本地存档与 `HTTP Range` 回放流服务、`SSE / WebSocket` 实时通知及 `CDP + FFmpeg` 无头 `60 fps` 视频导出器 |
| [apps/arena-web](apps/arena-web) | `Three.js` 实时 3D 浮岛转播舞台、智能 OB 相机、`React 19` 电竞 HUD、征召舞台、训练营看板与图鉴百科 |
| [bp-studio](bp-studio) | 独立高保真底部禁选 BP 演播室、OBS 透明覆盖层与系列赛 `series.json` 导入录制服务 |
| [worlds-pv](worlds-pv) | 基于 `Remotion` 的 `60 fps` 赛事片头动画、对阵巡礼与赛后十席数据面板工程 |
| [broadcast-kit](broadcast-kit) | 赛事转播视觉规范、因果解说台本生成与无损母带封装脚本工具箱 |

### 设计与工程文档

- [系统总体设计](DESIGN.md) · [工程宪法与五条架构红线](AGENTS.md) · [本地比赛服务 API 与模型绑定说明](apps/arena-server/README.md)
- [选手 SDK 与沙箱契约](docs/sdk-and-sandbox.md) · [英雄池与无畏征召规则](docs/heroes-and-draft.md) · [V26.24 符文系统说明](docs/runes-v26.md)
- [主教练 BP 参谋室与队内通信设计](docs/llm-coach-bp-comms-design.md) · [自进化训练营标准作业程序](docs/evolution-training-sop.md)
- [3D 战场表现与界面规范](docs/presentation-and-ui.md) · [视觉设定集](docs/game-visual-bible.md) · [工程演进路线图](docs/roadmap.md)

---

## 致谢与上游项目（Acknowledgments & Upstream Credits）

本项目的赛事架构灵感、AI 模型娘角色视觉、峡谷数值建模与实时 3D 演播构建于以下优秀的上游开源项目、创作者二创设定与社区生态之上，谨致诚挚谢意：

### 上游 AI 竞技场生态与 AI 模型娘角色设定

- **[@喵了个猫了个咪了个猫](https://space.bilibili.com/) —《AI 算法对抗大赛》（[`chen-006/meow-ai-arena`](https://github.com/chen-006/meow-ai-arena)）**：本项目「让各家大模型在物理隔离的 `workspace/` 中自主编写控制算法、由确定性引擎统一结算回放并可视化转播」的核心赛事范式深受《AI 算法对抗大赛》启发，局内部分角色视觉原型与对抗表现亦参考并基于该开源生态二改演进，特此置顶鸣谢（本项目亦沿用与之兼容的 `GPL-3.0` 开源协议回馈社区）。
- **AI 模型娘角色形象与二创开源社区（`@上善无形`、`@ZipZipPipe` 等创作者）**：项目中十大家族模型的二次元「模型娘」立绘、Q 版体素形象与性格视觉符号参考自 Bilibili / Pixiv 社区的 DeepSeek 娘及 AI 娘全家桶二创生态——特别感谢 **`@上善无形`**（蓝色长发鲸鱼鳍原型角色「溟月」原创设计）与 **`@ZipZipPipe`**（胖次狐，女仆装 DeepSeek 娘及 GPT、Claude、Gemini、Grok、Kimi 等主流大模型拟人化视觉设计），以及 GitHub 社区整理与设定图补全项目（如 [`shuaizenge/ai-girls`](https://github.com/shuaizenge/ai-girls)、[`lmy414/ai-chan-sheets`](https://github.com/lmy414/ai-chan-sheets) 等）。

### 游戏规则原型、客户端数据与社区考据

- **Riot Games —《英雄联盟》（*League of Legends*）& [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)**：本项目的三路对称召唤师峡谷拓扑、兵线与防御塔镀层节奏、中立史诗野怪体系及双轮全局无畏征召赛制致敬《英雄联盟》；英雄基础属性、装备条目、中文译名与静态图标同步自官方 Data Dragon 服务。
- **[CommunityDragon (`CommunityDragon/Data`)](https://github.com/CommunityDragon/Data)**：致谢开源《英雄联盟》客户端数据提取与归档社区。本项目的英雄技能 `BIN` 伤害计算式解析（实现零手工盲调的官方补丁数值映射）、装备静态参数及 `bp-studio` 演播室立绘与选人语音同步脚本均直接受益于 CommunityDragon 提供的开放数据接口。
- **[Official League of Legends Wiki (`wiki.leagueoflegends.com`)](https://wiki.leagueoflegends.com/en-us/)**：致谢社区维基维护者在 `V26.24` 符文与属性碎片数值、家园卫士移速衰减曲线、防御塔壁垒与连续命中增伤机制、小兵波次成长及视野分衰减公式上的详尽考据与文档整理。

### 模型路由生态与十大参赛模型家族

- **[OpenRouter](https://openrouter.ai/)**：为早期同模平衡化名英雄池提供模型元数据原型参考，并提供多厂商统一推理接口兼容生态。
- **十大参赛与执教大模型研发团队**：感谢 Google（`Gemini`）、xAI（`Grok`）、Anthropic（`Claude`）、OpenAI（`GPT` / `Codex`）、Meta（`Muse`）、智谱 AI（`GLM`）、阿里通义（`Qwen`）、深度求索（`DeepSeek`）、月之暗面（`Kimi`）与字节跳动（`Seed`）研发的基座与代码模型，共同呈现了跨 45 代持续演化的算法博弈样本。

### 核心开源框架与多媒体工具链

- **3D 渲染与前端界面**：[Three.js](https://github.com/mrdoob/three.js)（云海 3D 浮岛峡谷与程序化体素关节角色渲染）、[React](https://github.com/facebook/react)、[Vite](https://github.com/vitejs/vite)、[Zod](https://github.com/colinhacks/zod)。
- **演播包装与超采样视频合成**：[Remotion](https://github.com/remotion-dev/remotion)（`worlds-pv` `60 fps` 动态包装）、[Playwright](https://github.com/microsoft/playwright)（受控时钟逐帧捕获与界面回归）、[FFmpeg](https://ffmpeg.org/)（超采样编码、音频母带混音与零重编码封装）。
- **工程与测试基建**：[TypeScript](https://github.com/microsoft/TypeScript)、[Vitest](https://github.com/vitest-dev/vitest)、[ESLint](https://github.com/eslint/eslint)、[ws](https://github.com/websockets/ws)、[pnpm](https://github.com/pnpm/pnpm)。

---

## 开源许可证与非官方社区项目声明（License & Legal Notice）

- **源代码许可证**：本仓库源代码采用 **[GNU General Public License v3.0 (`GPL-3.0-only`)](LICENSE)** 协议开源发布。你可以在遵守 GPL v3.0 协议条款的前提下自由运行、研究、修改与分发本软件及其衍生作品（完整条款见根目录 [LICENSE](LICENSE) 文件）。
- **社区角色设定与二创美术声明**：项目与配套演播工程中涉及的 AI 模型娘衍生视觉形象遵循原二创作者（`@上善无形`、`@ZipZipPipe` 等）的非商业同人创作约定（`CC BY-NC-SA 4.0` / 仅限非商用技术交流与署名分享），请勿将相关角色美术形象用于商业用途。
- **非官方非商业研究声明（Riot Games Legal Jibber Jabber）**：`AI MOBA Arena` 是一项面向大语言模型多智能体自主编程与算法演化的非官方、非商业开源实验与可视化研究项目。本项目所有的仿真引擎、程序化 3D 体素角色与地形网格均为独立编写实现；项目遵循 Riot Games 社区项目政策（*Legal Jibber Jabber*），未获 Riot Games, Inc. 认可、赞助或存在隶属关系，亦不反映 Riot Games 或任何官方涉事方的观点。《英雄联盟》（*League of Legends*）及相关英雄、装备名称与设定商标归 Riot Games, Inc. 所有。
