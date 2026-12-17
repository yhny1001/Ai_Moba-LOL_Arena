# R1 notes BO5#22
- 上轮P0：泉水门口折返25次（G4 sion 22次）→ 已在 recall.js/base.js 修复：nearFountain 不再 fallBack、shop 外圈不再 shelter、retryRecallAt 拉长 300t、purchase 为空时置 leavingShop。
- boots 互斥组 shop.js 修复，消除 G4 两次 boots:exclusive_group 拒单。
- 视野 32.8<40.8：解除 holdForFarm 对插眼全面封锁（仅 600 码内有敌才禁）。
- spacingEntry 收紧至 focus.attackRange+90，加 lastHit 放行与退出迟滞，保 XP≥75%。
- pitRally（START_BARON/CONTEST_DRAGON）优先级高于 crossMapTrade/conversion。
- 资源前 60s 收到集结信号：快速清线后向坑侧河道集结，不再等塔下垫刀。