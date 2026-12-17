# B3 notes (BO5 #25 -> #26)

## 事实 BO5#25（USA 3-1）
- CS@10 102.8（G1 99 / G2 106 / G3 103 / G4 103），对手 6.8。补刀线已经达标，别再动 lane-safety 的 nextHitDamage/autoForecast 补刀核。
- laneXpAttend2-14m 66.1%（G1 60.1 / G2 59.9 / G3 84 / G4 60.3）：G3 高是因为一直在线上，其余三局都被"等待补刀/回城/龙坑"拉出 1400 经验圈。
- 2-10m intent farm 45% / wait 41%；14m 后 latePassiveWait 25.2%。wait 仍是主病。
- peakUnspentGoldOnDeath 29221g（G1 anivia 105min）；G3 8641、G4 5983。死时持币 = 无装备 = 高死亡，这是 deaths 4.7→11.8 的主因，不是撤退阈值。
- 金身 58 次、QSS 23 次、faults 0、missedSmiteInPit 0、shopReject 2（boots:exclusive_group，已持有 sorcerer_shoes，无害）。
- missOOR 1392（348/局）+ deadOrRecalled 734：不是补刀精度，是站位/回城时机。

## Gen25 改动（外科手术，未回滚 Gen24 的激进项）
- recall：新增 bankEmergency（gold>=2200 且 >=nextCombine、非受威胁/防守/坑召集），canBuy 与 ready 不再被 !stayForWave 否决，两条 waveNear 尾锁只在 !bankEmergency 生效。目标：14 分钟后先回城补齐再进资源团。
- macro：mid 的 laneDuty 上限 24000 -> 16800；pitSoon 时写入 order.prepPit / order.visionPit（按最近史诗到 baron/dragon 两坑的距离分流）；split_1_3_1 或 dragon_soul_first 时 mid 14m 后直接让位。
- lane-safety：末尾 holdForFarm 收敛为 Boolean(last || soonestEta<=period+4)，且 nextWindow>period+8 直接 return undefined 交回 base 推线/清线/回城。
- survival：L146 早退去掉 order.holdForFarm / order.laneDisengage，新增 fightNear=650；Locket/Gargoyle/Redemption/Ghostblade 加 (!laneDisengage || fightNear)。Zhonya/QSS 优先链一字未动。
- teamfight：新增 engageAlly（playbook.primaryEngageSeat 满血且敌人在 700 内，或 WOMBO_ENGAGE），P18/P27/P29/shield 先给冲阵位，不再只认 hp<50%。
- comms：CROSS_MAP_SYNC 增加 anchorSeat 判定，trapped 改为 !sync 才生效；urgentPit 按 objectiveFocus 加权排序（dragon_soul_first 抬高龙，herald_plates_first 抬高先锋/巢虫）。

## 下轮验收
- peakUnspentGoldOnDeath < 3000g（G1 那种 2.9 万必须先归零）；laneXpAttend2-14m >= 72%；14m 后 wait < 18%；CS@10 >= 95；faults 0。
- 若死亡数不降：先查 bankEmergency 是否被 order.epic 或 pitRally 挡住回城，再查 lane-safety return undefined 后 base 的推线是否送线。
- 未动（已验证有效）：Zhonya/QSS 同帧解控、clearWard/vision 布眼、teamfight 的 stasisTicks/ccLockTicks 过滤、holdStationaryChannel、threatens、safeToRecall、shop 的 buildPath 保护。
