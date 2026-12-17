# 05 · 现役 Remotion 动态工程组件索引与扩展指南

真正的 `60fps` 动态片头与片尾源码统一维护在 **`worlds-pv/`**（避免在 `broadcast-kit/` 拷贝一份容易漂移的过时代码副本）。修改工程源码请按约定委派给 Codex 执行。

---

## 现役核心文件映射（`worlds-pv/`）

| 文件路径 | 职责与可复用性 |
| --- | --- |
| `src/Root.tsx` | 注册三大 Composition：`WorldsGame5PV`、`Game2IntroPV`（`3900f / 65s`）、`Game2OutroPV`（`1920f / 32s`） |
| `src/game2/Intro.tsx` | 6 页片头总编排（`Premise` → `Lineup blue` → `Lineup red` → `ScrimTeamComparison` → `JungleKeyMatchup` → `SkillKits`）与 5 道 `RoyalStinger` 节拍切点 |
| `src/game2/PregameStats.tsx` | **新增可复用组件**：`ScrimTeamComparison`（赛前全量战队胜率与 5 维对比）与 `JungleKeyMatchup`（左右棚拍立绘 + 中央 7 维数据对比，换选手与数据即可秒出中路/下路/上路焦点板） |
| `src/game2/Outro.tsx` | 片尾 3 页总编排（`PostGame` → `RoyalStinger` 踩 13.0s 鼓点 → `Mvp` → 纯黑 `Ending`） |
| `src/game2/PostGame.tsx` & `GoldChart.tsx` | S16 赛后 5v5 全场数据动态板（比分、团队指标、十人六神装、伤害条、经济差曲线、10 Ban 与龙魂） |
| `src/game2/Mvp.tsx` | `PLAYER OF THE GAME` 动态加冕页（顶底跑马灯、丝绒光束、左侧 MVP 立绘推镜、右侧 KDA/出装/荣誉卡） |
| `src/game2/graphics.tsx` | 通用动效原语：`ease`、`linear`、`useLanding`、五路 `RoleMark` SVG、`RoyalStinger` 钴蓝扫光转场、`masterVolume` |
| `src/game2/roster.ts` & `results.ts` | 十人基础阵容、技能文案与局后 JSON 加载器 |
| `src/game2/intro.css` / `pregame.css` / `postgame.css` / `mvp.css` | 完整 S16 皇家钴蓝样式表（所有颜色、字号与布局 Token 真源） |
| `src/game2/mastering.json` | 音轨增益校准表（当前 `s16_intro_orchestral_65s.wav` 实测 `-16.0 LUFS / -3.3 dBTP`） |

---

## 未来扩展新一局 / 新 MVP 时的最小改动路径

1. **换新的焦点对位页（如中路 `DeepSeek vs Claude` 或下路 `Kimi vs GPT`）**：
   - 跑 `03_scripts/extract_scrim_stats.py --lane MID` 拿真数 → 复用 `PregameStats.tsx` 里的 `KeyMatchup` 骨架替换左右立绘与 7 行指标即可。
2. **换新选手 MVP 加冕页（如 `Kimi`、`DeepSeek` 或 `Claude` 拿 MVP）**：
   - 用 `02_assets/portraits_halfbody/halfbody_<name>.png` + `02_assets/character_sheets/` 通过 `sunburst` 生成该选手冷钴蓝影棚 MVP 竖/横图 + 透明抠像 → 替换 `Mvp.tsx` 人物层与当场真实战绩数据 JSON 即可。
3. **新增赛后或局中特别页面**：
   - 先用 `03_scripts/render_page_prototypes.mjs` 在 10 秒内出 `1080p` 静态原型对齐版式 → 确认后直接派 Codex 在 `worlds-pv/src/` 新增 Composition 并渲染 `crf=14` 成片 → 用 `03_scripts/remux_lossless_master.sh` 无损拼入正片。
