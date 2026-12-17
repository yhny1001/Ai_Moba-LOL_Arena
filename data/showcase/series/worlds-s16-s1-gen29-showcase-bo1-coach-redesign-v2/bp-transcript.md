# AI MOBA S16 正赛级 BO1 全景视频脚本与复盘实录（worlds-s16-s1-gen29-showcase-bo1-coach-redesign-v2）

- **版本基底**：`Gen 29` | **BP 模式**：`coach_only` | **Seed**：`3121307546`
- **选边与先手**：**蓝方(SW) = USA** · **红方(NE) = CHN** · **BP 先手一抢 = USA (蓝方先选)**
- **胜负与时长**：**CHN 胜（红方）** · `34.15 分钟` · 总人头 **USA 27 - 39 CHN**
- **语音室统计**：总调用 `35` 次 · 分歧 `0` 次 · 选手交锋 `0` 次 · 摇摆位 `0` 个 · 兜底 `0` 次 · 花费 `$0.1769`
- **广播级质检**：✅ **PASS（零故障、无异常送头/回城抽搐）**

---
## 〇、赛前抛硬币、2026 选边/先后手分离博弈与多代训练赛球探简报
- 🪙 **抛硬币结果**：**CHN 队获胜**（先选权利）
- 🎙️ **CHN 主教练（`deepseek/deepseek-v4.1-flash`）先手拍板**：行使「BP 先后手权」→ 锁定 **后选后手（五楼康特）**
  > 理由：「CHN红方真实胜率仍有58%，而USA蓝方仅42%、红方38%，让出选边后对手大概率选蓝，我们拿红方五楼康特收益更高。我方后手数据极强：Darius后手6/7、Lissandra后手8/10、Caitlyn与Nami后手均4/4，可有效反制USA首抢Jinx/Skarner；若我们先手则易被对手Caitlyn+Nami等100%联动组合反制。」
- 🎙️ **USA 主教练（`deepseek/deepseek-v4.1-flash`）反手落子**：行使「选边权」→ 锁定 **蓝方 (SW)**
  > 理由：「按分队细化数据，USA蓝方胜率42%高于红方38%，而CHN红方58%低于其蓝方62%，选蓝同时提升己方并压低对手，四项数据均优于选红。虽然CHN公开诱导我们拿蓝以换取红方五楼康特，但BO1应以真实边胜率为准；我方一抢可优先搭建Jinx/Skarner等T0体系，并利用蓝方下半区龙坑地形前置视野与龙团站位。」
- ✅ **最终落定**：蓝方 = **USA** | 红方 = **CHN** | 先选先 Ban = **USA（蓝先红后）**

---
## 一、赛前选手 BP 请愿（Wishlists）与双主教练建队主轴（Blueprints）

### USA 蓝方语音室（BP先手一抢）
- **B1/B1 (top)** [strong_side] 想选=`renekton/gnar/fiora` 后手刀=`gwen/darius` 拒选=`malphite/shen` 想Ban=`darius/gwen` 摇摆=`renekton/darius`：「我战士底色极强且手写专精都在鳄鱼、纳尔、剑姬身上，坦克胜率仅29%绝不选石头人或慎坐牢。蓝方先亮可抢鳄鱼顺便以抢代Ban拆掉R1的9胜绝活，若能留后手康特位，我的剑姬、格温能直接打穿对线。」
- **B2/B2 (jungle)** [strong_side] 想选=`lee_sin/elise/graves` 后手刀=`trundle` 拒选=`rek_sai/jarvan_iv` 想Ban=`skarner/zac` 摇摆=`gragas/vi`：「我的热手和手写专精都在李青、蜘蛛和男枪：前十分钟刀差和换血是真统治，不是躺胜。先手锁李青或蜘蛛打强侧控龙和巢虫，男枪可跟鳄鱼联动；雷克塞和皇子跟我代码不合，别逼选，对面蝎子和扎克必须禁。」
- **B3/B3 (mid)** [weak_side_ok] 想选=`vex/annie/lux` 后手刀=`vel_koz/anivia` 拒选=`lissandra/ekko` 想Ban=`lissandra/galio` 摇摆=`annie/lux`：「教练，一抢请直接锁 vex。它是版本T0（加权77%），也是 R3 的红榜招牌（8W/10G），而我拿它10分钟刀差+22.3、换血+2094，抢下来就是双重收益。我们是法师流代码，中路稳给AP，不让全队被叠甲，vel_koz和anivia这两把后手刀请留到对面中单亮相后再拿。ban位请处理R3的lissandra（10W/13G，且在我0胜黑榜）和热手ga」
- **B4/B4 (bot)** [weak_side_ok] 想选=`caitlyn/ezreal` 想Ban=`` 摇摆=`无`：「优先拿我熟悉且契合体系的英雄。」
- **B5/B5 (support)** [protect_carry] 想选=`nami/milio/braum` 后手刀=`soraka/rell` 拒选=`alistar/leona` 想Ban=`thresh/skarner` 摇摆=`pyke/malphite`：「Gen29满血手写Nami/Milio专精+软辅对线底色，版本Nami 18/25压braum/lulu，求蓝方一抢Nami斩断caitlyn+nami 100%联动，我保排+控龙坑视野。」
- 🧭 **USA 主教练建队主轴锁定（`deepseek/deepseek-v4.1-flash`）**：主轴=`TOP_CARRY_131` | 强侧=`top` | 前排责任席=`B2/B5` | 后手康特保护席=`B1` | 前三手布局：「前3手优先锁B2坦野/开团底座（Sejuani/Zac/Volibear）与B5硬辅/保排（Nautilus/Braum/Rell），不先抢Nami/Milio等脆皮软辅；B1留二轮或五楼后手康特，清掉Darius/Gwen后再用剑姬/格温/鳄鱼打穿强侧。」 | 理由：「B1战士底色73G刀差+3.5/换血+489，且明确请愿strong_side并拒拿慎/石头人；其剑姬/格温/鳄鱼具备后手打穿能力，故主轴定为TOP_CARRY_131，由B2/B5前3手垫前排开团，B1留康特位收割对线。」

### CHN 红方语音室（BP后手五楼康特）
- **R1/R1 (top)** [strong_side] 想选=`darius/gwen/fiora` 后手刀=`darius/fiora` 拒选=`camille/sett` 想Ban=`gnar/gwen` 摇摆=`gwen/yasuo`：「我的Darius(后手6/7)和Fiora(后手6/7)是真实统治力红榜刀，请把上路Pick留到五楼康特位让我后手亮；B1的Gwen 2/2且换血+6519是他的强压制后手刀，建议直接ban掉Gwen防他摇摆康特我。」
- **R2/R2 (jungle)** [objective_control] 想选=`skarner/zac/jarvan_iv` 后手刀=`poppy/lee_sin` 拒选=`hecarim/rek_sai` 想Ban=`lee_sin/vex` 摇摆=`zac/jarvan_iv`：「五楼康特请留给我的 skarner（9W/10G、后手4/4、版本加权90%），对面 Grok 热手是 lee_sin/elise/gragas 的早期入侵流，我后手亮正好按着他的选法反制，jarvan_iv 压 gragas 3/4 也是现成答案；只要中上给我 8:00 前的线权，我按三只巢虫独立仇恨分抢、卡 14:45 退场窗口用进坑惩戒防拉扯锁把巢虫层」
- **R3/R3 (mid)** [objective_control] 想选=`lissandra/vex/mel` 后手刀=`akali/cassiopeia` 拒选=`xerath/karma` 想Ban=`anivia/vel_koz` 摇摆=`lissandra/galio`：「我后手lissandra/vex有红榜线权与游走，五楼给我康特能中辅/中上摇摆；请ban anivia/vel_koz，别让我盲锁xerath/karma坐牢。」
- **R4/R4 (bot)** [protect_carry] 想选=`jinx/caitlyn/zeri` 后手刀=`caitlyn/kog_maw` 拒选=`jhin/tristana` 想Ban=`lee_sin/elise` 摇摆=`ashe/ezreal`：「我五楼后手出金克丝/女警：金克丝9战全胜且版本14/15，女警后手4/4还能吃女警娜美5/5红利；请按掉盲僧蜘蛛，团战给我保排和输出空间，别塞烬、小炮坐牢。」
- **R5/R5 (support)** [objective_control] 想选=`nami/thresh/milio` 后手刀=`morgana` 拒选=`rell/pantheon` 想Ban=`soraka/zyra` 摇摆=`morgana/lux`：「我软辅胜率68%、nami/thresh热手胜率达90%，优先前两手抢下打线优，五楼康特位可掏莫甘娜counter硬辅开团，主打河道龙坑视野压制控资源。」
- 🧭 **CHN 主教练建队主轴锁定（`deepseek/deepseek-v4.1-flash`）**：主轴=`TOP_CARRY_131` | 强侧=`top` | 前排责任席=`R2/R5` | 后手康特保护席=`R1` | 前三手布局：「前3手优先锁R2 Skarner/Zac/Jarvan坦克野与R5 Thresh/Rakan/Milio等保护开团辅助，R3补Lissandra/Vex线权中轴垫节奏；R1留到五楼后手Darius/Fiora康特，绝不让战士位上单先手坐牢。」 | 理由：「R1 Darius/Fiora均为后手6/7真实统治红榜且明确诉求strong_side，适合五楼Counter；R2 Skarner/Zac坦克野红榜与R5 Thresh/Nami热手可前3手垫前排开团底座，故围绕上路后手刀打TOP_CARRY_131。必Ban Gwen保护R1对线，并压Grok早期入侵与B3 Anivia后手线权。」

---
## 二、20 手 BP 征召记录（蓝方先选）

### 第 1 手 · R1 · USA 蓝 BAN → **`skarner`**
- ⚖️ **主教练裁决分歧**: B2明确怕Ban蝎子且本路专精不含蝎子，一Ban直接拆掉R2的9/10绝活与CHN skarner+galio 4/4联动，符合建队护航Ban优先级。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一Ban锁死蝎子，拆掉对面最高胜率野核联动，后面一抢按计划先垫前排开团或抢下路核心。

### 第 2 手 · R1 · CHN 红 BAN → **`gwen`**
- ⚖️ **主教练裁决分歧**: R1明确怕Ban Gwen且B1的Gwen 2/2换血+6519为其强压制后手刀，建队依据亦要求必Ban Gwen保护Darius/Fiora五楼康特对线，故本轮优先按掉。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一ban直接按掉Gwen，保护上路后手康特对线，后续围绕Skarner被抢的野区体系另做调整！

### 第 3 手 · R1 · USA 蓝 BAN → **`darius`**
- ⚖️ **主教练裁决分歧**: 红方自Ban格温已削R1绝活池，现补Ban德莱厄斯：R1德莱厄斯后手6/7且B1明确怕Ban此英雄，保护我TOP_CARRY强侧主轴是第一步要务；扎克留二轮处理，B2可用瑟庄妮/沃利贝尔替代底座。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二Ban德莱厄斯，断了对面R1最强后手刀，别让上路强侧被压；一抢按计划拿版本T0，B3的vex优先。

### 第 4 手 · R1 · CHN 红 BAN → **`lee_sin`**
- ⚖️ **主教练裁决分歧**: R2/Skarner 已被蓝方首Ban，R4 与 R2 均点名怕 Lee Sin，且 B2 的 Lee Sin 6/9 热手是其前期入侵核心；按建队护航 Ban 优先度，本轮按掉盲僧压缩蓝方一抢与野区节奏，Renekton 留待下一轮 Ban 位处理。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二ban按掉盲僧，掐死对面打野前期入侵节奏，R2准备 Zac 或 Jarvan 顶上坦克野底座！

### 第 5 手 · R1 · USA 蓝 BAN → **`zac`**
- ⚖️ **主教练裁决分歧**: 红方自断李青对B2是利好，但扎克仍是无败绩8/8的R2热手且为zac+vex中野联动核心，属建队护航必Ban项；留lissandra进二轮用vel_koz/阿狸后手处理。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三Ban扎克，彻底清掉对面打野热手池；一抢按计划锁版本T0，B3的vex或先垫B2瑟庄妮底座。

### 第 6 手 · R1 · CHN 红 BAN → **`elise`**
- ⚖️ **主教练裁决分歧**: Skarner/Zac 双双被Ban后 R2 需靠 Amumu/Jarvan/Sejuani 坦克野起节奏，而 B2 的 Elise 6/12 是最高频早期入侵热手，直接威胁我方野区与巢虫节奏，故优先按掉；Anivia 留待二轮视 B3 选人再处理。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三ban按掉蜘蛛，野区前期给我干净发育，R2准备 Jarvan/Amumu 起手抢巢虫！

### 第 7 手 · R1 · USA 蓝 PICK → **`vex`**
- ⚖️ **主教练裁决分歧**: B3请愿vex获准：它是版本T0加权77%、R3红榜8/10的双重收益位，且补齐我方AP伤害结构，防止对面后手叠甲。前3手前排开团铁律由第9步瑟庄妮+第11步硬辅补齐，B1康特位完全留出。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一抢锁VEX！中轴AP与poke先立起来，第9步马上补瑟庄妮当坦克开团底座，B1的康特刀留到最后一手再亮。

### 第 8 手 · R1 · CHN 红 PICK → **`jarvan_iv`**
- ⚖️ **主教练裁决分歧**: Skarner/Zac被Ban后R2请愿的Jarvan IV(12/21,后手5/7)是现成的前排开团底座，且pctHp削坦、早期节奏强，正好按建队铁律第一手先锁野区坦克前排；R1后手康特与R5软辅留到后续。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一选拿嘉文！坦克野前排开团底座先落地，中路留后手压Vex，R1继续攒五楼康特位！

### 第 9 手 · R1 · CHN 红 PICK → **`nami`**
- ⚖️ **主教练裁决分歧**: R5 请愿 Nami(9/10热手,后手4/4)且是 B5 最高频热手，以抢代Ban 同时锁定 caitlyn+nami 5/5(100%)与 jinx+nami 高胜率下路组合，比 Thresh 更贴软辅68%胜率底色；中路压 Vex 留到后手，R1 继续攒五楼康特位。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二选娜美！以抢代Ban掐死对面软辅热手，下路打线权+龙坑视野我先手拿住，R4后面吃女警/金克丝联动！

### 第 10 手 · R1 · USA 蓝 PICK → **`sejuani`**
- ⚖️ **主教练裁决分歧**: 李青/蜘蛛已被红方Ban掉，B2请愿的男枪无硬控开团不满足底座铁律；瑟庄妮是B2本路专精且5/11，提供坦克前排+硬控开团，正好对冲对面jarvan_iv+nami的强前期节奏，同时保留B1康特位。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 第10手锁瑟庄妮当坦克开团底座，前排硬控立住；下两步抢硬辅+远程AD，B1剑姬康特刀留到最后一手再亮。

### 第 11 手 · R1 · USA 蓝 PICK → **`nautilus`**
- ⚖️ **主教练裁决分歧**: Nami已被红方抢走，B5请愿的Milio/Braum均为脆皮软辅且不补前排；Nautilus是B5红榜4/6、后手4/4、坦克硬开团底座，与Sejuani形成双前排硬控，正好落实前3手前排开团铁律，B1康特位仍完整保留。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁纳帝鲁斯！双前排硬控成形，B4下步抢Jinx或Zeri主输出，B1最后一手用剑姬/鳄鱼康特打穿强侧。

### 第 12 手 · R1 · CHN 红 PICK → **`jinx`**
- ⚖️ **主教练裁决分歧**: R4请愿Jinx（9/9全胜、版本14/15 T0），且jinx+nami联动100%，其pctHp削坦标签正好应对对手Sejuani+Nautilus双坦克前排，比女警更契合削坦硬铁律；R1继续留五楼康特Vex/Sejuani对位。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三选金克丝！娜美+金克丝成型，百分比削坦吃死双坦克前排，中路留后手压Vex，R1继续坐等五楼康特！

### 第 13 手 · R2 · CHN 红 BAN → **`tristana`**
- ⚖️ **主教练裁决分歧**: B4尚未锁人，Tristana 8/10为其最高胜率热手且是标准jinx杀手(550射程+超强中后期推进)，必须掐死；B1的Renekton留给我方五楼Fiora康特处理，不浪费Ban位。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二轮首ban直接按掉小炮，保护金克丝下路对线与中后期发育，Renekton留给五楼Fiora一剑封喉！

### 第 14 手 · R2 · USA 蓝 BAN → **`orianna`**
- ⚖️ **主教练裁决分歧**: R3的Orianan9/14是红方中轴最强点，且orianna+jarvan_iv载荷进场是实战高频联动，红方已亮嘉文，禁orianna同时拆combo与砍R3红榜，B1康特刀不受影响。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 四Ban奥莉安娜，拆掉嘉文+奥莉安娜载荷进场连招；下一Ban再卡R3的lissandra，B4/B1两手保留给输出与康特。

### 第 15 手 · R2 · CHN 红 BAN → **`caitlyn`**
- ⚖️ **主教练裁决分歧**: B4尚未锁人，Caitlyn 650射程能直接压制我方金克丝(525)，且B4女警11场样本最高热度，是下路最大威胁；Renekton留给我方五楼Fiora/康特位处理不浪费Ban。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 最后一ban按掉女警，保护金克丝下路不被射程压制，Renekton留给五楼康特一剑封喉！

### 第 16 手 · R2 · USA 蓝 BAN → **`lissandra`**
- ⚖️ **主教练裁决分歧**: R3的Lissandra 10/13是红方中场最高红榜，且为硬控AP克制我先锁的Vex节奏；红方R1热手Renekton留给我方B1后手Fiora/Gnar处理，故优先拆中轴。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 五Ban冰女，掐死R3中场王牌，保住Vex的发育节奏；对面R1鳄鱼就留给我们B1的剑姬后手康特。

### 第 17 手 · R2 · CHN 红 PICK → **`mel`**
- ⚖️ **主教练裁决分歧**: R3请愿Mel(6/8,刀差+6)且是当前唯一可拿的AP线权核心；Lissandra/Orianna双双被Ban后，我方亟需AP伤害平衡金克丝+嘉文的结构，Mel的wave+hyper能清线守塔并补充中后期AP威胁，比Cassiopeia样本更稳。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 四选中单梅尔！AP核落地补足双C伤害平衡，R1继续攥五楼康特，最后针对对手上单或落刀亮剑！

### 第 18 手 · R2 · USA 蓝 PICK → **`ezreal`**
- ⚖️ **主教练裁决分歧**: B4请愿ezreal获准：他是专精且红榜6/11，MIX伤害补齐AD结构，位移+全球大配合vex/nautilus进场更安全，面对红方jarvan_iv突进生存力强于短手坦；jinx逆压风险靠nautilus硬控双人线化解，B1留最后一手康特counter对面五楼。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁EZ补AD输出！下路安全farm不硬拼jinx，B1最后一手用剑姬/格温按对面五楼对位反打穿强侧。

### 第 19 手 · R2 · USA 蓝 PICK → **`renekton`**
- ⚖️ **主教练裁决分歧**: B1请愿首选renekton获准：既补AD伤害结构又契合sejuani击飞衔接，更关键是以抢代Ban直接拆掉R1红榜9/11的最强绝活，避免其五楼康特位白拿。B1明确拒拿的malphite/shen及黑榜ksante/jax全部回避。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁鳄鱼！以抢代Ban拆对面R1王牌，前中期强侧压制由我亲自指挥；红方五楼若丢剑姬就前压换血，注意8分钟巢虫与首龙节奏同步推进。

### 第 20 手 · R2 · CHN 红 PICK → **`fiora`**
- ⚖️ **主教练裁决分歧**: R1请愿Fiora(后手6/7真实统治红榜)正好五楼康特B1已亮的Renekton：Fiora的trueDmg+pctHp削坦直接反制Renekton重装前排，W可反制其W压制，天然late hyper兜底我方后期且符合TOP_CARRY_131强侧主轴；比Malphite逆康特硬撞Renekton坐牢更优。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 五楼锁菲奥娜！后手康特Renekton亮剑，全员执行TOP_CARRY_131上路强侧131施压，J4控巢虫、Nami保金克丝，四龙转塔一波带走！

---
## 三、最终分路分发、召唤师技能/符文确认与双主教练战术板

### USA 蓝方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：敌阵 jinx+mel 为三后期大核且前排仅嘉文，我方三前排(鳄鱼/瑟庄妮/纳帝鲁斯)在6-20分钟前中期数值与开团深度全面领先，故锚定herald_plates_first打上半区镀层、8分钟巢虫抢推塔真伤，并靠强侧上路由瑟庄妮三级抓配合雷克顿W压制菲奥娜。摇摆位无需分配：五英雄均已锁固定席位，纳帝鲁斯R+瑟庄妮Q-R双硬控直切后手jinx，薇古丝R接控完成二次进场。输出核心保在B4伊泽瑞尔，全员anti_heal针对娜美+菲奥娜回复，22分钟后控龙逼团而非与jinx拼大后期。
- **战术纲领**：一级团=`standard_guard` | 强侧=`top` | 弱侧=`bot` | 团战风格=`dive_backline` | 资源重心=`herald_plates_first` | 集火序=`R4 → R3 → R5 → R2 → R1`
- **B1/B1 (top) → `renekton`** | 技能=`flash+teleport` | 基石=`conqueror` | 对线姿态=`aggressive_trade` | 反制方向=`anti_heal`
- **B2/B2 (jungle) → `sejuani`** | 技能=`flash+smite` | 基石=`aftershock` | 野宠=`mosstomper` | 对线姿态=`fast_push_roam` | 反制方向=`armor_defense`
- **B3/B3 (mid) → `vex`** | 技能=`flash+ignite` | 基石=`electrocute` | 对线姿态=`aggressive_trade` | 反制方向=`magic_pen`
- **B4/B4 (bot) → `ezreal`** | 技能=`flash+barrier` | 基石=`press_the_attack` | 对线姿态=`safe_farm` | 反制方向=`anti_heal`
- **B5/B5 (support) → `nautilus`** | 技能=`flash+ignite` | 基石=`aftershock` | 对线姿态=`aggressive_trade` | 反制方向=`anti_heal`

### CHN 红方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：对手Vex/Sejuani/Nautilus/Renekton为前中期强开+三前排的进攻体系，我方Fiora后手康特Renekton、真伤百分比削坦兜底晚期，Jinx+Nami+Mel构成3个late大核的双C伤害结构（AD1/AP1/混3），因此放弃前期硬接，战术板选scale_for_late+front_to_back：J4先行自保开团、Nami保金克丝、Fiora执行1-3-1边线牵制吃掉对面双坦。强侧定上兑现TOP_CARRY_131，中路Mel安全发育，通过8:00巢虫换塔皮、稳控中期龙魂，25分钟后Jinx+Mel超射程一波带走。
- **战术纲领**：一级团=`standard_guard` | 强侧=`top` | 弱侧=`mid` | 团战风格=`front_to_back` | 资源重心=`scale_for_late` | 集火序=`B4 → B3 → B1 → B5 → B2`
- **R1/R1 (top) → `fiora`** | 技能=`flash+teleport` | 基石=`conqueror` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen`
- **R2/R2 (jungle) → `jarvan_iv`** | 技能=`flash+smite` | 基石=`aftershock` | 野宠=`gustwalker` | 对线姿态=`fast_push_roam` | 反制方向=`qss_tenacity`
- **R3/R3 (mid) → `mel`** | 技能=`flash+teleport` | 基石=`arcane_comet` | 对线姿态=`safe_farm` | 反制方向=`magic_pen`
- **R4/R4 (bot) → `jinx`** | 技能=`flash+heal` | 基石=`lethal_tempo` | 对线姿态=`safe_farm` | 反制方向=`armor_pen`
- **R5/R5 (support) → `nami`** | 技能=`flash+exhaust` | 基石=`summon_aery` | 对线姿态=`aggressive_trade` | 反制方向=`anti_heal`

---
## 四、正赛十人完整战绩与健康度面板
| 训练席 | 地图席 | 队伍 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野分 | 实插眼 | 前14回城 | 泉水折返 | 2-10撤退% |
| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B1** | B1(蓝) | USA | renekton | `3/8/2` | 53 | 166 | 10167 | 31267 | 21 | 23 | 3 | 0 | 12% |
| **B2** | B2(蓝) | USA | sejuani | `2/7/8` | 38 | 73 | 7967 | 15572 | 41 | 23 | 1 | 0 | 3% |
| **B3** | B3(蓝) | USA | vex | `8/11/6` | 78 | 165 | 12211 | 30051 | 53 | 29 | 5 | 0 | 8% |
| **B4** | B4(蓝) | USA | ezreal | `13/4/3` | 59 | 231 | 15361 | 48802 | 39 | 24 | 5 | 0 | 7% |
| **B5** | B5(蓝) | USA | nautilus | `1/9/10` | 7 | 39 | 9274 | 12622 | 67 | 43 | 4 | 0 | 11% |
| **R1** | R1(红) | CHN | fiora | `10/3/5` | 50 | 190 | 13583 | 27057 | 31 | 22 | 7 | 0 | 8% |
| **R2** | R2(红) | CHN | jarvan_iv | `4/4/12` | 84 | 223 | 13927 | 16092 | 56 | 25 | 3 | 0 | 4% |
| **R3** | R3(红) | CHN | mel | `15/4/7` | 69 | 199 | 14421 | 41507 | 33 | 21 | 6 | 0 | 5% |
| **R4** | R4(红) | CHN | jinx | `9/8/11` | 60 | 179 | 14459 | 34082 | 22 | 25 | 4 | 0 | 4% |
| **R5** | R5(红) | CHN | nami | `1/8/9` | 19 | 43 | 8801 | 13794 | 72 | 50 | 4 | 0 | 7% |

---
## 五、比赛高光时间轴与经济曲线
- **5 分钟经济曲线 (USA蓝方视角)**：05m:金+0.7k/经+0.3k | 10m:金-1.8k/经-3.5k | 15m:金-5.3k/经-10.0k | 20m:金-5.1k/经-11.3k | 25m:金-7.8k/经-16.2k | 30m:金-4.5k/经-8.3k
- **队内沟通统计**：沟通USA=1290(协同锁287/流产49) vs CHN=1255(协同锁294/流产18)
- **收官**：
  - USA 未破敌方水晶。20 分钟后多存活至少 2 人共 228 秒，其中至少 3 人在敌方高地的时间占 0%
  - CHN 首座敌方水晶 31:51 → 主堡 34:09（收官 2.3 分钟）。20 分钟后多存活至少 2 人共 198 秒，其中至少 3 人在敌方高地的时间占 17%
- **关键事件轴**：
  - 03:06 击杀 B4杀R5@小龙区
  - 05:01 击杀 R5杀B5@下河道
  - 05:02 击杀 B3杀R3@上河道
  - 05:05 塔皮 USA吃red-mid-outer
  - 05:20 塔皮 USA吃red-mid-outer
  - 05:21 塔皮 USA吃red-top-outer
  - 05:42 击杀 R3杀B3@下河道
  - 05:50 史诗 USA(B2)拿elemental_dragon
  - 06:08 击杀 R1杀B1@上河道
  - 06:18 塔皮 CHN吃blue-bot-outer
  - 07:02 击杀 B4杀R5@下路
  - 07:09 击杀 B4杀R4@下河道
  - 07:22 塔皮 CHN吃blue-top-outer
  - 07:51 击杀 R3杀B3@下河道
  - 08:41 塔皮 CHN吃blue-mid-outer
  - 09:26 史诗 CHN(R2)拿voidgrubs
  - 09:37 史诗 CHN(R2)拿voidgrubs
  - 09:38 击杀 R4杀B4@下河道
  - 09:38 击杀 R4杀B5@下河道
  - 09:43 塔皮 CHN吃blue-mid-outer
  - 09:52 史诗 USA(B2)拿voidgrubs
  - 09:57 击杀 R2杀B2@大龙巢虫区
  - 10:10 击杀 B3杀R3@上河道
  - 10:31 塔皮 USA吃red-mid-outer
  - 11:13 击杀 R4杀B5@下路
  - 11:46 塔皮 CHN吃blue-bot-outer
  - 11:51 塔皮 USA吃red-top-outer
  - 11:57 击杀 R1杀B1@上河道
  - 12:13 击杀 R3杀B3@下河道
  - 12:41 塔皮 CHN吃blue-mid-outer
  - 12:52 塔皮 USA吃red-bot-outer
  - 12:56 塔皮 USA吃red-bot-outer
  - 13:05 塔皮 CHN吃blue-mid-outer
  - 13:16 击杀 R3杀B3@中路
  - 13:21 塔皮 CHN吃blue-top-outer
  - 13:53 塔皮 USA吃red-bot-outer
  - 14:10 塔皮 CHN吃blue-mid-outer
  - 14:10 破塔 CHN破blue-mid-outer
  - 14:18 塔皮 CHN吃blue-mid-inner
  - 14:19 史诗 USA(B2)拿elemental_dragon
  - 14:40 塔皮 CHN吃blue-mid-inner
  - 14:49 击杀 R3杀B1@中路
  - 15:00 塔皮 CHN吃blue-mid-inner
  - 15:05 击杀 B3杀R4@中路
  - 15:11 击杀 R3杀B3@中路
  - 15:15 塔皮 USA吃red-bot-outer
  - 15:26 塔皮 CHN吃blue-mid-inner
  - 15:33 塔皮 CHN吃blue-top-outer
  - 15:43 塔皮 CHN吃blue-top-outer
  - 15:47 击杀 B1杀R1@上河道
  - 15:50 塔皮 CHN吃blue-mid-inner
  - 15:50 破塔 CHN破blue-mid-inner
  - 16:11 史诗 USA(B2)拿herald
  - 16:22 塔皮 CHN吃blue-mid-inhibitor
  - 16:24 塔皮 CHN吃blue-mid-inhibitor
  - 16:34 击杀 B1杀R4@中路
  - 16:49 击杀 B3杀R5@上河道
  - 16:59 塔皮 USA吃red-mid-outer
  - 17:02 塔皮 USA吃red-mid-outer
  - 17:02 破塔 USA破red-mid-outer
  - 17:09 塔皮 USA吃red-mid-inner
  - 17:11 塔皮 USA吃red-mid-inner
  - 17:14 塔皮 USA吃red-mid-inner
  - 17:23 塔皮 USA吃red-mid-inner
  - 17:28 击杀 R4杀B1@中路
  - 17:31 击杀 R4杀B4@中路
  - 18:05 塔皮 CHN吃blue-top-outer
  - 18:05 破塔 CHN破blue-top-outer
  - 18:24 击杀 B3杀R3@下河道
  - 18:40 塔皮 USA吃red-top-outer
  - 18:56 塔皮 USA吃red-bot-outer
  - 18:56 破塔 USA破red-bot-outer
  - 18:58 击杀 B4杀R4@中路
  - 19:08 击杀 R1杀B1@中路
  - 19:39 击杀 R3杀B3@USA野区
  - 20:03 击杀 R3杀B5@小龙区
  - 20:05 击杀 R4杀B2@大龙巢虫区
  - 20:14 史诗 CHN(R2)拿elemental_dragon
  - 20:42 击杀 B4杀R2@下路
  - 20:51 击杀 B3杀R1@大龙巢虫区
  - 21:21 塔皮 USA吃red-mid-inner
  - 21:21 破塔 USA破red-mid-inner
  - 21:22 击杀 B4杀R5@中路
  - 21:45 塔皮 CHN吃blue-top-inner
  - 21:48 塔皮 CHN吃blue-top-inner
  - 21:59 塔皮 CHN吃blue-top-inner
  - 22:22 塔皮 CHN吃blue-bot-outer
  - 22:23 击杀 R4杀B4@中路
  - 22:29 击杀 R2杀B3@大龙巢虫区
  - 22:29 击杀 R4杀B2@USA野区
  - 22:49 史诗 CHN(R3)拿baron
  - 23:18 塔皮 CHN吃blue-top-inner
  - 23:29 塔皮 CHN吃blue-top-inner
  - 23:29 破塔 CHN破blue-top-inner
  - 23:43 塔皮 USA吃red-mid-inhibitor
  - 23:48 塔皮 USA吃red-mid-inhibitor
  - 24:17 击杀 R1杀B5@中路
  - 24:46 塔皮 CHN吃blue-bot-outer
  - 25:01 击杀 B1杀R5@上河道
  - 25:13 击杀 R3杀B5@中路
  - 25:54 击杀 B4杀R3@下河道
  - 26:02 击杀 B2杀R2@小龙区
  - 26:17 击杀 B3杀R4@小龙区
  - 26:27 史诗 USA(B5)拿elemental_dragon
  - 26:33 塔皮 USA吃red-mid-inhibitor
  - 26:38 塔皮 USA吃red-mid-inhibitor
  - 26:54 击杀 B4杀R1@中路
  - 27:02 击杀 R3杀B3@中路
  - 27:06 击杀 R3杀B5@中路
  - 27:43 击杀 B4杀R5@中路
  - 27:49 击杀 B4杀R2@中路
  - 28:07 击杀 B4杀R4@中路
  - 28:56 击杀 R1杀B2@大龙巢虫区
  - 29:03 击杀 R2杀B3@大龙巢虫区
  - 29:46 塔皮 CHN吃blue-bot-outer
  - 29:46 破塔 CHN破blue-bot-outer
  - 29:48 击杀 B5杀R4@CHN野区
  - 29:48 塔皮 USA吃red-mid-inhibitor
  - 29:48 破塔 USA破red-mid-inhibitor
  - 30:12 击杀 B2杀R5@CHN野区
  - 30:38 塔皮 CHN吃blue-bot-inner
  - 30:43 击杀 R2杀B2@中路
  - 31:08 击杀 R1杀B3@大龙巢虫区
  - 31:14 史诗 CHN(R2)拿baron
  - 31:14 击杀 R1杀B5@大龙巢虫区
  - 31:16 击杀 R1杀B1@大龙巢虫区
  - 31:44 塔皮 CHN吃blue-mid-inhibitor
  - 31:45 塔皮 CHN吃blue-mid-inhibitor
  - 31:46 塔皮 CHN吃blue-mid-inhibitor
  - 31:46 破塔 CHN破blue-mid-inhibitor
  - 31:51 破塔 CHN破blue-mid-crystal
  - 31:59 击杀 B3杀R4@USA高地
  - 32:01 击杀 B4杀R5@USA高地
  - 32:45 击杀 B4杀R2@中路
  - 32:56 击杀 R3杀B1@下河道
  - 33:14 击杀 R4杀B4@中路
  - 33:15 击杀 R1杀B2@中路
  - 33:18 击杀 R3杀B3@小龙区
  - 33:41 塔皮 CHN吃blue-bot-inner
  - 33:48 击杀 R1杀B5@USA高地
  - 33:52 塔皮 CHN吃blue-bot-inner
  - 33:52 击杀 R3杀B1@USA高地
  - 33:58 破塔 CHN破blue-gate-2
  - 34:00 破塔 CHN破blue-gate-1
  - 34:04 击杀 R3杀B2@USA泉水
  - 34:09 破塔 CHN破blue-nexus
- **史诗资源前 30s 落位与实眼**：
  - 05:50 elemental_dragon(USA拿) 眼[USA=2,CHN=3] | USA(B1@上路,B2@小龙区,B3@中路,B4@下河道,B5@下路) | CHN(R1@上路,R2@大龙巢虫区,R3@CHN高地,R4@下路,R5@下河道)
  - 09:26 voidgrubs(CHN拿) 眼[USA=1,CHN=0] | USA(B1@上路,B2@大龙巢虫区,B3@下河道,B4@下路,B5@下路) | CHN(R1@上路,R2@大龙巢虫区,R3@上河道,R4@下河道,R5@下河道)
  - 09:37 voidgrubs(CHN拿) 眼[USA=1,CHN=0] | USA(B1@上路,B2@大龙巢虫区,B3@上河道,B4@下河道,B5@USA野区) | CHN(R1@上路,R2@大龙巢虫区,R3@上河道,R4@下路,R5@小龙区)
  - 09:52 voidgrubs(USA拿) 眼[USA=1,CHN=2] | USA(B1@上路,B2@上路,B3@下河道,B4@下路,B5@下路) | CHN(R1@上河道,R2@大龙巢虫区,R3@上河道,R4@下路,R5@下路)
  - 14:19 elemental_dragon(USA拿) 眼[USA=2,CHN=1] | USA(B1@上路,B2@小龙区,B3@USA泉水,B4@下河道,B5@小龙区) | CHN(R1@上路,R2@CHN野区,R3@CHN野区,R4@中路,R5@下路)
  - 16:11 herald(USA拿) 眼[USA=2,CHN=1] | USA(B1@上路,B2@大龙巢虫区,B3@阵亡,B4@下路,B5@小龙区) | CHN(R1@上路,R2@中路,R3@中路,R4@阵亡,R5@下河道)
  - 20:14 elemental_dragon(CHN拿) 眼[USA=6,CHN=2] | USA(B1@阵亡,B2@大龙巢虫区,B3@阵亡,B4@上河道,B5@下路) | CHN(R1@上河道,R2@下河道,R3@下河道,R4@上路,R5@上河道)
  - 22:49 baron(CHN拿) 眼[USA=2,CHN=0] | USA(B1@USA野区,B2@大龙巢虫区,B3@大龙巢虫区,B4@中路,B5@上路) | CHN(R1@上路,R2@大龙巢虫区,R3@上路,R4@中路,R5@下河道)
  - 26:27 elemental_dragon(USA拿) 眼[USA=3,CHN=2] | USA(B1@小龙区,B2@小龙区,B3@小龙区,B4@中路,B5@下路) | CHN(R1@上河道,R2@小龙区,R3@阵亡,R4@小龙区,R5@CHN野区)
  - 31:14 baron(CHN拿) 眼[USA=3,CHN=1] | USA(B1@大龙巢虫区,B2@阵亡,B3@USA泉水,B4@下河道,B5@上路) | CHN(R1@中路,R2@中路,R3@CHN野区,R4@中路,R5@阵亡)
