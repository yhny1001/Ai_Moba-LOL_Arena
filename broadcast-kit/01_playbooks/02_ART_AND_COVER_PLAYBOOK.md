# 02 · 立绘、MVP 定妆与 B 站封面生图实战手册

所有高质量二次元人物资产统一走本机 **`gpt-image-2.6-sunburst`**（调用脚本 `~/.config/opencode/skills/openai-image-sunburst/scripts/openai_image.py`，支持 `batch --concurrency 3~5` 与多参考图 `--image`）。

---

## 1. 铁律：人设 100% 一致性锁死法

每次为十位模型娘画新姿势、新 MVP 定妆或新梗图封面，**必须至少传入 1 张原始人设锚点图**，绝不靠纯文字脑补服装配件：
- **十人总设母图**：`02_assets/character_sheets/lineup_QT.png`（CNL 五人）与 `lineup_OLY.png`（AML 五人）
- **单人高清半身锚点**：`02_assets/portraits_halfbody/halfbody_<name>.png`
- **十人核心记忆锚点速查**：
  - `CNL`: **GLM**（黑猫耳发带 + `Z` 书）、**Qwen**（蓝紫长发 + 侧麻花辫 + 梅花白边贝雷帽 + 折扇/颈挂耳机 + 盘扣蓝金披风）、**DeepSeek**（蓝发鲸鱼耳饰女仆装）、**Kimi**（银紫长发 + 月牙发饰 + 银笛）、**Seed**（紫粉双马尾 + 怀抱豆包玩偶 + `SEED` 工牌）
  - `AML`: **Gemini**（紫蓝猫耳 + 紫金异瞳 + 星星发饰）、**Grok**（金发黑金哥特双马尾 + 王冠 + `X` 巨斧）、**Claude**（橙红长发 + 向日葵发饰 + 捧书）、**GPT**（银白长发双角精灵 + 托小蓝云）、**Muse**（白发兽耳 + `∞` 卫衣）

---

## 2. S16 战队半身定妆照生图诀窍（复刻 `HLE / BLG` 棚拍感）

- **避免呆板千篇一律**：十人必须**正身 / 微侧 / 回眸 / 执器 / 扶发**错落搭配，绝不全部正面立正。
- **画幅与留白裁切**：用 `--size 1024x1536 --background transparent` 生成腰胯以上高清半身透明图；生成后用 Python 按透明通道 Alpha 边界统一对齐头顶视线高度与下缘基线，避免进五联格后忽高忽低或切掉头饰。

---

## 3. 复杂手势生图防翻车核心秘籍：「二段结构→纯二次元去恐怖谷法」

在制作千问「康神以下犯上」手势封面时踩过 3 个典型大坑，现已沉淀为 100% 稳定复现的标准两步法：

### 踩坑教训总结
1. **不要只靠文字描述复杂双手指法**：纯文字极易画少大拇指，或画错成摄影取景方框（`└ ┐`）。
2. **不要只喂真人实拍后直接交付**：直接把高对比真人裸手实拍图喂进模型虽然能让**五指拓扑 100% 准确**，但模型会把写实粗糙皮肤、厚重掌纹、成人粗骨节与写实指甲一并贴到二次元角色身上，引发严重**恐怖谷违和感**。
3. **表情角度宁微勿过**：做霸气/挑衅封面时，极度低机位大仰头 + 歪嘴反派笑会显得油腻狂妄；**正面平视基础上仅「下颚微扬 10°–13° + 半垂眼帘睥睨前视 + 一抹克制冷傲浅笑」**才最有王者压迫感。

### 必胜两步法（适用于未来任何复杂手势 / 梗图 / MVP 动作）
1. **第一步（结构锁形 Pass）**：
   - 把「角色设定图」+「裁切放大并提高对比度的真实手势特写参考图」一起喂给 `gpt-image-2.6-sunburst`，在 Prompt 中逐手逐指明确掌心/手背朝向、每根手指伸直或弯曲方向，先把**动作拓扑与舞台构图 100% 钉死**。
2. **第二步（纯二次元画风净化 & 手部比例校准 Pass）**：
   - **彻底撤掉真人照片引用！** 只传「第一步结构正确的成图」+「角色纯二次元半身立绘（`halfbody_<name>.png`）」；
   - 明确指令：`Redraw ONLY the hands into dainty, slender, petite 2D cel-shaded Japanese anime girl hands matching the exact lineart and porcelain skin tone of her face; shrink bulky foreground hands by ~30% back toward chest to natural portrait proportions; preserve exact 5-finger gesture topology 1:1; zero photorealism, zero thick palm wrinkles.`
   - 若需调神态（如微扬下颚睥睨），在锁定手部与舞台后再单独做一次「仅改头角与眉眼」的精修 Pass，绝不一次塞过多冲突目标。

---

## 4. `3:2 (1536×1024)` 转 `16:9 (1920×1080)` 防裁帽防裁指规范

`sunburst` 横图原生尺寸为 `1536 × 1024`（3:2），直接居中 `object-fit: cover` 会上下各砍 `8%` 容易切掉头顶帽徽或底部指尖：
- **最优策略**：若人物居中且左右两侧均为深色虚化舞台光斑（发丝不碰左右边界），按 `height = 1080` 保留全部上下留白，再用高半径高斯模糊（`radius=46~54`）+ 自然暗角（`vignette`）无缝延展两侧各 `~80–100px` 暗场背景，实现**零裁切、零镜像发丝痕迹**。

---

## 5. B 站封面文字排版规范（非艺术字高点击风格）

- **核心原则**：**少即是多，突出核心卖点（`AI打MOBA` + `十个大模型 5V5`），彻底杜绝斜切渐变描边艺术字与杂乱贴纸。**
- **推荐模板**：使用 [`../03_scripts/render_bilibili_cover.mjs`](../03_scripts/render_bilibili_cover.mjs)，采用 `Anton`（电光蓝 `#56c8ff` 的 `AI` + 纯白 `MOBA`）+ `Noto Sans SC Black 900`（纯白 `打` + 居中横线 `— 十个大模型 5V5 —`），在底部居中放置于角色双指正下方或微叠底部指尖，并自动输出 B 站小卡预览图验真。
