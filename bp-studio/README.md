# BP Studio

面向 OBS 和后期剪辑的 S16 底部禁选 HUD。导播台、透明覆盖层、HTTP 接口和逐帧渲染器共用一个禁选状态机。工程独立使用 npm，生产服务从本目录的 `dist/` 与 `public/` 提供页面和素材。

## 启动

需要 Node.js 22.12 以上版本。开发服务和生产服务默认都监听本机端口 `4399`。交付目录中已包含同步好的素材。

```sh
cd bp-studio
npm ci
npm run build
npm start
```

开发时运行 `npm run dev`。通过 `PORT=4400 npm start` 可改用另一个端口。浏览器截图和视频渲染使用 Playwright Chromium。新机器运行 `npm run browser:install` 可将浏览器安装到工程内的 `.cache/browsers/`，也可用 `BP_CHROMIUM` 指向现有 Chromium 可执行文件。FFmpeg 优先使用 `/opt/homebrew/bin/ffmpeg`，支持 `FFMPEG_PATH`。

| 入口 | 用途 |
| --- | --- |
| [导播台](http://127.0.0.1:4399/director) | 选边、手动禁选、换人、剧本播放、画面设置和视频导出 |
| [OBS 覆盖层](http://127.0.0.1:4399/overlay) | 原始 1920 × 1080 画布。OBS 浏览器源设为 1920 × 1080、60 fps |
| [适应窗口预览](http://127.0.0.1:4399/overlay?fit=1) | 按窗口等比缩放 |
| [受控时钟覆盖层](http://127.0.0.1:4399/overlay?render=1) | 由 `window.__BP_RENDER_DRIVER__` 驱动，可向前或向后定位任意毫秒 |

## 导播操作

1. **手动开局**。在「禁选控制」选择蓝队、红队及先选方，点击「开始 BP」。输入名字、称号、英文 ID、拼音或首字母。例如，`al`、`ali`、`jiuwei` 都可找到阿狸。上下方向键选择匹配项，第一次 Enter 预选，第二次 Enter 锁定。鼠标也可依次预选和锁定。可用「空 Ban」「跳过选人」「撤回」「重做」处理现场操作。
2. **正赛回放**。在「正赛剧本」选择 BO5 01、BO5 02，或上传同一数据契约的 `series.json` 和可选的 `bo5-history.json`。点击 GAME 按钮导入该局。可连续播放、暂停、改变倍速、拖动步数，或点击步骤列表定位。步长和锁定展示时长可独立调整。
3. **阵容揭晓**。第 20 步锁定展示收回后进入交换阶段。「自动归位」优先采用导入文件的最终分路，手动阵容按英雄主、副分路做全队匹配。点击同队两个位置可以互换。「完成交换」同时揭晓十人阵容。剧本连续播放会按时间轴自动归位和揭晓。
4. **播出画面**。「画面设置」切换 BP 主画面和回顾条。默认上方画面为真透明，左侧「舞台底 / 棋盘格」用来检查透明区域。需要合成主画面时，可选择内置舞台、图片、视频、多镜头、绿幕或蓝幕。支持上传本地文件、输入文件路径或 HTTP(S) 地址。顶部赛事标题、英雄统计、召唤师技能、推镜、音效及语音均可独立开关。
5. **导出**。「视频导出」选择格式与时间范围，点击「导出 60 fps 视频」后可继续导播。完成后在面板下载，文件也保存在 `out/`。

两队表头的 `COACH:` 输入框可随时改名，按 Enter 或离开输入框即同步到预览和播出窗口。清空姓名会隐藏该侧教练名条。开局设置可直接填写队名和五路选手 ID；比赛中点击队伍旁的「编辑阵容名」，修改后点击「保存阵容名」即可在当前 BP 步骤生效。

蓝方 Ban 从左向右，红方 Ban 从右向左。核心左侧固定显示 `BLUE SIDE`，右侧显示**红方**在本局的选人顺位。小三角指向当前行动方。先选方的第一轮 Pick 顺序为先、后、后、先、先、后。第二轮 Ban 从后选方起交替，第二轮 Pick 为后、先、先、后。BO1 隐藏胜场格，BO3 两格，BO5 三格。

## 正赛数据与时钟

- 内置预设读取父仓 `data/showcase/series/worlds-s16-v3-2bo5-bo5-{01,02}/series.json`，统计来自 `data/showcase/campaigns/worlds-s16-v3-2bo5/bo5-history.json`。父仓训练席 B1–B5 属于 AML，R1–R5 属于 CNL。导入器按每局 `sides` 还原地图侧、选手统计和局前比分，按前局 `assignments` 将历史 Pick 归入五路。当前两组正赛共有十局。
- 系列赛的 `coaches.blue`、`coaches.red` 随各自队籍换边。单局 `game.coaches.blue`、`game.coaches.red` 按该局地图侧覆盖。未设置的侧沿用队伍教练，显式传入空字符串则隐藏名条。
- 历史源存在已出场英雄再次被 Ban 的记录。BO5-01 Game 4 的十次 Ban 均属此类。回放按原始步骤和头像播出，例外记录保存在 `source.recordedBans`。现场预选、锁定和新编排的禁选均检查 `seriesBans`。在录制剧本中现场改选其他英雄会从该步开始新的手动草稿，后续尚未执行的选择可重新编排。
- 胜率默认由 `wins / games` 计算，登场数为 `games`，禁用数为 `bans`。内置统计的口径是该赛事历史文件覆盖的全部十局。对应选手有使用记录时，展开槽内再显示个人胜负。手动数据支持显式 `winRate`，单位为百分数。未提供英雄统计时略去该行。
- 手动模式保存实际锁定和完成交换的毫秒时刻。剧本模式按 `stepSeconds` 等距锁定。默认每步 4 秒，现场倒计时 30 秒，手风琴展开和收回各 450 ms，展开后停留 2.8 秒，剧本换人停留 2 秒。倒计时到零后现场仍由导播锁定。
- 受控模式的 `seek(timeMs)` 等待图片、字体和视频目标帧就绪。所有槽宽、呼吸光、倒计时和扫光由同一时间值计算。每侧选人区固定 800 px（5 × 160 px），核心 320 px，主干 290 px，光轨 10 px，顶置托盘 110 px（总高 410 px）。终局光轨为 `#E2C18E`。
- 会话和撤回历史保存在当前服务进程中。需要跨重启保存时，将 `GET /api/session` 的结果存成 JSON，可用于 `PUT /api/session` 恢复或直接交给渲染器。

## HTTP 与 WebSocket

JSON 请求使用 `Content-Type: application/json`。读写会话、导入及原子动作返回 `{ session, frame, timeline, serverTimeMs, revision, canUndo, canRedo }`。其中 `frame.phase` 可为 `setup`、`draft`、`showcase`、`swap`、`final`。无效补丁返回 HTTP 400 和 `{ "error": "…" }`，整个补丁以一次操作应用。

| 方法与路径 | 请求或结果 |
| --- | --- |
| `GET /api/health` | 本地服务状态 |
| `GET /api/session` | 完整状态、此刻的画面和剧本锁定时间轴 |
| `PUT /api/session` | 接受完整 session 或先前 GET 返回的封装对象 |
| `PATCH /api/session` | 深合并配置对象，数组整体替换。配置包含队伍、比分、胜率、光轨时间、展示开关、主画面及 20 步剧本 |
| `POST /api/action` | 执行下表中的原子动作 |
| `POST /api/import-series` | `{seriesPath, historyPath?, gameNumber}` 或 `{series, history?, gameNumber}`。同一会话切局也可仅传 `{gameNumber}` |
| `GET /api/presets/bo5-01/4` | 读取某一局的完整 session。支持两套预设和局数 1–5 |
| `POST /api/ai/edit` | `{instruction, apiKey?, baseUrl?, model?}`，返回已应用的补丁摘要和新状态 |
| `POST /api/render` | `{format, fps?, from?, to?, duration?, scene?, preset?, session?}`，HTTP 202 返回任务 ID。默认导出提交时的会话快照 |
| `GET /api/render/:id` | `status` 为 `rendering`、`done`、`failed`，附已完成帧数与总帧数 |
| `GET /api/render/:id/file` | 下载已完成的成片 |
| `POST /api/media` | 以素材自己的 MIME 类型提交图片或视频字节，返回可用于 `stageBackdrop.src` 的站内路径 |
| `WS /ws` | 连接时和每次成功变更后发送完整状态，多个 OBS 源和导播页共享进度 |

| 动作 `type` | 其他字段 |
| --- | --- |
| `start`、`reset`、`undo`、`redo` | 无 |
| `hover` | `champion` 为 slug，传 `null` 取消预选 |
| `lock` | 可传 `champion`，省略则锁定预选 |
| `empty-ban`、`skip-pick` | 分别跳过当前禁用或选人 |
| `swap` | `side: "blue" 或 "red"`，`from`、`to` 为 0–4 的位置 |
| `auto-settle`、`complete-swap` | 交换阶段使用 |
| `set-scene` | `scene: "bp" 或 "recap"` |
| `seek-step` | `step: 0…20` 表示已执行步数，21 为换人，22 为揭晓 |
| `autoplay` | `playing: true 或 false` |

以下命令导入第四局并定位到换人阶段。

```sh
curl -sS --json '{"seriesPath":"bo5-01","gameNumber":4}' http://127.0.0.1:4399/api/import-series
curl -sS --json '{"type":"seek-step","step":21}' http://127.0.0.1:4399/api/action
curl -sS --json '{"type":"auto-settle"}' http://127.0.0.1:4399/api/action
curl -sS --json '{"type":"complete-swap"}' http://127.0.0.1:4399/api/action
```

以下补丁示例使用多镜头主画面。镜头以严格递增的毫秒数表示，第一个镜头从 0 开始。站内 `/assets/`、`/cdragon/`、`/media/` 路径、工程相对路径、绝对本地文件路径以及 HTTP(S) 地址均可作为素材来源。

```sh
curl -sS -X PATCH http://127.0.0.1:4399/api/session --json '{
  "stageBackdrop": {
    "mode": "shots", "blurPx": 3, "dimOpacity": 0.18, "kenBurns": true,
    "showTopHeader": true,
    "shots": [
      {"atMs": 0, "kind": "image", "src": "/assets/shot_01_arena.webp"},
      {"atMs": 8000, "kind": "image", "src": "/assets/shot_06_coach_liang.webp"},
      {"atMs": 20000, "kind": "image", "src": "/assets/shot_08_bp_claude_lock.webp"}
    ]
  },
  "showChampionStats": true, "showSummonerSpells": true
}'
```

队伍字段为 `teams.blue` 和 `teams.red`，各含 `name, coach, players, score, logo, logoText, whiteLogo`。`players` 按上、野、中、下、辅排列。将 `logo` 设为空字符串可改用 `logoText`。全局禁用以 `TOP, JUG, MID, ADC, SUP` 为键。每个剧本步骤含 `side, action, champion, skip`，其中 `champion: null, skip: true` 表示已编排的跳过，`skip: false` 且英雄为空则表示待填写。完整字段定义见 [会话 Schema](src/core/session.ts)。

### AI 修改

仅显式提交 `POST /api/ai/edit` 才会发出模型请求。服务读取 `OPENAI_API_KEY`、可选的 `OPENAI_BASE_URL` 和 `OPENAI_MODEL`，同名用途的请求参数仅在本次调用中覆盖环境设置。默认使用兼容 OpenAI 的 `/v1/chat/completions` 路径和 JSON Object 响应，默认模型为 `gpt-4o-mini`。Base URL 应指向 API 前缀，例如 `https://api.openai.com/v1`。

```sh
curl -sS http://127.0.0.1:4399/api/ai/edit --json '{
  "instruction": "把红方教练名改为 RYU，显示英雄赛事数据，将背景改为透明并关闭顶部赛事标题。"
}'
```

模型输出的 `patch` 通过 Zod 全量会话校验后才会应用。未配置密钥时返回 HTTP 400。密钥不进入会话、WebSocket、日志、剧本或导出文件。测试通过注入本地 Mock 验证编译和拒绝错误补丁。

## 逐帧视频导出

```sh
npm run render -- --preset bo5-01-g4 --out out/game4-full.mov --format prores4444
npm run render -- --preset bo5-01-g4 --fps 60 --from 79.9 --to 86.9 --out out/game4-ending.mov --format prores4444
curl -sS http://127.0.0.1:4399/api/session -o out/session.json
npm run render -- --session-file out/session.json --format webm-alpha --duration 6 --out out/clip.webm
npm run render -- --preset bo5-02-g3 --scene recap --from 86 --duration 2 --format mp4 --out out/recap.mp4
```

`--from`、`--to`、`--duration` 均按成片秒数计算，区间左闭右开，默认 60 fps。剧本时间等于成片时间乘以会话的 `speed`。省略结束时刻时导出至剧本结束。已录制的手动对局使用真实锁定和揭晓时刻。渲染命令会启动临时的本机服务，在隔离页面定位每一帧，正在播出的会话可以继续使用。输出路径限定在本目录内，已有文件会收到明确提示。

| 格式 | 编码与声音 |
| --- | --- |
| `prores4444` | MOV，`prores_ks -profile:v 4444 -pix_fmt yuva444p10le -alpha_bits 16`，PCM |
| `webm-alpha` | WebM，VP9，`yuva420p`，Opus |
| `mp4` | H.264，`yuv420p -crf 16`，AAC。透明主画面合成到黑底，自定义主画面直接合成 |

真透明出片使用 `stageBackdrop.mode: "transparent"`，并关闭顶部横栏。离线音效由 48 kHz 样本时钟生成。启用选人语音且本地已有对应 Ogg 时，渲染器按锁定时间混音。直播使用 WebAudio，普通浏览器可通过一次导播台交互解锁音频。本地语音缺失时，直播可回退到远端中文语音。

### 交付样片与 Alpha 核验

[第四局末段透明样片](out/demo.mov) 取自 BO5-01 Game 4 的 79.9–86.9 秒，包含最后一选、手风琴收回、交换和全阵容揭晓。文件为 `ap4h` ProRes 4444，1920 × 1080，60/1 fps，7 秒共 420 帧。逐帧提取原生 12 位 Alpha 平面后，全部 420 帧顶部 1920 × 828 像素均为 0，最底一行均为 4095。

本机 FFmpeg 8.0 的 `prores_ks` 使用 `yuva444p10le` 编码输入。原生 `ffprobe` 探测成片返回 `yuva444p12le`，该版本解码器按 `ap4h` 标签选择 12 位精度。第二条命令显式请求 10 位解码帧，返回 `yuva444p10le`。两个命令检查的对象分别为视频流和指定输出格式的解码帧。[FFmpeg 8.0 ProRes 解码器](https://ffmpeg.org/doxygen/8.0/proresdec_8c_source.html#l00152)

```sh
ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,profile,codec_tag_string,width,height,r_frame_rate,pix_fmt,nb_frames,duration -of json out/demo.mov
ffprobe -v error -f lavfi -i 'movie=out/demo.mov,format=yuva444p10le' -show_entries stream=pix_fmt,width,height,r_frame_rate -of compact
```

## 素材与验收

```sh
npm run sync:assets
npm run sync:assets -- --with-vo
npm run typecheck
npm test
npm run build
npm run verify:frames
```

同步器在线读取最新 Data Dragon 中文目录，按数字 key 对照父仓快照，用客户端分路推荐补充快照外英雄。它会预检居中原画端点，并发下载、解码校验图像，复用有效缓存并原子替换损坏文件。本次版本为 `16.23.1`，含 173 位英雄、112 个父仓 slug 映射、346 张英雄图、9 张技能图和 173 条可选中文选人语音。清单包含双向 ID 映射及中文名、称号的全拼与首字母。[英雄清单](src/data/champions-manifest.json) · [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)

[禁用与全局托盘](out/verify/verify_01_ban_and_series_ban.png) · [手风琴锁定](out/verify/verify_02_accordion_lock_expand.png) · [换人揭晓](out/verify/verify_03_final_swap_gold_reveal.png) · [BP 回顾条](out/verify/verify_04_bp_recap_bar.png) · [导播台](out/verify/verify_05_director_desk.png)

五张验收图使用 1920 × 1080 的浏览器实机画布。截图脚本还检查画面透明度、五路托盘数量、槽宽、双回车、同队换人、跨页面更新和浏览器控制台。字体、队徽与舞台画面来自父仓广播资产，英雄图像与游戏语音分别来自 Riot Data Dragon 和 CommunityDragon。
