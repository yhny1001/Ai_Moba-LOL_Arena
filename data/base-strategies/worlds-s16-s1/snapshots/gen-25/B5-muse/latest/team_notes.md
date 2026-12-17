# team_notes.md｜BO5 #25 第4局赛后 R4 教练定案

## 开场事实核对
- 全队通信2067次，锁定协同契约449次。
- 全队插眼202个；史诗怪刷新前60s坑周存活眼位合计15个。
- 共5次大龙节点；刷新前60s处于大龙坑/上河道的己方人次合计1。
- 全队携可用闪现阵亡1次。
- 上一局笔记提取约定沿用：资源前30秒双实眼与落位不成立则换边塔；未交smite/闪现/净化死亡按P0复盘；B2报惩、B3/B4保闪现、B4/B5主动装预检；B4泉水折返必须清零。

## 录像时间戳问题
- 1288s前60s：B1=mid_lane、B3=red_base、B5=red_base；大龙坑/上河道己方仅1人次。
- B2：319s@dragon_pit未用smite；670s@dragon_pit未用smite；1176s@baron_pit未用smite；1385s@dragon_pit未用smite。
- B3：1729s@baron_pit阵亡，未用flash、barrier，金币2080。
- B2/B5：2208s@baron前60s B2=top_river、B5=blue_base；3066s@baron前60s B2=blue_base、B5=top_river。
- B4与B5连续阵亡记录未用召唤=[]。

## 队内共同约定
1. 史诗刷新前60秒，B2+B5先同向完成双实眼；B1/B3/B4收线后向同一坑周靠，人员与眼位不得反方向。
2. 双实眼与落位不成立立即换边塔；不接反方向团，不空逛坑周。
3. B2在龙坑内惩戒可用时必须报惩并执行；未交smite死亡按P0复。
4. B3/B4保闪现；有屏障/治疗/净化的席位在龙坑接团前检查可用状态并报读。
5. B4/B5主动装与召唤预检每局开赛前清零；连续阵亡未用召唤逐条回放。
6. B4前10分钟先保安全补刀和经验，泉水折返与低血无兵线回城清零；B5跟队做视野，不抢C位补刀。
7. 14分钟后有龙/男爵窗口时，laneDuty让位于prepPit；B2+B5同向，B1/B3按线权先动。
8. 拿龙/男爵后10秒内一路兵线进塔；20分钟后敌方高地占比<8%视为未终结。

## 下局BP与战术约束
- 无畏池已锁：aatrox、gragas、vel_koz、senna、morgana等本队本局使用英雄不可再选；Caitlyn、Gwen等也在已锁池。
- 对手必防绝活：Fiora、Zac、Pyke、Lissandra、Caitlyn、Gwen；Caitlyn/Gwen已锁池时，Ban位优先处理Fiora、Zac/Pyke、Lissandra。
- 体系转向：中单强侧先动，B4弱侧自保；资源目标优先先锋/镀层，避免无视野硬接早期龙团。
- 团战执行：front_to_back，B2+B5先同向双实眼，B3清线先动，B1弱侧抗压后靠，B4只打安全输出位。

## 代码待办总览
- 所有席位检查宏：majorSoon必须接线为order.prepPit/order.visionPit，并在资源前关闭不必要laneDuty。
- 所有席位检查base.js早退：return laneAction前必须赋值order.declinedTrade。
- B2：base.js提前扫描龙坑史诗怪，smite就绪且进入550码直接报惩；macro/vision必须设置大龙/小龙prepPit与visionPit。
- B3/B4/B5：survival.js把contestedPit/epic加入召唤与主动装触发条件，保证可用保命技不会因阈值过窄未交。
- B4：recall.js打断后前14分钟非残血重试拉长；base.js回防直接recall分支改为带resetting锁的fallBack。
