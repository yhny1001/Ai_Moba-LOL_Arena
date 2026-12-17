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