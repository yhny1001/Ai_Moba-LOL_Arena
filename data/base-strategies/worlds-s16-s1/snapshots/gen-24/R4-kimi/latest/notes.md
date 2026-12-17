# R4 私密复盘（BO5 #25 备战）

- BO5#24 场均死亡9.3、视野24（对位67.7）、20m后拆建筑1.7次；保留recall/survival现有回城与同帧解控链，不再叠改保命阈值。
- 团战只按已就绪技能真实射程索敌，P16不再用Infinity把ADC拉向不可达目标；field/BAIT_TRAP过滤凝滞并消费ccLockTicks/alliedMarksOn。
- PUSH_TOWER锁只记录非major；已可见baron/elder掉血或死亡差>=1且executeTick+60后可立即覆盖推塔，提案附tactic/needTag/anchorSeat。
- bot资源眼只落640码内侧翼/河道点，普通落眼按真眼595、其他645并减5码偏移，不再跨图赶路插眼。
- endPush优先于附近major；拆塔移动目标改为中心外attackRange-4的可输出点，避免guardMove因目的地位于塔中心而持续stop导致零结构施法。健康且远离坑位时preEpicRally阻止回城。
- 下局核对：avgStructureCastsAfter20m、资源前30秒实眼、avgD与unusedActives；若死亡仍高，先回查本次索敌/集结分支而非新增阈值。
