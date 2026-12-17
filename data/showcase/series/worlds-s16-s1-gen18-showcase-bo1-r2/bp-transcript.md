# AI MOBA S16 正赛级 BO1 全景视频脚本与复盘实录（worlds-s16-s1-gen18-showcase-bo1-r2）

- **版本基底**：`Gen 18` | **BP 模式**：`tournament_bo5` | **Seed**：`20261832`
- **选边与先手**：**蓝方(SW) = CHN** · **红方(NE) = USA** · **BP 先手一抢 = USA (红方先选 · 2026双权分离)**
- **胜负与时长**：**USA 胜（红方）** · `35.89 分钟` · 总人头 **USA 39 - 35 CHN**
- **语音室统计**：总调用 `162` 次 · 分歧 `13` 次 · 选手交锋 `8` 次 · 摇摆位 `1` 个 · 兜底 `0` 次 · 花费 `$1.6931`
- **广播级质检**：✅ **PASS（零故障、无异常送头/回城抽搐）**

---
## 〇、赛前抛硬币、2026 选边/先后手分离博弈与多代训练赛球探简报
- 🪙 **抛硬币结果**：**CHN 队获胜**（先选权利）
- 🎙️ **CHN 主教练（`deepseek/deepseek-v4.1-flash`）先手拍板**：行使「选边权」→ 锁定 **蓝方 (SW)**
  > 理由：「最新季蓝方胜率52%仍高于红方48%，且CHN在蓝方26/40(65%)明显优于红方29/53(55%)，USA在红方仅14/40(35%)为其最差边。优先锁定蓝方可把对手压到历史低胜率红边，即使USA随后拿到BP先后手，其红方样本与CHN蓝方体系深度仍使此博弈期望最高。」
- 🎙️ **USA 主教练（`anthropic/claude-opus-5.5`）反手落子**：行使「BP 先后手权」→ 锁定 **先选先 Ban（一抢）**
  > 理由：「CHN 用硬币锁定了65%胜率的蓝方，我们落到35%的红方劣势边，此时 BP 权应直接用来抢夺版本资源，而不是寄望于五楼康特。最高收益的 T0 恰好是双方共享的绝活：Renekton(加权86%，R1 8/8 对 B1 5/7)、Lee Sin(加权80%，R2 6/6 对 B2 7/9)、Nami(加权80%，R5 7/8 对 B5 9/11)、Jinx(加权91%，R4 6/6)。一抢可先拿下其中一个，并用前排 Ban 位封掉 Skarner、Lissandra 等对手独占的高胜率英雄。CHN 英雄池深、后手应变强，若我们拿后手，第一轮 T0 会被对方连续吃掉，五楼单个对位克制的收益抵不上这部分损失。」
- ✅ **最终落定**：蓝方 = **CHN** | 红方 = **USA** | 先选先 Ban = **USA（红先蓝后）**

【赛前多代训练赛官方球探简报（加权合并 worlds-s16-s1×1 + worlds-s16-v10-hybrid-1bo5×0.25 + worlds-s16-v9-hybrid-5bo5×0.06 + worlds-s16-v8-hybrid-5bo5×0.03 及最新正赛交锋，共 20 轮 BO5 / 93 场真实对战）】
- **交锋总盘**：累计 **USA 38-55 CHN**（大场 8-12），本季 `worlds-s16-s1` 最新样本为 **USA 25-39 CHN**，场均局时 `35.8m`。
- **蓝红地图边真实胜率（选边/先后手博弈核心参考）**：全样本 **蓝方(SW) 50/93 (54%) vs 红方(NE) 43/93 (46%)**；最新季蓝方 **33/64 (52%)** vs 红方 **31/64 (48%)**；分队细化：USA 在蓝方 24/53(45%)、在红方 14/40(35%)；CHN 在蓝方 26/40(65%)、在红方 29/53(55%)。
- **版本 T0 高胜率答案榜（时间衰减加权）**：skarner(加权99%,总3/4,最新v8:3/3)、jinx(加权91%,总9/10,最新v8:8/9)、renekton(加权86%,总13/15,最新v8:10/12)、vex(加权86%,总7/8,最新v8:6/7)、cassiopeia(加权85%,总7/8,最新v8:4/5)、fiora(加权81%,总6/8,最新v8:4/5)、lissandra(加权81%,总10/15,最新v8:7/9)、lee_sin(加权80%,总13/15,最新v8:9/11)、nami(加权80%,总16/19,最新v8:11/14)、thresh(加权76%,总7/10,最新v8:6/8)、yasuo(加权75%,总4/5,最新v8:3/4)、mel(加权75%,总3/4,最新v8:3/4)。
- **版本陷阱/低胜率警戒榜**：leona(0/5 0%)、kha_zix(0/5 0%)、ekko(1/7 14%)、viktor(2/6 33%)、corki(1/6 17%)、hecarim(2/9 22%)、varus(3/7 43%)、janna(1/7 14%)。
- **高胜率实证联动组合（>=3 场）**：下路 tristana+nami(4/4 100%)、中野 lee_sin+orianna(4/4 100%)、下路 caitlyn+nami(4/4 100%)、上野 shen+lee_sin(3/3 100%)、上野 gnar+elise(3/3 100%)、下路 jinx+milio(3/3 100%)、下路 ashe+nautilus(3/3 100%)、下路 jinx+lulu(3/3 100%)、上野 renekton+jarvan_iv(3/3 100%)、中野 lee_sin+lissandra(3/3 100%)。
- **高频对位克制实证**：中路 orianna压ahri(6/7)、辅助 nami压braum(5/6)、上路 renekton压malphite(5/5)、辅助 nami压lulu(4/4)、上路 jax压poppy(3/3)、辅助 braum压rell(3/3)、打野 zac压vi(3/3)、中路 lissandra压ahri(3/3)、中路 cassiopeia压annie(3/3)、下路 kai_sa压sivir(2/2)。
- **166 英雄池提示**：以上胜率覆盖历史出场过的 120 位英雄（已按时间衰减压低旧无被动时代权重并高权并入最近正赛结果）。本场为一局定胜负正赛 BO1（不再迭代代码），所有选手当前均为零故障 `Gen 18` 满血状态，请直接用最新真实胜率与对位克制数据说服或驳回队友请愿，切勿迷信近期连败的旧舒适选！

---
## 一、赛前选手 BP 请愿（Wishlists）

### CHN 蓝方语音室（BP后手五楼康特）
- **B1/R1 (top)** [strong_side] 想选=`renekton/fiora/darius` 想Ban=`jax/ksante` 摇摆=`renekton/darius`：「我后手五楼康特，首选鳄鱼（我8/8全胜且压石头人5/5），想拿前中期强势上野联动； ban位建议锁jax压我波比/ counter位，别让对面R1拿到他熟练的gnar/renekton顺 handicapped 位。」
- **B2/R2 (jungle)** [objective_control] 想选=`skarner/jarvan_iv/lee_sin` 想Ban=`elise/renekton` 摇摆=`sejuani/shen`：「五楼康特位留给我：优先蝎子（版本加权99%、我3/4），其次皇子（10W/18G，上野renekton+皇子3/3，对面Grok皇子0/3、赵信0/2）；请务必禁蜘蛛和鳄鱼，拆掉他gnar+elise的3/3联动。中上给我6分钟前推线权，我8:00那波三只巢虫分开仇恨逐个偷，先攒2-3层再吃第二条龙转地形，14:45前把塔皮和龙节奏一起兜住。」
- **B3/R3 (mid)** [objective_control] 想选=`lissandra/vex/cassiopeia` 想Ban=`yasuo/lux` 摇摆=`galio/cassiopeia`：「五楼给我留中单康特，优先丽桑卓/薇克丝/蛇女，我会打中线权并配合打野游走控龙/先锋。建议Ban亚索和拉克丝，别让对面中单舒服发育或远程消耗。」
- **B4/R4 (bot)** [protect_carry] 想选=`jinx/ashe/ezreal` 想Ban=`nami/lee_sin` 摇摆=`ashe/ezreal`：「优先给我金克丝，版本和手感都在线；请禁娜美、李青，辅助补米利欧或璐璐这类保排，打野适当看下，我成型后负责终结团战。」
- **B5/R5 (support)** [objective_control] 想选=`thresh/nami/milio` 想Ban=`lee_sin/nami` 摇摆=`morgana/thresh`：「优先给我拿锤石/娜美，版本T0且我训练赛热手满胜率，能开能保还能压制下路对线；麻烦ban掉对面打野盲僧和对面辅助的娜美，降低前期野区和对线压力。」

### USA 红方语音室（BP先手一抢）
- **R1/B1 (top)** [strong_side] 想选=`renekton/gnar/shen` 想Ban=`fiora/gwen` 摇摆=`renekton/shen`：「对面GLM鳄鱼8战全胜，我们一抢直接拿鳄鱼以抢代Ban，既能压制他的石头人又好配野辅；顺手Ban掉他高胜率的剑姬或格温，我也能拿近期热手的纳尔或慎打团。」
- **R2/B2 (jungle)** [objective_control] 想选=`elise/lee_sin/gragas` 想Ban=`zac/jarvan_iv` 摇摆=`gragas/sejuani`：「先抢蜘蛛或盲僧，禁掉对面扎克和皇子。我按线权控第一条元素龙和三只巢虫，别把节奏让给对面野核。」
- **R3/B3 (mid)** [weak_side_ok] 想选=`orianna/yasuo/lux` 想Ban=`lissandra/vex` 摇摆=`yasuo/lux`：「建议ban掉对面中单的绝活：丽桑卓（10胜14场）和T0薇古丝。我主选热手的奥莉安娜，保住全队AP输出，再配个盲僧走100%胜率的中野联动；亚索和拉克丝留作上中、中辅摇摆，用来迷惑对面的BP。我这边可以弱势发育，帮野区和下路控资源，千万别让我盲拿阿狸。」
- **R4/B4 (bot)** [protect_carry] 想选=`jinx/tristana/caitlyn` 想Ban=`zac/renekton` 摇摆=`tristana/cassiopeia`：「教练，一抢金克丝：我拿她3胜1负，也能拆掉对面6战全胜的招牌；辅助配米利欧或璐璐，打团留技能保我。金克丝没了就走小炮娜美，这对打过4场全胜，能在下路抢线权。」
- **R5/B5 (support)** [objective_control] 想选=`nami/milio/braum` 想Ban=`thresh/jinx` 摇摆=`malphite/poppy`：「我是红方一抢直接锁nami，我9胜11场热手6/8版本80%胜率还能压braum和lulu，别放给对面thresh体系，先ban掉对面thresh和jinx保下半区视野和龙坑。」

---
## 二、20 手 BP 征召记录（红方先选）

### 第 1 手 · R1 · USA 红 BAN → **`lissandra`**
- ⚖️ **主教练裁决分歧**: R2 要求首 Ban 扎克（B2 8/8）和皇子，R3 要求首 Ban 丽桑卓和薇古丝，两边都想先封自己的对位。裁决：首 Ban 给丽桑卓。理由有三点：①她是球探 T0（加权 81%，总 10/15），同时是 B3 的头号绝活（10W/14G，最新热手 7/8）；②她还挂着 lee_sin+lissandra 3/3 全胜的中野联动，以及 lissandra
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 首 Ban 丽桑卓，拆掉 DeepSeek 10 胜 14 场的绝活和盲僧丽桑卓联动；下一个 Ban 封扎克，一抢等对面首 Ban 亮出后再锁共享 T0，全队按计划走。

### 第 2 手 · R1 · CHN 蓝 BAN → **`elise`**
- 🎙️ **B1/R1 (top)** [propose → ksante]: 上路先按ksante，这英雄数值怪还全能，我专精池没一个好打他的；顺便盯jax，别放给对面康特我。
- 🎙️ **B2/R2 (jungle)** [propose → elise]: 这手我按Elise：他们R2是8/12的蜘蛛，三级蛛形态越塔加绳结抓，我前期线权和8:00那波巢虫全得让，禁掉我就能拿嘉文/瞎子稳住上半区先抢虫再转小龙。鳄鱼留给B1去处理，别把ban位浪费在我们自己能打的英雄上。
- 🎙️ **B3/R3 (mid)** [propose → lux]: Lissandra被按后，红方中单最舒服的就是Lux线权消耗；这手直接按Lux，别让对面中野先动。
- 🎙️ **B4/R4 (bot)** [propose → nami]: 娜美9胜11场太烫，直接按掉，别让他们下路拿强势对线组合。
- 🎙️ **B5/R5 (support)** [propose → lee_sin]: 先把对面盲僧ban了，这英雄前期野区节奏太猛，下路对线加河道视野压力直接拉满。
- 🔥 **B1/R1 反驳/回应 B2,B3** [insist]: B2/B3听我说，Elise和Lux你们都有可替代解，但K'Sante是我对线里最难处理的数值怪，放出去我上路直接没法玩。坚持先按K'Sante，鳄鱼和Lux我上路都能自己扛。
- 🔥 **B2/R2 反驳/回应 B1,B3** [insist]: B1的Ksante是慢节奏抗压坦，你稳线不影响我8:00分抢三只巢虫，B3的Lux没位移、清线到6也慢，我嘉文/瞎子二级就能反压她线权；只有8/12的蜘蛛三级越塔加绳结能直接把我上半区虫和第一条小龙全部拿走，这手我坚持Elise，Ksante和Lux放到后续ban位或对线里处理。
- 🔥 **B3/R3 反驳/回应 B1,B2** [compromise]: B1先别急按K'Sante，B2的Elise可以二选一；但红方中单Lux线权太舒服，我倾向先按Lux，K'Sante留后手/换线处理，Elise若B2能拿嘉文瞎子就放。
- ⚖️ **主教练裁决分歧**: 驳回B1的K'Sante：对手R1的K'Sante是0W/2G黑榜，根本不值得占用Ban位，我们按他不符合他的高胜率出手逻辑；同时B2的Elise诉求数据最硬——Grok蜘蛛8W/12G(KDA2.8)是其最高频出场、三级越塔能直接吃掉8:00三虫和首龙，且我们B2手上有jarvan_iv(10W/18G、对手0W/3G)与lee_sin(6W/6G)可替代
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 全队听令，首Ban锁Elise，拆掉Grok蜘蛛的三级越塔节奏；K'Sante放给他，他对上鳄鱼/剑姬我们自己扛，B2准备嘉文或瞎子起手抢三虫！

### 第 3 手 · R1 · USA 红 BAN → **`zac`**
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 第二 Ban 按计划封扎克，Qwen 这手 8 战全胜、最新热手 5/5，同时也是 R2 赛前最怕被拿的英雄。对面已经 Ban 掉 Grok 的蜘蛛，我们的野区改走盲僧（7W/9G）或酒桶（4W/8G）。最后一个 Ban 位在斯卡纳（加权 99%）和锤石（B5 7/7）里，看对面下一个 Ban 再定。

### 第 4 手 · R1 · CHN 蓝 BAN → **`lee_sin`**
- 🎙️ **B1/R1 (top)** [warn → jax]: 教练，K'Sante我可以放，但Jax必须我方这一手Ban掉——他是我上路的头号康特，放出来鳄鱼/剑姬都难受。
- 🎙️ **B2/R2 (jungle)** [propose → lee_sin]: 二Ban直接锁瞎子——7/9是他家打野的命根，也顺手拆掉鳄鱼+瞎子三级越塔那条线，剩贝薇/酒桶我前期不怕。我嘉文起手，8分钟三虫独立仇恨、同伴死还回血，别分散磨，旗矛插口集火秒最外侧那只先锁层数，逼他们进我EQ+大招的坑里打。
- 🎙️ **B3/R3 (mid)** [propose → lux]: 二Ban建议锁Lux，对面中单高危且我怕她压线权；Yasuo可留后手用Galio抗，别让红方中单舒服拿消耗核。
- 🎙️ **B4/R4 (bot)** [propose → nami]: 这手Ban娜美，对面R5娜美9胜11场，我不想下路2v2开局就被压；瞎子留给B2自己抢。
- 🎙️ **B5/R5 (support)** [propose → nami]: 对面辅助位Nami胜率高达9/11，这手直接Ban掉，避免下路2v2前期被压太死。
- 🔥 **B1/R1 反驳/回应 B2,B3** [insist]: B2，鳄鱼+瞎子越塔链必须拆，但请拆在Jax这个点上——放给对面我先手谁我都难受。B3，Lux你怕可以理解，但Jax放出来的对位康特威胁更大，Yasuo和Lux我拿加里奥/剑魔都能扛，麻烦这手Ban让给我路。
- 🔥 **B2/R2 反驳/回应 B1,B3** [insist]: B1的Jax我们放K'Sante就能顶住、B3的Lux有Galio抢回推线权也不亏，二Ban我坚持锁瞎子——7/9是他家节奏发动机，还拆了鳄鱼+瞎子三级越塔那条线。没瞎子搅局，我嘉文8分钟才能EQ+大招卡口、集火最外侧那只虫先锁层数（同伴一死其余回血，绝不分散磨），顺手把第二条小龙的地形增益吃成我方前期线权。
- 🔥 **B3/R3 反驳/回应 B1,B2** [compromise]: B1贾克斯先别急着一ban，留上单后手康特更灵活；B2瞎子可以放给你抢，但这手二ban我建议锁Lux，保我中线权也防对面消耗核。
- ⚖️ **主教练裁决分歧**: 驳回B1的Jax：Jax正是对手R1红榜外的连败黑榜（jax 2W/5G），放出来他自己都不爱选，占用Ban位是本末倒置；鳄鱼/剑姬对线上单我们能扛。采纳B2锁Lee Sin——Grok的Lee Sin 7W/9G(KDA11)是其节奏命根，且拆掉renekton+lee_sin三级越塔链，加权80%总13/15为版本级T0。B5/B4的Nami(9/11)
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二Ban锁Lee Sin，掐死Grok的节奏发动机；Jax是人家自己2/5的黑榜不用怕，Nami他自己来我们就上用锤石对位，B2嘉文起手准备抢三虫！

### 第 5 手 · R1 · USA 红 BAN → **`jinx`**
- 🎙️ **R1/B1 (top)** [warn → renekton]: 教练，对面B1鳄鱼是8战全胜的绝活，蓝方马上就一抢了，这手不按掉鳄鱼的话，他一楼直接锁了我们上路很难处理，我也拿不到。
- 🎙️ **R2/B2 (jungle)** [object → jarvan_iv]: 别按斯卡纳，这手封皇子。对面野核10/18比3/4硬，我赛前就怕他，盲僧没了前期线权根本接不住他的开团。
- 🎙️ **R3/B3 (mid)** [propose → vex]: 盲僧已经被按掉，斯卡纳只有 3/4 的小样本，这个 Ban 位不如封 B3 的薇古丝：5/5 全胜，也是我赛前最怕的英雄，她专克我们中野的突进和开团。锤石可以留到第二轮再处理，这手先把中路的威胁锁死。
- 🎙️ **R5/B5 (support)** [propose → thresh]: 对面B5锤石7/7全胜就是我赛前点名要按的，这手先按锤石，我才能练nami/milio，斯卡纳留到最后一手再定！
- 🔥 **R2/B2 反驳/回应 R1,R3** [insist]: 鳄鱼和薇古丝先别抢这个Ban，这手必须封皇子。盲僧没了，对面野核线权一压，我前期根本接不住他的开团，小龙和巢虫都会被他控死。
- 🔥 **R1/B1 反驳/回应 R2,R3** [insist]: 皇子和薇古丝还能靠后续选人去应对，但蓝方一楼马上就要抢这个8战全胜的鳄鱼了！这手不按掉鳄鱼，我上路对线根本没法打还要天天防越塔，必须先封鳄鱼。
- 🔥 **R3/B3 反驳/回应 R2,R1** [compromise]: R2，皇子10/18的胜率其实没比斯卡纳硬多少；鳄鱼8战全胜，蓝方马上就是一抢，这手我同意R1先按鳄鱼。我的薇古丝可以先放一放，第二轮在她和锤石之间封一个，中路我会选能清线、能先手游走的英雄来顶住皇子的开团。
- ⚖️ **主教练裁决分歧**: R1 坚持这手 Ban 鳄鱼，但前提判断有误：一抢在我们红方手里，Step 7 是我们先选，蓝方拿不到鳄鱼。所以驳回 Ban 鳄鱼，Step 7 我们直接以抢代 Ban 锁 renekton。依据：球探加权 86%（13/15），R1 本人 5W/7G、KDA 6.8，还有 renekton 压 malphite 5/5 的对位实证，能同时封掉 B1 的 8
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 这手 Ban 金克丝，下一手一抢直接锁鳄鱼，一 Ban 一抢拆掉对面 8/8 和 6/6 两张王牌；GPT 下路准备小炮配娜美，皇子、薇古丝、锤石留到第二轮 Ban 根据对面阵容卡脖子。

### 第 6 手 · R1 · CHN 蓝 BAN → **`yasuo`**
- 🎙️ **B1/R1 (top)** [object → jax]: 教练，Jax必须按掉，这家伙康特我整个专精池，Darius、Camille、Fiora后期全被他单带打爆，2/5黑榜是对面不会玩，别赌。
- 🎙️ **B3/R3 (mid)** [propose → yasuo]: 红方自ban Lissandra明显像在给Yasuo铺路，这手必须按掉Yasuo，不然我中路线权和游走全被锁死；Lux可以留给我后手用Galio/Anivia扛。
- 🎙️ **B4/R4 (bot)** [propose → nami]: 三Ban按Nami，别留着赌锤石对位；她9/11又是我最怕的强线辅助，按掉后我拿Ashe或Ezreal都更舒服。
- 🔥 **B1/R1 反驳/回应 B3,B4** [insist]: 兄弟们，Nami和Yasuo都能靠对线处理或后手康特，但Jax放出来后期单带是无解的，我上路整局都要被压着打。这一ban必须给Jax，Yasuo可以让中单用康特位接。
- 🔥 **B3/R3 反驳/回应 B1,B4** [insist]: B1别赌Jax了，对面2/5不会玩先放；B4 Nami也先放，你Ashe/Ezreal能扛，这手必须按Yasuo，不然我中路线权游走全锁。
- 🔥 **B4/R4 反驳/回应 B1,B3** [insist]: B1、B3，Jax和Yasuo都能靠后手对位与团战处理，Nami的强线却会直接压垮我们下路2v2；这手必须坚持按Nami，让我拿Ashe或Ezreal把线权稳住。
- ⚖️ **主教练裁决分歧**: 红方自ban Lissandra是明确给R3的Yasuo铺路信号，且Yasuo加权75%总4/5、R3本季2/2KDA8.4是实打实绝活，放出即被锁成中核，故B3诉求数据最硬；驳回B1的Jax——对手R1的jax仅2W/5G连败黑榜，我方fiora/gwen/renekton红榜对位足可处理，浪费Ban位不智；驳回B4的Nami——他们R5的nami虽9/1
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三Ban锁Yasuo，将他们自ban Lissandra铺的中核直接掐死；Jax是人家2/5黑榜不急着管，Nami放来我们上锤石对位，B4准备Ashe或Ezreal起手！

### 第 7 手 · R1 · USA 红 PICK → **`renekton`** (摇摆: top/mid)
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 一抢锁鳄鱼。这手按计划以抢代 Ban，鳄鱼是球探加权 86%（13/15）的 T0，Gemini 本人打过 5W/7G、KDA 6.8，同时拆掉 GLM 8 战全胜的招牌，还有鳄鱼压石头人 5/5 的对位实证。先挂上中摇摆，不亮归属，等十人全亮再分席。对面已经 Ban 掉亚索，Claude 中路改走奥莉安娜或崔斯特；下一轮连抢两手时，优先考虑娜美（加权 80

### 第 8 手 · R1 · CHN 蓝 PICK → **`jarvan_iv`**
- 🎙️ **B1/R1 (top)** [propose → fiora]: 鳄鱼被抢了，我直接锁定菲奥娜——红榜4/5胜率在对位康特里最稳，单带和防越塔都强；注意对面可能拿Jax反制我，后手Ban位帮我盯着Jax/K'Sante。
- 🎙️ **B2/R2 (jungle)** [propose → jarvan_iv]: B2给我锁皇子，10胜18场KDA3.1是我的钱袋，对面Cho/Gwen/Jax/安蓓萨一堆百分比削坦，别让我拿猪妹去当血包；8:00那波巢虫三只独立仇恨我EQ分开偷，Renekton没闪就是EQ挑起+R关笼，第二手B4直接Ashe，箭到我就开团。提醒一句：Poppy留W专顶我EQ，先让锤石钩或Ashe减速骗出W我再进
- 🎙️ **B3/R3 (mid)** [flex_claim → galio]: 拿Galio中辅双摇，先把AP和反手控制锁住，配合锤石让对面猜不透分路；别让Renekton带起上半区节奏。
- 🎙️ **B5/R5 (support)** [propose → thresh]: 直接锁锤石，打对面可能出的娜美好打，配艾希EZ对线开团都稳。
- 🔥 **B1/R1 反驳/回应 B2,B3** [insist]: 皇子让B2自己决定我不拦，但Fiora是我上路康特位必须锁的，单带价值没人能替。Galio摇摆可以，但别摇到上路——上单对位康特权我要留在自己手里。
- 🔥 **B2/R2 反驳/回应 B1,B3** [compromise]: B3的加里奥我接，但锁死不摇辅（锤石已定），中路线权+R落地就是我8:00开巢虫的门票；B1菲奥娜可以拿，代价是6级前上半区没线权，你别硬顶雷克顿+对面打野的三人越塔，巢虫我不强求三层，EQ分开三只仇恨偷1-2层就走（同伴死会回血，别为了最后一只送节奏）。前期节奏我按下半区走：艾希锤石有线权就先控第一条小龙、第二条转化
- 🔥 **B3/R3 反驳/回应 B1,B2** [compromise]: 我建议先锁Galio中辅摇摆，补AP和反手控制；B1的菲奥娜先别急，等Jax/K'Sante ban位明朗再落，B2的皇子可作第二手开团。
- ⚖️ **主教练裁决分歧**: 采纳B2锁Jarvan IV（10W/18G钱袋、前排开团+早期控资源，且是对手Grok 0/3黑榜不吃反制）；驳回B1立即锁Fiora——我们持有五楼康特权，Fiora的trueDmg+pctHp削鳄鱼+W格挡价值放到第14手看对手top动向再落收益最大，现在锁等于浪费康特权；驳回B3先锁Galio——Galio中单9W/15G可第二轮再取或改走Vex/C
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一抢锁Jarvan IV，B2拿钱袋稳住三虫+首龙节奏；B1别急，菲奥娜给你留五楼康特鳄鱼，B3中单第二轮再补Galio或蛇女，B5锤石/娜美随后接！

### 第 9 手 · R1 · CHN 蓝 PICK → **`ashe`**
- 🎙️ **B3/R3 (mid)** [propose → cassiopeia]: 教练，B3别先加里奥，Lux还在外面后手点太难受；我锁蛇女，AP核心加W缚地反Renekton突进，红榜5/5、KDA2.7，配嘉文圈内持续输出更稳。
- 🎙️ **B4/R4 (bot)** [propose → ashe]: 我这手锁艾希，线权、E探野区和R接嘉文先手都有；B5优先娜美强化2v2，若后续冲脸多就锤石保排。
- 🔥 **B3/R3 反驳/回应 B4** [insist]: 艾希线权我认，但先锁蛇女能补AP核心和W反Renekton，配嘉文圈内更稳；下路要线权可让B5娜美后补。
- 🔥 **B4/R4 反驳/回应 B3** [insist]: B3蛇女可以后手看阵容，我这手先锁艾希，2v2线权、探野区和接嘉文先手都更稳；B5优先娜美，对面冲脸多再拿锤石保我输出。
- ⚖️ **主教练裁决分歧**: 采纳B4锁Ashe：Kimi Ashe红榜12W/17G为全队最高样本，R远程先手完美接Jarvan R留人，E探野区还能帮B2在8:00三虫段保视野，是当前最优的即战力选择；驳回B3立即锁Cassipeia——蛇女5/5虽好但属late大核，我们已锁early的Jarvan，先拿线权射手把前14分钟节奏钉死更稳，蛇女/Galio/Vex留中单第二轮配合五楼
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二抢锁Ashe，B4拿下12胜线权射手，R接嘉文R先手、E帮看三虫视野；B3蛇女或加里奥第二轮再落，B1菲奥娜给你留五楼康特鳄鱼！

### 第 10 手 · R1 · USA 红 PICK → **`nami`**
- 🎙️ **R2/B2 (jungle)** [propose → gragas]: 我打野锁酒桶，红榜4W/8G稳，配合鳄鱼W控野抓人，抗J4Ashe开团还能清巢虫控二龙地形。下一手顺带可配娜美或硬辅。
- 🎙️ **R3/B3 (mid)** [propose → orianna]: 这两手建议娜美加奥莉安娜一起锁：我的发球机配鳄鱼的 E 进场是 97 分的招牌组合，而且我们目前只有鳄鱼一个 AD，必须尽早补上 AP 核心。蓝方接下来连拿两手，奥莉安娜放过去大概率被抢或被针对，薇古丝还在池子里，我宁可现在就把中路的发球机锁死。
- 🎙️ **R4/B4 (bot)** [propose → tristana]: 这手给我小炮，我这英雄11场7胜；下手配娜美，抢二靠她的E挂我打满爆炸火花。皇子没露头我不先跳，团战娜美留浪断寒冰跟进，我留W跳出皇子大。
- 🔥 **R2/B2 反驳/回应 R3,R4** [compromise]: 打野我还是锁酒桶，红榜稳、能配鳄鱼控野清巢虫。中路发球机补AP我认，下路小炮配娜美可以，皇子没露头你别先跳。
- 🔥 **R3/B3 反驳/回应 R2,R4** [insist]: 酒桶和小炮都是好牌，但我们现在只有鳄鱼一个物理核心。奥莉安娜放到蓝方两连手大概率被抢，这手必须先锁发球机配娜美，把AP核心和鳄鱼E+大招的进场combo定死。酒桶后手拿依然能补AP前排，小炮在池子里被抢就换别的射手，射手这个位置的替代品远比中路发球机多。
- 🔥 **R4/B4 反驳/回应 R2,R3** [insist]: 我坚持先锁小炮，下手配娜美抢二，她的E给我打满爆炸火花。皇子没露我不交W，团战我留跳出他大招，娜美留浪隔开寒冰，给我输出空间。
- ⚖️ **主教练裁决分歧**: 这一轮是我们连选两手（Step 10 和 Step 11），三人的诉求按顺序处理，不是二选一。Step 10 先锁 nami，她同时满足三条：球探加权 80%（总 16/19），R5 本人 9W/11G、热手 6/8；B5 在 nami 上也有 7W/8G，这一手以抢代 Ban；另外有 nami 压 braum 5/6、压 lulu 4/4 的对位实证，tr
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: Step 10 锁娜美给 Muse，拆掉对面 7/8 的辅助绝活；下一手紧接着锁发球机补 AP 中轴，配鳄鱼 E 进场。小炮和酒桶对面不会抢，放第二轮补齐，GPT 和 Grok 稳住。

### 第 11 手 · R1 · USA 红 PICK → **`orianna`**
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 按计划锁发球机给 Claude。这手补上 AP 中轴，阵容从纯物理变成混伤，带 wave 清线和 peel 保排。还能用奥莉 E 加鳄鱼 E 进场接 R 打团，原语协同评分 97。同时以抢代 Ban，拆掉 DeepSeek 在发球机上 9W/14G 的绝活。鳄鱼就此定在 Gemini 上路，第二轮 Ban 盯住薇古丝、卡西奥佩娅和斯卡纳，后两手补小炮和打野前

### 第 12 手 · R1 · CHN 蓝 PICK → **`galio`**
- 🎙️ **B2/R2 (jungle)** [propose → galio]: B3别蛇女，要加里奥：蛇女对奥莉安娜6级前没线权，8:00那波三虫我嘉文进河道就是被鳄鱼+发条包夹；加里奥E清线快、W吃发条伤害，R能砸进我大招笼子接艾希R。提醒一句，我R的墙也是发条R的靶子，开团先等她把球交出来或者加里奥R压场，别一笼子送双杀。
- 🎙️ **B3/R3 (mid)** [propose → cassiopeia]: 这手先锁蛇女：J4/艾希偏AD，需要我补AP持续核心；W能限制鳄鱼进场，J4框或艾希R留人后我R跟进反打。加里奥可留作后手摇摆。
- 🎙️ **B5/R5 (support)** [propose → thresh]: 我拿锤石，对线压对面娜美好打，跟艾希2v2稳，开团反手都能补，刚好配皇子艾希的先手链。
- ⚖️ **主教练裁决分歧**: 采纳B2锁Galio驳回B3的Cassipeia：对手已锁Orianna+Nami，蛇女6级前对发条没线权，8:00三虫和首龙会被Orianna+Renekton+Nami三线包夹直接丢掉前期；Galio E清线能抗发条压线权、W吃伤害、R配Jarvan笼+Ashe箭形成双重开团链（94分原语协同），红榜9W/15G样本更厚，且能稳住中野节奏保住S16前期资
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三抢锁Galio，抗住发条线权、用R砸进嘉文笼接艾希箭开双链；B3稳住中线保住8点三虫，B1菲奥娜留五楼康特鳄鱼，B5锤石保排准备！

### 第 13 手 · R2 · CHN 蓝 BAN → **`diana`**
- 🎙️ **B1/R1 (top)** [warn → jax]: 这手BAN建议直接按掉jax——教练计划我五楼菲奥娜康特鳄鱼，贾克斯和奎桑提都是我的天敌，先 Ban jax 保我上路康特权。
- 🎙️ **B2/R2 (jungle)** [propose → diana]: 这手Ban黛安娜——发条E挂球+她E突进就是三人聚拢，娜美R接上艾希直接没命，而且她8点AOE同时压三只巢虫、我在坑里必被反打；贝蕾亚R只锁单人、球落点离团，威胁低一档，嘉文笼加加里奥R能兜。
- 🎙️ **B3/R3 (mid)** [propose → briar]: 发条E给贝蕾亚、R不可阻挡突进再接发条R，这载荷进场我们正面拦不住；这手BAN建议直接按掉贝蕾亚，别放给红方打野。
- 🎙️ **B4/R4 (bot)** [propose → tristana]: Ban小炮，7/11红榜配娜美是强跳脸组合，艾希锤石一旦被贴脸很难保排，先拆掉下路最危险的2v2。
- 🎙️ **B5/R5 (support)** [warn → briar]: 这手必须ban贝蕾亚，对面有发条，她带球冲艾希我锤石根本拦不住，AD活不下来。
- ⚖️ **主教练裁决分歧**: 采纳B2锁Diana驳回B3/B5的Briar与B4的Tristana：发条E载荷交给Diana的E突进+R全体聚拢（99分协同）是当前最致命的群体payload，直接把Ashe/Thresh双后排一锅端；Briar的R只锁单人、载荷落点分散，可由Thresh钩+Galio W+R反制；Tristana+Nami下路虽7/11烫，但Ashe+Thresh线权
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二轮首Ban锁Diana，掐死发条E挂球的群体payload；Briar单体突进可由锤石钩+加里奥W反制，Tristana放来我们Ashe锤石对线处理，B1菲奥娜康特位保留！

### 第 14 手 · R2 · USA 红 BAN → **`thresh`**
- 🎙️ **R1/B1 (top)** [warn → fiora]: 我鳄鱼已经明牌走上了，对面B1上单还没出，他剑姬4胜1负直接康特鳄鱼，这手必须先Ban剑姬保上路对线。
- 🎙️ **R4/B4 (bot)** [propose → thresh]: 这手先禁锤石，对面辅助拿他七战全胜。寒冰减速接钩，厄运钟摆还能打断我小炮的跳；再让皇子来下，我跟娜美很难守线。
- 🎙️ **R5/B5 (support)** [propose → thresh]: 对面Thresh 7-0全胜绝活还天克我Nami，Ashe+锤石下路直接窒息，这手不按掉2v2没法玩，Vex可以往后放一放
- 🔥 **R1/B1 反驳/回应 R4,R5** [yield]: 行，对面7胜全胜的锤石确实不能放，这手先按锤石保下路。但下一手必须帮我把剑姬禁了，不然我鳄鱼上路真没法对线。
- 🔥 **R4/B4 反驳/回应 R1,R5** [insist]: 上路，我知道你怕剑姬，但这手我站娜美，先禁锤石。对面锤石七战全胜，寒冰减速让他更好出钩，我交跳还怕被他摆下来；这手禁掉，打野也不用一直保下。
- 🔥 **R5/B5 反驳/回应 R1,R4** [insist]: R1剑姬打鳄鱼能抗压让打野兜底，但对面锤石7-0绝活配寒冰下路直接窒息，这手必须先按锤石保2v2。
- ⚖️ **主教练裁决分歧**: R1 主张先 Ban 剑姬，R4 和 R5 坚持先 Ban 锤石，R1 已让步，这手裁定先 Ban 锤石。理由：锤石是球探 T0（加权 76%，总 7/10），也是 B5 Seed 7W/7G 全胜的绝活，热手 6/6；对面 B5 席位还没锁人，而 B5 的另一张王牌娜美已经被我们抢走，锤石是他手里最硬的一张。锤石配寒冰的远程减速接钩，会直接压死我们小炮加娜
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 这手先 Ban 锤石，拆掉 Seed 7 战全胜的钩子，保住下路 2v2 和首龙控制；Step 16 我们的最后一个 Ban 给剑姬，Gemini 的鳄鱼不会被五楼反逆。Grok 和 GPT 准备好后两手打野前排和小炮。

### 第 15 手 · R2 · CHN 蓝 BAN → **`briar`**
- 🎙️ **B1/R1 (top)** [propose → ambessa]: 这手必须Ban安蓓萨，发条E挂球+她R突进的payload团太致命，放出来加里奥顶不住；上单我保留菲奥娜，鳄鱼线我打得过。
- 🎙️ **B2/R2 (jungle)** [propose → briar]: 教练，锤石已经被红方Ban掉了，'锤石钩断Briar'这条反制不存在——Briar R挂发条球是全球进场加聚团，我Jarvan EQ进去就是被一锅端。这手直接锁Briar，掐掉99优先级的载荷打野，我8分钟三只巢虫才敢分开抢。
- 🎙️ **B3/R3 (mid)** [warn → briar]: 锤石被按掉后，教练原话里Briar+发条载荷的硬反制已经没了；这手不按Briar，加里奥W很难稳定接突进，建议直接Ban。
- 🎙️ **B4/R4 (bot)** [propose → briar]: 锤石已经被按，原本反制贝蕾亚的前提没了；这手Ban她，别让她带球R冲我艾希，单靠加里奥保不住。
- 🎙️ **B5/R5 (support)** [warn → tristana]: 锤石刚被对面按了，之前说放小炮的前提没了，艾希没硬辅搭对线压不住小炮，这手直接ban小炮。
- ⚖️ **主教练裁决分歧**: 采纳B2/B3/B4锁Briar驳B1的Ambessa与B5的Tristana：红方按掉Thresh后反制Briar的前提已不存在，Briar R不可阻挡全球进场+发条球载荷聚团是99分无解联动，直冲Ashe且压死我Jarvan 8:00三虫核心节奏，威胁等级高于单体突进；B1的Ambessa虽是上单payload但属顶端可选且我方Fiora康特Renekt
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二轮锁Briar，掐死发条+贝蕾亚不可阻挡的全球载荷团；B1菲奥娜康特位保留，B5准备Morgana或阿利斯塔硬辅搭Ashe，我Jarvan起手三虫节奏稳住！

### 第 16 手 · R2 · USA 红 BAN → **`fiora`**
- ⚖️ **主教练裁决分歧**: 兑现 Step 14 对 R1 的承诺，最后一个 Ban 给剑姬。理由如下：剑姬是球探 T0（加权 81%，总 6/8），B1 GLM 在她身上 4W/5G。她带真伤和百分比削坦，还有 anti_dive，是对手能用来五楼反逆我们明牌鳄鱼的最强答案。对面蓝方握有最终五楼，B1 上单至今没亮，这个口子必须现在封死。中路暂不处理：加里奥大概率是 B3 的 9W/
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 最后一个 Ban 封剑姬，Gemini 鳄鱼放心走上路压线，GLM 的五楼反逆被掐掉。接下来我们连拿两手：GPT 准备小炮配娜美，Grok 在酒桶和猪妹里选一个前排开团打野。

### 第 17 手 · R2 · CHN 蓝 PICK → **`gwen`**
- 🎙️ **B1/R1 (top)** [propose → gwen]: 菲奥娜被掐，我直接锁Gwen——红榜5胜3.1 KDA，被动真伤不怕对面上单堆坦，W免控还能反手躲开团刺杀，对位不虚。
- 🎙️ **B2/R2 (jungle)** [warn → poppy]: 提醒一句：红方还剩两手，Poppy 一拿我 Jarvan EQ 直接撞墙、加里奥 E 也进不去，8:00 三虫和第二条龙的先手权全废。B1 菲奥娜没了就别硬凑单挑位，直接抢 Poppy 压鳄鱼兼断她 W，或 B5 选阿利斯塔这种能逼 Poppy 交 W 的硬辅，别把开团钥匙送给对面。
- 🎙️ **B3/R3 (mid)** [warn]: 教练，Briar和Fiora都已经在Ban位上了，二轮锁Briar、B1留菲奥娜的原计划已经作废；B5别急着按原案走，先看B1补AP上单或硬辅保Ashe。
- 🎙️ **B5/R5 (support)** [propose → morgana]: 对面鳄鱼娜美发条控制拉满，我莫甘娜高胜率，黑盾稳保艾希对线打团都不吃控。
- ⚖️ **主教练裁决分歧**: 采纳B1锁Gwen：不是硬凑单挑位，而是补我方当前唯一缺口——AP仅Galio一人，Gwen(AP+MIX)真实伤害削坦并能W免控反突，正克对手Rene+Orianna+可能的控制链；红榜5W/6G、KDA3.1样本硬，且对手top已明牌Renekton可当下针对。驳回B2的Poppy提议——对手Grok本路专精无Poppy，其打野位红榜是belveth/g
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 四抢锁Gwen补AP真伤，W免控专克鳄鱼+发条控制链；B5保排位留五楼康特对手ADC，我Jarvan 8点三虫节奏加加里奥R压场稳住！

### 第 18 手 · R2 · USA 红 PICK → **`kai_sa`**
- ⚖️ **主教练裁决分歧**: R4 赛前想要小炮，这手裁定改锁卡莎。理由一：系统已触发削坦红色警报。对面加里奥 HP18=2742、格温 2575、皇子 2408，均值 2513，我方真伤和百分比削坦目前是 0。小炮的乘区只有 mob、wave、hyper，没有 pctHp，选她就要把削坦全压在最后一手打野上；卡莎自带 pctHp，后期 hyper 也能补上大核缺口。理由二：卡莎是 GP
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 这手锁卡莎给 GPT，补上削坦和后期大核，娜美 E 挂你打持续输出；下一手紧接着给 Grok 锁酒桶做第二前排开团。阵容是鳄鱼前期压上，奥莉卡莎拖后期，6:00 首龙和 8:00 巢虫靠鳄鱼、酒桶、娜美的前期线权去抢。

### 第 19 手 · R2 · USA 红 PICK → **`gragas`**
- 🎙️ **R4/B4 (bot)** [warn → gragas]: 酒桶大招别先手交。皇子盖我、加里奥跟大时，把皇子炸出圈，娜美留浪接加里奥落点，我才有位置打。
- ⚖️ **主教练裁决分歧**: R4 提醒酒桶大招不要先手交，我采纳，定为团战纪律。酒桶 R 留作反手保排：皇子 EQ 接 R 盖住卡莎时，用 R 把皇子炸出天崩地裂；娜美留 R 浪潮，接加里奥的落点。最后一手锁酒桶，理由有四条：①Grok 红榜 4W/8G，最新热手 3/5，赛前请愿也是这手，比 sejuani、hecarim 这类无实测样本的专精更稳；②酒桶带 pctHp，和卡莎组成双
- 📋 **主教练拍板 (anthropic/claude-opus-5.5)**: 最后一手锁酒桶给 Grok。十人亮齐后鳄鱼定 Gemini 上路，前期压格温不让她发育，Grok 前 8 分钟围绕上中线权带节奏，拿 6:00 首龙和 8:00 三只巢虫。团战酒桶和娜美的大招都留给皇子、加里奥进场后反手；奥莉 E 挂鳄鱼或卡莎，进场后接 R 聚拢，卡莎打持续输出拖后期。

### 第 20 手 · R2 · CHN 蓝 PICK → **`poppy`**
- 🎙️ **B2/R2 (jungle)** [propose → poppy]: 对面鳄鱼E、酒桶E、卡莎R全是位移进场，Poppy W一键封死、R直接把开团人推出去，Ashe才有输出空间；我们嘉文+加里奥+格温开团已经够了，五楼别再补法系辅助，要的是反开团保人。
- 🎙️ **B5/R5 (support)** [propose → morgana]: 五楼锁莫甘娜，黑盾完克对面娜美+发条+酒桶的控制链，保艾希输出稳得很。
- ⚖️ **主教练裁决分歧**: 采纳B2锁Poppy驳B5的Morgana：对手Rene E双段+酒桶E+卡莎R三条位移进场直指我方无位移Ashe，Poppy W一键antiDash把它们全部地面化，R还能把酒桶/鳄鱼开团人推走，正是我们缺的反突锁；Morgana黑盾仅单体一吸、面对Nami+Ori+Rene三线控制链易被集火点破（7W/14G样本一般），收益低于群体antiDash。我方
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 五楼锁Poppy，W一键地面化鳄鱼酒桶卡莎三条位移，R推走开团人保Ashe尽情输出；前期Jarvan抢三虫、Galio压场，集合链一开就上！

---
## 三、最终分路分发、召唤师技能/符文确认与双主教练战术板

### CHN 蓝方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：敌阵Renekton早期强、Gragas中期控节奏、Kai'Sa后期大核与Orianna控制链，我方前期曲线偏弱但前排极厚(4前排)、五维中开团+反突+削坦齐全，Gwen补AP真伤与Ashe后期大核形成双赢；摇摆全兑现亚索既定席位——Gwen①对位鳄鱼免控反打抗压、Galio中单压发条、Ashe+PoPpy下路以Poppy W一键地面化鳄鱼E/酒桶E/卡莎R三条位移保Ashe输出，五人curve经中后期强势明显优于对手。战术板定front_to_back前排顶+Ashe后排核、J4先手+Galio双链、Poppy控反，前期放三虫抢首龙叠龙魂，给Gwen守塔发育与Ashe线权安全farm，15m后我方前排厚度换Ashe输出窗口逆转团战
- **战术纲领**：一级团=`standard_guard` | 强侧=`bot` | 弱侧=`top` | 团战风格=`front_to_back` | 资源重心=`dragon_soul_first` | 集火序=`R4 → R3 → R5 → R2 → R1`
- **B1/R1 (top) → `gwen`** | 技能=`flash+teleport` | 基石=`conqueror` | 对线姿态=`freeze_near_tower` | 反制方向=`armor_defense` | 选手确认：「对阵雷克顿上单，征服者加双排坚决护甲向符文契合冻线分推战术，保持原配置。」
- **B2/R2 (jungle) → `jarvan_iv`** | 技能=`flash+smite` | 基石=`conqueror` | 野宠=`gustwalker` | 对线姿态=`fast_push_roam` | 反制方向=`anti_heal` | 选手确认：「保持征服者+疾行宠：攻速清野叠层、猎手移速支撑EQ先手开团，韧性碎片抗Gragas/娜美/发条控制，抗治疗靠首件荆棘/重伤刀落地。」
- **B3/R3 (mid) → `galio`** | 技能=`flash+teleport` | 基石=`aftershock` | 对线姿态=`fast_push_roam` | 反制方向=`magic_pen` | 选手确认：「保持闪现传送与余震，适配加里奥快推游走、支援和反开团。」
- **B4/R4 (bot) → `ashe`** | 技能=`flash+cleanse` | 基石=`lethal_tempo` | 对线姿态=`safe_farm` | 反制方向=`armor_pen` | 选手确认：「保持闪现净化与致命节奏，稳健发育并在团战后手收割。」
- **B5/R5 (support) → `poppy`** | 技能=`flash+exhaust` | 基石=`aftershock` | 对线姿态=`aggressive_trade` | 反制方向=`anti_heal` | 选手确认：「当前配置适配波比辅助执行下路保排反越位战术，无需调整」

### USA 红方 分路确认与主教练战术板（`anthropic/claude-opus-5.5`）
- **分路思路**：按阵容对位完成最终分路与符文分配。
- **战术纲领**：一级团=`standard_guard` | 强侧=`mid` | 弱侧=`top` | 团战风格=`front_to_back` | 资源重心=`dragon_soul_first` | 集火序=`B5 → B4 → B3 → B2 → B1`
- **R1/B1 (top) → `renekton`** | 技能=`flash+ignite` | 基石=`press_the_attack` | 对线姿态=`safe_farm` | 反制方向=`armor_pen` | 选手确认：「强攻配闪现点燃前期对位格温压制力极强，保持配置。」
- **R2/B2 (jungle) → `gragas`** | 技能=`flash+smite` | 基石=`stormraiders_surge` | 野宠=`mosstomper` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen` | 选手确认：「面对多控制与开团阵容，酒桶带闪现惩戒、风暴涌流与苔藓怪可连招后脱离并抗控。」
- **R3/B3 (mid) → `orianna`** | 技能=`flash+teleport` | 基石=`summon_aery` | 对线姿态=`aggressive_trade` | 反制方向=`zhonya_rush` | 选手确认：「确认使用闪现+传送和召唤艾黎。艾黎适合球女用Q消耗加护盾，传送能及时支援边路，对抗敌方加里奥的全图支援。」
- **R4/B4 (bot) → `kai_sa`** | 技能=`flash+cleanse` | 基石=`lethal_tempo` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen` | 选手确认：「净化解寒冰大招或加里奥嘲讽，闪现留给皇子大招，致命节奏用于持续打前排。」
- **R5/B5 (support) → `nami`** | 技能=`flash+ignite` | 基石=`summon_aery` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen` | 选手确认：「艾黎点燃标准对线配置确认不变。」

---
## 四、正赛十人完整战绩与健康度面板
| 训练席 | 地图席 | 队伍 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野分 | 实插眼 | 前14回城 | 泉水折返 | 2-10撤退% |
| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B1** | R1(红) | USA | renekton | `7/4/8` | 77 | 305 | 14881 | 28159 | 38 | 20 | 3 | 0 | 7% |
| **B2** | R2(红) | USA | gragas | `8/5/11` | 56 | 247 | 16491 | 30432 | 35 | 16 | 2 | 0 | 5% |
| **B3** | R3(红) | USA | orianna | `7/9/5` | 73 | 201 | 12244 | 37944 | 29 | 19 | 3 | 0 | 3% |
| **B4** | R4(红) | USA | kai_sa | `11/14/7` | 59 | 237 | 15936 | 20892 | 68 | 8 | 0 | 0 | 2% |
| **B5** | R5(红) | USA | nami | `6/3/15` | 12 | 43 | 11921 | 25939 | 71 | 47 | 4 | 0 | 7% |
| **R1** | B1(蓝) | CHN | gwen | `4/8/0` | 77 | 210 | 11739 | 15012 | 23 | 16 | 2 | 0 | 6% |
| **R2** | B2(蓝) | CHN | jarvan_iv | `8/5/13` | 75 | 221 | 16055 | 31774 | 58 | 25 | 4 | 0 | 5% |
| **R3** | B3(蓝) | CHN | galio | `5/6/8` | 85 | 203 | 12168 | 30296 | 22 | 16 | 3 | 0 | 7% |
| **R4** | B4(蓝) | CHN | ashe | `13/12/11` | 62 | 198 | 15815 | 38455 | 35 | 15 | 2 | 0 | 2% |
| **R5** | B5(蓝) | CHN | poppy | `5/8/9` | 10 | 38 | 10688 | 12755 | 68 | 44 | 0 | 0 | 3% |

---
## 五、比赛高光时间轴与经济曲线
- **5 分钟经济曲线 (CHN蓝方视角)**：05m:金+0.5k/经-0.6k | 10m:金-0.7k/经-2.8k | 15m:金+2.9k/经+2.0k | 20m:金+4.0k/经+4.1k | 25m:金+3.1k/经+0.5k | 30m:金+3.6k/经+2.8k | 35m:金+4.0k/经+2.4k
- **队内沟通统计**：沟通USA=1405(协同锁291/流产47) vs CHN=1430(协同锁331/流产35)
- **关键事件轴**：
  - 01:22 击杀 B4杀R5@下路
  - 01:51 击杀 B4杀R4@下路
  - 02:27 击杀 B5杀R5@下河道
  - 02:37 击杀 B4杀R4@下路
  - 02:37 击杀 R2杀B4@下河道
  - 03:43 击杀 R4杀B4@下河道
  - 04:03 击杀 R1杀B1@上路
  - 04:53 击杀 B5杀R5@下河道
  - 05:21 击杀 B1杀R1@上河道
  - 05:30 击杀 R4杀B4@下河道
  - 05:32 击杀 B4杀R4@下路
  - 05:50 塔皮 USA吃blue-top-outer
  - 06:19 击杀 R2杀B2@小龙区
  - 07:30 史诗 USA(B2)拿elemental_dragon
  - 07:40 击杀 R5杀B4@小龙区
  - 07:55 击杀 R2杀B2@下路
  - 08:15 击杀 R3杀B3@上河道
  - 08:23 击杀 R5杀B5@下河道
  - 08:50 塔皮 CHN吃red-bot-outer
  - 08:54 击杀 B4杀R4@下河道
  - 09:14 塔皮 USA吃blue-mid-outer
  - 09:34 击杀 B4杀R5@下河道
  - 09:49 塔皮 USA吃blue-bot-outer
  - 09:50 塔皮 CHN吃red-top-outer
  - 10:12 击杀 B5杀R4@下路
  - 10:18 击杀 B3杀R3@下河道
  - 10:30 史诗 CHN(R2)拿voidgrubs
  - 10:45 塔皮 USA吃blue-bot-outer
  - 10:46 塔皮 USA吃blue-mid-outer
  - 10:51 击杀 B1杀R1@上河道
  - 11:03 击杀 R4杀B4@下路
  - 11:59 史诗 USA(B2)拿voidgrubs
  - 12:00 击杀 B5杀R4@下河道
  - 12:14 击杀 R3杀B3@上河道
  - 12:19 塔皮 USA吃blue-bot-outer
  - 12:20 史诗 USA(B2)拿voidgrubs
  - 12:34 击杀 B2杀R1@上河道
  - 12:50 塔皮 CHN吃red-mid-outer
  - 12:51 塔皮 USA吃blue-top-outer
  - 12:56 塔皮 USA吃blue-top-outer
  - 12:56 塔皮 USA吃blue-bot-outer
  - 13:11 史诗 CHN(R2)拿elemental_dragon
  - 13:14 击杀 R2杀B4@下河道
  - 13:52 塔皮 CHN吃red-top-outer
  - 14:10 击杀 B5杀R5@下河道
  - 14:13 击杀 B4杀R4@下路
  - 14:17 击杀 B1杀R1@上河道
  - 14:18 塔皮 USA吃blue-mid-outer
  - 14:26 塔皮 USA吃blue-top-outer
  - 14:26 击杀 R3杀B3@下河道
  - 14:31 塔皮 USA吃blue-bot-outer
  - 14:31 破塔 USA破blue-bot-outer
  - 14:59 击杀 R2杀B4@中路
  - 15:26 史诗 USA(B2)拿herald
  - 16:17 击杀 B2杀R1@下河道
  - 16:37 击杀 B2杀R2@下河道
  - 16:38 塔皮 CHN吃red-mid-outer
  - 16:41 击杀 B4杀R3@下路
  - 16:50 击杀 B3杀R4@上河道
  - 17:03 塔皮 USA吃blue-top-outer
  - 17:03 破塔 USA破blue-top-outer
  - 17:15 塔皮 USA吃blue-bot-inner
  - 17:26 击杀 B1杀R1@上路
  - 17:45 击杀 R5杀B3@中路
  - 18:11 击杀 R3杀B4@下路
  - 18:47 击杀 R2杀B2@小龙区
  - 19:00 击杀 B1杀R1@上路
  - 19:09 史诗 CHN(R5)拿elemental_dragon
  - 19:12 塔皮 USA吃blue-mid-outer
  - 19:34 塔皮 USA吃blue-top-inner
  - 19:46 击杀 R4杀B4@下路
  - 20:09 塔皮 CHN吃red-mid-outer
  - 21:00 塔皮 CHN吃red-top-outer
  - 21:01 击杀 R4杀B1@USA野区
  - 21:02 击杀 B2杀R5@下河道
  - 21:06 击杀 B2杀R4@下河道
  - 21:07 塔皮 CHN吃red-top-outer
  - 21:29 击杀 R3杀B3@下河道
  - 21:32 塔皮 USA吃blue-bot-inner
  - 21:34 塔皮 USA吃blue-bot-inner
  - 21:36 击杀 R2杀B2@CHN野区
  - 21:40 塔皮 USA吃blue-bot-inner
  - 22:05 塔皮 USA吃blue-bot-inner
  - 22:05 破塔 USA破blue-bot-inner
  - 22:37 塔皮 USA吃blue-bot-inhibitor
  - 23:00 塔皮 USA吃blue-bot-inhibitor
  - 23:06 塔皮 USA吃blue-bot-inhibitor
  - 23:10 塔皮 USA吃blue-bot-inhibitor
  - 23:22 击杀 R5杀B4@中路
  - 23:26 击杀 R4杀B3@下路
  - 23:36 击杀 R4杀B5@CHN野区
  - 24:38 史诗 USA(B2)拿elemental_dragon
  - 25:07 史诗 CHN(R2)拿baron
  - 25:24 击杀 R4杀B4@上河道
  - 25:46 塔皮 USA吃blue-bot-inhibitor
  - 25:46 破塔 USA破blue-bot-inhibitor
  - 25:47 塔皮 CHN吃red-mid-outer
  - 26:02 击杀 R4杀B1@中路
  - 26:05 塔皮 CHN吃red-top-outer
  - 26:05 破塔 CHN破red-top-outer
  - 26:31 塔皮 CHN吃red-mid-outer
  - 26:31 破塔 CHN破red-mid-outer
  - 26:32 击杀 R4杀B4@中路
  - 26:38 塔皮 CHN吃red-mid-inner
  - 26:40 塔皮 CHN吃red-mid-inner
  - 26:42 塔皮 CHN吃red-top-inner
  - 26:42 塔皮 CHN吃red-mid-inner
  - 26:43 塔皮 CHN吃red-top-inner
  - 26:45 塔皮 CHN吃red-mid-inner
  - 26:45 塔皮 CHN吃red-top-inner
  - 26:50 塔皮 CHN吃red-top-inner
  - 26:51 塔皮 CHN吃red-mid-inner
  - 26:51 破塔 CHN破red-mid-inner
  - 27:00 塔皮 CHN吃red-mid-inhibitor
  - 27:03 击杀 B1杀R2@中路
  - 27:35 塔皮 CHN吃red-top-inner
  - 27:35 破塔 CHN破red-top-inner
  - 27:46 塔皮 CHN吃red-top-inhibitor
  - 28:06 击杀 B1杀R1@上路
  - 28:09 击杀 B2杀R4@上路
  - 28:40 塔皮 CHN吃red-mid-inhibitor
  - 28:58 击杀 B2杀R3@上河道
  - 29:01 击杀 B2杀R5@下河道
  - 29:13 塔皮 USA吃blue-mid-outer
  - 29:13 破塔 USA破blue-mid-outer
  - 29:27 击杀 B3杀R4@下路
  - 29:28 破塔 USA破blue-bot-crystal
  - 29:32 击杀 R1杀B3@下路
  - 29:39 塔皮 USA吃blue-mid-inner
  - 30:11 史诗 USA(B4)拿elemental_dragon
  - 30:36 击杀 B3杀R2@中路
  - 30:56 击杀 B5杀R3@中路
  - 31:05 塔皮 USA吃blue-top-inner
  - 31:35 塔皮 USA吃blue-mid-inner
  - 31:36 塔皮 USA吃blue-mid-inner
  - 31:38 塔皮 USA吃blue-mid-inner
  - 31:41 塔皮 USA吃blue-mid-inner
  - 31:41 破塔 USA破blue-mid-inner
  - 31:44 击杀 B3杀R5@中路
  - 31:49 塔皮 USA吃blue-mid-inhibitor
  - 31:49 塔皮 USA吃blue-mid-inhibitor
  - 31:49 塔皮 USA吃blue-mid-inhibitor
  - 31:50 击杀 B4杀R2@中路
  - 31:51 塔皮 USA吃blue-mid-inhibitor
  - 31:59 击杀 R1杀B5@中路
  - 32:07 击杀 R1杀B3@中路
  - 32:44 击杀 B4杀R3@中路
  - 32:55 塔皮 USA吃blue-mid-inhibitor
  - 32:55 破塔 USA破blue-mid-inhibitor
  - 32:59 击杀 R4杀B1@下路
  - 33:03 击杀 R5杀B4@中路
  - 33:45 破塔 USA破blue-mid-crystal
  - 34:09 击杀 B3杀R2@中路
  - 34:19 击杀 B4杀R3@中路
  - 34:28 水晶重生 blue-bot-crystal
  - 34:31 击杀 R4杀B4@中路
  - 34:41 击杀 R4杀B2@中路
  - 34:45 破塔 USA破blue-bot-crystal
  - 35:15 击杀 B3杀R4@CHN高地
  - 35:44 击杀 R2杀B3@中路
  - 35:46 破塔 USA破blue-gate-1
  - 35:48 破塔 USA破blue-gate-2
  - 35:53 破塔 USA破blue-nexus
- **史诗资源前 30s 落位与实眼**：
  - 07:30 elemental_dragon(USA拿) 眼[USA=2,CHN=3] | USA(B1@上路,B2@小龙区,B3@USA泉水,B4@下河道,B5@下河道) | CHN(R1@上路,R2@中路,R3@中路,R4@下河道,R5@下河道)
  - 10:30 voidgrubs(CHN拿) 眼[USA=2,CHN=1] | USA(B1@上路,B2@下河道,B3@上河道,B4@下路,B5@下路) | CHN(R1@上路,R2@上路,R3@下河道,R4@下路,R5@下路)
  - 11:59 voidgrubs(USA拿) 眼[USA=1,CHN=2] | USA(B1@上路,B2@上路,B3@USA泉水,B4@USA泉水,B5@下路) | CHN(R1@上路,R2@小龙区,R3@下河道,R4@下河道,R5@下河道)
  - 12:20 voidgrubs(USA拿) 眼[USA=1,CHN=2] | USA(B1@上路,B2@大龙巢虫区,B3@上河道,B4@下河道,B5@下河道) | CHN(R1@上路,R2@中路,R3@上河道,R4@下河道,R5@下河道)
  - 13:11 elemental_dragon(CHN拿) 眼[USA=4,CHN=4] | USA(B1@上河道,B2@大龙巢虫区,B3@阵亡,B4@下河道,B5@下河道) | CHN(R1@阵亡,R2@小龙区,R3@下河道,R4@下路,R5@小龙区)
  - 15:26 herald(USA拿) 眼[USA=1,CHN=0] | USA(B1@上路,B2@中路,B3@阵亡,B4@CHN野区,B5@下河道) | CHN(R1@下路,R2@CHN野区,R3@下河道,R4@上路,R5@上河道)
  - 19:09 elemental_dragon(CHN拿) 眼[USA=4,CHN=2] | USA(B1@上路,B2@下河道,B3@中路,B4@阵亡,B5@小龙区) | CHN(R1@上路,R2@小龙区,R3@小龙区,R4@小龙区,R5@小龙区)
  - 24:38 elemental_dragon(USA拿) 眼[USA=2,CHN=2] | USA(B1@中路,B2@CHN野区,B3@阵亡,B4@中路,B5@阵亡) | CHN(R1@上河道,R2@CHN野区,R3@上河道,R4@下路,R5@上河道)
  - 25:07 baron(CHN拿) 眼[USA=1,CHN=3] | USA(B1@中路,B2@小龙区,B3@小龙区,B4@小龙区,B5@USA野区) | CHN(R1@大龙巢虫区,R2@上河道,R3@大龙巢虫区,R4@CHN野区,R5@大龙巢虫区)
  - 30:11 elemental_dragon(USA拿) 眼[USA=3,CHN=1] | USA(B1@上河道,B2@USA野区,B3@阵亡,B4@中路,B5@下路) | CHN(R1@下路,R2@下路,R3@阵亡,R4@阵亡,R5@阵亡)
