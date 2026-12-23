# BO5 #44 修复记录
## 本次修复（G4赛后教练评审）
1. teamfight.js 近战威胁判断：删除transformedUntil门禁，所有attackRange<350的近战英雄都会触发meleeDanger，正确进入kiteOut撤退
2. teamfight.js 撤退否决逻辑：仅当队友控制技能实际可覆盖威胁来源位置/目标时才否决撤退，避免远处队友有控就硬留送头
3. survival.js P01普攻过滤：复用isDodgeable判断，普通攻击飞弹（line+width<=18）不再触发屏障/治疗/闪现等保命技能浪费
4. index.js 龙坑清怪逻辑：UNCONTESTED_BURN、BURN_WITH_ZONER状态且非TURN_AND_FIGHT时也触发clearing，不再仅COMMIT_FINISH才输出；同步过滤P01普攻避免停手
5. jungle.js 无 contested 时pitMode写入：满血UNCONTESTED_BURN也设置pitMode='burn'，确保非瞬秒窗口持续输出
6. macro.js 高地回防优先级：highGroundEndPush优先于criticalBase，门牙健在且无敌人攻击nexus时最多派1人回防，避免全队被拽回断送终结节奏
7. recall.js 控制守卫回城判断：增加背包已有控制守卫检查，避免带眼反复回城浪费经验与时间
## 验收目标
- 死亡数从平均8降到≤5
- 前14分钟回城次数≤3，经验出席率≥70%
- 资源前60s自主转点到位率100%，坑周存活真眼≥1个
- 高地终结零泉水折返