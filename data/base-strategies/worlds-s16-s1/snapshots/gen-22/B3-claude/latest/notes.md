# B3 notes (BO5 #22 -> #23)

## 事实 BO5#22 (3-2)
- CS@10 73.6（G2 64 vs Lissandra 83），laneXp 60.1%，被动等刀24.1%，逛坑117s/局，avgD 12.2（G1 16、G4 17），doorBounces 25，missOOR 1349。
- 外部基准 avgCs10 81.5 但 missOOR 324/g。

## 本轮改动（Gen22）
- teamfight：pickScore 读 teamfightStyle（dive_backline 仅对射程内后排-900，front_to_back 靠近开团者-300，poke 拒近战）+ ccLockTicks；foes 过滤 stasis，R 不打凝滞目标；seekRange=所有就绪技能射程。
- comms：baseCrisis 直接 ping 不集结；sense.monsters 掉血大龙/远古/元素龙 5200 内直接作为 boss 召集。
- recall：读条中无英雄 1100 内且血>30% 不再 walkTo 自断读条。
- lane-safety：rangeThreat 只在贴边(rng+pad+step)且血<40%或刚施法时算威胁，删 health<0.52/nextWindow>28 的提前后撤。
- index：retainLaneAction 不因空兵线早退。

## 下轮验收
- laneXp>=70%，CS@10>=80，死亡<=10，doorBounces<10，逛坑≈0。
- 若死亡回升：先查 lane-safety threats 的 0.40 阈值与 dive_backline -900。
- 未动：threatens、holdStationaryChannel、applySurvivalAndActives、vision 射程、base nextHitDamage 补刀。
