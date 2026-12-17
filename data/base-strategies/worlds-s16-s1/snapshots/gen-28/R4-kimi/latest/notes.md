# R4 私密复盘（BO5 #28 备战）

- BO5#27：3W-2L，但CS@10=64.4、场均死亡12.8、OOR漏刀1340、视野28.8。优先撤销Gen26互斥补丁，不再叠加等待/回城阈值。
- 已修 fundedReset：postWaveRecall拒绝时继续补刀，禁止fallback强制回城；G4满装与G5 leavingShop 循环是必须复验场景。
- laneAttack不再删除小兵AA、清hold或朝近身敌人走；kiteWave等待点封顶在AA射程内。验收CS@10>=70、wait占比和OOR。
- 满包只允许原位合成，否则先腾格；本局刚买基础件可出售但保留配方预留。目标ShopRejects=0。
- macro用public epic为bot提前1200tick生成动态Baron/Elder集结，base消费；兵线锁对pitContract豁免，防守时取消。vision允许AA冷却帧插眼，bot固定dragon点改为visionPit/preEpicPit。
- 高地侵入者靠近 inhibitor/nexus 结构2600内时直接baseEmergency，不再被majorUrgent抑制；baseEmergency/highGroundInvader时禁止carry截断远线，并清空preEpicRally/preEpicPit/visionPit。复验pitOverpullWhileBaseThreat<=10秒，不伤正常打龙。
- 资源前集结只在90码外移动、90码内停住，远处focus不再逐帧释放集结；G3曾119/120帧立即返回，复验最终move与真实接敌撤退。侧翼/蹲草早退改走finishTick，保留静默删cast并恢复同帧保命。
- 保留QSS cast、Zhonya/Flash instantCast、P01 width18过滤、站桩引导和grounded检查。下局记录最终move/cast而非只看中间order。
