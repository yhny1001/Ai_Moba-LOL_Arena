# AI MOBA 赛事视觉与 PV 制作总装包（`broadcast-kit`）

本目录沉淀了 **AI MOBA × S16 皇家钴蓝世界赛导播风格** 的全套可复用视觉资产、生图方法论、数据校验脚本、Remotion 组件映射、B 站封面排版工具、`v9` 引擎同源真值双人解说管线、无损母带拼接与端到端制片总控流水线。

后续无论是做**新一局片头/片尾、BP 演播室、48 分钟正片主副 Call 双人解说、SRT 字幕、B 站高点击封面，还是完片清理与云盘归档**，直接从 [`01_playbooks/08_END_TO_END_VIDEO_PRODUCTION_SOP.md`](./01_playbooks/08_END_TO_END_VIDEO_PRODUCTION_SOP.md) 起步即可零踩坑复刻。算法自进化多轮实盘演训见仓库文档 [`../docs/evolution-training-sop.md`](../docs/evolution-training-sop.md)。

---

## 目录结构速查

| 路径 | 用途 |
| --- | --- |
| [`01_playbooks/`](./01_playbooks/) | **八份实战规范手册**（`01` 皇家钴蓝视觉体系、`02` 生图与防恐怖谷手势/B站封面、`03` Remotion 交响卡拍与无损拼装、`04` 训练赛真数据防坑、`05` Remotion 源码映射、`06` 底部透明 BP HUD 与 `bp-studio` 出片、`07` `v9` 引擎同源真值双人解说与十道硬门禁、`08` 从 0 到 B 站发布全链路总控与归档 SOP） |
| [`02_assets/`](./02_assets/) | 开箱即用的核心资产：十人原始全身人设母图、十人 S16 半身/全身透明立绘、CNL/AML 队徽、紫蓝舞台底图、字库与图标 |
| [`03_scripts/`](./03_scripts/) | **九套参数化工具脚本**：真数据统计（`extract_scrim_stats.py`）、页面原型渲染（`render_page_prototypes.mjs`）、B 站封面渲染（`render_bilibili_cover.mjs`）、无损 `SPS+PPS` 拼接（`remux_lossless_master.sh`）、`v9` 逐镜头真值账本（`build_v9_causal_ledger.mts`）、十道防剧透硬门禁（`audit_v9_strict.py`）、Fish Audio Drama 3 合成排轴（`v9_synth_and_compile.py`）、四段独立封装（`build_four_standalone.py`）与三转场四合一总母带合流（`build_master_with_stingers.py`） |
| [`04_reference_gallery/`](./04_reference_gallery/) | 全套已验收定稿的 `1920 × 1080` 标杆成品图（片头 6 页 + 片尾 3 页 + 双版终稿封面 + 12 节点总览 + `s16_bp_reference/` 10 张 S16 底部 BP 参考帧） |
| [`../bp-studio/`](../bp-studio/) | **独立于 `arena` 的 S16 世界赛底部透明 BP HUD 导播台、API 控制与 60fps Alpha 透明视频出片系统**（详见 [`01_playbooks/06_S16_BP_HUD_STUDIO_PLAYBOOK.md`](./01_playbooks/06_S16_BP_HUD_STUDIO_PLAYBOOK.md)） |

---

## 新一期正片 8 步标准制片流程

完整细则与校验命令请见总控手册 [`01_playbooks/08_END_TO_END_VIDEO_PRODUCTION_SOP.md`](./01_playbooks/08_END_TO_END_VIDEO_PRODUCTION_SOP.md)：

1. **抽真数据（严禁拍脑袋编数字）**：运行 `python3 03_scripts/extract_scrim_stats.py` 获取去换边真数据（见 [`04_DATA_GROUNDING_ANTI_PITFALLS.md`](./01_playbooks/04_DATA_GROUNDING_ANTI_PITFALLS.md)）。
2. **补新角色图（仅在需要新 MVP 定妆或封面时）**：锁死 [`02_assets/character_sheets/`](./02_assets/character_sheets/) 与 [`02_assets/portraits_halfbody/`](./02_assets/portraits_halfbody/)，走二段纯二次元手部去恐怖谷法（见 [`02_ART_AND_COVER_PLAYBOOK.md`](./01_playbooks/02_ART_AND_COVER_PLAYBOOK.md)）。
3. **并发产出四条纯净无解说底片**：`worlds-pv/` 渲染片头与赛后片尾（`01`/`03`/`05`）、`bp-studio/` 渲染 60fps 底部 BP 视频（`06`）、`arena-server` 离线高清逐帧导出 1080p60 正片底片（严禁 Playwright `recordVideo` 发糊）。
4. **构建 `v9` 逐镜头引擎真值账本并编写主副 Call 解说**：跑 `03_scripts/build_v9_causal_ledger.mts` 生成单镜头真值，按**爱音主 Call（60%–68%）+ 曼波副 Call（32%–40%）**写稿，严禁看 4×4 糊图瞎猜（见 [`07_CAUSAL_COMMENTARY_V9_SOP.md`](./01_playbooks/07_CAUSAL_COMMENTARY_V9_SOP.md)）。
5. **十道硬门禁清零 + Drama 3 合成与真耳复听**：跑 `03_scripts/audit_v9_strict.py all` 至 `0` 报错，清零句首单字「霞」滑音，通过 `03_scripts/v9_synth_and_compile.py` 合成并零提前排轴，真耳抽听核验。
6. **四段独立封装 & 皇家钴蓝三转场四合一总母带**：用 `03_scripts/build_four_standalone.py` 与 `03_scripts/build_master_with_stingers.py` 执行正片 `-c:v copy` 无损封包，通过 `52` 字节 `SPS+PPS` 一致性断言、五处 Apple `VideoToolbox` 硬解 `0` 警告与成品直解实混听验。
7. **声学校准 `.srt` 字幕 & B 站封面双卡实测**：按成品声学波形校准开场/赛后时间轴并长句切分输出五份 `.srt`；用 `03_scripts/render_bilibili_cover.mjs --preview` 验过 B 站双卡防遮挡。
8. **完片磁盘清理与三层云盘冷归档**：清理 GB 级临时 WAV/缓存/重复渲染副本，按「成品层 + 绝版数字底料层（含回放、策略库与断点续训快照）+ 无解说底片层」归档至云盘，确保 Git 零误提交大视频。
