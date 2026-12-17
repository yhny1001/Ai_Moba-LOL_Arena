# B3 notes (BO5 #20 -> #21)

## 事实
- BO5#20 0-3，死亡71（avg 23.7），Gen18->19 改动后 deaths 8->23.7。CS@10 69，wait 48%。
- 根因（教练确认）：base.js 在 laneAction 提前 return 前未写 order.declinedTrade，index.js retainLaneAction 失效 -> 被 fight.walk/f.aa 覆盖成贴脸。

## 本轮改动（Gen20）
- base.js：laneAction 为被动补刀/保持距离类意图时立即 declinedTrade=true；后续赋值不覆盖 true。
- recall.js：前14分钟且血量>=25%时回城被打断后 300tick 再试（防乒乓）。
- comms.js：CROSS_MAP_SYNC 在有 TP/P16 就绪时不被 WAVE_TRAPPED 误拒；跨图推塔提案附 tactic/needTag/anchorSeat。
- teamfight.js：兜底索敌加入 priorityTargets 与被控目标权重。

## 下轮验收
- 死亡/局回到 <=10；CS@10>=80；wait<35%。若死亡未降，下一步审 lane-safety threats(health<0.36 宽条件)与 survival 沉默链。
- 未动：vision.js、threatens、holdStationaryChannel。
