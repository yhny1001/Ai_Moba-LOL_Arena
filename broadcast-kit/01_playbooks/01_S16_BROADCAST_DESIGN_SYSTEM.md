# 01 · S16 皇家钴蓝导播视觉设计规范（Design System）

所有片头、赛前数据板、赛后 5v5 结算、MVP 加冕页与片尾均严格统一在 **S16 全球总决赛（参考 `BV1C8xn6YEDA`）皇家钴蓝导播体系**下，杜绝花哨红蓝大面积撞底、杜绝无意义贴纸与快闪撞屏。

---

## 1. 核心色板 Tokens（直接对应 `worlds-pv/src/game2/*.css`）

| 语义角色 | 色值 / 渐变 | 用途 |
| --- | --- | --- |
| **深黑底场（Canvas Obsidian）** | `#02040a` / `#030718` / `#000000`（首尾纯黑页） | 页面主背景底色 |
| **舞台钴蓝侧翼光（Royal Cobalt Wings）** | `radial-gradient(ellipse at 0% 58%, #104cffaa 0%, #08208055 18%, transparent 36%)`（左右对称） | 定妆页与赛前数据页两侧氛围光 |
| **导播副标题横带（Cobalt Sub-band）** | `linear-gradient(90deg, #020718, #0a2576 22%, #1139ad 50%, #0a2576 78%, #020718)`，上下边框 `1px solid #5a9bff66` | 顶部英文主标下方副标题横条、MVP 顶底 `THIS IS OUR MOMENT` 跑马灯 |
| **影棚人物背板（Slate-Cobalt Studio）** | `linear-gradient(180deg, #4b6880 0%, #587892 48%, #3d5870 88%, #2e4459 100%)` | 五联格与焦点对位半身立绘背后的灰蓝棚拍底色（极度衬托二次元高饱和冷色服装） |
| **蓝方 `CNL` 主高亮** | 边框 `#397eff` / 亮数 `#78ceff` / 辅字 `#83caff` / 进度条 `#1d5eff → #62c4ff` | 蓝方数据领先项、队名、进度条 |
| **红方 `AML` 主高亮** | 边框 `#d64f62` / 亮数 `#ff949e` / 柔红 `#efb9b6` / 进度条 `#c9374f → #ff7c8a` | 红方数据领先项、胜率条（赛后数据板为柔和玫瑰金 `#efc6af / #f0c8b1`） |
| **荣誉金 / 提示金（Accent Gold）** | `#ffda80` / `#e7c5a5` / `#ffe64d`（封面 `5V5`） | 观赛提示、焦点副标、MVP 铭牌与荣誉标签 |
| **数据卡片底（Glass Panel）** | `linear-gradient(180deg, rgba(9,22,62,0.88), rgba(4,10,28,0.96))`，顶边 `3px solid #2b75ff` | 赛前对比卡片、焦点对位中央数据板 |

---

## 2. 字体体系规范（彻底禁止系统默认细宋体或页游斜切艺术字）

| 场景 | 推荐字体 | 来源路径 | 排版要点 |
| --- | --- | --- | --- |
| **英文主标 / 巨幅数字 / 队名 / KDA** | `Anton`（辅以 `Impact` 兜底） | `02_assets/fonts/anton.ttf` | 紧凑高挑、`letter-spacing: 0.02–0.08em`、`font-variant-numeric: tabular-nums` |
| **英文技术小标 / 数据单位 / 跑马灯** | `Rajdhani Bold / SemiBold` | `02_assets/fonts/rajdhani-*.ttf` | 全大写 + `letter-spacing: 0.12–0.24em` |
| **中文重磅海报大字（封面专用）** | `Noto Sans SC Black (900)` | `~/Library/Fonts/NotoSansSC-VariableFont_wght.ttf` | **纯平实色无渐变、无厚重漫画黑边、无斜切艺术字**，仅靠字重对比 + 电光蓝 `#56c8ff` 与纯白 `#ffffff` 配色 + 自然暗影立住层级 |
| **中文界面与数据正文** | `PingFang SC` / `Hiragino Sans GB` | macOS 系统内置 | 清晰克制，数字一律强制等宽 `tabular-nums` 防滚动抖动 |

---

## 3. 全套 9 页标准赛事包装骨架（`1920 × 1080 · 60fps`）

参考图全部归档于 [`../04_reference_gallery/`](../04_reference_gallery/)：

1. **Page 1 · 纯黑观前叠甲说明**（`01_page1_black_premise.png`）：纯黑 `#000` 底、`1、2、3、` 居中三段克制白字，交待早期算法迭代、参考致敬与阶段测试声明。
2. **Page 2 / 3 · `CNL` 与 `AML` 首发五人半身定妆**（`02_page2_cnl_lineup.png` / `03_page3_aml_lineup.png`）：
   - 必须用**腰胯以上、正侧身姿态错落有致的独立半身立绘**（绝不再拿横幅原画硬裁或用过小全身图）；
   - 五等分灰蓝影棚格 + 左上角 MOBA 分路标 + 底部黑底斜切钴蓝边光底座。
3. **Page 4 · 赛前训练赛全量战队对比**（`04_page4_scrim_team_stats.png`）：
   - 顶卡左右巨幅胜率 + 蓝红对冲长条，下方 5 行对称数据条，底部一句看点总结；**不出现 `S1/S2/S3` 杂标**。
4. **Page 5 · 赛前焦点对位数据板**（`05_page5_jungle_matchup.png`）：
   - 左右 `450px` 灰蓝影棚半身卡（**立绘务必 `object-position: center 8%` 保住头顶帽徽/王冠，队徽放 `54×54` 小角标且独立 class 避免被立绘选择器误拉伸**），中央 6–7 项核心指标条平滑展开。
5. **Page 6 · 本局十席所选英雄与技能机制板**（`06_page6_skill_kits.png`）：左右 5+5 对称卡片、右上角金色暂停观赛提示、去掉 `GAME 02` 剧透编号。
6. **Page 7 · 赛后 5v5 全场数据总览**（`07_page7_postgame_5v5.png`）：比分与时长顶栏 + 团队汇总横带 + 十人六格出装 KDA + 对位伤害条 + 经济差折线图 + 底部 10 Ban 与龙魂时间线。
7. **Page 8 · `PLAYER OF THE GAME` 本场 MVP 加冕**（`08_page8_mvp_player_of_the_game.png`）：顶底 `THIS IS OUR MOMENT` 跑马灯 + 紫蓝丝绒光束底图 + 左侧 MVP 独立人物 2.5D 缓慢推镜 + 右侧 KDA / 六神装 / 四维核心数据 / 关键荣誉节点。
8. **Page 9 · 纯黑《敬请期待》收尾**（`09_page9_black_ending.png`）：与 Page 1 纯黑首尾呼应，极简居中四项六字润色预告平滑淡黑。

---

## 4. B 站封面防遮挡安全区红线（`1920 × 1080` 基准）

- **左下播放量/弹幕角标禁区**：`x < 560px` 且 `y > 900px`（任何左下角文字必须抬高至 `bottom >= 180px`）。
- **右下视频时长角标禁区**：`x > 1600px` 且 `y > 900px`（严禁在右下角放小字或数据徽章）。
- **居中底部安全区**：正中区域（`x = 560..1360px`）即使放到 `bottom: 24–50px` 也完全避开左右两角标，最适合放置居中极简大标题（如 `AI打MOBA / — 十个大模型 5V5 —`）。
- **必做门禁**：每张封面交付前必须过一遍 B 站双列/首页卡片缩略图模拟（`472 × 265.5px` 叠真实 `▶ 播放量` 与 `36:47` 角标）肉眼验真。
