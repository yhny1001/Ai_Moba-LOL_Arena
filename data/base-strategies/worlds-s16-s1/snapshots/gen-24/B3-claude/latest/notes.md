# B3 notes (BO5 #24 -> #25)

## 事实 BO5#24（USA 3-0）
- CS@10 86.7（G1 84 / G2 100 / G3 76），对手 7。laneXp 76.2%，2-10m intent farm 44% / wait 42%。
- missOOR 581（194/局）仍是红牌；deadOrRecalled 191；alliedMinion 52；mistimedAttack 46。
- peakUnspentGoldOnDeath 3054g(G1) / 2375(G2) / 1681(G3) —— 死时持币是最大经济漏洞。
- 14m 后被动等刀 24.9%（>20 门槛）；G2 laneXpAttend 68.2%（全季最差，中单被换线派去 bot）。
- 金身 20 次、QSS→金身同帧链正常、ShopRejections 0、missedSmiteInPit 0、faults 0。

## Gen24 改动
- base：disengageRatio 级联 0.06/0.13 -> 0.03/0.06；exposure 0.07/0.16 -> 0.05/0.10；keepWave 的 `+100` -> `+55` 且整条件包进 order.threatened；回城判定加 `!order.finishBeforeRetreat`。
- base：spacingEntry `max(range+200,650)` -> `max(range-40,500)`；进 spacing 的触发从 hp<55% 收紧到 hp<42%、enemiesNear>alliesNear 收紧到 +1；射程内有可补刀时不再进 spacing。
- recall：needsItems 门槛 30min -> 15min；sieging+crashed+2200g 且塔有掩护时允许脱战竞买；sieging 且有兵线撞塔时阈值改 budget(1600,2000)；前 14 分钟 hp>=45% 被打断 retryRecallAt=+300。
- macro：换线不再把 mid 派去 bot（G2 68.2% 根因）；新增 order.pitSoon / order.pitCrew，2 人以上已在坑周时临时关闭 laneDuty。
- comms：majorUrgent 改为只要视野内大龙/龙掉血即成立，可绕过所有非 push 合约锁。
- survival：cc 纳入 charmedTicks / fearedTicks。
- teamfight：carryAlly 改读 playbook.seatDirectives（peel_warden / primary_engage / cleanup_carry）+ max(ar+300,1100)，取代硬 1100。

## 下轮验收
- CS@10>=85、laneXp>=72%、14m 后 wait<18%、missOOR<150/局、peakUnspentGold<1000g、avgD<=4、faults 0。
- 若死亡回升：先回查 base keepWave 的 `+55`、spacing hp 0.42、recall 的 crashed 豁免。
- 未动（已验证有效）：threatens、holdStationaryChannel、vision 射程与实眼、lane-safety nextHitDamage 补刀、smiteTarget / safeToRecall、jungle baron 高权重。
