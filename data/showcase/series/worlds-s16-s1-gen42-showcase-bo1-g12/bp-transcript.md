# AI MOBA S16 正赛级 BO1 全景视频脚本与复盘实录（worlds-s16-s1-gen42-showcase-bo1-g12）

- **版本基底**：`Gen 42` | **BP 模式**：`coach_only` | **Seed**：`2026124212`
- **选边与先手**：**蓝方(SW) = CHN** · **红方(NE) = USA** · **BP 先手一抢 = CHN (蓝方先选)**
- **胜负与时长**：**USA 胜（红方）** · `36.91 分钟` · 总人头 **USA 40 - 35 CHN**
- **语音室统计**：总调用 `36` 次 · 分歧 `0` 次 · 选手交锋 `0` 次 · 摇摆位 `1` 个 · 兜底 `0` 次 · 花费 `$0.1277`
- **广播级质检**：⚠️ **需关注**：recall_spam:R3(12)

---
## 〇、赛前抛硬币、2026 选边/先后手分离博弈与多代训练赛球探简报
- 🪙 **抛硬币结果**：**USA 队获胜**（先选权利）
- 🎙️ **USA 主教练（`deepseek/deepseek-v4.1-flash`）先手拍板**：行使「BP 先后手权」→ 锁定 **后选后手（五楼康特）**
  > 理由：「USA 的核心压制点高度依赖后手康特：B1 的 Fiora 后手 7/12、Aatrox 后手 2/3，B3 的 TF 后手 9/13、Anivia 后手 8/14，B4 的 Ezreal 后手 9/19，先手盲亮会明显削弱对线与强侧收益。虽然让出选边权给 CHN，但当前更关键的是把五楼康特留给 B1 处理 Renekton/Gwen/Fiora 对位，并避免 B1 被先手针对；边线价值低于后手康特收益。CHN 必防点虽多，但 USA 可用前三手 Ban 位拆解 Amumu/Skarner/Orianna/Syndra 后，再以后手阵容反制。」
- 🎙️ **CHN 主教练（`deepseek/deepseek-v4.1-flash`）反手落子**：行使「选边权」→ 锁定 **蓝方 (SW)**
  > 理由：「我方是先选先Ban的一抢方，红方五楼康特对B1的Fiora/Aatrox后手收益更关键，但CHN的强压制点集中在Renekton、Caitlyn、Syndra等需要先手拿位的英雄，打蓝方可利用左下SW更稳的龙坑视野与河道站位布置两阶段集结。结合训练赛蓝边胜率与R5实眼/回城纪律需求，蓝方更适合CHN以一抢强侧加双实眼控龙、减少R4/R5脱节与龙坑折返问题。」
- ✅ **最终落定**：蓝方 = **CHN** | 红方 = **USA** | 先选先 Ban = **CHN（蓝先红后）**

---
## 一、赛前选手 BP 请愿（Wishlists）与双主教练建队主轴（Blueprints）

### CHN 蓝方语音室（BP先手一抢）
- **B1/R1 (top)** [strong_side] 想选=`darius/gwen/fiora` 后手刀=`renekton` 拒选=`garen/sett` 想Ban=`aatrox/yasuo` 摇摆=`gwen/fiora`：「我是全队唯一真实统治力上单：darius 7W/8G、gwen 8W/10G、fiora 12/15后手康特位，请求把上单留到二轮后手位，让我用renekton或fiora直接康特对面上单（对面Gemini只会aatrox/fiora/gwen三板斧，先ban aatrox掐他红榜）。坚决拒绝被迫拿garen/sett抗压坐牢，我要强侧资源打穿上半区。」
- **B2/R2 (jungle)** [objective_control] 想选=`zac/sejuani/amumu` 后手刀=`poppy/lee_sin` 拒选=`hecarim/kha_zix` 想Ban=`lee_sin/skarner` 摇摆=`sejuani/amumu`：「一抢请给我扎克：坦克底色99场68%胜率、换血+1637，扎克10战全胜且不在Grok的专精池里，盲亮不坐牢；猪妹/阿木木可摇摆（阿木木10分钟刀差+16.0），波比与瞎子只留后手Counter位，人马/螳螂这类刺客刀请别塞给我。我要的是资源指挥权：8:00三只巢虫独立仇恨，我按单只集火+进坑惩戒防拉扯锁逐只偷层（避免打死一只给同伴回25%已损+12%最大血」
- **B3/R3 (mid)** [objective_control] 想选=`orianna/ahri/vex` 后手刀=`syndra/mel` 拒选=`karma/viktor` 想Ban=`anivia/zed` 摇摆=`lissandra/galio`：「我代码的强项是后手刀差与换血，Syndra/Mel后手10/12，先手给我Orianna/Ahri稳线权即可；请把中单留到后手Counter或至少给objective_control，Ban掉Anivia/Zed，别让我盲锁Karma/Viktor坐牢。」
- **B4/R4 (bot)** [protect_carry] 想选=`zeri/ezreal/jinx` 后手刀=`caitlyn` 拒选=`miss_fortune/tristana` 想Ban=`skarner/maokai` 摇摆=`ezreal/ashe`：「一抢给我泽丽，EZ可稳线兜底，女警只留后手压爆对面；对面坦克强开体系很凶，辅助和打野团战必须保排，别让我拿黑榜射手坐牢。」
- **B5/R5 (support)** [objective_control] 想选=`milio/alistar/nautilus` 后手刀=`morgana/lulu` 拒选=`rakan/rell` 想Ban=`nami/maokai` 摇摆=`morgana/galio`：「我软硬辅双流派均有高胜率统治力，手写12个专精英雄熟练度拉满，优先前两手锁米利欧/牛头/泰坦，大小龙视野与控场节奏由我全权兜底。」
- 🧭 **CHN 主教练建队主轴锁定（`deepseek/deepseek-v4.1-flash`）**：主轴=`TOP_CARRY_131` | 强侧=`top` | 前排责任席=`B2/B5` | 后手康特保护席=`B1` | 前三手布局：「前3手优先锁B2扎克/猪妹/阿木木作为主前排开团，B5补牛头/泰坦硬辅形成双前排底座；B3用Orianna/Ahri稳中轴线权，B1留到二轮后手用Renekton/Fiora康特对面上单。」 | 理由：「B1拥有renekton后手6/7、10分钟刀差+13.2/换血+1475且明确请愿强侧，darius/gwen/fiora均在红榜；B2坦克底色99场68%WR且Zac 10W/10G，B5硬辅专精可前3手垫开团，故围绕上单131并强制B2/B5先垫前排，把B1留作后手康特，避免战士核心被迫拿肉盾坐牢。」

### USA 红方语音室（BP后手五楼康特）
- **R1/B1 (top)** [strong_side] 想选=`fiora/gwen/aatrox` 后手刀=`aatrox/riven` 拒选=`shen/malphite` 想Ban=`renekton/darius` 摇摆=`gwen/pantheon`：「红方五楼康特位必须留给我打强侧，我的战士对线刀差和换血全面碾压，且刚升级了剑姬破绽Q和格温E的手写专精。按掉对面鳄鱼，绝对别让我选慎或石头人去坐牢，给我后手战士直接打穿一路。」
- **R2/B2 (jungle)** [objective_control] 想选=`skarner/sejuani/lee_sin` 后手刀=`wukong` 拒选=`nidalee/rek_sai` 想Ban=`zac/amumu` 摇摆=`gragas/morgana`：「内核是全图史诗预判和进坑惩戒锁，五楼把斯卡纳或瑟庄妮给我控第一条龙和8分钟三只巢虫，盲僧只在能反打时再给。扎克和阿木木先ban，尼德丽、挖掘机别塞给我单人进坑。」
- **R3/B3 (mid)** [strong_side] 想选=`anivia/twisted_fate/veigar` 后手刀=`zed/lux` 拒选=`syndra/viktor` 想Ban=`mel/syndra` 摇摆=`lux/veigar`：「我的冰鸟是真实统治力榜第一：12局6胜，10分钟刀差+10，后手拿过8/14，五楼康特请务必留给我拿冰鸟或卡牌。对面中单靠Mel和Syndra打压制，至少要禁掉一个；我们是法师底色，正好平衡全队AP/AD，别让我盲拿Syndra或Viktor去坐牢。」
- **R4/B4 (bot)** [protect_carry] 想选=`caitlyn/ezreal` 后手刀=`zeri` 拒选=`smolder/vayne` 想Ban=`zac/skarner` 摇摆=`ezreal`：「红一二轮能抢女警就抢：我有9胜，既能用射程抢线，也能拆掉对面十分钟压21刀的招牌；辅助要游就先给我伊泽，五楼留上中。只有看清对面下路、墙边有退路才后手拿泽丽，我这套专精十分钟能领先8刀；打野帮下路封绕后口，辅助留一手控断进场。」
- **R5/B5 (support)** [protect_carry] 想选=`nami/milio/braum` 后手刀=`blitzcrank/pyke` 拒选=`xerath/vel_koz` 想Ban=`thresh/caitlyn` 摇摆=`galio/maokai`：「我是软辅刀差+3.6统治代码，Nami/Milio后手胜率硬，要AD双排2v2强侧养我打线优转龙坑压制，别让我顶法辅坐牢。」
- 🧭 **USA 主教练建队主轴锁定（`deepseek/deepseek-v4.1-flash`）**：主轴=`TOP_CARRY_131` | 强侧=`top` | 前排责任席=`R2/R5` | 后手康特保护席=`R1` | 前三手布局：「前3手优先锁R2瑟庄妮/斯卡纳与R5布隆/茂凯，先把坦克开团、反手保护和龙团底座垫齐；R1五楼留后手战士康特，R3视中单对局补冰鸟/卡牌平衡AP。」 | 理由：「R1战士底色154G刀差+9.4/换血+2088，且请愿强侧并明确拒绝慎/石头人坐牢，必须把五楼康特位留给R1打穿一路；R2坦克专精与R5硬辅/保护辅可在前三手垫前排开团，避免倒挂脆皮阵。」

---
## 二、20 手 BP 征召记录（蓝方先选）

### 第 1 手 · R1 · CHN 蓝 BAN → **`aatrox`**
- ⚖️ **主教练裁决分歧**: B1明确请愿先ban aatrox掐Gemini红榜（6/10、刀差+14.3、换血+2306，正是其最强后手刀），同时保护B1后手康特位不被压——此ban符合蓝图重点护航名单，无分歧。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 首Ban掐掉Gemini的Aatrox！R1的强侧康特位留到二轮，先清对手第一把刀。稳住前12分钟线权，听我节奏。

### 第 2 手 · R1 · USA 红 BAN → **`renekton`**
- ⚖️ **主教练裁决分歧**: R1明确怕Renekton且对手B1鳄鱼9W/11G为最高压制点，首轮Ban断其强侧先手，保留Fiora/Gwen五楼康特空间；Aatrox被蓝方已Ban，R1改用剑姬/格温。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一ban鳄鱼，断对面最强上单先手，五楼康特留给B1的剑姬/格温打穿一路！

### 第 3 手 · R1 · CHN 蓝 BAN → **`skarner`**
- ⚖️ **主教练裁决分歧**: B2明确怕ban skarner，且对手R2 skarner 7W/9G为红榜强点；禁掉既护我方一抢前排打野对位，又掐红方野区红榜，优先于禁anivia（保留后手处理）。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二ban掐掉Skarner！野区对位我们先手拿扎克，红方jungle的蝎子没了，B2按单只集火进坑惩戒逐只偷巢虫。

### 第 4 手 · R1 · USA 红 BAN → **`zac`**
- ⚖️ **主教练裁决分歧**: R2明确怕Ban扎克且对手B2扎克10W/10G满胜率，斯科纳已被蓝方自Ban，故红方二Ban锁死扎克，为R2保留瑟庄妮/盲僧控龙选项；阿木木留待二轮处理。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二ban扎克，按掉对面满胜率打野，R2的瑟庄妮和盲僧都还在，龙团底子稳了！

### 第 5 手 · R1 · CHN 蓝 BAN → **`sejuani`**
- ⚖️ **主教练裁决分歧**: Zac被红方拆掉，一抢打野需保Amumu；Sejuani是Grok 8/15红榜强点且在重点护航Ban名单，禁掉后我一抢Amumu不坐牢，与B2坦克底色68%WR完全契合。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三ban掐Sejuani！红方野区猪妹没了，下一手我直接一抢Amumu，B2准备进坑惩戒逐只偷巢虫。

### 第 6 手 · R1 · USA 红 BAN → **`mel`**
- ⚖️ **主教练裁决分歧**: R3明确怕Mel/Syndra且B3梅尔9W/13G为其最高压制点，中路无稳妥后手康特；R1存Fiora/Gwen可后手处理Darius，故三Ban舍弃Darius先锁梅尔，Darius留二轮按对手一抢动向再定。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三ban梅尔，断对面中单最强压制核，R3的冰鸟卡牌位置留好，二轮再看鳄鱼达瑞斯！

### 第 7 手 · R1 · CHN 蓝 PICK → **`amumu`**
- ⚖️ **主教练裁决分歧**: Zac/Skarner/Sejuani全被拆，一抢Amumu兑现B2请愿且坦克底色68%WR，先落前排开团底座，B1康特位与B3/B4后手全部保留。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 一抢Amumu锁定！B2掏出你的开团坦克，8:00三只巢虫逐只集火进坑惩戒，这场资源权由我们说了算。

### 第 8 手 · R1 · USA 红 PICK → **`maokai`** (摇摆: jungle/support)
- ⚖️ **主教练裁决分歧**: R2请愿盲僧但盲僧无前排承伤，主轴要求R2/R5先垫坦克开团底座；斯卡纳/瑟庄妮已被Ban，茂凯(tank+cc+mob+pctHp)可摇摆打野/辅助，先锁一手前排开团，盲僧留二轮按需补。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 先手茂凯，坦克开团底座到手，R2/R5双线摇摆，五楼康特照样留给B1亮剑！

### 第 9 手 · R1 · USA 红 PICK → **`braum`**
- ⚖️ **主教练裁决分歧**: R5请愿含布隆且其7W/17G反手保排+坦克底座扎实，对手阿木木强开团正好用布隆盾+控制反制；茂凯转定B2打野，前排开团双坦克底座齐活，R1五楼康特不动。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁布隆，辅助反手盾到位，茂凯定打野，双坦克底座成型，五楼照旧留给B1亮剑！

### 第 10 手 · R1 · CHN 蓝 PICK → **`alistar`**
- ⚖️ **主教练裁决分歧**: 对手maokai+braum双前排双保排，需要我方第二前排+稳定硬开团；Alistar兑现B5请愿且属硬辅红榜，比Thresh灯笼更抗突进，先落双前排底座。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二选Alistar！Amumu+牛头双前排双硬控底座落定，B3/B4后手补线权与削坦核心，B1康特位继续压箱。

### 第 11 手 · R1 · CHN 蓝 PICK → **`orianna`**
- ⚖️ **主教练裁决分歧**: B3请愿首选Orianna且11/12红榜，与Alistar原语98分完美咬合（E载荷+W突进接R聚拢），RNG525清线守高地，补足我方AP中轴与线权，B1/B4后手保留。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 三选Orianna！B3中轴稳线权，团战Alistar冲进去你接R聚怪，B4准备后手拿削坦远程核心。

### 第 12 手 · R1 · USA 红 PICK → **`caitlyn`**
- ⚖️ **主教练裁决分歧**: R4请愿含女警，且以抢代Ban拆掉对手B4招牌(8W/10G、10m刀差+21)；RNG650远程点塔压制阿利斯塔强开，QAW清线守高地兼得，R3中单留倒二对奥莉安娜、R1五楼康特不动。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 抢女警，断对面招牌还拿射程压制，R3留底对奥莉安娜，五楼康特照旧给B1亮剑！

### 第 13 手 · R2 · USA 红 BAN → **`zeri`**
- ⚖️ **主教练裁决分歧**: 对手B4泽丽11W/15G为其最强红榜大核且能压女警中后期，二轮卡脖子先Ban泽丽；我方女警RNG650对Ezreal/Jinx仍具射程压制，B1上单留五楼Fiora/Gwen处理后手。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二轮首ban泽丽，断对面最强的下路大核，女警射程打Ezreal/Jinx照样压线，五楼康特继续留给B1！

### 第 14 手 · R2 · CHN 蓝 BAN → **`anivia`**
- ⚖️ **主教练裁决分歧**: B3明确怕Anivia，且R3 Anivia 6/12红榜+清线守高地，禁掉保护B3中轴对位并掐R3红榜；R1后手留给我方B1康特，故不浪费ban在top。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 四ban掐Anivia！红方中轴的高地守塔核心没了，B3阿璃/辛德拉后手随便打，B1康特位继续压到最后。

### 第 15 手 · R2 · USA 红 BAN → **`ezreal`**
- ⚖️ **主教练裁决分歧**: 对手蓝方三手全AP(阿木木/阿利斯塔/奥莉安娜)且无AD大核，二轮卡其下路唯一招牌：泽丽已Ban、再Ban Ezreal逼其只能拿Jinx/Ashe，女警RNG650对线压死；B1上单留五楼Fiora/Gwen康特处理。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 二轮再ban Ezreal，逼对面下路只能拿慢速AD，女警射程压线，五楼康特继续留给B1砍上单！

### 第 16 手 · R2 · CHN 蓝 BAN → **`lee_sin`**
- ⚖️ **主教练裁决分歧**: 红方jungle分路未亮，Lee Sin 6/11红榜且早期压制最凶会威胁我方Amumu巢虫节奏；B1留后手康特Fiora/Gwen，故不浪费ban在top，先掐野区最强点。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 五ban掐Lee Sin！红方打野的早期入侵点没了，Amumu巢虫逐只偷稳，B4准备后手拿削坦远程AD。

### 第 17 手 · R2 · USA 红 PICK → **`twisted_fate`**
- ⚖️ **主教练裁决分歧**: R3请愿首选卡牌且7W/11G、10m刀差+10，AP伤害补全阵容，黄牌控场+大招支援贴131强侧R1；对手奥莉安娜无位移，卡牌对线不吃亏，R1五楼康特不动。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 锁卡牌中路，AP补齐、黄牌支援B1上单，五楼康特留到最后砍上单！

### 第 18 手 · R2 · CHN 蓝 PICK → **`ashe`**
- ⚖️ **主教练裁决分歧**: B4请愿jinx，但jinx RNG525会被对手caitlyn RNG650持续压线，且我方需RNG>=550保障安全点塔；Ashe RNG600红榜11/16，带减速/团控配合Amumu+Alistar开团，比jinx更抗cait+TF线权。B1真伤大核后手削maokai/braum双前排。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 四选Ashe！RNG600扛住Caitlyn压线，大招开团配合Amumu牛头，B1最后一手留康特真伤上单削双前排。

### 第 19 手 · R2 · CHN 蓝 PICK → **`fiora`**
- ⚖️ **主教练裁决分歧**: B1请愿且Fiora 8/11红榜、后手12/15最强康特刀，trueDmg+pctHp直接削maokai/braum双前排，AD补平衡我方AP偏多结构；相比gwen(AP)避免3AP风险，故锁Fiora。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 最后一手Fiora锁死B1！强侧131起手，真伤削对手双前排，14分钟后你带线拉扯，团战Amumu牛头开、Orianna接R收割。

### 第 20 手 · R2 · USA 红 PICK → **`gwen`**
- ⚖️ **主教练裁决分歧**: R1请愿格温，4W/6G刀差+8、换血+4028对线强势，W规避菲奥娜破绽、E机动躲戳，正是五楼康特；且格温pctHp削坦补AP大核，与TF/女警混伤后排体系完美咬合，菲奥娜真伤单带正是我方前排需要削坦核心反制。
- 📋 **主教练拍板 (deepseek/deepseek-v4.1-flash)**: 五楼锁格温，用W吃破绽E躲戳打穿菲奥娜，混伤大核齐活，稳稳推进131强侧收官！

---
## 三、最终分路分发、召唤师技能/符文确认与双主教练战术板

### CHN 蓝方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：对手中后期2大核(Gwen/Cait)偏双核后期，我方前排3人均HP18≈2435且Amumu+Alistar双硬开团+RNG600 Ashe远程安全点塔，曲线更均衡、6-14分钟线权与龙魂节奏可争。Fiora归B1后手真伤+pctHp直削Maokai/Braum双前排，是唯一能同时兑现B1请愿与131强侧的单带核；蓝方AP偏重，Fiora补AD并锁真伤乘区。战术板以top强侧供Fiora带线拉扯，bot弱侧冻结保Ashe发育，Amumu主开团+Orianna载荷投递、Alistar反手护排，围绕小龙魂而非巢虫速推，收尾走calculated免费窗纪律拆塔。
- **战术纲领**：一级团=`standard_guard` | 强侧=`top` | 弱侧=`bot` | 团战风格=`front_to_back` | 资源重心=`dragon_soul_first` | 集火序=`R4 → R3 → R2 → R1 → R5`
- **B1/R1 (top) → `fiora`** | 技能=`flash+teleport` | 基石=`conqueror` | 对线姿态=`aggressive_trade` | 反制方向=`armor_pen`
- **B2/R2 (jungle) → `amumu`** | 技能=`flash+smite` | 基石=`aftershock` | 野宠=`mosstomper` | 对线姿态=`fast_push_roam` | 反制方向=`anti_heal`
- **B3/R3 (mid) → `orianna`** | 技能=`flash+teleport` | 基石=`arcane_comet` | 对线姿态=`fast_push_roam` | 反制方向=`magic_pen`
- **B4/R4 (bot) → `ashe`** | 技能=`flash+heal` | 基石=`lethal_tempo` | 对线姿态=`freeze_near_tower` | 反制方向=`armor_pen`
- **B5/R5 (support) → `alistar`** | 技能=`flash+ignite` | 基石=`aftershock` | 对线姿态=`aggressive_trade` | 反制方向=`armor_defense`

### USA 红方 分路确认与主教练战术板（`deepseek/deepseek-v4.1-flash`）
- **分路思路**：敌阵AP三核(阿木木/阿利斯塔/奥莉安娜)偏中后期团控开团，我方中3后2且双C射程650/550全面压制，故以茂凯先手+布隆反手盾打正面前后排，女警下路抢线拿龙魂节奏、格温W吃破绽E躲戳单防菲奥娜并在边路131牵制、卡牌黄牌+大招给上单与龙团跨图支援，放弃巢虫换首龙叠海克斯龙魂；中后期靠卡牌支援与格温百分比真伤拆双坦克前排，按calculated窗口抢先拆门牙主堡不恋龙坑。
- **战术纲领**：一级团=`late_ward_river` | 强侧=`bot` | 弱侧=`top` | 团战风格=`front_to_back` | 资源重心=`dragon_soul_first` | 集火序=`B4 → B3 → B1 → B2 → B5`
- **R1/B1 (top) → `gwen`** | 技能=`flash+teleport` | 基石=`conqueror` | 对线姿态=`aggressive_trade` | 反制方向=`zhonya_rush`
- **R2/B2 (jungle) → `maokai`** | 技能=`flash+smite` | 基石=`aftershock` | 野宠=`mosstomper` | 对线姿态=`fast_push_roam` | 反制方向=`mr_defense`
- **R3/B3 (mid) → `twisted_fate`** | 技能=`flash+teleport` | 基石=`unsealed_spellbook` | 对线姿态=`fast_push_roam` | 反制方向=`zhonya_rush`
- **R4/B4 (bot) → `caitlyn`** | 技能=`flash+cleanse` | 基石=`press_the_attack` | 对线姿态=`aggressive_trade` | 反制方向=`qss_tenacity`
- **R5/B5 (support) → `braum`** | 技能=`flash+exhaust` | 基石=`guardian` | 对线姿态=`aggressive_trade` | 反制方向=`armor_defense`

---
## 四、正赛十人完整战绩与健康度面板
| 训练席 | 地图席 | 队伍 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野分 | 实插眼 | 前14回城 | 泉水折返 | 2-10撤退% |
| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B1** | R1(红) | USA | gwen | `6/11/8` | 62 | 150 | 12023 | 31796 | 22 | 25 | 0 | 0 | 5% |
| **B2** | R2(红) | USA | maokai | `5/5/11` | 44 | 135 | 11514 | 29166 | 45 | 25 | 2 | 0 | 6% |
| **B3** | R3(红) | USA | twisted_fate | `3/9/17` | 89 | 224 | 14359 | 34638 | 56 | 27 | 4 | 0 | 6% |
| **B4** | R4(红) | USA | caitlyn | `18/4/9` | 76 | 244 | 18072 | 60447 | 37 | 28 | 3 | 0 | 5% |
| **B5** | R5(红) | USA | braum | `8/7/16` | 13 | 36 | 11202 | 20059 | 53 | 41 | 4 | 0 | 9% |
| **R1** | B1(蓝) | CHN | fiora | `16/5/4` | 57 | 205 | 15202 | 40266 | 32 | 22 | 5 | 0 | 6% |
| **R2** | B2(蓝) | CHN | amumu | `10/4/13` | 56 | 222 | 15696 | 30824 | 49 | 24 | 2 | 0 | 2% |
| **R3** | B3(蓝) | CHN | orianna | `5/11/7` | 48 | 170 | 11131 | 25229 | 40 | 25 | 12 | 0 | 7% |
| **R4** | B4(蓝) | CHN | ashe | `3/15/11` | 56 | 131 | 11187 | 25961 | 23 | 27 | 1 | 0 | 2% |
| **R5** | B5(蓝) | CHN | alistar | `1/5/5` | 9 | 32 | 9232 | 17048 | 68 | 51 | 1 | 0 | 2% |

---
## 五、比赛高光时间轴与经济曲线
- **5 分钟经济曲线 (CHN蓝方视角)**：05m:金-0.6k/经-0.3k | 10m:金+0.3k/经-1.0k | 15m:金+0.6k/经-2.2k | 20m:金+1.5k/经+0.6k | 25m:金+0.2k/经-4.1k | 30m:金-0.3k/经-6.1k | 35m:金+1.9k/经+3.1k
- **队内沟通统计**：沟通USA=1382(协同锁320/流产37) vs CHN=1424(协同锁313/流产55)
- **收官**：
  - CHN 未破敌方水晶。20 分钟后多存活至少 2 人共 142 秒，其中至少 3 人在敌方高地的时间占 0%
  - USA 首座敌方水晶 36:39 → 主堡 36:54（收官 0.3 分钟）。20 分钟后多存活至少 2 人共 253 秒，其中至少 3 人在敌方高地的时间占 8%
- **关键事件轴**：
  - 02:11 击杀 R4杀B4@下河道
  - 02:53 击杀 R2杀B1@上河道
  - 03:23 击杀 B5杀R5@下路
  - 03:44 击杀 R2杀B3@上河道
  - 03:57 击杀 B4杀R4@下路
  - 04:18 击杀 R5杀B5@下路
  - 04:24 击杀 R1杀B1@上路
  - 04:46 击杀 R2杀B3@上河道
  - 05:31 史诗 USA(B2)拿elemental_dragon
  - 05:41 击杀 R2杀B3@上河道
  - 05:48 塔皮 USA吃blue-top-outer
  - 06:23 塔皮 USA吃blue-top-outer
  - 06:35 击杀 R1杀B1@上路
  - 06:46 塔皮 USA吃blue-mid-outer
  - 07:40 击杀 B4杀R4@下路
  - 08:11 塔皮 USA吃blue-mid-outer
  - 08:25 塔皮 USA吃blue-bot-outer
  - 08:43 塔皮 USA吃blue-mid-outer
  - 08:51 塔皮 CHN吃red-top-outer
  - 10:06 击杀 R1杀B1@上河道
  - 10:06 击杀 B2杀R3@下河道
  - 10:30 击杀 B5杀R4@下路
  - 10:51 塔皮 USA吃blue-bot-outer
  - 10:59 史诗 USA(B2)拿elemental_dragon
  - 11:13 击杀 R3杀B3@下河道
  - 11:29 击杀 B4杀R4@下河道
  - 11:48 击杀 B5杀R5@下路
  - 11:55 塔皮 USA吃blue-bot-outer
  - 12:09 击杀 R1杀B1@上路
  - 12:56 塔皮 CHN吃red-top-outer
  - 12:57 击杀 B1杀R1@上路
  - 12:59 击杀 B5杀R4@下路
  - 13:17 塔皮 USA吃blue-bot-outer
  - 14:03 击杀 R1杀B1@上河道
  - 14:08 击杀 R2杀B3@上河道
  - 14:11 塔皮 CHN吃red-mid-outer
  - 14:14 塔皮 CHN吃red-mid-outer
  - 14:29 塔皮 CHN吃red-mid-outer
  - 14:30 史诗 USA(B2)拿voidgrubs
  - 14:45 塔皮 CHN吃red-bot-outer
  - 14:49 塔皮 CHN吃red-bot-outer
  - 14:57 塔皮 CHN吃red-mid-outer
  - 15:15 击杀 B1杀R1@大龙巢虫区
  - 15:38 史诗 USA(B1)拿herald
  - 16:11 击杀 B4杀R3@小龙区
  - 16:14 击杀 B1杀R5@小龙区
  - 16:25 塔皮 USA吃blue-bot-outer
  - 16:25 破塔 USA破blue-bot-outer
  - 16:29 击杀 R1杀B2@下河道
  - 16:38 击杀 R1杀B1@小龙区
  - 16:50 塔皮 CHN吃red-mid-outer
  - 16:50 破塔 CHN破red-mid-outer
  - 16:55 史诗 CHN(R2)拿elemental_dragon
  - 17:00 击杀 R2杀B5@下河道
  - 17:11 塔皮 CHN吃red-mid-inner
  - 17:16 塔皮 CHN吃red-mid-inner
  - 17:27 击杀 B4杀R3@中路
  - 17:45 击杀 B5杀R4@USA野区
  - 17:55 击杀 B5杀R5@USA野区
  - 18:07 塔皮 USA吃blue-mid-outer
  - 18:29 击杀 R1杀B3@上河道
  - 18:37 塔皮 USA吃blue-top-outer
  - 18:56 塔皮 USA吃blue-top-outer
  - 18:57 击杀 R1杀B1@上路
  - 19:07 塔皮 CHN吃red-mid-inner
  - 19:17 塔皮 CHN吃red-mid-inner
  - 19:39 击杀 B3杀R2@CHN野区
  - 19:46 击杀 B4杀R3@上河道
  - 19:52 塔皮 CHN吃red-bot-outer
  - 20:31 击杀 B1杀R4@大龙巢虫区
  - 20:31 击杀 B4杀R1@大龙巢虫区
  - 20:54 击杀 防御塔/野怪杀B3@大龙巢虫区
  - 20:56 史诗 CHN(R2)拿baron(抢)
  - 22:14 击杀 R4杀B4@小龙区
  - 22:18 击杀 B5杀R4@小龙区
  - 22:22 击杀 R1杀B3@小龙区
  - 22:23 击杀 R1杀B5@小龙区
  - 22:27 击杀 R1杀B1@小龙区
  - 22:47 塔皮 CHN吃red-mid-inner
  - 22:47 破塔 CHN破red-mid-inner
  - 23:34 史诗 CHN(R3)拿elemental_dragon
  - 23:40 塔皮 USA吃blue-mid-outer
  - 23:40 破塔 USA破blue-mid-outer
  - 23:47 塔皮 USA吃blue-mid-inner
  - 23:50 塔皮 USA吃blue-mid-inner
  - 23:55 击杀 R2杀B2@上河道
  - 23:57 击杀 B4杀R3@中路
  - 24:00 击杀 R1杀B5@下路
  - 24:05 击杀 B4杀R4@中路
  - 24:10 塔皮 USA吃blue-mid-inner
  - 24:13 击杀 R2杀B1@上路
  - 24:14 塔皮 USA吃blue-mid-inner
  - 24:20 塔皮 USA吃blue-mid-inner
  - 24:20 破塔 USA破blue-mid-inner
  - 24:27 塔皮 USA吃blue-mid-inhibitor
  - 24:30 塔皮 USA吃blue-mid-inhibitor
  - 24:51 击杀 R2杀B4@中路
  - 25:30 击杀 R1杀B2@USA野区
  - 25:36 塔皮 CHN吃red-mid-inhibitor
  - 25:45 击杀 B4杀R3@中路
  - 25:50 击杀 B4杀R4@中路
  - 25:59 击杀 B4杀R1@中路
  - 26:52 击杀 R3杀B1@上河道
  - 27:06 击杀 R3杀B5@大龙巢虫区
  - 27:08 击杀 R1杀B2@大龙巢虫区
  - 27:13 击杀 R3杀B3@大龙巢虫区
  - 27:49 史诗 CHN(R2)拿baron
  - 28:19 击杀 B2杀R4@小龙区
  - 28:20 击杀 B2杀R3@下河道
  - 28:24 塔皮 USA吃blue-bot-inner
  - 28:55 塔皮 USA吃blue-bot-inner
  - 28:56 塔皮 USA吃blue-bot-inner
  - 29:09 塔皮 USA吃blue-bot-inner
  - 29:18 塔皮 CHN吃red-top-outer
  - 29:19 塔皮 CHN吃red-top-outer
  - 29:21 史诗 USA(B2)拿elemental_dragon(抢)
  - 29:32 击杀 B4杀R2@CHN野区
  - 29:43 塔皮 CHN吃red-top-outer
  - 29:43 破塔 CHN破red-top-outer
  - 29:54 击杀 B3杀R4@中路
  - 30:33 塔皮 USA吃blue-mid-inhibitor
  - 30:56 击杀 B1杀R3@下河道
  - 31:55 击杀 R4杀B4@中路
  - 31:57 击杀 R3杀B5@中路
  - 32:46 塔皮 CHN吃red-mid-inhibitor
  - 32:53 塔皮 CHN吃red-mid-inhibitor
  - 32:54 击杀 B4杀R3@中路
  - 32:57 塔皮 CHN吃red-mid-inhibitor
  - 33:03 击杀 B2杀R4@中路
  - 33:10 击杀 B5杀R2@中路
  - 33:30 塔皮 USA吃blue-bot-inner
  - 33:30 破塔 USA破blue-bot-inner
  - 34:06 史诗 USA(B2)拿baron
  - 34:18 击杀 R1杀B2@大龙巢虫区
  - 34:36 击杀 B4杀R4@小龙区
  - 34:41 击杀 R2杀B5@小龙区
  - 34:48 击杀 B1杀R3@小龙区
  - 35:04 史诗 USA(B3)拿elemental_dragon
  - 35:59 击杀 B2杀R1@大龙巢虫区
  - 36:04 击杀 B4杀R5@中路
  - 36:19 击杀 B4杀R3@下河道
  - 36:33 塔皮 USA吃blue-mid-inhibitor
  - 36:34 塔皮 USA吃blue-mid-inhibitor
  - 36:34 破塔 USA破blue-mid-inhibitor
  - 36:39 破塔 USA破blue-mid-crystal
  - 36:43 击杀 B4杀R2@中路
  - 36:47 破塔 USA破blue-gate-1
  - 36:50 破塔 USA破blue-gate-2
  - 36:52 击杀 B3杀R4@CHN泉水
  - 36:54 破塔 USA破blue-nexus
- **史诗资源前 30s 落位与实眼**：
  - 05:31 elemental_dragon(USA拿) 眼[USA=2,CHN=0] | USA(B1@上路,B2@小龙区,B3@USA泉水,B4@下河道,B5@下河道) | CHN(R1@上路,R2@上路,R3@CHN高地,R4@下河道,R5@下河道)
  - 10:59 elemental_dragon(USA拿) 眼[USA=3,CHN=2] | USA(B1@USA泉水,B2@小龙区,B3@小龙区,B4@下河道,B5@下河道) | CHN(R1@上河道,R2@CHN野区,R3@阵亡,R4@下路,R5@下河道)
  - 14:30 voidgrubs(USA拿) 眼[USA=0,CHN=2] | USA(B1@上河道,B2@USA野区,B3@中路,B4@下河道,B5@下河道) | CHN(R1@上河道,R2@下河道,R3@下河道,R4@下路,R5@下河道)
  - 15:38 herald(USA拿) 眼[USA=2,CHN=2] | USA(B1@大龙巢虫区,B2@大龙巢虫区,B3@上河道,B4@上河道,B5@下河道) | CHN(R1@大龙巢虫区,R2@上河道,R3@中路,R4@小龙区,R5@下河道)
  - 16:55 elemental_dragon(CHN拿) 眼[USA=4,CHN=3] | USA(B1@下路,B2@下河道,B3@USA泉水,B4@下路,B5@下路) | CHN(R1@下河道,R2@下河道,R3@阵亡,R4@下河道,R5@阵亡)
  - 20:56 baron(CHN拿) 眼[USA=3,CHN=1] | USA(B1@大龙巢虫区,B2@CHN野区,B3@大龙巢虫区,B4@大龙巢虫区,B5@上河道) | CHN(R1@大龙巢虫区,R2@上路,R3@CHN泉水,R4@上河道,R5@CHN野区)
  - 23:34 elemental_dragon(CHN拿) 眼[USA=1,CHN=2] | USA(B1@阵亡,B2@上路,B3@USA高地,B4@中路,B5@中路) | CHN(R1@CHN泉水,R2@小龙区,R3@USA野区,R4@CHN野区,R5@下河道)
  - 27:49 baron(CHN拿) 眼[USA=2,CHN=3] | USA(B1@阵亡,B2@阵亡,B3@阵亡,B4@上河道,B5@阵亡) | CHN(R1@大龙巢虫区,R2@上河道,R3@大龙巢虫区,R4@大龙巢虫区,R5@大龙巢虫区)
  - 29:21 elemental_dragon(USA拿) 眼[USA=2,CHN=1] | USA(B1@CHN野区,B2@CHN野区,B3@CHN野区,B4@CHN野区,B5@CHN野区) | CHN(R1@上河道,R2@下路,R3@阵亡,R4@阵亡,R5@上河道)
  - 34:06 baron(USA拿) 眼[USA=5,CHN=0] | USA(B1@上河道,B2@USA野区,B3@上河道,B4@上河道,B5@上河道) | CHN(R1@上路,R2@阵亡,R3@阵亡,R4@阵亡,R5@中路)
  - 35:04 elemental_dragon(USA拿) 眼[USA=0,CHN=2] | USA(B1@中路,B2@阵亡,B3@下河道,B4@小龙区,B5@小龙区) | CHN(R1@下河道,R2@下河道,R3@小龙区,R4@小龙区,R5@下路)
