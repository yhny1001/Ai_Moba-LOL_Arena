# R1 notes BO5#26
- 本轮P0回防链：base.js 新增 criticalBase/nexus|inhibitor|gate 紧急回防分支（不再被 !threatened 锁死，清 request/pitMode/obj），macro.js 加 baseUrgent 并对 seat1 无条件 defense。
- 资源前60s集合：待观察 order.preEpicRally 接线；本轮先在 vision.js 放开 top 在 visionPit/START_BARON/CONTEST_DRAGON 时进坑区战术眼分支（550/620码钳制下轮核）。
- 捏闪阵亡：survival.js crit 顺序已在 applySurvivalAndActives 前置，回放核对本席占比。
- 保持：CS@10 77→85、autoForecast 补刀、setDeclinedTrade 早退。

# R1 notes BO5#24
- 验证错误修复：tick1545 'inRecast before initialization'（teamfight.js ready 调用链）→ 将 const inRecast/recast 改为 function 声明（提升），消除 TDZ 崩溃，0 faults 目标恢复。
- P0遗留：视野19 vs 36.3、实插14.3：vision.js L79 includes 数组仍排除 top，下轮加 'top' 并限制 clash<=2200/siege/tick>=8000 条件，走向资源点600码内再插。
- G2 sett CS@10=57、wait 61%：base.js L39 laneReach 放宽到 range+400(残血兵) 尚未落地，下轮必改。
- macro L210 pushLane 提前到 tick>=12000、siege 距离放宽到3000，改善20m后拆塔（当前6.7次/局、高地0.2%）。

# R1 notes BO5#23
- 修复验证错误：setDeclinedTrade 曾在定义前使用导致 tick0 语法门失败 → 改为模块级顶部定义 helper，并在 base.js 全部 laneAction/farmAction 早退路径（等待补刀/保持补刀距离/控线安全距离/为射手控线）返回前写入 order.declinedTrade，防止 retainLaneAction 恒 false 被 fight.walk 前压覆盖。
- 本局视野 26 vs 对位 35.6：下一批修 vision.js，让 top 在 river/visionPit 时用 350-550 码局部 ring 布眼并允许 top 买/用 control_ward（真眼≤595 码）。
- 两次大龙节点（1270s/1787s）前 60s 距坑 8485u/2414u：核查 pitRally 是否被 finishCamp/回城分支压住，LOCKED_CONTRACT 后 move 目标应为坑口集结点而非 anchor。
- 已达标保持：CS@10 78.6、泉水 0、前14回城目标 2-4 次一次完成。

# R1 notes BO5#22
- 上轮P0：泉水门口折返25次（G4 sion 22次）→ 已在 recall.js/base.js 修复：nearFountain 不再 fallBack、shop 外圈不再 shelter、retryRecallAt 拉长 300t、purchase 为空时置 leavingShop。
- boots 互斥组 shop.js 修复，消除 G4 两次 boots:exclusive_group 拒单。
- 视野 32.8<40.8：解除 holdForFarm 对插眼全面封锁（仅 600 码内有敌才禁）。
- spacingEntry 收紧至 focus.attackRange+90，加 lastHit 放行与退出迟滞，保 XP≥75%。
- pitRally（START_BARON/CONTEST_DRAGON）优先级高于 crossMapTrade/conversion。
- 资源前 60s 收到集结信号：快速清线后向坑侧河道集结，不再等塔下垫刀。