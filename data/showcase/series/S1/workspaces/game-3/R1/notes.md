# R1 notes BO5#45 G2 复盘 (darius 9/3/2 负于 gnar, 上轮notes patch失败已改用首行锚点)
- 核实教练P0成立并落地（本轮仅1个代码文件 base.js，热修内）：(1) B2硬门禁——lanePhase 且 role=top 时读 lastSeenEnemies 敌打野：近1800t在男爵坑3200码内目击或失联≥100t，且己方无真眼覆盖上路河道(2600码)即置 avoidTrade+b2Gate，b2Gate期间换血/集火类laneAction降级为塔后等待，只保留补刀/推线（267s越河交TP+闪现死亡教训）。(2) 千金消费锁前置到laneAction/fight之前——非资源窗口 gold>=1200、无敌1200码内、非threatened/defense/pitRally 时直接recall或走回塔下（1043s带1641g、20852t带1641g阵亡教训）。
- 未动（受2文件/120行限额）：teamfight.js P01宽度<=18过滤统一、recall.js handleAtShop T-120消费提醒强化，下轮若 stationary/idle 窗口（8645..8764、11223..11282）仍在则用 decision.latch 处理。
- 待验证：带千+金阵亡归零、267s类越河死亡消失、CS@10回到70+；若 b2Gate 过保守导致漏刀，则把失联判定从100t放宽到160t并接受 R2/R5 眼位ACK解除门禁。

# R1 notes BO5#45 (Grand Finals 3:0 复盘, ambessa 9/6/4 vs gwen)
- 教练六条逐一核实并落地：(1) macro.js defense 写入前移 closingHold，R1 零威胁终结窗不写 order.defense 并输出 order.freeHighGround；(2) base.js preEpicRally 加 freeHighGround/baseOpen-nexus 门禁，收官期不被史诗预落位拽离门牙塔；(3) jungle.js peel 升级删除 threats>=allies+1 单敌触发面，BURN_WITH_ZONER 仅 zonerSeatId 卡口；(4) teamfight.js fallback diver 在 BURN_WITH_ZONER 下只认 pitBreachers，peel 熔断同样让位于 burn 账单；(5) base.js execute 血线 0.14→0.30 且落后0.12无支援不追，commit 加 hpRatio+0.12>=enemyHp 否决；(6) index.js TP 读条窄处理，贴脸敌/弹道/低血 step_dir 取消，不再整段空动作。
- 保持不动：survival.js pitFight crit/16方向闪现/TP撤离链（上轮已修）、vayne.js 钉墙连招、vision preEpicPit 主链、P01 细线过滤。
- 待验证：G3 类 19.8 分钟收官窗内敌高地时间 30.8s→≥90s、1212s/1465s 式无召唤坑口阵亡归零、前10m 换血净值回正；若 freeHighGround 门禁导致真实回防漏防则加 criticalBase 例外复核。

# R1 notes BO5#46 (after #44 G2, vayne 15/2/9 胜，vayne 已进禁用池)
- 核实教练 P0 成立并落地：survival.js crit 链此前不读 inspectPit——baron_pit 出现 pitBreachers/shouldTurnAndFight 时 COMMIT_FINISH 态压制保命判定，1239s 带 flash+1715g 死在坑边。修：applySurvivalAndActives 开头对 order.obj/1300 码内打血的大龙读取 inspectPit，pitFight 时 crit 阈值抬升到 42%；闪现分支加 pitFight 触发面并改 16 方向 clearance 最大落点（替代固定反向 400u，坑口窄地形反向常撞墙）。
- 未动（2 文件热修上限）：教练 P1 macro.js top/mid 固定 eta<=1200+stageRadius 的自算 preEpicRally 改 R2 单源契约（T-20 截止/安全入口/真眼坐标/ACK 状态），下轮优先做：删除本地 bestEpic 生成，改读 ctx.comms 锁定契约，缺 ACK 留边带安全位发 REJECT。
- X-Ray 遗留：stationary 1614..1688（等待补刀 stop 受火 38hp）与 idle 8690..8809（120t 零指令，疑似 preEpicRally 到点空等）未修，下轮用 decision.progress/latch 处理。
- 保持：TP 撤离分支、P01/细线过滤、gwen/mundo/zac 等专精、vision preEpicPit 链。
- 待验证：坑内带可用闪现阵亡归零、pitFight 态 flash 实际释放、16 方向落点不进塔/技能弹道；若 42% 阈值导致过早交闪则收回到 0.35。

# R1 notes BO5#45 (after #44, G1 mordekaiser 胜但 5/22/6)
- 核实教练 P0 成立：survival.js applySurvivalAndActives crit 链从未纳入 teleport，G1 2928s/9826s 两次带可用 TP 阵亡（336g/620g 未消费）。修：crit 且金身/屏障/治疗/闪现均未触发时，若 TP 可用且存在 1000 码内无敌的己方存活塔（距自身>2200），stopMove+TP 撤离并置 tpChanneling/laneDisengage。
- 核实 P1 成立：index.js incomingShot 对全部 activeSkillshots 调 threatens，P01 细线普攻弹误判为可躲技能自断补刀/回城（stationary 3321..3390 hpLost=94、idle 9291..9410）。修：与 lane-safety/recall 同源的 dodgeable 过滤（P01 或 line width<=18 排除）。
- 未动（受 2 文件热修上限）：lane-safety.js B2 失联判定——下轮优先：laneAction 前并入 lastSeenEnemies[B2] elapsedTicks>=100 且 B1 越河道时强制塔后补刀禁换血。
- 待验证：带可用 TP/闪现阵亡数归零、stationary_damage 窗口消失、CS@10 回升；若 TP 撤离在读条中被硬控打断过多，把触发阈值从 0.30 收到 0.24 并加 enemy 硬控 CD 观测门。

# R1 notes BO5#44 (after #43, Grand Finals 3W-1L)
- 教练五条逐一核实并落地：(1) macro.js criticalBase 不再把 needed 放大到 5、R1 seat1 无条件回防加 closing-core 门禁（onEnemyHighGround && zeroThreatTicks>0 或 3+人压高地时不回防）；(2) recall.js handleAtShop 的 TP cast 补 stopMove + order.hold/tpChanneling，防后续 action 覆盖打断传送回线；(3) needsFountainRegen 的 leavingShop 提前返回收紧到 hp>=95%/mana>=80%，消泉水 140-560 死区；(4) index.js clearCamp 史诗坑威胁改读 inspectPit（shouldTurnAndFight/zonerSeatId/pitBreachers），单敌外围徘徊不再全队中止打龙；(5) teamfight.js R 斩杀 guard 仅对显式 target 的单体 R 生效，Vayne 自增益 R 与 Ambessa 点位 R 跳过。
- 数据锚点：G4 Vayne 29/4/13、104k 伤害但两死带未交 flash（451/2097s），2097s 还带 TP+1841g；可闪未交属 survival.js crit 阈值问题，本轮先修挡 R 的 guard（影响 21 次 R 施放效率），下轮专攻 flash 强制交招触发面。
- 保持不动：vayne.js E 钉墙/Q 翻滚、base.js weave、vision 主链（20/32/29 眼）、jungle/teamfight 的 inspectPit 与 pitBreachers 接线。
- 待验证：G4 回放 R1 高地推进时 defense 不误置；G2 类前14m 回城后 TP 回线耗时下降、CS@10 回升；单敌龙坑外围时 >=4 人持续打龙；Vayne R 在低血敌旁正常开启。

# R1 notes BO5#41 (after #40)
- 2W-2L 复盘：CS@10 从 67 回落到 42.3（G3 ambessa 26 vs riven 84），自查回归确认上轮 base.js preEpicRally 把 laneAction=等待补刀/stop 视为放弃补刀证据，7-8 分钟 voidgrubs 集结窗口整波弃线（G3 recalls=10）。修：farmFirst 接受 等待补刀 的 stop/path_to 态，rally 只在 waveCrashed 或无 laneAction 时触发。
- S16.3 大龙坑三态：jungle.js 用 inspectPit 同源账单——inCommitFinishWindow 全员 burn，shouldTurnAndFight 全队 peel 且 focus 统一指向 primaryFocusId；teamfight.js diver 改用 pitBreachers（覆盖冲坑坦克/战士），shouldTurnAndFight 熔断打龙并集火。
- S16.3 飞行大招纪律：teamfight.js P16 beam（Ezreal/Draven R）>3200 码仅在斩杀/硬控定身/坑团/CROSS_MAP_SYNC 预判施放，消 G4 22 发盲甩。
- 保持：preRallyLatch 锁存、P01/细线过滤、keepWave 清 resetting 缓冲带、dr_mundo/zac 专精、macro staging 760/1000。
- 待验证：CS@10 回到 70+、recalls0-14m<=4、G4 类 34:55 大龙坑不再打龙/打人分裂、长距 R 命中率；若 rally 收紧导致资源前缺席则恢复 waveCrashed 优先并加 ETA<=300 强制集结。

# R1 notes BO5#40 (after #39)
- 0W-1L gwen vs aatrox 2/9/0：recalls0-14m=7、deadOrRecalled=82、CS@10=67。核实教练#1成立：base.js keepWave 清 resetting 被 !waitingUnderFire 锁死，aatrox 持续Q让 waitingUnderFire 常真，25%-44%区间级联 fallBack 反复回城。修：hp+shield+potBuffer >= disengageRatio 且（未受火 或 >= disengageRatio+0.12）即清 resetting。
- 核实教练#5：gwen E 逃只在35%触发过晚，E 追击只看血量差0.12不查敌数。修：E 逃阈值 0.35→0.42 距离650；E 追击加 650 内敌数<=1 且 1200 内有队友。
- 保持：preRallyLatch/preRallyRetreatUntil、P01/细线过滤、595码眼位、dr_mundo/zac 专精。
- 待验证：recalls<=4、CS@10>=70、gwen 死亡<=6；若清 resetting 导致低血滞留死亡则把缓冲带收到 +0.08。

- 专精补课：新建 heroes/dr_mundo.js（R 低于55%对拼开大、Q 975 中远距消耗/残血收割、E AA重置贴身衔接、W 325 贴身灼烧），dr_mundo 不再走 generic fallback。
- macro.js preEpicRally staging 半径按队伍约定收紧：大龙/远古龙 760、其他史诗 1000（原固定 1150 外圈），落位更贴坑周。
- 待验证：dr_mundo castsTargetingEnemyHeroes 与 skillHitRate 上升、资源前60s距坑下降；若 R 触发过早就收紧 hp<0.5。
- 2W-3L 复盘核实教练假设#1成立：base.js L168-171 resetting 只在 earlyLane 45% 清除，HP 卡在 25%-44% 时级联 fallBack（G1 ambessa recalls=7、G2 zac=6、CS@10=53.4）。修：keepWave 存在且 hp+shield+potBuffer>=disengageRatio 且未受火时即清 resetting，恢复补刀线。
- 核实假设#5成立：lane-safety crowded 直接清空 o.focus 致 trade=0-7%、wait 51-61%。修：改为 o.crowded 独立标记，仅 health<0.45 或 waveAdvantage<=-2 才置 avoidTrade，保留 focus 供换血/补刀选靶。
- 专精补课：新建 heroes/zac.js（E 弹弓健康+孤立/残血/队友跟随才跳、R 近身连环击飞、W 贴身爆发、Q 中距拉拽），zac 不再走 generic fallback。
- 保持：ambessa/fiora/tryndamere 连招阈值、preRallyLatch 锁存、P01/细线过滤、applySurvivalAndActives、survival crit、recall 预算门。
- 待验证：CS@10>=65、recalls0-14m<=4、trade>=8%、wait<45%；若 keepWave 清除导致低血滞留死亡则加 threatened 门禁。

# R1 notes BO5#39 (after #38)
- 3W-0L但内部硬伤：(1) base.js 预集结锁存 farmFirst 穿透——L251 把 tick<preRallyLatch 放在 !farmFirst 内，补刀 path_to 使 farmFirst=true 跳过锁存，与囤积兵线逐tick反转（G1 9267/G2 17150/G3 22883 各40次）。改为锁存优先：arrived || tick<preRallyLatch || !farmFirst&&(...)。
- (2) macro.js topEligible：objectiveFocus=dragon_soul_first 时 top 在 5:00 首龙前 18s 就去龙坑空等（G2 5647 idle，CS@10=51）。top 的 dragon 预集结收紧为 tick>=12000 或已有队友距龙坑<=1500。
- (3) recall.js L237 远端门禁：距家>=13200 时无条件跳过回城，G2 携3253g 死亡。改为同时要求 gold<max(1200,nextCombine)，有可购金币时放行 postWaveRecall。
- (4) survival.js crit：近战被压至35%且对手AD>=己方或R形态中即触发Zhonya/防御装（G3 Morde unused zhonya）。
- 保持：renekton/darius 专精连招、P01/细线过滤、stopPitBurn、vision preEpicPit 链。
- 待验证：三局 reversal 窗口清零、CS@10>=70、peakUnspentGoldOnDeath<1500、zhonya 不再未用。
- BO5#39 复查工作区：四处修复（base.js L251 锁存优先、macro.js L60 topEligible 收紧、recall.js L237 gold<nextCombine 门禁、survival.js L105 近战决斗 crit）均已在源码中，本轮只做提交确认，未新增改动，保持 renekton/darius 专精与 P01 过滤链。

# R1 notes BO5#38 (after #37)
- 0W-3L复盘确认三处缺口并修复：(1) recall.js L161 回城读条躲避未复用 P01/细线(width<=18) 普攻弹过滤（与 safeToRecall/lane-safety 不一致），补 dodgeable 过滤，消回城被打断链；(2) index.js stopPitBurn 粘滞——field 前清零且仅 pitMode==='peel' 时删 cast，恢复 Baron 后续 burn/secure 输出（上轮 bouts=18 kills=2）；(3) vision.js top 预集结按 preEpicPit（dragon 类→dragon 侧，其余→baron 侧）选眼位，不再固定 lane 回退。
- 英雄：重写 heroes/malphite.js——残血被围（hp<28% 且 >=2 敌在 450 内）R 向敌反方向 400u 逃生；Q 远程消耗先手；保留 R 群体击飞开团与 E/W/Q 流。
- 保持：base.js preRallyRetreatUntil 40tick 滞回 + 180u 回集结迟滞、farmFirst 安全补刀路径放行、pitRally ETA<=1200 窗口对齐、P01 过滤链、recall 预算门。
- 待验证：recalls0-14m<=3、回城-取消-重试链消失、Baron kills 回升、G3 top 龙坑预集结有实眼、malphite R 逃生触发；若滞回锁吞真实撤退则缩到 30tick。

# R1 notes BO5#37 (after #36)
- 0W-3L回归：CS@10=37.7、recalls0-14m=6.7、G1/G2/G3 集结点两tick反转40+/局（34892/42672/9408窗口）。修 base.js：(1) 集结受压后撤加 40tick 滞回锁 preRallyRetreatUntil，撤销后不逐tick回走集结点，回集结点用 180u 迟滞半径；(2) farmFirst 扩大接受安全补刀路径（补刀类tag + path_to + safeFarmPath），减少 wait 占比；(3) pitRally 消费窗口 900→1200 对齐 macro 生成窗口，消除 60-45s 空窗。
- 专精补课：新建 heroes/cho_gath.js（W锥形沉默先手、Q对被控/贴身目标rupture击飞、R盛宴低血斩杀），specialists.js 登记。
- 保持：P01/细线弹道过滤、recall 预算门、preRallyLatch 一次性重置、vision 主链。
- 待验证：G1/G3 reversal 清零、CS@10≥55、资源前45-60s坑侧落位；若滞回锁吞真实撤退则缩到 30tick。

# R1 notes BO5#36 (after #35)
- 复盘3W-1L但CS@10=44.8、recalls0-14m=8.3（G1=11/G2=10）。修：recall.js early段 homeUpgrade 与低血回城强制 crashed && !waveToCollect；lane-safety/recall 过滤P01细线普攻弹道（G4 tick9777 两帧34次反转、回城被普攻弹打断链）；base.js preEpicRally 加 !criticalBase && !threatened，arrived后 waitingUnderFire/掉血8%改撤河道安全口（G2 9009/G3 17343/G4 23413 站桩掉血）。
- 保持：preRallyLatch一次性重置、四专精（fiora/garen/gwen/ambessa）均已存在无缺口、vision主链。
- 待验证：recalls≤3、CS@10≥60、资源前idle段消失、G4反转下降；若补刀被过滤误伤则只保留P01过滤。

# R1 notes BO5#35 (after #34)
- 补教练专项缺口：新增 heroes/renekton.js（50怒强化W长晕、E中距切入、贴身Q回血、R低血开大）、heroes/poppy.js（E撞墙眩晕判定、R低血自保击飞、W贴身减速缚地）、heroes/ambessa.js（E甜点环125-310双倍、Q锥扫+recast、R孤立/残血处决突进），specialists.js 自动登记，三将不再走 generic fallback。
- 保持：上轮 preRallyLatch 一次性重置与补刀优先修复、garen 专精、recall 预算门。
- 待验证：三池英雄 skillHitRate 与 castsTargetingEnemyHeroes 上升、对线换血净 HP 改善；若 poppy R 自保条件过宽则收紧 hp<0.35。

# R1 notes BO5#34 (after #33)
- 复盘：3W-0L但CS@10=40.7，2-10m wait占50-57%。核实教练假设#1成立：base.js preRallyLatch 每tick续期(tick<preRallyLatch进入后又preRallyLatch=tick+60)，集结分支自续锁到 pitRally 消失，吞掉补刀窗口。修：latch只在过期后一次性重置，且未到达时若 laneAction 有真实补刀 cast 且兵线未崩溃，先补刀再集结。
- 新增 heroes/garen.js 专精模块（Q重置AA沉默、W残血减伤、E贴身旋转、R真伤斩杀线），specialists.js 登记 garen。
- 保持：survival/teamfight 主链、recall 预算门、vision 900 窗口、macro 坑位映射。
- 待验证：CS@10 回升至 55+、资源前 wait 占比下降、集结反转不回升；若 farmFirst 误放行导致资源前缺席则收紧为仅 cast.slot==='AA' 放行。

# R1 notes BO5#33 (after #32)
- 复盘：G1-G4 集结两tick反转仍在（104/107/65次），根因是集结分支条件含 dist<=85 但不含"已出发"状态，laneAction=接线过河(path_to) 时夺回移动权。修：base.js 加 preRallyLatch（触发后60tick锁存），集结途中不再被 collectAt/laneAction 抢回。
- 队伍行动项：vision.js top preEpicEta 窗口 600→900（三处：wardBlocked 例外、pit 视野触发条件），对齐资源前45s布控。
- 回城：recall.js 早回城预算门 hp>=45%→30%，低血也被预算拦截，目标 recalls0-14m≤3；base.js avoidTrade 级联阈值 0.45→0.38，减少 wait 占比。
- 保持：survival QSS action.cast 通道、setDeclinedTrade 链、wardSites 落点（Vis 29.8）。
- 待验证：CS@10 回升至 55+、资源前60s 距坑下降、reversal 清零；若 latch 吞尾刀则缩短到 40tick。

# R1 notes BO5#32 (after #31)
- 复查确认教练假设#1成立：macro.js top 在 5:00 首龙前被 preEpicPit=dragon 误触发龙坑集结（G2 tick5846/G3 tick5702 反转）。修：top 仅对 baron/voidgrubs/herald 触发 preEpicRally，dragon 需 objectiveFocus 含 dragon 才放行。
- 教练假设#2成立：base.js 集结分支 dist>85 落空后下 tick 走 collectAt（接线过河）造成 118tick/119 次反转（8939/9110/8968/17451/34571）。修：到达 85 内 stopMove 保持集结 intent，不再回落 laneAction/collectAt。
- 保持：applySurvivalAndActives/clearWard/vision 主链、lane-safety quickLh 补刀豁免、vision 坑侧眼（本轮 Vis 28>23.4）。
- 待验证：G2/G3 CS@10 回升、资源前集结窗口 reversal 下降；CS@10 仍 43.8 的主因是 2-10m wait 50%，下轮再收窄 base.js L319 avoidTrade 级联。

# R1 notes BO5#31 (after #30)
- 教练核验属实：macro.js 坑位映射 bug——蓝方 voidgrubs/herald 用距离比较会误选 dragonPit；改为显式映射 baron/voidgrubs/herald→baronPit，*dragon→dragonPit。
- base.js pitRally 窗口 600→900，且在 laneAction 早退（L244）前插入 preEpicRally 集结优先分支（waveCrashed 或 laneAction 为等待/保持距离类 tag 时走坑向汇合点），修资源前60s距坑 9287-13115u。
- vision.js top 坑侧眼触发纳入 o.preEpicPit && preEpicEta<=600，wardBlocked 的 visionPit 例外同样扩展。
- 待验证：四个时间戳节点距坑显著下降、CS@10 回升；若集结分支吞掉尾刀则收紧 waveCrashed 条件。

# R1 notes BO5#30 (after #29)
- CS@10 57（G2 camille 35）：lane-safety L533 keepSpacing 加 AA+27 内 last 补刀豁免（hp>=0.34 且落点安全），直接 farmAttack 补刀优先于拉开距离。
- recalls0-14m 4.7：recall.js 早段门禁拦截阈值 25%→45%，hp<45% 直接放行回城，避免残血滞留漏兵。
- 教练 P0 preEpicRally：macro.js 对 top/mid 生成 preEpicPit/preEpicEta/preEpicRally（eta<=1200tick 最近史诗，坑向己方基地 1150u 汇合点）；base.js pitRally 并入 preEpicEta<=600，无 request 时走 preEpicRally（修 baron@2048s 距坑 7125u）。
- 待验证：CS@10 回 70+、recalls<=3、资源前 60s 距坑下降；若补刀豁免增加塔下死亡则收紧 health>=0.34。

# R1 notes BO5#29 (after #28)
- 自查回归：CS@10 71.4→63（G2 sett 35），wait占比54%。修 lane-safety quickLh：近战上单 hp>=0.38、可补兵在AA+27内且敌不在其attackRange+43内时允许补刀，缩小keepSpacing触发面。
- recalls0-14m=6.0：recall.js fallBack 低血分支此前绕过 nextEarlyRecall 预算，现加 tick<16800 && tick<nextEarlyRecall && hp>=25% && !criticalBase 时改走塔后等待/继续移动，不发recall。
- 落实队伍行动项：index.js clearCamp 补 !camp||!camp.hp 守卫；teamfight.js foes 过滤 stasisTicks 目标。
- 待验证：CS@10 回到70+、回城≤3；若G1/G3补刀未升则回退quickLh阈值。

# R1 notes BO5#28 (after #27)
- P0回防扩圈：macro.js invaders 2600→3600、criticalBase 1800→2400，并新增己方 inhibitor/gate/nexus 1500码内有敌即 criticalBase（止血高地受袭滞留龙坑33.2s/局）。
- 资源前0眼：vision.js wardBlocked 对 holdForFarm/path_to 的拦截加 o.visionPit 例外（hp>=45%、无cast、非threatened），R1 top 可在巢虫/男爵前45秒做坑周实眼。
- flankAt 抖动：index.js flankAt 覆盖加 80码/20tick 迟滞 + lanePhase 补刀目标在AA+60内时不覆盖（G3 camille 40次两tick反转、19.6s站桩）。
- 低血留线：base.js stayForWave 无药下限 0.20→0.35、有药 0.15→0.28，keepWave 0.30→0.32（前14回城4.2→目标≤3、死亡6.2下降）。
- 团战目标锁：teamfight.js enemy 选择加 mem.targetLock 300tick 锁定，减少 intentPingPongs。
- 保持：CS@10 85、泉水0折返、faults 0、setDeclinedTrade 早退链。
- 待办：lane-safety spacing 迟滞（Sion/Camille 两tick反转仍有残留）、preEpicRally 消费链。

# R1 notes BO5#27 (after #26)
- 上次提交因 recall.js patch 搜索串不匹配被拒 → 本轮 recall.js 直接整文件重写，含前14分钟回城冷却 nextEarlyRecall(90s) 与早段阈值上调（healthy crashed 2200/2800、非healthy 1800/2400、homeUpgrade 需 gold>=2400 或崩溃残血），目标 recalls0-14m<=3。
- P0回防链：teamfight.js field() 开头硬门禁 defense/criticalBase 清 zoneAt/flankAt/fieldTarget，pit 分支加 !defense && !criticalBase；index.js flankAt/zoneAt/fieldTarget 分支加同样门禁，杜绝 pitOverpullWhileBaseThreat 105.9s/局。
- 对线主动性：base.js BOUNCE_IN/SLOW_PUSH 控线分支加 !trade && !commit && !execute 门禁，防止斩杀/换血窗口被囤线吞掉（目标 trade>=8%、wait<=45%，CS@10>=70）。
- 视野：vision.js threatened 拦截改为仅500码内有敌才禁插，非support危险距离降到500，目标每局前14分钟实眼4-6颗。
- 待办下轮：preEpicRally + TP 前60秒落位分支（2112s 捏TP 教训）；20m后 front_to_back 禁 split/collectLane 锁边。

# R1 notes BO5#26
- 保持：CS@10 85、泉水0折返、faults 0、setDeclinedTrade 早退链。
