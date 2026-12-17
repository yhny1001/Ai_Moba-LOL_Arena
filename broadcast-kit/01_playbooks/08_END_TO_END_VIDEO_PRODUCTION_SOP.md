# 08 · 从 0 到 B 站发布：AI MOBA S16 赛事全链路制片总控与归档 SOP

本手册作为 `broadcast-kit/01_playbooks/` 的**顶层端到端总控清单**，将 `01～07` 七份专项手册串联为一条从「选中封神回放」到「四合一总母带 + 外挂 `.srt` 字幕 + 封面发布 + 磁盘清理 + 云盘归档」的标准化流水线。

---

## 一、全链路 8 阶段制片总览

```text
[Stage 1] 选定展示赛回放 & 抽出真数据 (04_DATA_GROUNDING)
    ↓
[Stage 2] 并发渲染四条纯净无解说底片（01-intro / 02-bp / 03-match / 04-outro）
    ↓
[Stage 3] 构建 v9 逐镜头引擎真值账本 & 编写爱音主Call/曼波副Call全片台本 (07_CAUSAL_COMMENTARY_V9)
    ↓
[Stage 4] 全句十道硬门禁清零 + 1080p 原帧抽检 + Fish Audio Drama 3 合成与真耳复听
    ↓
[Stage 5] 四段独立无损封装（01..04）+ 皇家钴蓝三转场四合一总母带 + 5x VideoToolbox 硬解验收 (03_PV_AUDIO_AND_REMUX)
    ↓
[Stage 6] 生成并声学校准五份外挂 .srt 字幕（总片 + 分 P）
    ↓
[Stage 7] 生成 B 站双版非艺术字封面并过双卡安全区实测 (02_ART_AND_COVER)
    ↓
[Stage 8] 清理 GB 级废弃中间缓存 + 三层云盘冷归档 + Git 防炸仓提交检查
```

---

## 二、各阶段核心标准与关键命令

### Stage 1 · 锁定代表局与真数据口径
1. 锁定目标展示赛目录（例：`data/showcase/series/worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4/`），核对目录内已齐备 `replays/<matchId>/{manifest.json,frames.bin}`、`series.json`、`match-broadcast-pack.json`、`bp-voice-room-game-1.json`、`bp-transcript.md`。
2. 凡需登上片头/对位页/赛后面板的训练赛统计，必须运行：
   ```bash
   python3 broadcast-kit/03_scripts/extract_scrim_stats.py [--lane JUG|MID|ADC|TOP|SUP]
   ```
   严格剔除单模型测试与 `v0` Baseline 并按 `trainingSeat` 去换边（详见 `04_DATA_GROUNDING_ANTI_PITFALLS.md`）。

### Stage 2 · 渲染四条纯净无解说底片（严禁覆盖原片！）
四段底片采用**物理隔离生产**，严禁把解说混进原始无解说底片：

1. **片 1 片头 & 片 4 赛后片尾**（`worlds-pv/`，Remotion 60fps 源码渲染，见 `03` & `05`）：
   - 渲染产出纯净底片 `bo1-r4-intro-1080p60.mp4`（含第 2 页二创/技术整活免责叠甲条款）与 `bo1-r4-outro-1080p60.mp4`（含赛后 5v5 面板 → RoyalStinger 金光转场 → MVP 加冕页 → 结尾页）。
   - 音乐遵循 `0.25s` RMS 测拍与 `-16.0 ± 0.5 LUFS`、真峰值 `<= -2.0 dBTP` 规范。
2. **片 2 BP 演播室**（`bp-studio/`，独立 60fps 底部透明 HUD 导播台，见 `06_S16_BP_HUD_STUDIO_PLAYBOOK.md`）：
   - 渲染产出 `bp-scene-1080p60.mp4`（约 6 分钟紧凑节奏，恒定 60s 倒计时上限、呼吸预选、⇄ SWAP 逐对换位动画、末尾金条烧干、动态粒子护脸底图）。
3. **片 3 比赛正片底片（高清导出铁律！）**：
   - **严禁使用 Playwright `recordVideo` 录屏**（底层有损 JPEG 抓屏 + 低码率实时 VP9 极度发糊）。
   - 必须通过仓库内置离线逐帧高清导出管线（[`apps/arena-server/src/video-export.ts`](../../apps/arena-server/src/video-export.ts) + [`export-cdp.ts`](../../apps/arena-server/src/export-cdp.ts) + [`apps/arena-web/src/stage/battlefield.ts`](../../apps/arena-web/src/stage/battlefield.ts) 满血像素比 `pixelRatio = 2` + `camera=auto` 预知型智能 OB + `ffmpeg h264_videotoolbox / libx264` 高码率编码 + 程序化游戏音效）导出至 `data/exports/<matchId>-full-1080p-60fps-*.mp4`。

### Stage 3 & 4 · `v9` 引擎同源真值解说与真耳听审
严格按 [`07_CAUSAL_COMMENTARY_V9_SOP.md`](./07_CAUSAL_COMMENTARY_V9_SOP.md) 执行：
1. 运行 `npx tsx broadcast-kit/03_scripts/build_v9_causal_ledger.mts` 生成 0.5s 逐镜头引擎真值账本与 8 章分镜表。
2. 按 **爱音主 Call（`pbp` 60%–68%，2–5 句连珠炮 1.28x–1.48x）+ 曼波副 Call（`color` 32%–40%，1.00x–1.14x 分析吐槽）** 重写全片（切换率 `44%–64%`，覆盖率 `55%–70%`）。
3. 跑 `python3 broadcast-kit/03_scripts/audit_v9_strict.py all` 清零全部十道硬门禁（`errors=0, warnings=0`），重点争议镜头抽单张原生 1080p 帧复核，并清除反驳旧稿自证腔与句首单字「霞」滑音。
4. 通过 `FISH_AUDIO_API_KEY=... python3 broadcast-kit/03_scripts/v9_synth_and_compile.py synth` 并发合成 `fish/drama-3` 语音并 `compile` 零提前排轴（`minDrift = 0.000s`，`acceleratedClips = 0`），真耳抽听四大高潮/敏感词样带清零瑕疵。

### Stage 5 · 四段无损封装 & 四合一总母带终验
1. 先记录 `01-intro`、`02-bp`、`04-outro` 既有文件的 `SHA-256` 快照；运行 `broadcast-kit/03_scripts/build_four_standalone.py match <match_vo.wav>` 对比赛正片执行 **`-c:v copy` 零视频重编码**封装（原游戏音 `0.20x` + 解说人声 + `alimiter=0.93`），生成 `03-match-anon-mambo-1080p60.mp4`。
2. 运行 `broadcast-kit/03_scripts/build_master_with_stingers.py` 生成带三道 S16 皇家钴蓝转场（`CobaltBlades`）的四合一总母带 `full-master-anon-mambo-1080p60.mp4`：
   - 强制校验全部 `6` 个分段共享逐字节全同的 **`52` 字节 `SPS+PPS`** 与 `1/15360` 时基；
   - 强制校验采样级 48 kHz 连续主音轨零漂移（音画总长差 `< 2 ms`）；
   - 强制校验全部 `5` 处接缝与收尾窗口 **Apple `VideoToolbox` 硬件解码 `0` 警告**。
3. **最终实混真耳验收**：直接从落盘后的 `full-master-anon-mambo-1080p60.mp4` 抽取关键片段实混 MP3，亲耳核验游戏系统播报声（单杀/双杀/主堡爆炸）与解说开口踩点及转场音顺滑度。

### Stage 6 · 生成与声学校准 `.srt` 外挂字幕
1. **数据来源**：正片（`03-match`）直接读取 `match_v9_plan.json` 的精确 `placedStartSec / placedEndSec`；片头、BP、赛后按 `build_four_standalone.py` 排轴时间生成，并用总母带精确分段偏移（`intro: 0.0s`、`bp: +introDur`、`match: +introDur+bpDur`、`outro: +matchEndHold`）拼合总字幕。
2. **必须做声学波形校准**：若片头曾延展叠甲页或片尾经重抽缩短，务必对成品 `01-intro` / `04-outro` 跑人声频段（`450–3200 Hz`）`0.25s` RMS 包络检测，实测校准开声秒与开奖点后再锁定 `.srt` 时间轴，杜绝整体提前/滞后。
3. **观影排版规范**：
   - 将 TTS 防吞音空格还原为自然拼写（`A M L → AML`、`C N L → CNL`、`G P T → GPT`、`G L M → GLM`、`A I → AI`、`B P → BP`、`T P → TP`、`M V P → MVP`）；
   - 按自然标点把超过 `24` 字的长语音按字符权重比例拆分成清爽单行短字幕（`12～26` 字/条），去掉行尾孤立句号与逗号，保留感叹号与问号，严格单调递增且相邻留白 `>= 20 ms`；
   - 输出与 MP4 同名同目录的五份 UTF-8 `.srt`（总片 + 分 P 1～4）。

### Stage 7 · 封面生产与 B 站双卡实测
按 `02_ART_AND_COVER_PLAYBOOK.md` 运行 `broadcast-kit/03_scripts/render_bilibili_cover.mjs --preview`，核验干净居中非艺术字排版，确保无底部左下播放量（`x < 560, y > 900`）与右下时长（`x > 1600, y > 900`）遮挡，产出纯图版与带字版双套 1080p 封面。

---

## 三、完片后硬盘清理与三层云盘归档规范

每做完一期 48 分钟正片，中间音频与帧图缓存极易吃掉 `10～15 GB` 硬盘空间。终验签收后立刻执行清理与归档：

### 3.1 安全清理清单（绝不动 4 条原片与 5 条成品）
- **可彻底清理**：
  - 会话 `scratch/` 下的大体积二进制中间文件：`match_v*_vo.wav`（`~530 MB`）、`tts_cache/`（`300 MB～3 GB`）、`tts_adjusted*`、`proof_reels/`、`ear_audit/`、`v8_real_frames_1fps/`、`bookends*`、`master_stinger_work/`、临时抽检帧 `check_*.jpg`、`v9_causal_ledger.json`（可随时 20 秒从 `frames.bin` 重算）。
  - 核对 `SHA-256` 逐字节确认重复后，清理 `bp-studio/out/` 与 `worlds-pv/out/` 中已拷贝至 `showcase/` 的重复底片与测试 `demo.mov`。
- **必须原位保留**：
  - 5 条成品（`01-intro`、`02-bp`、`03-match`、`04-outro`、`full-master`）及 5 份同名 `.srt`；
  - 4 条无解说原片（`bo1-r4-intro`、`bp-scene`、`bo1-r4-outro`、`data/exports/*bo1r4h10.mp4`）与四张封面 PNG；
  - 轻量纯文本 `v9` 台本 JSON（`~650 KB`）。

### 3.2 云盘三层归档清单
| 归档层级 | 内容 | 约计体积 | 必传程度 |
| --- | --- | --- | --- |
| **L1 · 发布成品层** | `full-master*.mp4` + `01~04*.mp4` + 全部 5 份 `.srt` + 4 张封面 PNG | `12.7 GB`（仅总片 `5.7 GB`） | **必传** |
| **L2 · 绝版数字底料层** | `replays/`（3D 回放）+ `series.json` / `match-broadcast-pack.json` / `bp-voice-room*.json` / `war-room-calls.jsonl` + `data/base-strategies/<CAMPAIGN>/`（十席 Gen9 策略源码）+ `v9` 纯文本台本 +（如需断点续训）`campaigns/<CAMPAIGN>/generations/` | `~30～65 MB` | **必传**（丢了无法复现） |
| **L3 · 无解说纯底片层** | 4 条无解说原始 1080p60 MP4（便于以后换声线/做外语版/无解说集锦） | `~7.0 GB` | **推荐冷存**（传完可删本地腾空间） |

### 3.3 Git 防炸仓红线
- 提交前务必确认 `.gitignore` 覆盖所有 `*.mp4`、`*.mov`、`.cache/`、`data/exports/`、`data/showcase/campaigns/worlds-s16-*bo5/{generations,series}/`；
- 严禁盲目 `git add .`，大体积候选废图（如 `05_bp_stage_candidates/`）和 100 MB+ 二进制绝不塞进 Git 历史；提交后用 `git rev-list --objects` 复查最大 blob 体积。
