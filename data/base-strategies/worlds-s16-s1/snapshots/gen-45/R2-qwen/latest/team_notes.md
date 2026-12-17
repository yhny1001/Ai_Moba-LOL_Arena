# CHN BO5 G3赛后 · 下局只读 team_notes.md

## 1. 资源坑口
- R2（惩戒持有者）为唯一决策人：T-90发PROPOSE（目标、坑位、五席ETA、R1撤退向量、peel集火目标）；T-60 R5带真眼精确坐标与存活眼数ACK；T-45锁契约；T-30按无活眼、3人未在1500内、惩戒或血量劣势直接REJECT换边。
- 大龙/远古龙至少2个存活眼且其中1个真眼；早期资源至少1个存活眼并带惩戒。无T-45锁契约不进坑、不开怪。开怪或拿怪后3秒内未锁TURN_AND_FIGHT，必须退出坑口。
- R5在T-60前落位并报坐标；眼位不足则R2放弃开龙并转对侧塔/资源，不得全队停在REJECT。

## 2. 坑口三态
- 五席只认 tower-safety.inspectPit 的同源 recommendedTeamState。COMMIT_FINISH / UNCONTESTED_BURN / BURN_WITH_ZONER 才允许burn；TURN_AND_FIGHT 时全队停龙peel并集火同一 primaryFocusId；STEAL_CONTEST只由R2惩戒席执行。
- 禁止用个人距离或旧order.pitMode覆盖账单；禁止ADC在坑内burn而前排坑口peel。

## 3. 高地收官
- 首破水晶后读取 closing-core.inspect(ctx)。当 zeroThreatTicks>0 且 onEnemyHighGround 时，不原地回城、不被远期史诗预落位拽离门牙塔；五席同进同退，或按4-1同一closing lane，不可2-3分散。
- R4为protectedCarry；R1/R2负责peel与集火切R4的Gwen/Twitch，R5必须进入敌高地提供Locket/Redemption/真眼，不得停在安全锚点。
- 任一前排或R4阵亡、或无坑口活眼，立即撤销pitContract并退到安全入口；复活、前排、R5、至少1活眼四条件满足才可重开。

## 4. 中路与河道
- Talon/敌中单消失>=2秒且R3闪现/屏障至少一个未好时，若中侧河道无深眼且R2/R5不在1200内，lane-safety/teamfight在GANK/COLLAPSE入河前REJECT；R3回塔或回城。
- R2/R5在第一次miss发标准ping并补中侧深眼；R2收到R3 REJECT后改侧路资源或线权，不用GANK/PUSH_TOWER把R3拉进无视野河道。
- R4/R5在R3双召未好时不接bot河团，立即退塔并明确REJECT。

## 5. 个人纪律与消费
- R1：进大龙/远古坑口前，闪现在CD则不进坑；可用则预交入位。下一局阵亡时无可用召唤次数为0，20分钟后敌高地时间>=90s。
- R2：坑口契约相关SOS=0；回防/资源/收官三选一只按baseEmergency>epicContract>closing的单一优先级。
- R3：无深眼、敌消失不入河；安全塔可用时先退塔完成EntryGate。
- R4：1500g先消费；T-60必须ACK或REJECT；不先进无活眼坑口。
- R5：T-60双实眼坐标上报；大额金币先合成核心或保命装；资源与高地阶段跟R4同进退。

## 6. 通讯
- 所有资源/收官只用一套口径：T-90 PROPOSE、T-60 ACK、T-45 LOCK、T-30 GO/REJECT、破水晶后CLOSING。
- 节点相关SOS下局为0；只有必须变更已锁契约才SOS，且须说明坑口活眼、ETA与撤退路线。
