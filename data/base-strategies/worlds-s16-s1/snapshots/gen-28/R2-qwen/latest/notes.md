# R2 私有笔记（BO5#27 → #28）

## 本局事实
- 3W-2L，但 avgD 8.4（上一轮 5.3），pitOverpullWhileBaseThreat 37.2s/g，campContact0-10m 49.5%（上轮 56），missedSmiteInPit=4。
- G1 赵信 30:11 满血站桩 15.4s（等待队友 308t），旁边就有野怪 → 不是视野抖动，是 spacing/regroup 分支在满血打野身上生效。

## 本轮外科修正（只改判据，不叠补丁）
1. macro.js 高地威胁改结构距离：own inhibitor/crystal/gate/nexus 任一被敌人贴到 max(950, 射程+300) 即进 invaders/criticalBase/baseEmergency，
   打野因此无条件写 order.defense，并在既有分支里清空 preEpicRally/preEpicEta/visionPit。
2. macro.js preEpic 扩展到 voidgrubs/herald/elemental_dragon，但只给 eta<=600 且 tick>=9000（保首轮清野），大龙/远古仍 1200。
   base.js 早期集结额外要求距集结点<=2600，避免被拉穿半张图。
3. 消费截止：recall.js 两处 preEpic 门槛由 eta<=900&&gold<1200 改成 eta<=700（35s）不看金币；
   base.js 集结分支 eta<=900 即离泉向坑，高金币只在 eta>700 时才允许先消费。
4. vision.js objectiveUrgent（eta<=600、无 900 内敌人）可越过 clearingCamp/farmFirst 走向坑侧眼点，
   且超距时直接 return，不再 clamp 到 596/646 做假放。
5. teamfight.js 爆发收割不再短路 hold/laneDisengage/holdForFarm（仅 GANK 锁定目标例外），
   并要求 hp>=38%、落点安全；force 前核对 victim 附近友军数 >= 局部敌军数。这是 avgD +3.1 的直接回收。
6. closing.js defense.urgent 时直接放弃 gate/crystal 收官，只有 3 人以上阵亡或首个复活>250t 且己方主堡无兵线才允许 nexus race。
7. base.js 满血打野（hp>=65%、有营地、未贴脸）不再进 regroupUntil / spacing 站桩，修 15s 空转与刷野接触率。

## G4 资源前置集结 vs 清野路径抖动（30:01.50 起 206 帧 167 次意图切换）
- 根因：base.js 的 rallyContact 用“1300 内可见敌人>=2”做硬计数，两名敌人距离在 1296~1314 之间抖动，
  每帧在集结/清野之间翻转；jungle.js 的 rallyHold 也用同一判据，被解除后 macro.js 仍每帧重算 preEpicRally，于是立刻重启。
- 修复（通用、无距离对/时刻/英雄硬编码）：接触进入只认 max(720, 敌射程+180) 的威胁圈或 1050 内两人合围；
  1300 只作为脱离带（迟滞），接触 latch 40tick；刚发起集结即遇敌时 120tick 内不重启集结。
  jungle.js 的 hold 解除改用同一进入判据。真实贴脸/合围、抢龙、回防分支未改动，仍即时让位。
- 下一步：若仍有折返，检查 threatened(1050) 与 finishCamp 的边界是否也需要同样的双档迟滞，而不是继续加冷却。

## 验收
- pitOverpullWhileBaseThreat <= 10s/g；avgD <= 6；campContact0-10m >= 58%；missedSmiteInPit <= 1。
- 8:00/15:00/20:00 前坑侧至少 1 颗有效实眼，落点在可行走点（无 clamp 假放）。
- 保留：faults=0、doorBounces=0、missedCsOutOfRange=0、earlyUltSelfCancels=0、base.reset(init)、applySurvivalAndActives、threatens。
- 若 avgD 仍高，下一步查 field 的 flank/zone 分支是否也在 hold 下改写移动，而不是继续收紧 victim。

## BO5#28 → #29（3W-0L，但 pitOverpullWhileBaseThreat 123.5s/g）
- 核对结论：不是集结抖动复发（pitOscillations=0，intentPingPongs 83 主要来自团战），而是**回防被两道门槛锁死**：
  1) recall.js safeToRecall 的资源前 45s 禁回与 o.threatened 都不豁免 defense/criticalBase；
  2) base.js 提前回防分支要求 !threatened，坑口有敌方视野就整条跳过，只能步行回家。
- 本轮修正：safeToRecall 增 urgentHome=defense||criticalBase 豁免这两项（真实打断/技能/兵线判定全部保留）；
  base.js 回防分支去掉 !threatened；jungle.js 复用 macro 的 baseUnderSiege 判据，高地被兵线打时不生成 preEpicRally 并清 rallyHold。
- 第二处：smiteTarget 把坑内可斩杀史诗提到最前（baron/elder/herald/dragon），voidgrubs 与小野优先逻辑不变，修 missedSmiteInPit=2。
- 未动：clearCamp groveInteractionRange 清野、lane-safety 补刀/塔圈、vision 650 取整与 oracle、集结接触双档迟滞。
- 验收：pitOverpullWhileBaseThreat <= 15s/g；missedSmiteInPit <= 1；20m 后拆建筑 >= 12/g；campContact0-10m 保持 >= 60%；faults=0。
- 下一步若仍逛坑：查 defense 置位前 laneAction/postWaveRecall 的早退是否先于回防分支返回，而不是继续放宽 threatened。