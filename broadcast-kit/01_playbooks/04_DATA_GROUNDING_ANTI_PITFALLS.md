# 04 · 赛前/赛后真数据提取铁律与防坑清单

凡是登上视频面板的任何数字（胜率、K/D、GPM、DPM、刷野数、视野、大招命中率、团队通讯协同率）**必须 100% 来自本地真实对局日志，严禁估算或拍脑袋**；同时必须规避以下四个曾经踩过的致命数据陷阱：

---

## 陷阱 1：混入单模型 `codex_cli` 陪练局与 `v0` Baseline 自搏局

在 `data/showcase/campaigns/` 下存在多个战役目录：
- `worlds-s1-codex-scrim`、`worlds-s2-invitational-scrim`、`worlds-s2-v2-scrim` 的 `campaign.json` 里 `provider` 均为 `codex_cli`（十个席位全由同一个 `gpt-6.2-astra` 互搏），**绝不能当作十家大模型真实对抗统计！**
- 真正十家大模型对抗的战役是 **`worlds-s3-10model-scrim`**（覆盖 91 代，通过 `worlds-s3-calls.jsonl` 与 `data/base-strategies/worlds-s3-50gen/MANIFEST.json` 验证十席分别为真实十家模型）。
- 即便在 `worlds-s3-10model-scrim` 中，**`gen 0`（对应 `generations/1/matches.json` 里双边均为 `v0-*` 版本的 4 局）属于双边同款 Baseline 自搏，统计前必须剔除！**

---

## 陷阱 2：漏解 `matches.json` 偶数局（`m2 / m4`）蓝红自动换边（最致命！）

每代 `matches.json` 的 4 局对抗中，系统会交替互换地图蓝方/红方以消除地图边优势：
- **严禁直接按 `m["winner"] == "blue"` 或 `"red"` 归属战队胜负！** 那算出来的只是地图红蓝边胜率，甚至会把谁占优势彻底算反！
- **正确做法（强制按 `trainingSeat` 归属）**：
  - 查 `m["seats"]["B1"]["trainingSeat"]` 与 `m["seats"]["R1"]["trainingSeat"]`：
    - `trainingSeat` 以 **`B`** 开头（`B1–B5`）= **`AML`（美国模型联队）**：`B1 Gemini` / `B2 Grok` / `B3 Claude` / `B4 GPT` / `B5 Muse`
    - `trainingSeat` 以 **`R`** 开头（`R1–R5`）= **`CNL`（中国模型联队）**：`R1 GLM` / `R2 Qwen` / `R3 DeepSeek` / `R4 Kimi` / `R5 Seed`
  - 当 `m["winner"] == "blue"` 时，真实胜方为 `m["seats"]["B1"]["trainingSeat"]` 所属阵营；否则为 `R1` 所属阵营。
  - **击杀归属同理**：统计 `deathTraces[].killer` 时，必须先建立当场映射表 `map_seat -> trainingSeat`，再把击杀记到真实选手名下。

---

## 陷阱 3：正赛录像 `series.json` 的换边规则

在 `series/*/series.json` 中，每局自带 `sides` 字段（例如第 2 局 `sides: { blue: "red", red: "blue" }` 表示地图蓝方坐的是 `red` 编队即 `CNL`），胜方直接读 `winningSquad`（`"red" = CNL`, `"blue" = AML`），统计局内席位时同样要通过 `sides` 映射回原始选手。

---

## 陷阱 4：面向观众的叙事与零剧透红线

1. **去赛季编号杂标**：面向 B 站观众，**不要在片头数据板出现 `S1 / S2 / S3` 或 `GAME 02 / BO5` 等割裂或剧透字眼**，统一归口表述为「赛前训练赛全量数据（`360` 场十模型真实对抗）」。
2. **赛前绝不剧透当场胜负**：片头所有战队对比与焦点对位均只展示赛前训练赛客观数字（例如 `AML 69.7% vs CNL 30.3%`、`Qwen 402 GPM` vs `Grok 75.3% 大招命中率`），让观众带着「下狗挑战大魔王」的悬念进入正片。

---

## 一键验真命令

直接运行本装包内置的可复用统计脚本即可输出全队与十席全部真数（支持指定 `--lane JUG|MID|ADC|TOP|SUP` 直接打印任意一路焦点对位 JSON）：

```bash
python3 broadcast-kit/03_scripts/extract_scrim_stats.py --lane JUG
```
