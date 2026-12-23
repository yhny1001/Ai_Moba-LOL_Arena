## Gen 41 → #42 | R4 工程故障记忆

修复 recall.js 商店内圈 140 码 29 次回蓝迟滞折返（door_bounce:29）：原外圈以 mana < 20% 无视 threatened 拉进 140 码并提前置 leavingShop=true，但内圈 atShop 在 threatened 时用 lowMana && !order.threatened 立即放行，导致满血低蓝守高地时在 138..149 码间高频震荡。现移除未进圈提前置 leavingShop=true，并将受胁进圈回蓝阈值（<18%）与出圈保持阈值（>=30%）拉开迟滞带。

# R4 私密复盘（BO5 #28 备战）

- BO5#27：3W-2L，但CS@10=64.4、场均死亡12.8、OOR漏刀1340、视野28.8。优先撤销Gen26互斥补丁，不再叠加等待/回城阈值。
- 已修 fundedReset：postWaveRecall拒绝时继续补刀，禁止fallback强制回城；G4满装与G5 leavingShop 循环是必须复验场景。
- laneAttack不再删除小兵AA、清hold或朝近身敌人走；kiteWave等待点封顶在AA射程内。验收CS@10>=70、wait占比和OOR。
- 满包只允许原位合成，否则先腾格；本局刚买基础件可出售但保留配方预留。目标ShopRejects=0。
- macro用public epic为bot提前1200tick生成动态Baron/Elder集结，base消费；兵线锁对pitContract豁免，防守时取消。vision允许AA冷却帧插眼，bot固定dragon点改为visionPit/preEpicPit。
- 高地侵入者靠近 inhibitor/nexus 结构2600内时直接baseEmergency，不再被majorUrgent抑制；baseEmergency/highGroundInvader时禁止carry截断远线，并清空preEpicRally/preEpicPit/visionPit。复验pitOverpullWhileBaseThreat<=10秒，不伤正常打龙。
- 资源前集结只在90码外移动、90码内停住，远处focus不再逐帧释放集结；G3曾119/120帧立即返回，复验最终move与真实接敌撤退。侧翼/蹲草早退改走finishTick，保留静默删cast并恢复同帧保命。
- 保留QSS cast、Zhonya/Flash instantCast、P01 width18过滤、站桩引导和grounded检查。下局记录最终move/cast而非只看中间order。
- BO5#29：3W-0L、CS@10=76，但经验出席55.7%、wait=53%，且有210次intent往返。preEpicRally只在刷新前600tick生成，到达后持续停驻，不再每帧落回推线；bot不再因behind或58%血单独触发avoidTrade。
- lane-safety三处弹道判定统一排除P01/line/width18追踪普攻，保留其他真实技能；下局复验8313段补刀、CS@10>=80及防守/撤退最终move。
- BO5#30：3W-0L但场均死亡10.7、G3 Kog 4/19/10。survival已有cleanse的cast与cleared=true，不重复堆补丁；本次只修hold时贴脸仍无自卫目标、index在unsafeLaneFight提前吞掉战斗，以及塔锁读取不存在的aggroTurrets。保留远距离控线、现有补刀和真实撤退，不扩大主动追击。
- BO5#31：CS@10降至66，G3/G4弱侧bot仅43/60。删除pitContract下仅因weakSide=bot就清空waveToCollect的分支，真实争夺与既有安全补刀条件不变；验收前10分钟CS/XP及资源前最终落位。
- survival与recall统一排除P01/line/width18普攻飞弹，避免普攻触发保命或取消回城；非P01技能、近敌与塔锁检查全部保留。
- BO5#32：视野20.2、资源前多次0实眼，且baron前60s仅2人到位。下一版把preEpicRally统一为有限{x,y}，计时独立存preEpicUntil，窗口恢复1200tick，并同步base/recall/lane-safety读取；bot所有提议落眼限制在550码内，避免640码目标被拒收。复验资源前落位、成功插眼数与CS@10，不再叠加无关撤退阈值。
- 收官去重：G3首水晶到主堡耗时21.7分钟，closing的recent与visibleEnemies会重复计同一seatId；defenders改为座位集合大小，保留原有人数优势、等兵线与escort条件。
- BO5#33：3W-1L但经验出席58.2%、G4两秒24次走位反转。元素龙纳入bot坑周视野预排；14分钟前只布视野不拉离对线，base消费集结时再要求非对线期或已推进且无线可收。keepSpacing对同威胁安全落点保持8tick，出现可补刀立即解除；保留P01过滤、QSS同帧链和550码落眼限制。
- BO5#34：3W-0L但G3收官站桩78tick掉885HP、R4视野30.3落后13.4。closing等队友落点增加敌射程/弹道检查，受威胁时向己方主堡撤700而非stop；仅资源窗口把bot坑周眼放宽到真眼600/假眼650，普通对线仍550。新增Zeri专精：E只躲突进/弹道，R近身团爆，Q/W填AA冷却。
- BO5#35：针对G3两秒40次反转，spacing威胁身份改为固定1500码集合，恢复同威胁8tick迟滞，不再被canLh/enterWave/nextWindow逐帧重写。vision在安全laneDisengage且900码无可见敌人时允许插眼，bot到河道后独立选择坑周战术眼，不再等待waveCrashed；常规550码、资源600/650与P01保命过滤均保留。
- BO5#36：当前vision已是无650的550/600版本，base已有earlyLane收波清resetting与preEpicRally消费，不重复堆补丁。teamfight按目标记录连续tick方向，后撤/前压分别使用宽退出带；survival在30%血且近敌、弹道或塔锁致命窗口越过普通护盾/治疗优先闪现。Xayah改为调用sense.companions函数读取羽毛，恢复E倒钩。
- BO5#37：968次OOR对应base控线分支超距预选lastHit仍直接AA，现只在gap<=range+27时cast，超距仅移动。bot的preEpicRally、laneDuty、collectedLane、farmFirst与转中阈值统一16800，止住12-14分钟经验流失；保留既有保命、P01过滤和550/600插眼链。
- BO5#38：3W-0L、CS@10=83，但G3收官88tick无cast掉577HP且Zeri视野仅18。closing在门牙/主堡无近端兵线、低血或已被塔锁定时退回等兵线；bot资源窗口增加350-550码个人眼位候选，只按自己的 stealth ward 去重，避免队友河道眼令整批落点被open拒绝。保留有兵线的正常拆塔、既有550/600眼距与全部专精微操。
- BO5#39：CS@10=78且赢对位14刀，但11死、死亡峰值1666g未消费、回城仅1次。低血不再被stayForWave/keepWave锁在兵线；回城打断按威胁24-90tick重估，受伤/低血/已推线时1600g即可买装撤退。普通河道 fallback 也启用自己的350-550眼位去重。S16.2接入closing-core.inspect：zeroThreatTicks>0且在敌高地时禁止远期资源预落位与回城抢走免费拆塔窗。保留超距补刀、P01过滤、QSS/站桩引导及Caitlyn换血专精。
- BO5#40：CS@10=65.3、场均10.5死，G4 Ezreal 22次R且13死；不再改已验证的lastHit射程与收官。jungle/teamfight统一inspectPit三态，瞬秒窗burn、冲坑非瞬秒全员peel primaryFocusId，仅单前排窗口由zonerSeatId卡口；index打龙危险帧不再短路保命。Ezreal及P16 beam超3200仅斩杀/硬控/大坑/跨图合约，移除55%血盲R。前14分钟健康非紧急回城打断去抖300tick，复验doorBounces、CS@10与前14回城≤3。
- BO5#45：G1获胜且CS@10=84、对位+26，但14死、死亡平均1426g未消费、末死3137g，W为0/174。热修只动base/index：fundedReset在postWaveRecall判断前先写avoidTrade，拒召后不再主动换血；index删除本地pitDanger，不再以低血/近敌/弹道覆盖inspectPit的COMMIT_FINISH、TURN_AND_FIGHT、BURN_WITH_ZONER，P01排除改为width<=18。下局验收未消费死亡、坑态一致性与反转；Caitlyn陷阱命中暂不加无依据补丁。
- BO5#44 G2赛后：承认Ezreal CS@10落后12刀主因是对线效率与消费窗口，团队领先不能替代个人补刀。macro移除bot的16800硬门，早期龙/先锋/巢虫仅在受邀或objectiveFocus匹配时于T-90生成集结，仍由base保护可收兵线；index在unsafeLaneFight、funded/avoidTrade且非斩杀时不再执行micro、英雄AA、点燃/幽灵，已有安全小兵AA和finish保命保留。下局验收CS@10、未消费死亡、早期资源落位及85-turn反转段。
- BO5#44：3W-1L但G3卡莎仅10281伤害、全系列50死；E已改为AA后真实冷却空窗使用，不再把加速当位移并return吞AA。freeHighGround现在同时封锁低血fallBack、conversion/crossMapTrade和teamfight远期预落位；基地告警不再写criticalBase或由baseEmergency绕过最近防守者，三人高地终结时回抽0人。STEAL_CONTEST非惩戒席统一contested/peel，PUSH_TOWER期间herald/grubs不再误报START_BARON。index补全P01 width18过滤。cleanse/QSS保持cast、flash/zhonya保持instantCast（引擎同帧先cast后instantCast），不采纳重复颠倒顺序的建议。fundedReset拒召时设置avoidTrade，只允许安全补刀而非主动换血。下局验收免费门牙窗move≠recall、卡莎DPS、未消费死亡和坑态一致性。
- BO5#45总决赛：3W-0L、CS@10=73，但29死；G1三次死亡带2402/3324/3137g，G1/G3破水晶后分别拖31.9/19.8分钟。已修满装Infinity与远期/无锁坑约的消费门控，burn保留zone/突进侧移且非zoner不被本地1600停手，freeHighGround/baseOpen强制取消split/baronWait，Caitlyn R增加敌将线段拦截。下局验收未消费死亡、坑内最终move/cast和首水晶到主堡时长；不虚构活眼或队友坐标，不改已稳定补刀与插眼路径。

- BO5#45 G2赛后：巢虫T-60仍距节点13815u，确认bot的herald_plates_first没有覆盖voidgrubs，且base到T-60才允许预落位。现将herald/grubs统一视为上半区早期资源，并把集结提前到T-90；不再为这次调整改动无充分证据的cleanse/cast链。三次死亡轨迹均只证明cleanse未用，不能证明当时存在可净化控制。下局验收T-90最终move、T-60落位距离、资源团输出与CS@10；继续观察120t等待队友和囤线受火片段，不用新阈值破坏已稳定补刀。