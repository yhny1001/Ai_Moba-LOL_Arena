# R1 notes BO5#32 (after #31)
- 复查确认教练假设#1成立：macro.js top 在 5:00 首龙前被 preEpicPit=dragon 误触发龙坑集结（G2 tick5846/G3 tick5702 反转）。修：top 仅对 baron/voidgrubs/herald 触发 preEpicRally，dragon 需 objectiveFocus 含 dragon 才放行。
- 教练假设#2成立：base.js 集结分支 dist>85 落空后下 tick 走 collectAt（接线过河）造成 118tick/119 次反转（8939/9110/8968/17451/34571）。修：到达 85 内 stopMove 保持集结 intent，不再回落 laneAction/collectAt。
- 保持：applySurvivalAndActives/clearWard/vision 主链、lane-safety quickLh 补刀豁免、vision 坑侧眼（本轮 Vis 28>23.4）。
- 待验证：G2/G3 CS@10 回升、资源前集结窗口 reversal 下降；CS@10 仍 43.8 的主因是 2-10m wait 50%，下轮再收窄 base.js L319 avoidTrade 级联。

# R1 notes BO5#31 (after #30)
- 教练核验属实：macro.js 坑位映射 bug——蓝方 voidgrubs/herald 用距离比较会误选 dragonPit；改为显式映射 baron/voidgrubs/herald→baronPit，*dragon→dragonPit。
- base.js pitRally 窗口 600→900，且在 laneAction 早退（L244）前插入 preEpicRally 集结优先分支（waveCrashed 或 laneAction 为等待/保持距离类 tag 时走坑向汇合点），修资源前60s距坑 9287-13115u。
- vision.js top 坑侧眼触发纳入 o.preEpicPit && preEpicEta<=600，wardBlocked 的 visionPit 例外同样扩展。
- 待验证：四个时间戳节点距坑显著下降、CS@10 回升；若集结分支吞掉尾刀则收紧 waveCrashed 条件。

# R1 notes BO5#30 (after #29)
- CS@10 57（G2 camille 35）：lane-safety L533 keepSpacing 加 AA+27 内 last 补刀豁免（hp>=0.34 且落点安全），直接 farmAttack 补刀优先于拉开距离。
- recalls0-14m 4.7：recall.js 早段门禁拦截阈值 25%→45%，hp<45% 直接放行回城，避免残血滞留漏兵。
- 教练 P0 preEpicRally：macro.js 对 top/mid 生成 preEpicPit/preEpicEta/preEpicRally（eta<=1200tick 最近史诗，坑向己方基地 1150u 汇合点）；base.js pitRally 并入 preEpicEta<=600，无 request 时走 preEpicRally（修 baron@2048s 距坑 7125u）。
- 待验证：CS@10 回 70+、recalls<=3、资源前 60s 距坑下降；若补刀豁免增加塔下死亡则收紧 health>=0.34。

# R1 notes BO5#29 (after #28)
- 自查回归：CS@10 71.4→63（G2 sett 35），wait占比54%。修 lane-safety quickLh：近战上单 hp>=0.38、可补兵在AA+27内且敌不在其attackRange+43内时允许补刀，缩小keepSpacing触发面。
- recalls0-14m=6.0：recall.js fallBack 低血分支此前绕过 nextEarlyRecall 预算，现加 tick<16800 && tick<nextEarlyRecall && hp>=25% && !criticalBase 时改走塔后等待/继续移动，不发recall。
- 落实队伍行动项：index.js clearCamp 补 !camp||!camp.hp 守卫；teamfight.js foes 过滤 stasisTicks 目标。
- 待验证：CS@10 回到70+、回城≤3；若G1/G3补刀未升则回退quickLh阈值。

# R1 notes BO5#28 (after #27)
- P0回防扩圈：macro.js invaders 2600→3600、criticalBase 1800→2400，并新增己方 inhibitor/gate/nexus 1500码内有敌即 criticalBase（止血高地受袭滞留龙坑33.2s/局）。
- 资源前0眼：vision.js wardBlocked 对 holdForFarm/path_to 的拦截加 o.visionPit 例外（hp>=45%、无cast、非threatened），R1 top 可在巢虫/男爵前45秒做坑周实眼。
- flankAt 抖动：index.js flankAt 覆盖加 80码/20tick 迟滞 + lanePhase 补刀目标在AA+60内时不覆盖（G3 camille 40次两tick反转、19.6s站桩）。
- 低血留线：base.js stayForWave 无药下限 0.20→0.35、有药 0.15→0.28，keepWave 0.30→0.32（前14回城4.2→目标≤3、死亡6.2下降）。
- 团战目标锁：teamfight.js enemy 选择加 mem.targetLock 300tick 锁定，减少 intentPingPongs。
- 保持：CS@10 85、泉水0折返、faults 0、setDeclinedTrade 早退链。
- 待办：lane-safety spacing 迟滞（Sion/Camille 两tick反转仍有残留）、preEpicRally 消费链。

# R1 notes BO5#27 (after #26)
- 上次提交因 recall.js patch 搜索串不匹配被拒 → 本轮 recall.js 直接整文件重写，含前14分钟回城冷却 nextEarlyRecall(90s) 与早段阈值上调（healthy crashed 2200/2800、非healthy 1800/2400、homeUpgrade 需 gold>=2400 或崩溃残血），目标 recalls0-14m<=3。
- P0回防链：teamfight.js field() 开头硬门禁 defense/criticalBase 清 zoneAt/flankAt/fieldTarget，pit 分支加 !defense && !criticalBase；index.js flankAt/zoneAt/fieldTarget 分支加同样门禁，杜绝 pitOverpullWhileBaseThreat 105.9s/局。
- 对线主动性：base.js BOUNCE_IN/SLOW_PUSH 控线分支加 !trade && !commit && !execute 门禁，防止斩杀/换血窗口被囤线吞掉（目标 trade>=8%、wait<=45%，CS@10>=70）。
- 视野：vision.js threatened 拦截改为仅500码内有敌才禁插，非support危险距离降到500，目标每局前14分钟实眼4-6颗。
- 待办下轮：preEpicRally + TP 前60秒落位分支（2112s 捏TP 教训）；20m后 front_to_back 禁 split/collectLane 锁边。

# R1 notes BO5#26
- 保持：CS@10 85、泉水0折返、faults 0、setDeclinedTrade 早退链。
