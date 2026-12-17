# 03 · PV 动态渲染、交响乐卡拍与零重编码无损拼装 SOP

---

## 1. Remotion 60fps 动态包装铁律（`../worlds-pv/`）

1. **绝不贴静态整图充数**：原型图只用来确认构图；正式视频全部由 Codex 在 `worlds-pv/src/game2/`（或新对局模块）编写原生 React/TSX 60fps 动效：
   - 卡片与人物错峰弹性落位（`useLanding`）
   - 数值从 `0` 平滑计数到终值（强制 `tabular-nums`）
   - 对比条与伤害条从中心或左侧平滑生长
   - 人物立绘缓慢 2.5D 呼吸微推（`scale 1.0 → 1.035`）
   - 副标横带钴蓝光扫掠过 + 页间统一使用 `RoyalStinger` 扫光转场（**绝不乱用花哨快闪或大队徽互撞**）
2. **渲染硬规格**：`1920 × 1080` · 恒定 `60/1 fps` · `H.264 High` · `CRF 14` · `yuv420p` · `BT.709` · `48,000 Hz` 立体声 `AAC-LC 256k`。
3. **黑场收口校验**：片头与片尾最后一帧必须解码核验为纯黑 `RGB(0, 0, 0)`，防止接缝闪白帧。

---

## 2. S16 官方配乐拉取、0.25s 测拍与 `-16 LUFS` 母带化

- **已验证 S16 官方 B 站原声合集**（https://www.bilibili.com/video/BV1GaJU65ESQ ）：
  - **片头交响乐**：`P01`（《2026 全球总决赛官方主题交响乐》，全长 `253s`）
    - **关键实测节拍表（从 `00:00.00` 原汁原味放到 `01:05.00`，共 `65.000s = 3,900` 帧）**：
      - `00:00.00 – 00:14.25`（`0–855f`）：前两段空灵悬念弦乐 → **Page 1 黑屏叠甲说明**
      - `00:14.25 – 00:21.50`（`855–1290f`）：第三弦乐动机抬头 → **Page 2 `CNL` 五人定妆**
      - `00:21.50 – 00:28.75`（`1290–1725f`）：悬念蓄力 → **Page 3 `AML` 五人定妆**
      - **`00:28.75`（`f=1725`，`-17.3 dB` 定音鼓第一声重锤！）** → 切入 **Page 4 赛前战队胜率对比**（`11.00s`）
      - **`00:39.75`（`f=2385`，`-16.4 dB` 铜管第一波炸裂！）** → 切入 **Page 5 焦点对位数据板**（`9.25s`）
      - **`00:49.00`（`f=2940`，`-15.7 dB` 主旋律铜管全开！）** → 切入 **Page 6 十席英雄技能板**（`16.00s`），完整飙过 **`01:01.50`（`-14.7 dB` 全曲首轮最高峰值！）**，在 `01:02.5–01:05.0` 交响乐尾韵自然回落时扫光淡黑砸进正片 `00:00` 泉水！
    - **教训**：切勿把片头掐在 35–40 秒半山腰，必须放到 `01:04–01:05` 第一乐章天然大休止才够燃、不意犹未尽。
  - **片尾赛后 + MVP 原曲**：`P14`（*Vigilante Justice*，官方 POG/MVP 揭晓曲），其 `83s` 处自带一记绝佳的静音蓄力砸重拍，精准对齐 `Page 7 赛后数据板 → Page 8 MVP 加冕`（第 `13.0s = 780f`）重拍揭晓。
- **两趟响度标准化公式**：
  - 统一 `ffmpeg` 2-pass `loudnorm=I=-16:TP=-1.5:LRA=11:linear=true` + `alimiter=limit=0.89`，再经 `worlds-pv/src/game2/mastering.json` 精调，使成片实测集成响度落在 **`-16.0 ± 0.5 LUFS`**、真峰值 **`<= -2.0 dBTP`**。

---

## 3. 对局正片导出画质标准（`ai_moba_arena`）

- 最终输出分辨率恒定 `1920 × 1080 @ 60fps`。
- 局内 UI 缩放默认 **C 档（`uiScale: 'compact'`，`1280 × 720` 逻辑排版 = `150%` UI 放大倍率）**，配合 `deviceScaleFactor: 2`（内部 `2560 × 1440` Retina 超采样 + Three.js `pixelRatio = 2` + `JPEG quality: 98`），经 `libx264 -preset fast -crf 14 -vf scale=1920:1080:flags=lanczos -color_range tv` 缩回真 `1080p`，彻底消除 HUD 过小与运动帧涂抹。
- 每次改动导出器后，**必须先导 15 秒团战样片做 2× 无插值像素核验**，过关后再跑完整 35 分钟正片。

---

## 4. 三段零重编码无损合片 & 30 秒无损换片头术

使用 [`../03_scripts/remux_lossless_master.sh`](../03_scripts/remux_lossless_master.sh) 执行，核心工程细节：
1. **逐字节同构 `SPS+PPS`（51 字节）**：Remotion 输出的 `time_base` 是 `1/90000` 且缺 `SAR 1:1` / BT.709 VUI 标志位，而对局正片是 `1/15360`。只重编码短短几十秒的片头/片尾（正片 4G 全程 **`-c:v copy` 零重编码**），附带：
   `-video_track_timescale 15360 -bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0:sample_aspect_ratio=1/1`
   合并前用 Python 断言各段 `extradata` 十六进制字节 **100% 全等**。
2. **防 B 帧边界 DTS 重叠**：`ffconcat version 1.0` 列表内每段必须显式写精确 `duration` 行，彻底消除 `2284 >= 2282` 类 DTS 警告。
3. **单条连续 `48kHz` 音频轨**：所有音段先 `aresample=48000,atrim=...,asetpts=PTS-STARTPTS` 拼接并用 `atrim=end_sample=<总采样数>` 精确锁死总长度，单次压为一条 `AAC-LC 256k` 轨后加 `-movflags +faststart`。
4. **苹果硬解与视觉终审门禁**：
   - 对每一道接缝前后 `±3s` 跑 `ffmpeg -v warning -hwaccel videotoolbox ... -f null -`，断言输出警告字节数 **`== 0`**；
   - 从最终成品抽 10–12 节点拼成 `audit.jpg` 肉眼逐格核验后才清理中间缓存。
