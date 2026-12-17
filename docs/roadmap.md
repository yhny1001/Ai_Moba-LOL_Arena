# 五阶段工程路线图（M1–M5）

下表保留五个里程碑的职责划分，记录当前 v2 的实现入口。Worlds S1 是随仓库发布的历史赛事，可用现行客户端直接观看。

| 阶段 | 当前实现 | 主要入口 |
| --- | --- | --- |
| M1 确定性仿真与经济 | 20 Hz 三路峡谷。仿真和转播共享地图定义，技能、元素地形、视野和装备均按 tick 结算。同一组种子与输入可复现胜方、终局 tick 和状态哈希。 | [地图协议](../packages/protocol/src/map-spec.ts)、[世界步进](../packages/rift-sim/src/world.ts)、[装备目录](../packages/protocol/src/items.ts) |
| M2 英雄、征召与选手沙箱 | 64 位英雄、19 种技能算子、8 种召唤师技能、20 手双轮征召。十席分别在隔离的 VM 中决策，每席每 tick 默认 32,768 步。 | [技能契约](../packages/protocol/src/skills-and-heroes.ts)、[选手 SDK 与沙箱](sdk-and-sandbox.md) |
| M3 体素战场与回放 | 六职业英雄轮廓、野区模型与浮岛地标使用同一套体素造型。元素龙改变峡谷后，转播同步调整地形、光照和雾色。主堡归零触发水晶碎裂。 | [体素模型](../packages/voxkit/src)、[战场与导播](../apps/arena-web/src/stage/battlefield.ts)、[回放编码](../packages/protocol/src/replay-frames.ts) |
| M4 演播工作台 | 正赛演播、征召舞台、训练营和图鉴百科共用赛季切换器。演播 HUD 可从高光目录和经济差曲线定位回放，查看当前席位的生效源码与热修，导出终局 MVP 战报。图鉴提供英雄 3D 转台、装备合成树和跨赛季数据榜。 | [工作台入口](../apps/arena-web/src/ArenaApp.tsx)、[正赛 HUD](../apps/arena-web/src/hud/BroadcastHud.tsx)、[图鉴百科](../apps/arena-web/src/views/CodexEncyclopediaView.tsx) |
| M5 训练进化与 BO5 | 按代续训、记录英雄专精、保存每代第一场代表局。BO5 可按败方或双方进行局间热修。赛事控制台可从已提交代数生成系列赛并查询模型账单。 | [训练营](../packages/scrim-runner/src/campaign.ts)、[BO5 编排](../packages/scrim-runner/src/series.ts)、[服务与外部模型绑定](../apps/arena-server/README.md) |

## 从训练代码到比赛回放

1. 新训练营保存初始种子和十席工作区。每代用同一批席位快照打训练赛，把表现、常用英雄和技能交回选手。选手可修改通用策略，也可在 `heroes/<slug>.js` 增加专精。下一代记录源码、差异和复盘，代表局由 `representativeReplayId` 索引。
2. BO5 取指定代数的快照。每局先征召和制定战术，再由沙箱执行整局。启用 `interGameHotfix` 后，尚未决出系列赛胜负时，选手可依据上一局战报修改代码。`"loser"` 修改败方五席，`"both"` 修改双方，默认 `false` 关闭。通过冒烟的补丁从下一局生效。
3. 新对局按 `arena-delta-varint-v2` 记录。每 400 ticks（20 秒）以完整关键帧开块，块内按实体索引差分编码，位置、生命值等数值的有符号变化用 ZigZag varint 表示，再以纯 TypeScript LZSS 压缩。每席的意图标签仅在内容变化且距上次记录至少 20 ticks 时写入。以约 33 分钟的对局为例，v2 的参考体积从约 29 MB 降到约 8 MB，实际大小随实体活动和事件密度变化。
4. 浏览器按清单合并相邻块的 HTTP Range 请求，组装帧流后按时间定位到相应块解码。解码器保留 v1 路径，Worlds S1 无需重新生成即可回看。

外部模型网关支持 OpenAI Chat Completions 和原生 Anthropic Messages。服务通过 `ARENA_MODELS_CONFIG` 绑定选手与教练，显式设置 `ARENA_ALLOW_LIVE_API=1` 并选用 `external_api` 后才会发起模型请求。常规测试和本地桩赛事可离线执行。[绑定示例、用量接口与 S2 生成说明](../apps/arena-server/README.md)

## 验证入口

- 迭代时运行 `pnpm test:fast`。它只排除含 20 场不限时镜像对局的平衡与节奏套件。`pnpm test` 运行全量测试。
- `pnpm lint` 检查代码规范与包依赖方向，`pnpm typecheck` 检查类型，`pnpm build` 生成生产构建。`pnpm sim:bench` 单独检查预热后的 36,000 ticks 仿真基准。
- `pnpm showcase:generate` 校验 Worlds S1 并可续跑未完成阶段。核对播出效果时可直接用预置存档，逐一打开四个视图、「控制台」和「赛季 / 赛事」。
