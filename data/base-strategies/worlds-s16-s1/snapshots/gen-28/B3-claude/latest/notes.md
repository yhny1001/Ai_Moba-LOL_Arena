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
