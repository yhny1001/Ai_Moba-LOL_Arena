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