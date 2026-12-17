# R2 私有笔记（BO5#25 → #26）

## 认账（录像事实）
- 1W-3L；doorBounces 121（G1=61/G3=22/G4=38）；高地受袭逛龙坑 289.1s/g；20m 后拆建筑 0.8 次、高地占比 0.3%。
- 1286s baron_pit 阵亡 smite 未交，1288s 大龙被拿；missedSmiteInPit=2（死亡时距离 550~1400）。
- 男爵 0-5（G4）：comms 的 attempted 是永久 Set，一次被拒后同一 baron id 永不重提。
- 回归自查：Gen24 我把 preEpicRally/defense 门槛叠了太多层，反而泉水 latch 与 defense 判定互相打架，benchmark 31.54→24.49。这轮只做减法+门槛校正，不再堆补丁。

## 本轮改动（逐条对应教练 P0）
1. recall.js：shopVisit latch 只在 atShop(<=140) 或超时释放，删掉 shopRadius+40/+120 环带；leavingShop 只在离开 560 圈后清；safeToRecall/postWaveRecall 在 preEpicEta<=900 且 hp>=25% 时禁回城。
2. base.js：smiteRange 600→550（引擎真值）；urgentEpic 放宽（steal/contested/hp<=12×smite/major 掉血）；进坑门槛 500<gap<=1400，低血抢惩 hp<=4×smite 且不再要求视野内有敌人；保留 hp>22% 底线避免送头。
3. comms.js：attempted Set→Map，120tick 可重试，掉血大龙或 2 人以上敌方阵亡直接绕过 → 解除男爵 0-5 死锁。
4. macro.js：高地被超级兵/炮车打水晶/抑制塔/门牙时打野强制 defense；defense/criticalBase 时清 preEpicRally+preEpicEta+visionPit；preEpicRally 生成前先排除基地受袭；拿到男爵 buff 的打野直接进入 convert（拿龙转塔）。
5. shop.js：真眼窗口改为按 public.epics.respawnTick 动态生成 + 正在被打的史诗即时窗口；金币>=2500 也允许喝药剂（峰值 11069g 未花）。
6. teamfight.js：ally 目标不再只收残血，WOMBO_ENGAGE/dive_backline 下的 primaryEngageSeat 与 PEEL_CARRY 的 carrySeat 满血也接护盾/位移。

## 下局验收指标
- doorBounces <=10；missedSmiteInPit=0；PitOverpullWhileBaseThreat <=60s/g。
- 大龙刷新前 45s 距坑 <=1150u（除高地紧急）；男爵 bouts→kills 转化 >=40%。
- 保持 CS@10>=78、avgVis>=90、faults=0、pitOscillations=0。
- 若 CS@10 再跌，先删 base.js 进坑放宽的 12×smite 项，只留 steal/contested/掉血 major。
