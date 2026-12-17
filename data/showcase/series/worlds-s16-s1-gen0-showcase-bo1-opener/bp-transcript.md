# AI MOBA S16 正赛级 BO1 全景视频脚本与复盘实录（worlds-s16-s1-gen0-showcase-bo1-opener）

- **版本基底**：`Gen 0` | **BP 模式**：`tournament_bo5` | **Seed**：`3275458056`
- **选边与先手**：**蓝方(SW) = USA** · **红方(NE) = CHN** · **BP 先手一抢 = CHN (红方先选 · 2026双权分离)**
- **胜负与时长**：**CHN 胜（红方）** · `37.84 分钟` · 总人头 **USA 16 - 43 CHN**
- **语音室统计**：总调用 `156` 次 · 分歧 `8` 次 · 选手交锋 `7` 次 · 摇摆位 `2` 个 · 兜底 `0` 次 · 花费 `$1.1915`
- **广播级质检**：⚠️ **需关注**：heavy_feed:B5(0/13/2) ; recall_spam:R3(10)

---
## 〇、赛前抛硬币、2026 选边/先后手分离博弈与多代训练赛球探简报
- 🪙 **抛硬币结果**：**CHN 队获胜**（先选权利）
- 🎙️ **CHN 主教练（`deepseek/deepseek-v4.1-flash`）先手拍板**：行使「BP 先后手权」→ 锁定 **先选先 Ban（一抢）**
  > 理由：「蓝红边胜率差仅约2个百分点（CHN蓝40%对红38%，USA蓝62%对红60%），但先手能优先处理版本T0并避免把Zac、Sejuani、Caitlyn等直接送给USA。USA的B2 Zac 6/6、Sejuani 6/7，B4 Caitlyn 12/14，放其先选滚雪球风险明显更高。CHN先抢可锁定/拆解USA高胜率绝活，并围绕己方Sejuani、Corki、Malphite构建更稳。」
- 🎙️ **USA 主教练（`anthropic/claude-opus-5.5`）反手落子**：行使「选边权」→ 锁定 **蓝方 (SW)**
  > 理由：「CHN 已拿走一抢，USA 改用选边权锁定蓝方。118 场全样本中蓝方胜率 53%、红方 47%；USA 在蓝方的 62% 也高于红方的 60%，同时把 CHN 推到其更低的红方胜率 38%（蓝方为 40%）。v8 红方 3/4 仅有 4 场，样本过小，不足以推翻全样本趋势；我方再以后手五楼康特针对其 Sejuani、Corki、Malphite，并按备忘录从蓝方下半区推进 Sejuani、Xayah、Lulu 的控龙与下路资源轴。」
- ✅ **最终落定**：蓝方 = **USA** | 红方 = **CHN** | 先选先 Ban = **CHN（红先蓝后）**

【赛前多代训练赛官方球探简报（加权合并 worlds-s16-v10-hybrid-1bo5×1 + worlds-s16-v9-hybrid-5bo5×0.65 + worlds-s16-v8-hybrid-5bo5×0.3 + worlds-s16-v7-hybrid-6bo5×0.15 + worlds-s16-v6-patch26-10bo5×0.15 + worlds-s16-v5-coach-10bo5×0.15，共 32 轮 BO5 / 118 场真实对战）】
- **交锋总盘**：三代合计 **USA 72-46 CHN**（大场 22-10），最新 166 英雄全修版 `v8` 为 **USA 1-3 CHN**，场均局时 `38.1m`。
- **蓝红地图边真实胜率（选边/先后手博弈核心参考）**：全样本 **蓝方(SW) 62/118 (53%) vs 红方(NE) 56/118 (47%)**；最新 `v8` 蓝方 **1/4 (25%)** vs 红方 **3/4 (75%)**；分队细化：USA 在蓝方 42/68(62%)、在红方 30/50(60%)；CHN 在蓝方 20/50(40%)、在红方 26/68(38%)。
- **版本 T0 高胜率答案榜（时间衰减加权）**：zac(加权94%,总9/10)、renekton(加权92%,总4/5,最新v8:1/1)、jinx(加权86%,总9/11)、jhin(加权86%,总4/5)、volibear(加权78%,总6/8)、sejuani(加权77%,总16/23,最新v8:1/1)、caitlyn(加权77%,总19/25)、corki(加权76%,总4/6,最新v8:1/1)、graves(加权74%,总7/10)、lee_sin(加权70%,总8/15,最新v8:1/1)、ornn(加权70%,总16/25,最新v8:1/1)、anivia(加权70%,总17/26,最新v8:1/1)。
- **版本陷阱/低胜率警戒榜**：janna(2/9 22%)、kha_zix(3/10 30%)、twisted_fate(3/10 30%)、mordekaiser(4/16 25%)、gragas(7/26 27%)、vi(9/21 43%)、syndra(5/15 33%)、nidalee(1/4 25%)。
- **高胜率实证联动组合（>=3 场）**：上野 shen+sejuani(4/4 100%)、中野 jarvan_iv+ahri(4/4 100%)、上野 malphite+graves(4/4 100%)、下路 jinx+lulu(4/4 100%)、上野 malphite+sejuani(3/3 100%)、下路 caitlyn+alistar(3/3 100%)、上野 malphite+jarvan_iv(3/3 100%)、中野 zac+anivia(3/3 100%)、上野 poppy+vi(3/3 100%)、下路 ezreal+alistar(3/3 100%)。
- **高频对位克制实证**：下路 caitlyn压sivir(6/6)、下路 xayah压ashe(5/6)、下路 ezreal压kai_sa(5/5)、上路 malphite压aatrox(5/5)、中路 annie压galio(4/5)、下路 ezreal压xayah(4/5)、下路 sivir压ezreal(3/4)、辅助 nautilus压milio(3/4)、下路 xayah压sivir(3/4)、中路 lissandra压annie(3/4)。
- **166 英雄池提示**：以上胜率覆盖历史出场过的 99 位英雄；`v8` 新增 54 英雄中未在大样本检验过的可作奇兵但需权衡稳定性。本场为一局定胜负正赛 BO1（不再迭代代码），所有选手当前均为零故障 `Gen 5` 满血状态，请直接用真实训练赛胜率数据说服或驳回队友请愿！

---
## 一、赛前选手 BP 请愿（Wishlists）

### USA 蓝方语音室（BP后手五楼康特）
- **B1/B1 (top)** [weak_side_ok] 想选=`ornn/malphite/renekton` 想Ban=`darius/zac` 摇摆=`ornn/malphite`：「教练，我奥恩刚热手且14胜5.1KDA，石头人11胜8.2KDA还百分百联动打野、专克对面剑魔，鳄鱼也是版本92%胜率且我全胜！我可以抗压把资源让给下路，五楼留给我看对面阵容拿康特，顺手把对面热手的诺手或版本怪物扎克按了吧。」
- **B2/B2 (jungle)** [objective_control] 想选=`sejuani/zac/graves` 想Ban=`lee_sin/xin_zhao` 摇摆=`jarvan_iv/volibear`：「我打赛季热手猪妹或扎克，前期锁线权和巢虫，别把酒桶、螳螂、豹女塞给我。先禁对面热手盲僧和赵信，我负责小龙和三层巢虫节奏。」
- **B3/B3 (mid)** [objective_control] 想选=`anivia/orianna/ahri` 想Ban=`lissandra/cassiopeia` 摇摆=`annie/malphite`：「我们五楼有康特权，我手里的冰鸟是练得最熟的英雄（15胜22场，最近训练1/1），也在版本T0榜里，请留给我最后锁。另外，配个扎克能走zac+anivia组合，训练赛3/3；建议ban掉对面中单正热手的丽桑卓和蛇女，我负责中路的AP伤害和控龙阵地，防止我们被全菜刀叠甲。」
- **B4/B4 (bot)** [protect_carry] 想选=`jinx/caitlyn/ezreal` 想Ban=`zac/corki` 摇摆=`ezreal`：「露露能拿就给我金克丝，我个人八场全胜，金露组合也四战全胜；团战留变羊保我，我打前排等启动。对面先亮轮子妈就换女警配牛头，训练赛女警打她六战全胜。」
- **B5/B5 (support)** [protect_carry] 想选=`lulu/alistar/lux` 想Ban=`caitlyn/jinx` 摇摆=`lux/pyke`：「我要锁璐璐保Jinx，下路jinx+lulu训练赛4/0全胜，我璐璐12胜KDA6.2；Ban掉凯特琳金克丝别放T0答案给对面。」

### CHN 红方语音室（BP先手一抢）
- **R1/R1 (top)** [strong_side] 想选=`malphite/darius/renekton` 想Ban=`ornn/fiora` 摇摆=`lee_sin/sett`：「我手里malphite数据最稳而且版本榜单压制B1的aatrox/他的ornn池，建议先手帮我抢石头人；如果想打摇摆我可以补人马/猴子位资源，但ornn和fiora必须ban掉别放给B1。」
- **R2/R2 (jungle)** [objective_control] 想选=`zac/xin_zhao/lee_sin` 想Ban=`sejuani/jinx` 摇摆=`amumu/jarvan_iv`：「一抢给我zac，加权94%（9/10）我本人3/4、KDA7.3，是全场最稳的答案；若被抢就走xin_zhao（3/7、KDA4.8、训练1/1）打前期节奏，别让我碰hecarim/kha_zix这两个我2/11和0/6的坑。请Ban掉sejuani断Grok热手和shen/malphite+sejuani的4/4、3/3联动，再Ban jinx拆jinx+」
- **R3/R3 (mid)** [objective_control] 想选=`lissandra/orianna/corki` 想Ban=`anivia/ahri` 摇摆=`galio/aatrox`：「先按Anivia和Ahri，我优先Lissandra/Orianna推线先动配合打野控资源；若阵容缺AD可转Corki，Galio/Aatrox能上中摇摆，别让对面舒服叠甲。」
- **R4/R4 (bot)** [protect_carry] 想选=`caitlyn/jinx/corki` 想Ban=`ezreal/lulu` 摇摆=`ashe/corki`：「建议一抢女警吃下路线权，拿不到就金克丝；辅助优先布隆这类保排，打野多靠下，别让我独自面对强开。」
- **R5/R5 (support)** [weak_side_ok] 想选=`alistar/blitzcrank` 想Ban=`` 摇摆=`无`：「优先拿我熟悉且契合体系的英雄。」

---
## 二、20 手 BP 征召记录（红方先选）

### 第 1 手 · R1 · CHN 红 BAN → **`sejuani`**
- ⚖️ **主教练裁决分歧**: R1想Ban Ornn/Fiora、R4想Ban Ezreal/Lulu，但首Ban优先断Grok的Sejuani：其个人Sejuani 6/7、KDA44.3，且Sejuani加权77%并联动Malphite(3/3)、Shen(4/4)胜率极高，放给USA蓝方风险最大；我们随后一抢Zac(加权94%,9/10)以抢代Ban，Ornn/Fiora与Ezre
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 首Ban锁死Sejuani断Grok野区节奏，下一手我们直接一抢Zac，全队按此执行。

### 第 2 手 · R1 · USA 蓝 BAN → **`corki`**
- 🎙️ **B3/B3 (mid)** [propose → zed]: 我的池子里 anivia、annie 都是站桩法师，最怕 zed 这种刺客单杀加打野越塔。这手先把 zed 按了，我中路才能放心拿 AP，全队不至于全是物理伤害被对面叠甲。
- ⚖️ **主教练裁决分歧**: 驳回B3首轮Ban Zed的提议。R3（DeepSeek）的专精和战绩里都没有Zed，118场训练赛里Zed也没有任何胜率记录，首轮用掉一个Ban去防它收益太低。真正的威胁是Corki：版本T0加权76%（总4/6，最新v8 1/1），R4拿它4胜5场且正处热手，CHN选先手时也明说要围绕Corki构建阵容，B4同样怕Ban它。所以这手Ban Corki，既
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 首Ban Corki，拆掉CHN下路功能核和R4热手；Zac、Jinx、Caitlyn能抢就抢，B3的中路需求留到二轮Ban针对R3的Lissandra、Cassiopeia、Orianna处理。

### 第 3 手 · R1 · CHN 红 BAN → **`jinx`**
- 🎙️ **R1/R1 (top)** [propose → vayne]: 这手Ban建议按掉Vayne——我池子里Malphite/Darius/Aatrox都怕上路VN拉扯，断掉对面康特位，我一三手可以放心锁。
- ⚖️ **主教练裁决分歧**: R1想按Vayne，但Vayne不在USA的B1/B4英雄池内且加权榜无支撑，属浪费Ban；按数据显示B4的Jinx 8/8、KDA10.2、加权86%并联动Lulu 4/4(100%)杀伤最大，且我们一抢Zac后无法再干扰其下路，故此手必Ban Jinx。R1的Malphite对位顾虑留待后续用摇摆位与Ornn/Fiora二轮Ban解决。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 按掉Jinx断其最肥下路轴，下一手我们一抢Zac，全队执行。

### 第 4 手 · R1 · USA 蓝 BAN → **`lee_sin`**
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 二Ban Lee Sin，掐断R2的热手盲僧和中野节奏（版本加权70%、最新v8 1/1），B2也点名怕Ban它；Zac和Caitlyn留着二三楼连抢，最后一个首轮Ban看CHN动向再定，可能按Darius或Karma。

### 第 5 手 · R1 · CHN 红 BAN → **`poppy`**
- 🎙️ **R2/R2 (jungle)** [warn → poppy]: 红方是后手，蓝方先选，Zac抢不到还可能被对面直接拿走；更要命的是Poppy一个W就锁死Zac和我池子里皇子/人马/卡兹克的进场，8:00巢虫团我全程贴不上人。这手建议按Poppy，Zac留后手再拿，真被抢我就上阿姆姆或皇子撑前期节奏。
- 🎙️ **R3/R3 (mid)** [propose → syndra]: 这手建议按Syndra，别动Orianna——Zac一抢后我拿Orianna/Lissandra都能保中线权，把Syndra放给对面才是真隐患。
- 🔥 **R2/R2 反驳/回应 R3** [compromise]: Syndra的隐患我认，但Poppy的W是一键锁死Zac和我皇子/人马/卡兹克的全部进场，8:00三只巢虫分开抢的贴身团我直接废掉，所以这手先按Poppy、下一轮再补Syndra。对面真拿Syndra你就Lissandra/Orianna保中线权，我按中上推线的一侧开野，2-3级抓中或反蹲把线权换成巢虫层数和第一条小龙
- 🔥 **R3/R3 反驳/回应 R2** [compromise]: 折中：这手先按Poppy，但中单我锁Syndra/Orianna保线权；Zac后手再拿，8分钟巢虫团我提前推线先到。
- ⚖️ **主教练裁决分歧**: R2与R3已折中一致按Poppy，我采纳：Poppy的W对Zac及R2池进场体系是硬性克制，B1的Poppy 8/11稳定有威胁，且Poppy加权榜未见高价值；Syndra属陷阱榜(5/15,33%)，放给对面收益有限，无需消耗Ban。Q中单以Lissandra/Orianna保线权，Zac留一抢。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 按Poppy解除进场克制，下一手我们一抢Zac，中路按线权英雄走，全队执行。

### 第 6 手 · R1 · USA 蓝 BAN → **`karma`**
- 🎙️ **B1/B1 (top)** [object → darius]: 别按诺手，这英雄我自己专精，留着我能拿也不怕对面抢，最后一个Ban位按卡尔玛或者给中下吧。
- 🎙️ **B3/B3 (mid)** [object → karma]: 别Ban Darius，那是我池子里的上中摇摆牌，留着给我们二楼抢，还能骗对面BP。红方三个Ban都在打打野和下路，没露出要拿Darius的意思，这手Ban Karma更划算。
- 🔥 **B1/B1 反驳/回应 B3** [compromise]: 行，那这手先按卡尔玛，把诺手放出来当上中摇摆，二楼抢下来再看对面阵容决定谁玩，好打的话优先给我走上。
- 🔥 **B3/B3 反驳/回应 B1** [compromise]: 同意不按诺手，留给你二楼抢，还能当上中摇摆骗对面BP；最后一个Ban位我建议按卡尔玛，她能中能辅，ban掉能直接砍掉红方的摇摆空间。
- ⚖️ **主教练裁决分歧**: 采纳B1和B3的妥协方案，这手Ban Karma，不Ban Darius。理由有三。第一，Karma是R5的头号英雄，8胜14场且正处热手，备忘录也把Corki/Karma列为下路功能核。Corki已经被我们Ban掉，再Ban Karma就能把这条轴彻底拆掉。第二，Karma能打辅助、中路和上路，Ban掉能直接压缩红方的摇摆空间。第三，R1的Darius只有
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 三Ban Karma，彻底拆掉CHN的下路功能核和R5热手；选人阶段二三楼优先连抢Zac和Caitlyn，Darius留在池子里当诱饵，B1准备好Ornn或Malphite接对面上路。

### 第 7 手 · R1 · CHN 红 PICK → **`zac`** (摇摆: jungle)
- ⚖️ **主教练裁决分歧**: 队内无异议：R2的Zac为版本加权第一(加权94%,9/10，本人3/4 KDA7.3)，且Poppy已被我们按掉解除其唯一进场克制，红方一抢直接锁定，宁可不摇摆也不放给Grok的Zac 6/6。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一抢Zac锁定野区核心，Poppy已被按掉无进场封锁，全队围绕Zac控巢虫与小龙推进。

### 第 8 手 · R1 · USA 蓝 PICK → **`caitlyn`**
- 🎙️ **B2/B2 (jungle)** [flex_claim → graves]: Zac和塞女都没了，B2直接锁格雷夫斯，别再把我的位留给诱饵。二三楼改连抢格雷夫斯加凯特，达瑞斯继续钓着。
- 🎙️ **B3/B3 (mid)** [flex_claim → malphite]: Zac被抢了，这两手建议直接锁Caitlyn加Malphite。石头在我池子里能上能中，对面猜不出分路就不好针对，还能先把AP伤害和开团手段补上，B1后面再看对面上单拿Ornn或其他坦克。
- 🎙️ **B4/B4 (bot)** [propose → caitlyn]: 这手给我锁女警，第二手拿锤石。线上他钩中我接夹子，团战留厄运钟摆断扎克的跳，别跟钩飞走。
- 🔥 **B2/B2 反驳/回应 B3** [compromise]: 石头你中路灵活锁没问题，女警给下路别跟我抢。打野我锁格雷夫斯，前期靠线权控龙和巢虫，你补AP和开团就行。
- 🔥 **B3/B3 反驳/回应 B2** [compromise]: 女警先锁给B4没问题，但格雷夫斯加女警再加钓着的达瑞斯就是全AD，对面一叠甲就崩，第二手我坚持拿石头补AP和开团，还能上中摇摆藏分路。打野下一轮我们优先给你找带魔伤或控制的野核，格雷夫斯还在就再议。
- ⚖️ **主教练裁决分歧**: 三位队员都同意女警先锁给B4，这手直接执行：女警版本加权77%（总19/25），B4本人12胜14场；对面R4也有女警7/11，必须先抢下来。真正的分歧在下一手是拿Graves还是Malphite，我裁定先拿Malphite，Graves放到第二轮。理由有三。第一，CHN选先手时明说要围绕Malphite构建阵容，R1的石头人也有8/13，Malphite被
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 这手锁Caitlyn给B4，下一手立刻抢Malphite当上中摇摆、截掉CHN的核心；B2的Graves在第二轮补上，凑出4/4全胜的石头加男枪上野。

### 第 9 手 · R1 · USA 蓝 PICK → **`malphite`** (摇摆: top/mid)
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 二楼按计划抢Malphite，先不定上路还是中路，等10个英雄全部亮出再分给B1或B3；Graves和Ornn留给第二轮。

### 第 10 手 · R1 · CHN 红 PICK → **`orianna`**
- 🎙️ **R1/R1 (top)** [propose → darius]: malphite被抢不影响我们，我上路直接锁Darius，专精池里对线压制力和单带都稳，配Zac开团互补。
- 🎙️ **R2/R2 (jungle)** [flex_claim]: Zac是我的，锁野区不用摇摆；提醒一句8:00那波巢虫别三只一起摊伤害——同伴死会回25%已损+12%最大，必须集火单只或直接偷，R3这两手请给我配能抢线权的中单（Galio/Orianna一类），否则我6级前带Zac进虫坑就是给Malphite传送收人头。
- 🎙️ **R3/R3 (mid)** [propose → orianna]: 先给我锁Orianna，Zac进场配球、中路有线权还能补AP；第二手别补AP，留个AD上单/摇摆位。
- 🎙️ **R4/R4 (bot)** [propose → ashe]: 这手直接Ashe+Morgana：2v2有射程和消耗不怵Caitlyn，黑盾保我化解Malphite强开，寒冰大招还能配合Zac接连控。
- 🎙️ **R5/R5 (support)** [propose → alistar]: 我直接锁牛头，对面石头进场、女警点人我都能顶开保AD，配合扎克双开团小龙坑冲阵控视野都好用。
- 🔥 **R1/R1 反驳/回应 R3,R4** [insist]: R3说得对，上单不补AP所以我坚持锁Darius，正好满足你要的AD上路+Zac进团阵容。R4的Ashe+Morgana没问题，黑盾正好补我们被Malphite强开的缺口，我这手就Darius不摇摆。
- 🔥 **R3/R3 反驳/回应 R1,R4** [insist]: R1你Darius单带可以，R4的Ashe+Morgana双控也适配Zac，但中路先给我Orianna：有线权能给Zac配球，AP伤害也补上，别让阵容变成全AD。教练若担心摇摆，我这手Orianna还能保留中辅迷惑性。
- 🔥 **R4/R4 反驳/回应 R1,R3** [insist]: R1、R3，中上按你们补开团和AP没问题，但这手我坚持Ashe：下路对Caitlyn有消耗和线权，配Morgana黑盾最稳化解Malphite强开，Zac进场我也能接大。
- ⚖️ **主教练裁决分歧**: 裁决：先锁Orianna而非R1的Darius。理由：①Orianna是敌方B3的核心绝活(8W/11G KDA2.2)，此刻不拿必被蓝方下一手抢走，属以抢代Ban；②Zac进场配球是R2明确要求的中野联动，AP伤害结构也补上；③Darius虽好，但敌方上路是Malphite(11W/16G KDA8.2)，历史malphite压aatrox 5/5证明护甲
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁Orianna抢下B3绝活并配Zac进场，R1上路忍一手、下轮按Ornn/Fiora再补你的对位英雄，全队执行。

### 第 11 手 · R1 · CHN 红 PICK → **`ashe`**
- 🎙️ **R2/R2 (jungle)** [propose → jarvan_iv]: 打野给我锁皇子，Zac去上单顶石头人，我三级EQ抓下压凯特琳的线权，8分钟巢虫我能单人先手抢层。中期我EQ挑飞把发条球直接送进人堆，比阿木木前期没清野没抢虫强太多。
- 🎙️ **R4/R4 (bot)** [propose → ashe]: 我锁Ashe，射程能扛Caitlyn的2v2压制，大招还能配Zac、Orianna先手；辅助请补保排，别让我团战吃Malphite无解开。
- 🎙️ **R5/R5 (support)** [propose → alistar]: 三手直接锁牛头吧，对面女警前期压不动我，石头人大招我也能顶开保后排，刚好我赛前也想练。
- 🔥 **R2/R2 反驳/回应 R4,R5** [compromise]: Ashe我认，但牛头在女警面前前期推不动线，我三级EQ不抓下改抓中给发条球权，8分钟巢虫等Zac上路推完线三人一起分抢层数，别指望我单人先手。牛头记住石头人大招不可阻挡你顶不开，W/Q留着落地反手保Ashe，做不到就换布隆这类保排。
- 🔥 **R4/R4 反驳/回应 R2,R5** [insist]: R2皇子可以锁，R5牛头也能拿，但我必须锁Ashe保下路线权和远程先手；牛头团战留技能顶开石头人和刺客，别一头扎进人堆让我没人保。
- ⚖️ **主教练裁决分歧**: 裁决：本轮锁Ashe给R4，暂不锁Jarvan。①R2提的Jarvan需把Zac挤去上路，等于强行让R1无位可打，且Zac(AP坦开团)在上路对Malphite(11W/16G KDA8.2)会被护甲+反手团控废掉，团队结构受损；②Jarvan不紧急，敌B2虽池内有但无高胜率实证，可留后手；③Ashe是R4亲自坚持且历史xayah/caitlyn系对位中As
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁Ashe定下路远程先手，R2继续执Zac不要摇摆去上，下一手我给R1和R5补对位英雄，全队按此执行。

### 第 12 手 · R1 · USA 蓝 PICK → **`alistar`**
- 🎙️ **B4/B4 (bot)** [propose → thresh]: 这手抢锤石，留E扫断扎克带球进场，寒冰有箭时灯笼给我。线上你钩中我接夹子，不用拿下路压制力换保排。
- ⚖️ **主教练裁决分歧**: 驳回B4选锤石的提议。锤石不在B5的专精和战绩里，没有任何训练赛样本，一局定胜负的BO1不能让辅助临场打没练过的英雄。这手改抢Alistar，理由有三。第一，下路caitlyn+alistar实证3/3全胜，B5的牛头是7胜10场、KDA 4.9。第二，牛头是R5的热手英雄（最新训练1/1，5/12），而红方剩下的两手正好是上单和辅助，先抢下来就是以抢代Ba
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 这手锁Alistar给B5，打出3/3全胜的女警加牛头下路，顺手截掉R5热手；二轮Ban重点盯对面上单和辅助，Graves和Ornn留到最后两楼补上野。

### 第 13 手 · R2 · USA 蓝 BAN → **`renekton`**
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 二轮首Ban Renekton：它是版本加权92%的T0，也是R1的热手，备忘录把它列为上路线权威胁；Ban掉后红方剩下的上单和辅助两手压力减半，我们最后几楼按计划补Graves给B2，再用Anivia或Ornn完成上中分配。

### 第 14 手 · R2 · CHN 红 BAN → **`jarvan_iv`**
- 🎙️ **R2/R2 (jungle)** [propose → jarvan_iv]: 这手必须按掉皇子：他们已经石头人+牛头两段AOE击飞，再加EQ旗矛进场，Ashe和Orianna零位移就是被点名的靶子。而且我Zac前期对拼吃亏，皇子配上石头人上路线权，8:00那波三只巢虫我们一只都摸不到，节奏直接被他们从头压到龙魂。
- 🎙️ **R3/R3 (mid)** [propose → yasuo]: 对面已出玛尔扎哈？不，是石头人+牛头双击飞，亚索接大对我们奥莉安娜+艾希无位移双C太致命，这手建议直接按掉亚索。
- 🎙️ **R4/R4 (bot)** [propose → jarvan_iv]: 建议按皇子，不然他配石头人、牛头连环强开，我Ashe没闪就被盖到死，团战很难输出。
- 🔥 **R2/R2 反驳/回应 R3,R4** [insist]: R3，亚索还得他们自己占中单位去抢，没人把他送进来就得贴脸走位，奥莉安娜对线能压他；R4的点才是要害——皇子EQ+天崩地裂是把石头人、牛头两段击飞串成必杀链的那一环，专门点名我们没位移的Ashe和奥莉安娜。这手我坚持按皇子：他在我Zac前期对拼吃亏、上路线权也在他们手里，8:00那三只巢虫我们一层都摸不到，第二条龙的地
- 🔥 **R3/R3 反驳/回应 R2,R4** [insist]: 皇子强开我认，但亚索接石头人+牛头双击飞对我们奥莉安娜+艾希更致命，这手必须优先按亚索。皇子若放出来，我中单可以拿加里奥/岩雀配合Zac打反手，别让双C被亚索直接锁死。
- 🔥 **R4/R4 反驳/回应 R2,R3** [insist]: 我站R2，继续按皇子：他的EQ配石头人、牛头连环强开，会让我和Orianna完全没有输出空间。亚索先靠虚弱、留控制和站位处理，团战保排优先。
- ⚖️ **主教练裁决分歧**: 裁决：按皇子，采纳R2/R4。①Jarvan不在敌方B2的专精名单内，但实证联动malphite+jarvan 3/3、jarvan+ahri 4/4显示其正是把Malphite/Alistar两段击飞串成必杀链的关键一环，对我们Ashe+Orianna无位移双C杀伤最大；②R3担心的yasuo不在B3池(ahri/anivia/annie/ekko/ori
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 按皇子断其强开串联链，R3下一手若中单位被压就上Galio/Taliyah反手，R1与R5本手补对位与保排，全队执行。

### 第 15 手 · R2 · USA 蓝 BAN → **`morgana`**
- 🎙️ **B4/B4 (bot)** [propose → thresh]: 末Ban锤石吧。寒冰W减速接钩，我和牛头很难压线；牛头顶进去还会被厄运钟摆打断，寒冰也能点灯笼撤。
- ⚖️ **主教练裁决分歧**: 驳回B4末Ban锤石的提议，改Ban Morgana。第一，R5的专精和战绩里都没有锤石，118场训练赛里也没有他的胜率记录，用最后一个Ban去防对面没练过的英雄收益太低。第二，R5真正的威胁是Morgana：她是R5的热手（最新训练1/1），场次也最多（7胜20场），备忘录明确把Morgana/Alistar列为强控反手。牛头已经被我们抢下，再Ban Mo
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 末Ban Morgana，封死R5的热手黑盾反手，保住石头和牛头的开团；R5大概率在Lulu、Nautilus、Milio里选，B4和B5按女警加牛头3/3全胜的节奏压线，最后两楼补Graves给B2，再用Ornn或Anivia完成上中分配。

### 第 16 手 · R2 · CHN 红 BAN → **`ahri`**
- 🎙️ **R2/R2 (jungle)** [propose → vi]: 皇子已经断了，但蓝方打野位还留着蔚——她R是不可阻挡点名，扎克身体挡不住，奥莉安娜和艾希两个无位移直接被石头人+牛头串起来。禁蔚，逼他们拿格雷福斯/螳螂这类无强开打野，8:00三只巢虫我扎克带惩戒稳吃两层，前期节奏就在我们手里。
- 🎙️ **R3/R3 (mid)** [warn → yasuo]: 教练，皇子已经被我们自ban了，别再按皇子做串联；末ban优先Yasuo，蓝方下手中单补刺客/风墙会配合Malphite+Alistar强开冲死奥莉安娜和艾希。
- 🔥 **R2/R2 反驳/回应 R3** [insist]: 风墙挡不了蔚R的不可阻挡点名，我扎克的身板也拦不住这条突进，而亚索没Q3旋风前置就是被奥莉安娜球+艾希减速风筝的近战，中路线权我们自己能压住。末ban必须给蔚：断了强开他们只剩格雷福斯/螳螂这类无点名打野，8:00我带惩戒稳吃两层巢虫（每层每人每2秒8点塔真伤），下路推线换首龙、第二条转地形，前期节奏才在我们手里。
- 🔥 **R3/R3 反驳/回应 R2** [insist]: 蔚的强开我认，但亚索风墙加石头牛头会直接冲死奥莉安娜和艾希，末ban我坚持Yasuo；蔚可以用中辅摇摆和视野链限制。
- ⚖️ **主教练裁决分歧**: 裁决：R2的Vi、R3的Yasuo都不是最优末ban——数据上Vi加权仅43%(9/21,陷阱警戒)、且B2的专精池(elise/graves/volibear/kayn/kha/hec/nidalee)无Vi，Yasuo也不在B3池(ahri/anivia/annie/ekko)，两者皆非USA主力，等于空耗Ban。真正高价值威胁是B3的Ahri(15/2
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 末ban锁定Ahri断B3收割点，R5这轮补强保排(优先Nautilus/Alistar一类可留R2的进场)，R1上路落对位英雄，全队执行。

### 第 17 手 · R2 · USA 蓝 PICK → **`graves`**
- 🎙️ **B3/B3 (mid)** [flex_claim → anivia]: 这手先锁Graves，最后一手给我Anivia，石头定上路。女警加男枪都是物理，没有Anivia的魔法伤害，Zac和Ashe叠护甲就能硬吃我们；而且冰鸟的墙能配合石头和牛头切割团战，中路对Orianna也不亏。
- 🎙️ **B4/B4 (bot)** [warn]: 扎克带发条球跳我，牛头别跟石头一起冲，留W顶断扎克的E。下路要压塔，男枪先帮排墙后视野，不然寒冰一箭我就没法躲后续。
- ⚖️ **主教练裁决分歧**: 采纳B3的方案：这手先锁Graves给B2，五楼大概率给B3 Anivia。第一，上野malphite+graves实证4/4全胜。Graves版本加权74%，B2本人7胜10场。R2已经锁了Zac，红方剩下两手是上单和辅助，不会拿打野Graves，所以现在锁他不暴露信息。第二，B3担心伤害结构的问题我认同。女警和男枪都是物理伤害，Anivia能补上稳定魔伤
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 四楼锁Graves给B2，石头男枪上野按4/4全胜的打法控小龙和巢虫；五楼看红方上单和辅助再拍板，默认给B3 Anivia补魔伤，石头走上路。

### 第 18 手 · R2 · CHN 红 PICK → **`camille`**
- 🎙️ **R1/R1 (top)** [propose → camille]: 对面上单已锁石头人，Darius被E削攻速太难打，我要Camille——真伤凿穿护甲堆、中后期单带切C位都成立，跟Zac前排分工也清晰。次选Aatrox保对线稳态。
- 🎙️ **R2/R2 (jungle)** [flex_claim]: Zac锁我打野，我赛前就在练：E进场把Orianna球送进人堆是必杀combo，Ashe箭接第二段控，R1那手就能纯对位Malphite不用管我。但Graves三级必进我野、8:00巢虫是三只独立仇恨可分抢，中下那波必须提前推线到河道，别让我裸1v2丢三层塔伤。
- 🎙️ **R3/R3 (mid)** [propose → wukong]: Zac摇去上单扛Malphite，打野锁Wukong补AD开团，R5拿Nautilus保我/Orianna，别让对面Malphite+Alistar强开白赚。
- 🎙️ **R5/R5 (support)** [propose → blitzcrank]: 牛头被对面抢了我锁机器人，对线能勾女警压下路线权，出钩留着也能断石头人进场，刚好我练一手。
- ⚖️ **主教练裁决分歧**: 裁决：锁Camille给R1，驳回R3的Wukong打野方案。①R3方案要把Zac挤上单顶Malphite(11W/16G KDA8.2)，Zac是AP坦开团、无真伤，对护甲坦+反手团控完全浪费，破坏已定的Zac打野核心；②Camille真伤无视Malphite护甲堆，正克B1这个14/19的护甲坦，且边线单带与Zac前排分工清晰，R1主动请战；③R5的Bl
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁Camille定上路真伤凿穿Malphite，R2继续执Zac打野不要摇摆，末手我给R5补Nautilus保Ashe，全队执行。

### 第 19 手 · R2 · CHN 红 PICK → **`rakan`**
- 🎙️ **R5/R5 (support)** [propose → blitzcrank]: 教练我想练把机器人，对线勾女警比泰坦好出机会，开团保排也够用
- ⚖️ **主教练裁决分歧**: 裁决：驳回R5的Blitzcrank。理由用真实训练数据：Blitzcrank在118场样本中零出场、无任何胜率支撑，属高风险练手位；而R5池内可用的Rakan 4W/7G(约57%) 是他除被Ban的Karma(8/14)、Morgana(7/20)外胜率最高的保排位，Nautilus仅4W/13G(约31%)明显偏低。Rakan的护盾+位移反手正好化解M
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁Rakan做反手保排与二次进场，Blitzcrank本局不练，最后R2锁定Zac打野，全队按开团-护盾-远程控的链条执行。

### 第 20 手 · R2 · USA 蓝 PICK → **`anivia`**
- 🎙️ **B4/B4 (bot)** [warn]: 牛头别跟石头一起开，卡蜜尔带发条球跳我，留W把她顶出大招圈，我才能拉开点人。
- ⚖️ **主教练裁决分歧**: B4的提醒全队执行：Alistar不跟Malphite同时开团，留W把Camille顶出她的大招圈，保护Caitlyn。五楼最终给B3 Anivia，Malphite定给B1走上路。理由有三。第一，伤害结构：Caitlyn和Graves都是物理伤害，Anivia补上稳定魔伤。她版本加权70%（总17/26），B3本人15胜22场，最近训练1/1。如果改拿Or
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 末手锁Anivia给B3，Malphite分给B1上路抗住Camille，上野按Malphite加Graves 4/4全胜的打法拿小龙和巢虫；团战由冰墙切断Zac、Camille和Rakan的进场，Malphite先手大招，Alistar留W保Caitlyn，打出Caitlyn加Alistar 3/3全胜的下路。

---
## 三、最终分路分发、召唤师技能/符文确认与双主教练战术板

### USA 蓝方 分路确认与主教练战术板（`anthropic/claude-opus-5.5`）
- **分路思路**：摇摆英雄Malphite分给B1走上路。他的护甲和W减攻速正好克制Camille的物理伤害，B1本人11胜16场、KDA 8.2，可以弱侧抗压，并和Graves打出上野4/4全胜的组合；B3用Anivia补魔伤，冰墙负责切断Zac、Camille和Rakan的进场。符文方面，Caitlyn带强攻、Alistar带余震加虚弱，B4和B5以下路3/3全胜的女警加牛头为强侧，压线控小龙、冲龙魂；团战坚持前排对后排，Malphite先手大招，Alistar留W顶开Camille，集火顺序为Ashe、Orianna、Rakan。
- **战术纲领**：一级团=`standard_guard` | 强侧=`bot` | 弱侧=`top` | 团战风格=`front_to_back` | 资源重心=`dragon_soul_first` | 集火序=`R4 → R3 → R5 → R2 → R1`
- **B1/B1 (top) → `malphite`** | 技能=`flash+teleport` | 基石=`grasp_of_the_undying` | 对线姿态=`freeze_near_tower` | 反制方向=`armor_defense` | 选手确认：「闪现传送配合不灭之握非常适合石头人上路对抗青钢影，确认保持原配置。」
- **B2/B2 (jungle) → `graves`** | 技能=`flash+smite` | 基石=`conqueror` | 野宠=`scorchclaw` | 对线姿态=`aggressive_trade` | 反制方向=`anti_heal` | 选手确认：「Graves打野保持闪现惩戒与征服者，灼烧爪适配持续作战。」
- **B3/B3 (mid) → `anivia`** | 技能=`flash+teleport` | 基石=`arcane_comet` | 对线姿态=`safe_farm` | 反制方向=`zhonya_rush` | 选手确认：「保持闪现+传送+奥术彗星，对线奥莉安娜能稳定消耗，传送便于支援；需注意Zac、Camille、Rakan的开团，大招墙体留给反开团。」
- **B4/B4 (bot) → `caitlyn`** | 技能=`flash+cleanse` | 基石=`press_the_attack` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen` | 选手确认：「保留闪现和强攻，将治疗换为净化，以解除艾希大招的晕眩。」
- **B5/B5 (support) → `alistar`** | 技能=`flash+exhaust` | 基石=`aftershock` | 对线姿态=`aggressive_trade` | 反制方向=`mr_defense` | 选手确认：「确认牛头带余震闪现虚弱不变」

### CHN 红方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：摇摆归属彻底落定：Zac固定回R2打野而非上单，避免被Malphite护甲+反手团控废掉；Camille回R1用真伤凿穿B1的护甲坦，Orianna稳住R3中线权配Zac进场，Ashe+Rakan下路R4/R5组反手保排化解Malphite+Alistar强开。符文中Camille带Grasp压对线、Zac带Aftershock做先手坦、Orianna Phase Rush提高走位存活、Ashe致命节奏打持续输出、Rakan Guardian强化保排，双Exhaust专防多段不可阻挡强开。战术板以top为强侧、bot为弱侧（Caitlyn+Alistar前期线权硬），团战打前压后拉，以龙魂节奏换后期双C（Camille/Ashe/O
- **战术纲领**：一级团=`standard_guard` | 强侧=`top` | 弱侧=`bot` | 团战风格=`front_to_back` | 资源重心=`scale_for_late` | 集火序=`B4 → B3 → B2 → B1 → B5`
- **R1/R1 (top) → `camille`** | 技能=`flash+teleport` | 基石=`grasp_of_the_undying` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen` | 选手确认：「对抗malphite等坦克阵容，不灭之握配合闪现传送的卡蜜尔分带体系最优，保持原配置。」
- **R2/R2 (jungle) → `zac`** | 技能=`flash+smite` | 基石=`aftershock` | 野宠=`mosstomper` | 对线姿态=`fast_push_roam` | 反制方向=`mr_defense` | 选手确认：「扎克靠E开团接控制，余震+绿宠护盾韧性最稳，闪现配合大招无需改动。」
- **R3/R3 (mid) → `orianna`** | 技能=`flash+exhaust` | 基石=`phase_rush` | 对线姿态=`fast_push_roam` | 反制方向=`zhonya_rush` | 选手确认：「保持闪现+虚弱与相位猛冲，适配对线安妮维亚并应对冲阵。」
- **R4/R4 (bot) → `ashe`** | 技能=`flash+heal` | 基石=`lethal_tempo` | 对线姿态=`safe_farm` | 反制方向=`armor_defense` | 选手确认：「保持闪现治疗与致命节奏，兼顾艾希的线上续航和持续输出。」
- **R5/R5 (support) → `rakan`** | 技能=`flash+exhaust` | 基石=`guardian` | 对线姿态=`fast_push_roam` | 反制方向=`mr_defense` | 选手确认：「配置适配洛辅助对位需求，保持原有配置即可」

---
## 四、正赛十人完整战绩与健康度面板
| 训练席 | 地图席 | 队伍 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野分 | 实插眼 | 前14回城 | 泉水折返 | 2-10撤退% |
| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B1** | B1(蓝) | USA | malphite | `0/6/7` | 103 | 305 | 12840 | 20582 | 27 | 26 | 1 | 0 | 3% |
| **B2** | B2(蓝) | USA | graves | `0/5/0` | 68 | 275 | 13376 | 10460 | 31 | 13 | 2 | 0 | 7% |
| **B3** | B3(蓝) | USA | anivia | `2/13/11` | 65 | 225 | 13984 | 30412 | 18 | 15 | 4 | 0 | 8% |
| **B4** | B4(蓝) | USA | caitlyn | `14/6/1` | 75 | 233 | 16419 | 60036 | 17 | 15 | 2 | 0 | 1% |
| **B5** | B5(蓝) | USA | alistar | `0/13/2` | 13 | 37 | 8120 | 10001 | 55 | 44 | 3 | 0 | 11% |
| **R1** | R1(红) | CHN | camille | `1/1/7` | 71 | 326 | 13812 | 9111 | 26 | 20 | 5 | 0 | 5% |
| **R2** | R2(红) | CHN | zac | `15/1/15` | 65 | 249 | 17274 | 37172 | 47 | 26 | 4 | 0 | 2% |
| **R3** | R3(红) | CHN | orianna | `13/4/10` | 56 | 233 | 15069 | 44686 | 21 | 17 | 10 | 0 | 5% |
| **R4** | R4(红) | CHN | ashe | `12/5/8` | 83 | 286 | 15740 | 32700 | 29 | 21 | 3 | 0 | 3% |
| **R5** | R5(红) | CHN | rakan | `2/5/12` | 12 | 33 | 9964 | 12125 | 79 | 48 | 3 | 0 | 7% |

---
## 五、比赛高光时间轴与经济曲线
- **5 分钟经济曲线 (USA蓝方视角)**：05m:金-0.1k/经+0.1k | 10m:金-0.6k/经-1.1k | 15m:金-2.0k/经-4.8k | 20m:金-4.2k/经-8.3k | 25m:金-7.4k/经-17.4k | 30m:金-5.6k/经-10.8k | 35m:金-7.5k/经-15.5k
- **队内沟通统计**：沟通USA=570(协同锁258/流产23) vs CHN=633(协同锁279/流产36)
- **关键事件轴**：
  - 04:51 击杀 R2杀B3@下河道
  - 05:53 塔皮 USA吃red-top-outer
  - 06:10 塔皮 USA吃red-mid-outer
  - 06:28 史诗 CHN(R2)拿elemental_dragon
  - 06:46 塔皮 CHN吃blue-mid-outer
  - 07:54 塔皮 CHN吃blue-bot-outer
  - 08:45 塔皮 USA吃red-bot-outer
  - 09:03 击杀 R5杀B5@下河道
  - 09:10 塔皮 USA吃red-mid-outer
  - 09:14 击杀 R3杀B3@上河道
  - 10:45 史诗 USA(B2)拿voidgrubs
  - 11:02 击杀 R3杀B3@下河道
  - 11:03 史诗 USA(B2)拿voidgrubs
  - 11:24 史诗 CHN(R2)拿voidgrubs(抢)
  - 11:43 击杀 R2杀B1@上河道
  - 11:43 塔皮 CHN吃blue-mid-outer
  - 11:47 塔皮 USA吃red-bot-outer
  - 12:22 塔皮 CHN吃blue-top-outer
  - 12:48 塔皮 USA吃red-mid-outer
  - 13:14 塔皮 USA吃red-top-outer
  - 13:32 击杀 R2杀B2@小龙区
  - 13:36 击杀 R3杀B3@下河道
  - 14:10 史诗 CHN(R2)拿elemental_dragon
  - 14:13 击杀 R4杀B5@小龙区
  - 14:26 击杀 B3杀R3@上河道
  - 14:39 塔皮 USA吃red-mid-outer
  - 14:41 塔皮 CHN吃blue-bot-outer
  - 14:48 塔皮 CHN吃blue-bot-outer
  - 15:00 塔皮 USA吃red-mid-outer
  - 15:00 破塔 USA破red-mid-outer
  - 15:18 塔皮 CHN吃blue-bot-outer
  - 15:25 塔皮 USA吃red-mid-inner
  - 15:30 击杀 R3杀B3@中路
  - 15:33 击杀 R3杀B4@中路
  - 15:59 塔皮 CHN吃blue-mid-outer
  - 16:07 塔皮 CHN吃blue-bot-outer
  - 16:07 破塔 CHN破blue-bot-outer
  - 16:20 史诗 USA(B2)拿herald
  - 16:27 击杀 B4杀R3@下河道
  - 16:28 塔皮 CHN吃blue-top-outer
  - 16:56 击杀 B4杀R4@下路
  - 17:07 塔皮 USA吃red-mid-inner
  - 17:21 击杀 R2杀B3@中路
  - 18:06 塔皮 USA吃red-top-outer
  - 18:18 击杀 R2杀B5@USA野区
  - 18:26 击杀 R2杀B2@下河道
  - 18:48 塔皮 USA吃red-mid-inner
  - 18:54 击杀 R2杀B3@中路
  - 19:03 击杀 R2杀B4@上河道
  - 19:21 塔皮 CHN吃blue-mid-outer
  - 19:21 塔皮 CHN吃blue-top-outer
  - 19:28 塔皮 CHN吃blue-bot-inner
  - 19:31 塔皮 CHN吃blue-bot-inner
  - 19:31 塔皮 CHN吃blue-top-outer
  - 19:36 塔皮 CHN吃blue-bot-inner
  - 19:56 塔皮 CHN吃blue-bot-inner
  - 20:01 击杀 B4杀R5@下路
  - 20:24 击杀 R3杀B5@下河道
  - 20:29 塔皮 USA吃red-mid-inner
  - 20:34 击杀 R3杀B3@中路
  - 20:46 史诗 USA(B2)拿elemental_dragon
  - 21:28 塔皮 CHN吃blue-top-outer
  - 21:28 破塔 CHN破blue-top-outer
  - 21:35 塔皮 CHN吃blue-bot-inner
  - 21:35 破塔 CHN破blue-bot-inner
  - 21:37 击杀 R4杀B4@下路
  - 21:44 塔皮 USA吃red-mid-inner
  - 21:44 破塔 USA破red-mid-inner
  - 21:52 塔皮 USA吃red-mid-inhibitor
  - 21:54 塔皮 USA吃red-mid-inhibitor
  - 22:00 塔皮 USA吃red-mid-inhibitor
  - 22:03 击杀 R4杀B5@中路
  - 22:05 击杀 R2杀B3@中路
  - 22:18 击杀 R4杀B1@上河道
  - 22:53 塔皮 CHN吃blue-mid-outer
  - 22:53 破塔 CHN破blue-mid-outer
  - 22:59 击杀 R3杀B5@中路
  - 23:24 塔皮 CHN吃blue-mid-inner
  - 23:28 塔皮 CHN吃blue-mid-inner
  - 23:54 击杀 R5杀B4@下河道
  - 24:38 塔皮 CHN吃blue-mid-inner
  - 24:58 塔皮 CHN吃blue-top-inner
  - 25:01 塔皮 CHN吃blue-top-inner
  - 25:04 塔皮 CHN吃blue-mid-inner
  - 25:11 塔皮 CHN吃blue-bot-inhibitor
  - 25:13 塔皮 CHN吃blue-bot-inhibitor
  - 25:26 塔皮 CHN吃blue-top-inner
  - 25:29 塔皮 CHN吃blue-mid-inner
  - 25:29 破塔 CHN破blue-mid-inner
  - 25:32 塔皮 CHN吃blue-top-inner
  - 25:46 史诗 USA(B2)拿baron
  - 26:13 击杀 R4杀B5@中路
  - 26:58 击杀 R2杀B2@小龙区
  - 27:08 史诗 CHN(R2)拿elemental_dragon
  - 27:10 击杀 R4杀B1@小龙区
  - 27:18 击杀 B4杀R5@下河道
  - 27:22 击杀 B4杀R1@下河道
  - 27:45 击杀 R3杀B3@中路
  - 28:53 击杀 B3杀R2@下河道
  - 29:02 击杀 B4杀R4@中路
  - 29:09 击杀 B4杀R5@中路
  - 30:03 击杀 R3杀B5@中路
  - 30:04 塔皮 CHN吃blue-top-inner
  - 30:04 破塔 CHN破blue-top-inner
  - 30:10 击杀 B4杀R3@中路
  - 30:12 击杀 R2杀B3@中路
  - 30:16 塔皮 USA吃red-bot-outer
  - 30:17 击杀 B4杀R5@中路
  - 30:35 击杀 R2杀B4@中路
  - 31:19 击杀 R1杀B5@下河道
  - 31:45 击杀 R2杀B1@中路
  - 31:50 塔皮 CHN吃blue-mid-inhibitor
  - 31:51 塔皮 CHN吃blue-mid-inhibitor
  - 31:54 塔皮 CHN吃blue-bot-inhibitor
  - 31:54 塔皮 CHN吃blue-mid-inhibitor
  - 31:55 击杀 B4杀R4@下路
  - 32:00 塔皮 CHN吃blue-mid-inhibitor
  - 33:13 史诗 CHN(R2)拿elemental_dragon
  - 33:55 击杀 R3杀B5@上河道
  - 34:10 击杀 R2杀B1@下河道
  - 34:45 塔皮 CHN吃blue-mid-inhibitor
  - 34:45 破塔 CHN破blue-mid-inhibitor
  - 34:46 击杀 R3杀B2@中路
  - 34:54 破塔 CHN破blue-mid-crystal
  - 34:54 击杀 R3杀B5@中路
  - 35:12 击杀 B4杀R4@USA高地
  - 35:13 击杀 B4杀R3@USA高地
  - 35:15 击杀 B4杀R5@中路
  - 35:15 塔皮 CHN吃blue-top-inhibitor
  - 35:21 塔皮 CHN吃blue-top-inhibitor
  - 36:28 击杀 R4杀B5@上河道
  - 36:34 击杀 R4杀B3@中路
  - 36:38 击杀 R4杀B4@中路
  - 37:10 破塔 CHN破blue-gate-1
  - 37:24 击杀 R2杀B5@USA高地
  - 37:28 击杀 R4杀B2@USA高地
  - 37:29 破塔 CHN破blue-gate-2
  - 37:36 击杀 R4杀B1@USA高地
  - 37:43 击杀 B4杀R4@USA高地
  - 37:43 击杀 R4杀B3@USA泉水
  - 37:50 破塔 CHN破blue-nexus
- **史诗资源前 30s 落位与实眼**：
  - 06:28 elemental_dragon(CHN拿) 眼[USA=2,CHN=3] | USA(B1@上路,B2@USA野区,B3@上河道,B4@下河道,B5@下河道) | CHN(R1@上路,R2@小龙区,R3@中路,R4@下河道,R5@下河道)
  - 10:45 voidgrubs(USA拿) 眼[USA=0,CHN=0] | USA(B1@上路,B2@上河道,B3@上河道,B4@下河道,B5@下河道) | CHN(R1@CHN泉水,R2@上路,R3@中路,R4@下河道,R5@下河道)
  - 11:03 voidgrubs(USA拿) 眼[USA=1,CHN=0] | USA(B1@上河道,B2@大龙巢虫区,B3@下河道,B4@下河道,B5@下河道) | CHN(R1@上路,R2@中路,R3@中路,R4@下河道,R5@下河道)
  - 11:24 voidgrubs(CHN拿) 眼[USA=2,CHN=0] | USA(B1@上路,B2@大龙巢虫区,B3@上河道,B4@下河道,B5@下路) | CHN(R1@上河道,R2@中路,R3@上河道,R4@下河道,R5@下路)
  - 14:10 elemental_dragon(CHN拿) 眼[USA=1,CHN=4] | USA(B1@上河道,B2@阵亡,B3@阵亡,B4@USA高地,B5@下河道) | CHN(R1@上河道,R2@小龙区,R3@下河道,R4@下路,R5@小龙区)
  - 16:20 herald(USA拿) 眼[USA=1,CHN=0] | USA(B1@上河道,B2@上河道,B3@阵亡,B4@阵亡,B5@下路) | CHN(R1@上河道,R2@中路,R3@上河道,R4@下路,R5@下路)
  - 20:46 elemental_dragon(USA拿) 眼[USA=1,CHN=2] | USA(B1@上河道,B2@小龙区,B3@中路,B4@下路,B5@中路) | CHN(R1@上路,R2@中路,R3@中路,R4@下路,R5@阵亡)
  - 25:46 baron(USA拿) 眼[USA=2,CHN=1] | USA(B1@大龙巢虫区,B2@中路,B3@中路,B4@大龙巢虫区,B5@上路) | CHN(R1@上路,R2@大龙巢虫区,R3@中路,R4@下路,R5@下路)
  - 27:08 elemental_dragon(CHN拿) 眼[USA=0,CHN=1] | USA(B1@下河道,B2@下河道,B3@USA泉水,B4@上河道,B5@阵亡) | CHN(R1@中路,R2@下路,R3@上河道,R4@下路,R5@下河道)
  - 33:13 elemental_dragon(CHN拿) 眼[USA=0,CHN=2] | USA(B1@USA高地,B2@上河道,B3@下路,B4@中路,B5@下河道) | CHN(R1@USA野区,R2@小龙区,R3@上河道,R4@阵亡,R5@CHN野区)
