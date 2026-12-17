# R2 私有笔记（BO5#22 → #23）

## 认账（本局事实）
- 2W-3L，avgDeaths 5→10.2（+5.2/g）：上轮 Gen20→21 的激进阈值（远端 reinforce/engage 放宽）是嫌疑源，本轮不再叠加放宽。
- doorBounces 204（G4=64/G2=53/G1=49/G5=38）为全队最高，红线 20。
- missedSmiteInPit=1：资源死亡时 smite 就绪但人在 550~1400 码外。
- 20m 后拆建筑 3.8 次/局，拿资源后转塔太慢。

## 本轮改动（先修崩溃，再止血）
1. teamfight.js【P0 崩溃】：`inRecast/recast` 上移到 foes/索敌之前；engageReach 改为只用 skills.rank/CD/charges/recastUntil 直接算 readyReach，
   彻底不在第 56 行调用 ready()（ready 闭包引用后声明的 inRecast 会 ReferenceError）。索敌上限仍保持 2600，不做跨图放大（上轮死亡回归教训）。
2. recall.js：shopVisit 只在 recovering 时置位且 120tick 超时；进圈 <=shopRadius+40 或超时立即清 latch；
   普通购买 op 不再置 shopVisit；needsFountainRegen 的环带返回加 !leavingShop 前置。目标 doorBounces <20。
3. base.js：urgentEpic（steal/contestedPit/hp<=5×smite/敌方减员的 baron-elder-dragon）进坑阈值放宽到 1800；
   抢虫分支泛化为所有 epic 且 hp<=2×smite、1200 码内。惩戒 550 安全下限与 smiteTarget 未改。
4. vision.js：新增 trinketWard（stealth/farsight 且有 charges），oracle_lens 不再被当成假眼；无 item 且非 trinketWard 不发 WARD；
   control_ward 600 / 假眼 650 / farsight 1200（未放到 4000，避免超远插眼白给）。
5. macro.js：majorConvert（男爵 buff/siegeBuff/减员>=2/公开 baron-elder 已死）时 siege 半径 2200→3400（不用 4200，防越塔送）。
6. comms.js：crossCapable 统一 canRespond/trapped，持有 P16 跨图技能时不再 WAVE_TRAPPED 误拒。

## 下局验收
- 多英雄 smoke 通过（tick1200 无 TDZ）；doorBounces ≤20；missedSmiteInPit=0；avgDeaths 回到 ≤6；CS@10 ≥75。
- 拿龙/巢虫后转塔（siege 3400 生效），20m 后拆建筑 ≥6 次/局。
