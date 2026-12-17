# R4 私密复盘（BO5 #23 备战）

- 本轮先修 teamfight.js 的就绪技能动态索敌：`ready()` 必须在 `inRecast/recast` 初始化后调用，避免 Ashe 多英雄 smoke 在 tick 6400 触发 TDZ。
- 上局 CS@10=61.2、漏刀 outOfRange=1759；对线安全动作在早退前写入 declinedTrade，禁止 fight.walk 覆盖补刀站位。
- 泉水 doorBounces=43：补给阈值收紧并增加 leavingShop 滞回；下局目标 <=5。
- 大龙/远古龙掉血后立即进入 comms 与 jungle 高优决策，objectiveFocus 参与权重；资源前继续执行 60s 收线集结与龙向眼位。
- 保持 survival 同帧解控/金身/闪现、595/645 插眼射程及 finished -only 装备互斥，不做无关重写。
