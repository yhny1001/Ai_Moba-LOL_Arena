# 本地比赛服务

在工作树根目录执行 `pnpm --filter @arena/server build` 和 `pnpm --filter @arena/server start`。服务默认监听 `127.0.0.1:3001`，默认从仓库的 `data/showcase/` 读取训练营和总决赛，启动服务即可观看存档。新建赛事也写入当前数据目录。可用 `PORT` 和 `ARENA_DATA_DIR` 覆盖。已有本地存档可通过 `ARENA_DATA_DIR=~/.local/share/ai-moba-arena` 加载。嵌入其他进程时，调用 `startArenaServer({ dataDir, port: 0 })`，从返回值读取 `url`，结束时等待 `close()`。

| 请求 | 返回值或作用 |
| --- | --- |
| `GET /api/health` | 返回 `ok`、`status`、服务名 `service` 和当前英雄数 `catalogSize` |
| `GET /api/usage` | 当前服务进程的请求数、token 总数与逐席位、逐教练的 `usageBySlot` 账单 |
| `GET /api/catalog` | `champions` 为 64 英雄数组，`items` 按装备 ID 索引 |
| `POST /api/campaigns` | 创建第 0 代，返回 201。可传 `id`、`seed`、`gamesPerGeneration`、`maxTicks`、`templates`、`recordRepresentativeReplay` 和 `provider` |
| `GET /api/campaigns`、`GET /api/campaigns/:id` | 列出训练营或读取详情。详情中的 `generations` 按代数升序包含第 0 代到最新已提交代的完整记录，`run` 记录当前服务进程的推进状态 |
| `POST /api/campaigns/:id/run` | 接受 `{"generations":2}`，返回 202，从最新快照继续推进两代。重叠运行返回 409 |
| `GET /api/campaigns/:id/events` | SSE 进度流。先订阅，再发起推进请求。WebSocket 地址为 `/ws`，消息带有 `campaignId` |
| `GET /api/campaigns/:id/generations/:gen/seats/:seatId` | 返回 `files`、`changedFiles`、前后版本号以及复盘摘要和表情 |
| `POST /api/series` | 等到一方取得三胜后返回 201，响应包含各局 BP、战报和 `matchId` |
| `GET /api/series`、`GET /api/series/:id` | 列出或读取已完成系列赛 |
| `GET /api/replays/:matchId` | 返回协议定义的 `ReplayManifest` |
| `GET /api/replays/:matchId/frames` | 返回二进制帧流，支持单段 HTTP 字节范围和后缀范围。清单地址也接受 `?format=frames` 或 `Accept: application/octet-stream` |

`match_completed.generation` 表示参赛代码所属代数。`generation_completed.generation` 表示新提交的代数。`campaign_completed` 表示本次推进已完成。中断后可再次推进，也可从程序调用 `resumeCampaign(id, targetGeneration)` 续训至指定代数。

创建系列赛时，`{"campaignId":"spring","generation":12}` 使用指定快照的两支队伍。也可用 `teams.blue` 和 `teams.red` 分别指定训练营、代数与原训练方。示范对战可传 `{"templates":{"blue":"pro_tactician","red":"rookie_brawler"},"fearlessDraft":true}`。新建系列赛和训练营省略 `seed` 时，服务使用加密随机种子并将其存档。复现已有对局时可读取该种子并使用相同的阵容、策略与输入。

帧清单中的 `byteOffset` 和 `byteLength` 标出各独立分块。Web 客户端将相邻块合并为目标不超过 2 MiB 的 HTTP Range 请求，先核对第一个 206 响应，再以最多四个并发请求读取余下数据。服务返回完整帧流时也可解包。`unpackMatchReplay` 同时支持新录制的 `arena-delta-varint-v2` 和 Worlds S1 的 v1。

默认供应商为离线 `stub`。`codex_cli` 使用显式选择的本机 Codex。`external_api` 需要在服务启动配置中设置 `allowLiveApi: true`，并通过 `externalApi.defaultBinding` 或 `externalApi.bindings` 指定模型、基础地址和密钥环境变量名。密钥由服务进程从环境读取。

训练营文件保存在 `campaigns/<id>/generations/<gen>/`。每代目录包含全部十席源码、代际记录，以及生成该代所用的上一代逐局战报和冒烟故障记录。系列赛回放保存在 `series/<id>/replays/<matchId>/manifest.json` 和 `frames.bin`。

### 预置赛事生成器

- `pnpm showcase:generate` 对应 Worlds S1。目标为八代、每代四场换边训练，第 8 代参加 BO5。完整存档只做校验，缺少的阶段由已登录的本机 Codex CLI 续跑。
- [Worlds S2 生成器](../../scripts/generate-worlds-s2.ts)默认以十代、每代四场为训练目标，保存代表局回放，BO5 默认对双方做局间热修。训练可在配额阈值处提前转入正赛。赛事未发布时，显式设置 `S2_ALLOW_LIVE_CODEX=1` 才能运行实盘 Codex。已发布系列赛走只读校验。

## 局间热修和异步正赛

`POST /api/series` 接受 `interGameHotfix`。省略或设为 `false` 时保留原始工作区，`true` 和 `"loser"` 更新刚落败的五席，`"both"` 更新十席。每个席位独立提交并通过冒烟校验后，下一局使用新源码。该局的 `hotfixes` 按固定选手席位索引，包含摘要、表情、版本、源文件和 unified diff。失败席位沿用旧版并记录原因摘要。

同一请求加上 `"async": true` 会立即返回 HTTP 202 和 `seriesId`。订阅 `/api/series/:id/events` 可收到已发生的进度并继续接收后续事件。WebSocket 的 `/ws` 广播同样的实时事件。每局结束产生 `series_game_completed`，每轮热修结束产生 `series_hotfix_completed`（`gameNumber` 为应用补丁的局号）。`series_completed` 表示系列赛和回放均已提交，可通过 `GET /api/series/:id` 读取。生成失败会发出 `series_failed`。同步请求继续返回 HTTP 201。

新训练营默认在参赛工作区的代数目录 `generations/<g>/replays/<matchId>/` 保存第一场回放。创建时可传 `recordRepresentativeReplay: false`。有回放的代际记录提供 `representativeReplayId`，与正赛共用回放和 Range 接口。

## 外部模型绑定

`ARENA_MODELS_CONFIG` 接受 JSON 文件路径或完整的内联 JSON。启用外部调用还需服务进程设置 `ARENA_ALLOW_LIVE_API=1`，并在创建赛事时选择 `provider: "external_api"`。仅加载配置不会调用模型。以下模板中的地址和模型 ID 均为占位符。

- [纯血队模板](examples/models-pure.json) 为每队五席和主教练指定同一绑定。
- [联队模板](examples/models-alliance.json) 分别指定十个席位和两个教练。教练键为 `blue`、`red`，选手键为固定席位 `B1` 至 `R5`。绑定优先级依次为 `bindings`、`teams`、`defaultBinding`。

`openai_chat` 使用基础地址下的 `/chat/completions`，基础地址应包含网关所需的版本前缀。`anthropic_messages` 使用 `/v1/messages`，基础地址可包含末尾的 `/v1`。每项绑定通过 `apiKeyEnv` 指定密钥环境变量，可在 `headers` 中设置路由、版本等非秘密请求头。顶层 `concurrency`、`timeoutMs`、`retries`、`maxRequests`、`maxTokens`、`maxOutputTokens` 控制共享网关，默认每次请求的输出上限为 16384 tokens。

`GET /api/usage` 返回服务进程启动以来的请求和 token 总数，以及逐席位、逐教练的 `usageBySlot`。重试计入请求数。返回用量时按供应商计数结算，失败或缺少用量的请求保留预算预估值。
