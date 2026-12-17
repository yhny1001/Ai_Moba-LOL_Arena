# R1 notes BO5#27 (after #26)
- 上次提交因 recall.js patch 搜索串不匹配被拒 → 本轮 recall.js 直接整文件重写，含前14分钟回城冷却 nextEarlyRecall(90s) 与早段阈值上调（healthy crashed 2200/2800、非healthy 1800/2400、homeUpgrade 需 gold>=2400 或崩溃残血），目标 recalls0-14m<=3。
- P0回防链：teamfight.js field() 开头硬门禁 defense/criticalBase 清 zoneAt/flankAt/fieldTarget，pit 分支加 !defense && !criticalBase；index.js flankAt/zoneAt/fieldTarget 分支加同样门禁，杜绝 pitOverpullWhileBaseThreat 105.9s/局。
- 对线主动性：base.js BOUNCE_IN/SLOW_PUSH 控线分支加 !trade && !commit && !execute 门禁，防止斩杀/换血窗口被囤线吞掉（目标 trade>=8%、wait<=45%，CS@10>=70）。
- 视野：vision.js threatened 拦截改为仅500码内有敌才禁插，非support危险距离降到500，目标每局前14分钟实眼4-6颗。
- 待办下轮：preEpicRally + TP 前60秒落位分支（2112s 捏TP 教训）；20m后 front_to_back 禁 split/collectLane 锁边。

# R1 notes BO5#26
- 保持：CS@10 85、泉水0折返、faults 0、setDeclinedTrade 早退链。
