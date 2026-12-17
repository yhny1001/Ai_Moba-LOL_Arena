# R2 私有笔记（BO5#26 → #27 修后单局）

## 本次返修：坑口集结 ↔ 远端营地 两 tick 折返（净位移 421 / 路径 6686）
- 根因不在 base.js 的迟滞，而在 jungle.js：preEpicRally 每 tick 重算，
  `visibleEnemies 1300 内 continue` 会整条跳过 assignment。assignment 一旦缺失，
  base.js 的 `tick < rallyUntil` 分支根本进不去（它写在 `if (order.preEpicRally && ...)` 里面），
  于是命令立刻切到最近的营地，掉视野后又恢复集结 —— 典型的"上游撤销 + 下游迟滞失效"。
- 通用修法（不写死英雄/时间/坐标）：
  1. jungle.js 把已发出的集结点按史诗 id 锁进 rallyHold（上限 900tick），
     每 tick 先复用锁定点，再做"是否新发起"的判定；远处一个敌人不再撤销。
  2. 解除条件改成真实危险：1300 内 ≥2 人，或有人进入 max(720, 攻击距离+180)。
     解除后 rallyUntil = t+120 冷却，避免下一 tick 立刻重新锁定形成新的抖动。
  3. base.js 同步用同一套 rallyContact 判据：迟滞只吃视野闪断，不吃贴脸接触。
  4. defense / criticalBase / hp<=45% 仍在最外层优先，回防与残血不受影响。
- 保留上一轮全部改进：secure/smiteApproach 不被 field 改写、closing 的 alive+1 门槛、
  真眼取整余量、grounded 拒位移、preEpic 的 gold<1200 与近营例外。

## 验收指标
- pitOscillations = 0，且新增：集结期间"两 tick 反向命令"= 0，净位移/路径长度 >= 0.6。
- CS@10 >= 72、campContact0-10m >= 62%、missedSmiteInPit = 0。
- peakUnspentGoldOnDeath <= 2500g；20m 后敌方高地占比 >= 10%。
- 若仍有折返，下一步把 rallyHold 的解除判据与 recall.fallBack 共用同一个 contact 函数，
  避免两处阈值再次分叉。
