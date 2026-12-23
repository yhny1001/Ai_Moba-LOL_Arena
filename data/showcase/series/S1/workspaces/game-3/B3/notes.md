# B3 notes (BO5 #26 -> #27)

## 事实 BO5#26（USA 3-1）
- CS@10 64.8（48/88/51/72），从 102.8 回撤；recalls0-14m 5.3（G4 9 次）；laneXp 61%。
- 两 tick 反向 30-40 次/局；intentPingPongs 311。
- 根因：Gen25 的 bankEmergency + canBuy 单独触发回城；resetting 早期锁死在 30-45% 血；补刀目标 last/soonest 交替。

## Gen26 改动
- base: earlyLane 下 keepWave 且 hp+pot>=30% 且非塔危险即清 resetting。
- recall: bankEmergency 需 (线已推进塔且1800内无敌兵 | hp<35% | 非对线期)；canBuy 需 crashed/无近线；900 tick 内非紧急不再回城。
- macro: pitSoon/near 加入 elemental_dragon；vision: mid 对线期有线在1400内不去坑布眼。
- comms: majorUrgent 去掉恒真，需合约过 executeTick+60。
- closing: 推进人数门槛 max(3,alive+1)。
- lane-safety: 补刀站位目标粘滞12 tick，stop/path 滞回 (+25/-10)。

## BO5#28 (0-3) -> Gen28 改动
- 事实：G1 阿狸 14:38 等待队友 302t 静止（全局 deathAdvantage<=-2 即续 regroup）；G3 斯维因 2:09 控线挨 4 下 309 血无还手。
- base needGroup 的死亡劣势分支改为需本地 enemiesNear>=alliesNear；regroup 中 hp>=60% 且不被多打一时允许补刀动作。
- base 控线分支：无补刀、无换血、近 35t 掉血且敌英雄在射程+90 内 -> 后撤 300（控线避伤），laneDisengage 防微操覆盖。
- 验收：等待队友最长连续<5s、latePassiveWait<10%、laneXp>=70。

## 下轮验收
- recalls0-14m<=4，CS@10>=80，laneXp>=70，两tick反向显著下降，资源前30s实眼>0。
- 若 CS 未回升：优先查 recentRecall 是否让低血滞留送死（看 deaths）。

## BO5#29 (0-3) -> Gen30 改动
- 事实：30 死，CS@10 平均 65.7，回城开始后 1 tick 即被兵线普攻弹道触发'躲避技能'自取消。
- recall: isRealSkillshot（line 且 width<=18 视为普攻弹道）统一用于 safeToRecall/fountainShelter/handleInterruptedOrFountain。
- recall.fallBack: 闪现改为 instantCast，16 方向 400u 搜点（可走+safeLanding+无真技能+净空提升>150），不再朝泉水 cast 阻塞 E/W/Q 位移；虚弱也改 instantCast。
- survival: imminent 过滤普攻弹道；闪现 16 方向；crit 近敌阈值 22%->28%。
- Gen31: macro 解析 sense.public.epics（不依赖迷雾）得 preEpicEta/preEpicRally（龙坑/男爵坑向己方基地偏 1150u），eta<=1200 或刚刷新 1200t 内；高地被破不触发。
- recall: preEpicEta<=700 且非防守、hp>=30% 禁止 safeToRecall/postWaveRecall 购物回城。
- macro: 男爵 buff 计入 convert/pushLane，siege 半径 3400。
- survival: crit 分层 66%(多人开团+施法/被控)/50%(近敌+技能/塔/施法)/34%；闪现仅<45%。base: disengage 威胁加成 0.04/0.08 上限 0.32，exposure 0.07/0.14。
- 验收：回城中断次数<=3/局，带闪现死亡=0，CS@10>=75。

## BO5#30 (0-3) -> Gen31 改动
- 事实：己方高地被打时我平均还在龙坑附近停留 47.6 秒/局；20 分钟后进入敌方高地的时间只占 1.5%；G3 出满 6 件后死亡时身上还有 14016g 没花；对线经验参与率 56.6%，14 分钟前回城 6.3 次。
- 根因核对：macro 判定入侵者（invaders）只看距己方泉水不超过 2600 的敌方英雄。敌人站在高地塔或水晶射程边缘时，距泉水约 3000 以上，不会触发回防（order.defense），宏观层继续保留龙坑/资源目标。
- 改动：macro 把己方水晶、高地塔、主堡塔周围 max(900, 射程+300) 内的可见敌方英雄也算作入侵者。40 tick 内再次判定时半径额外 +300，防止敌人在边界进出导致回防反复开关。needed 和 closer 逻辑不变，只有离家最近、人手不够的席位才回防。
- 核对后未改：comms 第 117 行因运算符优先级，峡谷先锋和虚空巢虫也会发 START_BARON。这样队友会按坑位合约集合（base 的 pitRally 依赖它），改成 PUSH_TOWER 会让队友不再去坑位，所以保留。满装后买药剂需要先读完整个 shop.js，下轮再看。closing 的“收官等兵线”在复验录像里标签是“推线”，写入者没有确认，这次不改。
- 下轮验收：高地受袭时逛龙坑 <15 秒/局；回防不能拖低 CS@10（>=73）；20 分钟后敌方高地占比 >5%。

## BO5#31 (1-3) -> Gen32 改动
- 事实：带闪现死亡 5 次（G1 3 次）；G1 26:09 收官等兵线原地 61t 掉 400 血；CS@10 65.3（G1 奥莉安娜 50 对 Vex 87），lol_sparring 基准 avgCs10 77.5（+2）。
- survival 闪现分支原来只认 nearFoe(750) 或塔仇恨，只由远程真实技能弹道(shot)触发的 crit 永远不交闪现。现在 shot 也能触发；落点同时排除真实技能弹道 6t 内覆盖的点，没有敌人方位时朝泉水方向搜点。
- closing escort 到等待点后原来无条件 stop。现在被英雄（射程+120）、兵线或塔锁定时，沿兵线方向后撤 350。
- 核对后未改：base resetting 粘滞（keepWave = stayForWave || ...，按运算符优先级 stayForWave 为真时 L166 在 hp>=30% 就清零，假设不成立）；macro baseAlarm 只在 9600t 后对高地/主堡结构生效，不是 CS@10 下降的主因，不回滚。
- 下轮验收：带闪死亡<=1/局；收官静止挨打窗口消失；回城次数 recalls0-14m 仍需看 recall.fallBack 源码后再处理。

## BO5#32 (2-3) -> Gen33 改动
- 事实：43 死（G5 薇古丝 12 死，G1 安妮 9 死）；红圈命中 144/177；laneXp 56.5%，CS@10 62.2。
- base：stayForWave 原来只要求 hp>=15%/20%，又因为 keepWave = stayForWave || (...) 的运算符优先级，它绕过了 !towerDanger 和近身威胁检查，残血时撤退判定被锁死。现在塔危险或敌方英雄在 max(820, 射程+120) 内时，进入 40 tick 的 laneDanger 粘滞，期间血线下限提到 28%（带药）/32%（不带药）。towerDanger 的定义移到 stayForWave 之前。
- lane-safety dodgeLane：地面圆形 AoE 正好砸在自己脚下时，dx=dy=0 会直接 return，不躲。现在改为背离最近敌人（没有敌人时朝撤退点）方向躲；圆形 AoE 的躲避步长取 max(280, 半径+75)。
- teamfight dash_to_mark 二段：原来对带标记的目标无条件追身。现在除非能斩杀或目标血量<25%，否则自身血量<45% 或目标周围 750 内敌人数 > 900 内队友数+1 时不追。
- 核对后未改：macro collectedLane（需要 2-14m 打点数据才能确认）、spacing 粘滞（farmStopped 已有滞回，下轮用 run_anomaly_clip 再查 G5 5488）、ignite 阈值。
- 下轮验收：对线单杀死亡<=2/局，红圈命中率<60%，薇古丝类 R2 追身死亡下降；CS@10 不能低于 62。

## BO5#33 (1-3) -> Gen34 改动
- 事实：CS@10 62.2 -> 52.8（G2-G4 为 47/49/50），14 分钟前回城 5.4 -> 8.0，outOfRange 漏刀 567；2-10 分钟意图里 wait 占 50%；G4 佐伊 1/15/1。
- 回归来源是我 Gen32 在 base 第 155 行加的条件：任意敌将进入 max(820, 射程+120) 就刷新 40 tick 的 laneDanger。中路对面法师几乎一直站在 650-820 码，laneDanger 基本常亮，stayForWave 的血线下限一直停在 28%/32%，于是频繁放线、回城。
- 修正：laneDanger 只在三种真实危险下触发：塔危险；敌将进入其射程+45；或者自己被威胁（threatened）、敌将在 820 码内，并且最近 20 tick 掉血超过 4% 或该敌将 10 tick 内施过法。粘滞时间从 40 缩短到 20 tick。Gen32 要修的残血锁死问题，靠真实伤害和施法触发仍然能覆盖。
- index 第 143 行蹲草/侧翼/区域控制分支原来直接 return action，跳过了 finishTick，所以低血时 Zhonya/闪现/治疗都不会交。现在 return 前补调 applySurvivalAndActives 和 guardCasts，潜伏移动的语义保持不变。
- 核对后未改：lane-safety quickLh 的 unsafe 判定（先看 laneDanger 回滚后 wait 比例是否下降，再动）、teamfight 远程 P07 前冲与 Zoe Q 直射、shop 根据突进威胁前移金身。
- 下轮验收：CS@10>=70，recalls0-14m<=5，对线被单杀不能比 BO5#32 多；蹲草窗口死亡时要有保命技能/主动装的触发记录。

## BO5#34 (0-3) -> Gen35 改动
- 事实：44 死；CS@10 56（48/59/61）；薇古丝 E 0/63；G3 tick12250-12369 两 tick 反向 41 次、掉 980 血，意图在“接线过河”(base:265 向前) 与“推线”(L501 回 staging) 间逐 tick 翻转；G3 27:18 破水晶后敌方高地占比 1.1%。
- base collectAt：拆成 collectOpen/collectSafe；刚接线（2t 内）被敌将距离门槛或 safeLanding 否决时，锁 30t 不再进入接线分支，消除前进/后退边界抖动。
- closing escort：单个小兵仇恨不再触发“收官避伤”，只在 hp<42% 时计入；AA 就绪时先清射程内小兵，再等兵线。
- veigar E：落点按 castDelay(默认8t) 预判，并向自身偏移 (半径-30)，让环壁落在敌人身上；实心场也仍覆盖目标。
- 核对后未改：index L228 放开 hold 只影响 micro 施法，fight.walk 仍受 !order.hold 约束（laneAttack 分支除外），教练假设#2 不成立；laneDanger 本轮不动（Gen33 回滚后 CS@10 +3.2，避免来回改）；closing required 改 max(2,…) 在 down<4 时没有差别；Ahri R 只后撤（0/20）留到下轮 hero 预算。
- 下轮验收：reversal 计数<15/局；薇古丝 E 命中>0；20m 后敌方高地占比>5%；死亡<=10/局。

## BO5#34 复核 -> Gen36 改动（专精补位）
- 事实：E 命中 30/195（15%），R 15/35；红圈 76/94；44 死；TF/Lux/Vex 此前都走通用施法分支。
- 核对：teamfight.shot 只按弹速求截击点，忽略 castDelayTicks；没有弹速的圆形 AoE 直接砸目标当前坐标（Vex E 有 5+1t 延迟、Lux R 有 20t 前摇，都会落在身后）。通用 use 把 TF R（P10+P07，5500 码）当 shot 处理，直接传送到敌人脚下；Vex W 通用威胁圈是 710，实际爆炸半径只有 475。
- 改动：shot 先按前摇外推（圆形再加最多 12t 的 detonation），圆形的外推距离不超过 0.6 倍半径，被控目标不外推。cast 对射程>=400 的 P07 一段位移加了扎堆守卫：落点比现在更靠近某个敌人且距离 <max(300, 0.6 倍射程)、目标不是孤立残血、落点 700 码内敌人数多于 900 码内队友数时，拒绝施放。
- 新增 heroes/twisted_fate.js、lux.js、vex.js：TF R 只落在队友已经包夹的目标身旁普攻距离处；Lux R 按 20t 前摇预判，E2 由通用 detonate 引爆；Vex R2 只在能击杀或已包夹的残血时追身，W 按 430 码判定，E 按 6t 外推。
- 下轮验收：E 命中率>30%；Vex E 命中>0；TF R 后 10 秒内死亡=0；Vex R2 追身后死亡下降。

## BO5#35 (3-2) -> Gen36 改动
- 事实：recalls0-14m 5.4（G1 6、G3 7），laneXp 64.2%；G4 维克托 2/15/2 走的是通用流程；G4 18:59 在“等待队友”状态站桩 16.2 秒、掉 226 血；macro 算出了 preEpicRally，但 base 里没有任何地方读取它。
- base acuteFoe：敌将只是进入射程+60 不再算危险，必须同时满足“20t 内掉血>3%”或“10t 内放过非普攻技能”；近战敌将贴到 360 码内仍直接算危险。threatened 分支同样只认非普攻施法。
- base 资源前落位：preEpicHold 带滞回，进入条件 eta<=760、hp>46%、未被威胁；退出条件 eta>920 或<=0、hp<=36%、被威胁、回防或撤退中。前 10 分钟只有兵线已推进塔才去。离落位点 150 码内原地停住，同时设置 visionPit。
- 新增 heroes/viktor.js：近战敌将进入 520 码（之后 700 码内保持 12t）时，W 放在敌我之间，向后风筝 320；R 用于聚团、斩杀或被控目标；Q 给贴脸的敌人上护盾；E 按射程-40 预判发射。
- 本轮未改：recall 的 TP 接入、macro 早期 pitSoon、index globalArrival 射程校验、三处反转滞回（orianna/closing/macro baronWait），留到下轮。
- 下轮验收：recalls0-14m<=4，laneXp>=70，维克托死亡<=8，资源前 45 秒中路到达河道口。

## BO5#36 (1-3) -> Gen37 改动
- 事实：48 死；G1 拉克丝 5/14/9，3 次死亡时水银可用，G3 阿狸死亡时中亚可用；recalls0-14m 4.8，laneXp 60.8%；CS@10 75。
- survival：nearFoe 只认 750 码内敌人，750-1250 码的远程爆发（伊泽瑞尔/奥莉安娜魔偶）不会触发中亚。新增 farBurst（1250 码内敌将 6t 内放过技能）：eff<36% 且 farBurst 或 1100 码内有 2 名敌人时进入 crit；被控或击飞且 1250 码内有敌人、eff<50% 时也进入 crit。水银：被击飞/定身/沉默且 1250 码内有敌人或有真技能弹道时，阈值放宽到 80%。QSS 仍写 cast，中亚仍写 instantCast，同帧顺序不变。
- macro：刚刷新的资源（alive，1200t 内 eta=0）会盖过另一个资源的倒计时（比如先锋 15:00 刷新后 60 秒内，小龙的倒计时被盖住），而 base 又不接受 eta=0 落位，两边都不去。现在倒计时优先，没有倒计时才用 alive 记录。
- base：前 10 分钟兵线未推进时，资源倒计时 <=500t（25 秒）也允许离线落位。
- ahri：新增进攻 R，条件是目标可斩杀或血量<38%（被控时<50%）、自身>=50%、目标 800 码内敌人数<=队友数+1；落点离目标 300-600 码、比当前更近，并避开其他敌人。
- 核对后未改：base L121 继续拒绝 eta=0（资源刷新后交给坑位合约）；vision L87 在落位点附近本来就不会触发（中线离龙坑落位点约 4500 码）；closing 非塔建筑分段推进、lane-safety spacing 滞回留到下轮，用 run_anomaly_clip 复核 15251。
- 下轮验收：带可用中亚/水银死亡<=1/局；资源前 30 秒实眼>=2；阿狸 R 进攻后 5 秒内死亡=0；laneXp 不低于 60。

## BO5#37 (3-0) -> Gen38 改动
- 事实：CS@10 75 -> 57.3（51/65/56），recalls0-14m 7.0，laneXp 53.7%，2-10m wait 46%；G3 4:45 tick5718 在龙坑落位点 stop（小龙 5:00），G3 13:01 起“囤积兵线”stop 373t 掉 270 血、无施法；三局两 tick 反转 34/23/32 次。
- 回归核对：Gen37 把对线期离线落位门槛放到 preEta<=500（25s），同时 macro 改成倒计时优先，倒计时为正的时间变多；5:00 小龙、8:00 巢虫之前每次都提前 25s 丢中线。acuteFoe 那次改动在 BO5#36 已经生效，当时 CS@10 是 75，所以这次不动它。
- base：对线期兵线未推进时，离线门槛 500 -> 220t（11s，中路到龙坑落位点约 155t）；兵线已推进时仍按 760 走。SLOW_PUSH 囤线连续 100t 或掉血>4% 后跳出 stop 分支，按正常补刀/推线逻辑走（stockHold，reset 中清空）。
- teamfight.walk：远程攻击冷却期间加回滞。后撤后一直退到 gap>=range+20，期间禁止 baseMove 向前；gap>range+80 才重新追近（kiteMemo 3t 内有效）。
- 新增 heroes/syndra.js：R 只用来斩杀，近战贴到 450 内先放 E，Q 走 f.shot 预判，W/E 交给通用流程；已在 specialists 注册（共 13 个）。
- 本轮未改：vision 首组巢虫视野、lane-safety keepSpacing 时限、survival（中亚 18 次 0 fault，保留）。
- 下轮验收：CS@10>=72，recalls0-14m<=5，wait<35%，资源前落位不早于刷新前 12s（对线期），两 tick 反转<15/局。

## BO5#38 (0-3) -> Gen39 改动
- 事实：CS@10 73.7（76/63/82），laneXp 50.1%（44/67.5/38.7），recalls0-14m 5.7，wait 36%；G1 10:24、G3 12:41 在资源前落位点 stop；G1 12:38 囤积兵线站桩 156t 掉 90 血；G3 1:12 推线时 2 秒内两 tick 反转 32 次；G2 安妮 3/13/7。
- 核对：两个落位窗口都在 tick>12000。preLane 写的是 tick<12000，所以 10:00-14:00 的对线期没有兵线门槛，资源刷新前 760t 就直接离线。教练只收紧 <10:00 的方案覆盖不到这两个窗口。
- base：资源前落位门槛改按 lanePhase 判断：兵线已推进 420t、未推进 220t，离开带 480t；对线期结束后仍是 760/920。stockHold 改成带 20t 宽限的计时器，单 tick 出现补刀目标不再清零。
- index：对线期、对手没贴脸、自己未被威胁时，base 给出的补刀/推线类 path_to 移动不再被 fight.walk 和英雄普攻覆盖；英雄专精仍可施法，施法后恢复 base 的移动。
- annie：R/W/Q/普攻需要 safe 条件（人数不劣，且血量>=45%、有队友在旁或血量领先 10%），能击杀时不受限；E 自保不变。
- 本轮未改：recall fallBack 接 TP（team_notes 要求，下轮先读 teamfight.walk 再接）、vision 中路河道眼、survival 非致命弹道闪现。
- 下轮验收：laneXp>=65，资源前落位静止<15s，两 tick 反转<15/局，CS@10>=75。

## BO5#39 (3-2) -> Gen40 改动
- 事实：CS@10 59.2（55/61/51/50/79），recalls0-14m 6.4，2-10m wait 42%，laneTradeNetHp -10230。三次在控线状态下停住不动、没放技能还掉血：G3 tick4334 塔前控线掉 62，G4 tick7156 塔前控线掉 161，G5 tick9793 囤积兵线掉 121。G3 tick33506 起意图在“回防高地”和“守卫高地”之间逐 tick 切换 63 次。
- 核对：控线分支没有补刀目标时先设 order.hold=true 再停住。index 只有在 threatened 或敌将进入射程+65 时才放开英雄专精施法，所以对面法师在 650-1000 码外消耗时我只能原地挨打。BOUNCE_IN 也不受 stockStall 限制。逐 tick 切换的原因是 base L285 带了 !threatened：threatened 每 tick 开关一次，移动目标就在“走回泉水”和 L418“守卫高地”两条寻路之间来回换。
- base：控线分支里没有补刀、换血或 commit 时，20t 采样窗口内掉血超过 1.5% 就后撤 200 码，并锁定 30t（shedPoint），避免下一 tick 又往回走；期间一出现补刀目标就解除。hold 保留，专精只在被威胁或被贴脸时还手。回防高地分支去掉 !threatened。
- 本轮未改：preLane 的 lanePhase 门槛、index laneMove、macro L268 把 cutWave 写进 defense、survival 中亚预判。先看这次止血之后 CS 和回城次数怎么变。如果 CS@10 仍低于 65，下轮回滚 index laneMove 做对照。
- 下轮验收：不施法的 stationary_damage 窗口<20t；回防高地切换消失；recalls0-14m<=5；CS@10>=68。

## BO5#39 showcase (1-0, 拉克丝 18/5/5) -> 本轮改动
- 事实：CS@10 84 对 40，但 recalls0-14m 7、laneXp 52.4%、2-10m wait 41%；27:47 破中路水晶、CHN 团灭后没打门牙，转去 29:24 大龙，34:05 才结束；30:14 打大龙时我在泉水；20:43 带着净化阵亡（被击飞）。
- recall：回城被打断后，只有血量<40%，或因受伤被打断且 300t 内 1300 码有敌将，才去塔后草丛；其余情况直接回线补刀。对线期没推线且血量>=40% 时，回城金币门槛从 1450 提到 2200；14 分钟前两次回城请求至少间隔 1800t。
- 收官：macro 在死亡>=4 时读 closing-core.inspect；zeroThreat 且在敌方高地时设 freeWindow：conversion 纳入门牙炮塔，排在主堡之后，大龙降到最低；不再要求兵线，有 2 名队友在场即可。base 的 preEpicHold 和 postWaveRecall 都被 freeWindow 阻断；breakGate 在窗口内只要求血量>35%。
- 泉水：有大龙/小龙合约，或可见的大龙/远古龙正在掉血时，在店里回到 50% 血就出门，泉水外圈只要求 35%。
- 拉克丝 E2：index.finish 新增 detonateFarm。P23 detonate（非 trackMissile）在半径内有敌将、>=2 个小兵或可击杀小兵时立刻引爆；位置先读自身 P04/P19 区域，读不到就用记录下的 E1 落点。
- survival：击飞期间不交召唤师净化，等击飞结束、仍被眩晕时再交，同帧可接金身。
- comms：中路收到 GANK/DIVE 邀请时，若敌方打野 240t 内没在离集合点 3200 码以外露头，就以 DANGER_FOG 拒绝。
- 下轮验收：recalls0-14m<=4，laneXp>=70，团灭窗口内敌方高地占比>0，大龙开打前离开泉水，E1 到 E2 的间隔明显缩短；CS@10 不能低于 75。
- 预检修复：tick 12731 时 comms 的 DANGER_FOG 检查报错。原因是有的待回应邀请不带 rallyPos，代码仍对它调用 dist(jgSeen.position, req.rallyPos)，读到了 undefined。现在 rallyPos 缺失时视为敌方打野不构成威胁（jgAway=true）；敌方打野的上次目击记录没有坐标时，也不再计算距离。以后凡是读 req.rallyPos 的地方，都要先判断 req.kind 或检查 rallyPos 是否存在。

## BO5#40 (2-2) -> Gen41 改动
- 事实：CS@10 63（62/81/60/49），14 分钟前回城 6.5 次（G4 9 次），场均死亡 13，2-10 分钟意图 wait 43%、trade 6%；安妮两局 5/17、6/16；大龙 6-9。
- 回归核对：Gen40 加的 shed 分支只看 20t 采样窗口内掉血 1.5%，小兵打一下就会后撤 200 码并锁 30t，人退出了补刀圈。现在要求敌将在其射程+150 内、12t 内出过手，且掉血>3%；后撤距离不超过补刀目标 range+150（不足 40 码就不撤）。
- base：14 分钟前、90 秒内刚回过城、身上有药、hp>=26%、无塔危险和 laneDanger 时，不进入 resetting（只拦新的回城，已经在撤退的不打断）。
- base preEpicHold：落位点要求我方打野或辅助离落位点不比我远 800 码以上（滞回 1200），或 900 码内有我方眼；24000t 前不满足就不提前去河道。
- index：avoidTrade（非 holdForFarm）、hp>=40%、蓝>=50%、人数不劣、750 码内敌将 20t 内放过技能时，不再 finishTick 跳过专精施法；移动保留 base 的指令（不 fight.walk、不普攻英雄），并绕过 retainLaneAction。
- index clearing：burn 状态下，若有真技能弹道、敌将进入射程+65，或 hp<40% 且 1200 码内有敌人，就不走打龙短路，回到 fight 分支；处于 inCommitFinishWindow（order.pitCommit）时仍咬死打龙。
- jungle：接入 inspectPit 账单统一 pitMode。瞬秒窗内 burn；shouldTurnAndFight 时全员 peel 并集火 primaryFocusId；BURN_WITH_ZONER 时非卡口席位不因远处单个敌人转 peel。teamfight 的 diver 纳入 pitBreachers，瞬秒窗内不停龙。
- macro：closing-core.inspect 的门槛 deadEnemies 从 4 降到 2；人数优势下的 resetAfterWave 只在金币>2400、无 freeWindow、离敌方泉水>7000 时设置。recall.postWaveRecall 在 deathAdvantage>=2 且 hp>=35% 时不回城（resetAfterWave 除外）。
- teamfight P16 beam：超过 3200 码只在可斩杀、目标被控、坑团或 CROSS_MAP_SYNC 时放，且不再落到末尾的 shot(target) 盲射。
- 未改：G3 26:27 的 33 次反向走位（kiteOut/towerExitZone 与 kiteMemo 是否交替写 move，要用 trace 核对）。BP 不是代码能控制的，备忘：中路池补 Ahri/Orianna，别再锁 Annie。
- 下轮验收：CS@10>=75，14 分钟前回城<=4，死亡<=8/局，wait<35%，同一 tick 五席 pitMode 一致。

## BO5#44 (1-3) -> Gen45 改动
- 事实：CS@10 76.5（70/88/69/79），outOfRange 漏刀 774（G4 拉克丝 260），线上经验出席率 36.9%–63.8%；场均死亡 7（G2 11、G4 12），G3 泰隆 17/1/4。1265s 我从 top_river 单独进大龙坑，第一个阵亡。
- base 资源前落位：去掉 tick<24000，护送门闩全场生效；escorted 改为打野或辅助（hp>40%）离落位点 1000 码以内（持有期间放宽到 1350），或落位点 900 码内有我方眼。
- index：incomingShot 过滤普攻飞弹（line 且 width<=18）。selfPeel 时，如果突进技能（P07/P20/P26/dash_to_mark）的落点比当前位置更靠近 peelFoe，就删掉这次施法；控制技能保留。战斗分支里没有施法、目标是小兵、敌将不在 1150 码内时补调 waveClear，解决拉克丝 R 就绪时吞掉技能清线的问题。
- survival：闪现必须满足以下任一条件：真实技能弹道正在威胁、塔仇恨、被控，或本 tick 正在掉血且附近有敌人。只看到附近有敌人时不交闪现。
- teamfight.field 坑道：TURN_AND_FIGHT 时停龙，集火 primaryFocusId；COMMIT_FINISH、UNCONTESTED_BURN，以及 BURN_WITH_ZONER 下我不是卡口席位时，不走本地 diver 转身。jungle 的 BURN_WITH_ZONER 去掉 !close，UNCONTESTED_BURN 同样把 peel 改回 burn。
- teamfight.field 记闪抓无闪：force 前加门槛，满足以下任一才强拉：能秒杀；或者自身血量比例不低于目标减 10%、hp>45%，且目标 1000 码内敌人数不超过 1+我方 1200 码内健康队友数。
- vision：中路在兵线未推进、1400 码内有敌方小兵时不去坑口做眼（对线期之后也一样，资源刷新前 15 秒内例外）。approachWard 需要有队友离眼位不比我远 300 码以上才去。
- 新增 heroes/talon.js：hold 时不出手（micro 在 hold 时也会被调用）；W 先手叠创伤；被以多打少且没有斩杀时不 R/Q；R/Q 只在斩杀、创伤>=2 层或目标残血时用，最后交回通用 flow。
- 下轮验收：outOfRange<150/局，线上经验出席率>=55%，史诗坑团中我不再第一个阵亡，带闪现死亡=0，泰隆死亡<=3。

## BO5#44 G1 (0-1, 艾尼维亚 17/11/22) -> Gen46 热修
- 事实：CS@10 58（对位 68），outOfRange 漏刀 187；带可用召唤师技能阵亡 4 次（1676s 先进大龙坑被 R4 击杀，当时只有 B4 在 1272 码外）；最后一次阵亡 31482：hp 2100，40t 内吃了 4 下各约 500，闪现没交；X-RAY：tick 10125 起“囤积兵线”原地 stop 103t、掉 198 血，靠 100t 计时器才跳出。
- 核对：index 的 clearing 门闩根本管不到入坑。真正把我带进坑的是 base 的目标选择（pitMode 或 pitRally 时 target=camp），所以门闩放在 base 里。base L122 用 epic||pitRally 一刀切地屏蔽了资源前落位，现在只有资源坑和 preEpicPit 不是同一个坑（相距>2500）时才屏蔽。
- base 坑口门闩：非打野打大龙/远古龙/元素龙/先锋（pitMode≠peel、未在抢坑团战）时，需要 inspectPit 状态 ∈ {COMMIT_FINISH, UNCONTESTED_BURN, BURN_WITH_ZONER 且我不是卡口位}，并且除我外有 ≥2 名血量>60% 的队友站在离坑中心 650-1500 码处；不满足就停在坑口 1000 码点（可走点回退 1150/1300/850），同时清掉 order.pitMode，防止 index 走 clearCamp。
- base 囤线：stockStall 改为 60t 或掉血 2.5% 触发；控线 bleeding 的敌方施法判定扩到 max(900, 射程+250)、16t（丽桑卓 Q 在射程+150 外消耗时原来不会撤）。
- survival：新增 burstLethal（附近敌将 1.6×AD + AP + 30×等级、按双抗折算的估算值 ≥ 有效血量，并且正在掉血/被控/对方 8t 内施过法）。满足时并列进入 crit，闪现跳过 45% 血线门槛，没有近身敌人时朝 burstNear[0] 的反方向闪。
- 未改：comms 的 GANK 提案（本轮只给 2 个文件的额度；我自己发的提案只有 GANK/威胁目标，下轮加 waveToCollect 和闪现冷却检查）；塔前控线 idle 120t（没有掉血，不算伤害问题，先观察）；开局 01:12 交闪游走的写入者不在 comms 里，需要录像确认。
- 下轮验收：大龙坑非团战阵亡=0，坑口门闩时长不超过资源总时长的 30%，带闪死亡=0，stationary_damage 窗口<60t，CS@10>=72。

## BO5#44 G2 (0-2, 崔斯特 3/12/3 对 Mel 20/3/4) -> Gen47 热修
- 事实：CS@10 69 对 78，经济差 -5282g。按 deathTraces 的坐标看，11660 (6989,7115)、15015 (8534,8374)、16146 (8699,8719) 三次都死在中路线上，不是 top_river：先往敌方一侧走，然后站住被 Mel 一套打死（单段伤害 -165 到 -270）。18897 (7464,11175) 在红方野区被 R2 击杀。X-RAY 里 4358..4451 这段，lane-safety 的 keepSpacing 在没算出 spacing 点时会 stop，原地站了 94t、掉 321 血。
- 核对教练假设：macro 的 pitSoon 只在 tick>=12000 后才计算，583s（tick 11660）的阵亡跟它无关。preEpicHold 已经有 escorted 门闩。所以“macro 把中路提前拉去河道”这条不成立，本轮不动 macro。
- index：对线期、对位等级更高或血量比例不低于我减 10%、人数不占优、900 码内没有健康队友、手里没有 Q 斩杀时，记为 outmatched。这时保留 base 的移动指令：不 fight.walk 追人，也不普攻换血，专精技能照常放。
- index：“保持补刀距离”给出 stop、同一 tick 掉血、并且有敌将在其射程+90 内时，挂 20t 的后撤窗口，朝 retreat 点走（laneDisengage）。
- jungle：非打野 carryCamp 只刷己方野区；deathAdvantage>=1 时才能刷敌方野区。
- 未改：lane-safety keepSpacing 在找不到 spacing 点时 stop 的根源（本轮额度不够，下轮直接改成往 back 退 200）；18897 低血往东走的写入者没查到，下轮用 run_anomaly_clip 复核。
- 下轮验收：对线期被对位单杀<=2，stationary_damage<40t，CS@10>=75，敌方野区单人阵亡=0。

## BO5#45 (0-3) -> Gen48 改动
- 事实：CS@10 59（58/69/50），outOfRange 479；坑口承压滞留 54.8s/0.7s/73.7s；G3 有 336 秒人数优势，三人上高地占比 0%；G3 四次阵亡里三次点燃没交；Talon 前 10 分钟换血净值 -5167。
- base 坑口门闩：去掉 mouth 650-1500 的人数统计（B2 进坑后就不再被算进去，永远凑不够 2 人）。现在按 team_notes 放行：B2 在坑 650 码内，或账单为可燃状态且坑内有队友，或处于 TURN_AND_FIGHT 时直接进坑。轮到我卡口时去离敌人最近的 zoneChoke。门闩超过 240t 后回线（坑口超时回线）。
- base 资源跨河：闪现在 CD，且处于 0-5 分钟或史诗刷新前 600t 内，目标点 1200 码内队友不足 3 人时，丢弃 request；comms 同步用 SKILL_ON_CD 拒绝，保证 ACK 和移动一致。
- base spacing：只有深度劣势（hp<42%、被多打一，或血量比落后 30%）才退回塔下；其余情况站在 (己方前排兵，没有时用最近敌兵) 往后 range+140 的位置。这个点落进对手射程+65 时仍然退塔。
- macro conversion：候选加入二塔（外塔已破）和高地塔（二塔已破），优先级 3.5/3，排在外塔前面；大龙降到 4.5；敌方野怪只作兜底，或离我 1500 码以内才选。
- survival：crit 只删除幽灵，保留 index 写入的斩杀点燃；所有防御手段都交不出时，若 hp<25% 或 burstLethal，对 600 码内血量<50% 的敌人交点燃换命。
- index pokeBack：只放行消耗技能，删除 R 和位移/潜行（P07/P14/P20/P26）。talon：avoidTrade，或 hp<50% 且血量比落后 10% 时，不能斩杀就不 R/Q。
- 下轮验收：承压坑口滞留<20s/局；人数优势期三人上高地>10%；带点燃阵亡<=1/局；outOfRange<120/局；Talon 前 10 分钟换血净值>-1500。

## BO5#45 G1 (0-1, 崔斯特 3/12/8 对奥莉安娜) -> Gen49 热修
- 事实：CS@10 84 对 46，但 15–20 分钟连死 4 次；823s（tick16458）阵亡时闪现和传送都可用，hp 738 先被 -242，3t 后又被 -142，奥莉安娜本体在 750 码外，伤害从魔偶出来；18789 和 21000 两次被斯卡纳从迷雾中抓死，死前都在朝敌方方向走。
- 对照代码核实：base 的 acuteFoe/laneDanger 只统计 enemies（1500 码内可见），迷雾里的打野不计入，教练这条成立。survival 闪现分支要求 nearFoe（750 码内本体）或 burstLethal；burstNear 只算本体距离，魔偶不算，所以 823s 不会交闪。另外 laneDuty 对中路只到 16800，940s 和 1050s 两次阵亡时 stayForWave 已经不生效，真正起作用的是 keepWave 第二支的 30% 门槛。
- base：敌方打野 600t 内在我 4500 码内露过头、现在不在视野里，或者本路外塔已破时，记为 fogDanger。此时 stayForWave 用 28%/32% 的血线，keepWave 用 38%。中路 14400t 后，史诗前 600t、史诗交战中，或外塔已破且 1200 码内没有兵线时，清掉 laneDuty（team_notes 第 5 条；macro 本轮额度不够，没改）。
- survival：敌方 orb 在 550 码内时，它的主人计入 burstNear（1700 码内都算）；新增 surge（12t 内掉血量 ≥ 剩余有效血 / 1.1）并入 crit 和闪现条件；闪现方向优先背离魔偶。
- 未改：macro midPivot 依赖战术板字符串（base 已覆盖效果，但 macro 里先丢掉的 request 救不回来）；TF R 的 1400 码下限导致 740 码龙团用不上 R，这是设计如此，问题在站位。
- 下轮验收：带闪阵亡 0；15–20 分钟阵亡 ≤1；CS@10 ≥ 75（如果低于 70，就回滚 jgFog 半径）。

## BO5#45 G2 (1-1, 薇古丝 5/6/6 对丽桑卓) -> Gen50 热修
- 事实：CS@10 66 对 53，outOfRange 222（两局合计），我方史诗 0/4。lastMatch 表里我是 B3、R2 阿木木是敌方，teamEpics 记 enemy 拿了巢虫、小龙、先锋、大龙，所以 team_notes 对，我在 R3 接受教练「史诗是我方的」是错的，R1 原判断成立。以后阵营一律按 teamEpics 的 allied/enemy 和英雄名判断，不看 R/B 前缀。
- 阵亡复核：4898 在中路 (7884,7937) 剩 180 血往家走，闪现已交，被阿木木击杀；13840 在蓝方上野区 (4313,9195) 被阿木木击杀；16767 中路被丽桑卓击杀；19248 中路 (6339,5930) 被诺手击杀。962s 这次跟 B2 958s 的下河道阵亡无关，位置和击杀者都对不上。
- jungle：坑道 pitMode 先看 inspectPit 账单，只有账单不存在或为 IDLE 时才用个人启发式兜底。账单处于瞬秒窗或 COMMIT_FINISH 时 burn；TURN_AND_FIGHT、shouldTurnAndFight，或非打野遇到 STEAL_CONTEST 时 peel，集火 primaryFocusId；UNCONTESTED_BURN 和 BURN_WITH_ZONER 时 burn（卡口位仍由 base 的 zoner 分支接管）。
- comms：20 分钟前，我自己发 GANK 提案必须满足两条：闪现可用，并且敌方打野 600t 内露过头（或当前可见）。闪现在冷却时，1500 码外的 GANK/DIVE 邀请回 SKILL_ON_CD；REJECT 之后 macro 不会再把 request 写给我，等于不跟这次游走。
- 没有撤回合约的 commsOp，所以「交闪后撤回自己的合约」做不到，只能靠前置门和 base 的 riverLock（<6000t）兜底。
- 未改：index 的 P16 入口（Lux 专精自带斩杀、被控、包夹门限，teamfight beam 超过 3200 码也已有门限，所谓「全图盲狙」在代码里不成立）；readyInTicks 改成真实 ETA（可能把 executeTick 拖后，下轮先查合约语义再动）；TP 用作脱战。
- 下轮验收：前 10 分钟被打野击杀 ≤1；同一 tick 五席 pitMode 一致；闪现冷却期间我发的 GANK 提案为 0；CS@10 ≥ 72。