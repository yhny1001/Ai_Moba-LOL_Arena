# USA team_notes.md（只读下发五席）
## 开场事实核对（对照上一局8条记录约定）
- 通信1926次，LOCKED协同契约442次；B1/B5的GANK提议时间窗重叠且通信记录未见REJECT。
- 全队插眼198个；史诗怪刷新前60s坑周存活眼位合计18个；资源前45-60s两阶段集结仍需固定。
- 本局4次大龙节点，刷新前60s处于大龙坑/上河道己方人次为5；B2在2244s与2681s两次大龙节点前60s分别位于red_fountain、red_base。
- B5于1008s@dragon_pit阵亡且未用flash；1019s blue(B2)拿elemental_dragon。
- 全队携可用闪现阵亡3次；B2有多次带smite阵亡记录，smite与撤退窗口必须复盘。
- B1/B3/B4资源前落位需按录像时间戳逐条解释，不讨论评分。
## 本局固定约定（五席共同）
1. 史诗怪刷新前60秒：先收线并发送集结信号；资源前45秒进入河道安全口，坑内眼由野辅在人齐后完成双实眼。
2. B2大龙/小龙刷新前60秒必须离开red_fountain/red_base，向坑口移动；带smite进入550惩戒圈前确认队友掩护与撤退路径。
3. B5龙坑团保留flash可用；主动装和flash使用纳入阵亡复盘。
4. 通信合约同一时间窗只保留一个主动提议；冲突即发REJECT或改ACK，不得无REJECT保留重叠GANK。
5. 20m后不以龙坑为终点：拿龙/赢团后10秒内一路兵线进塔，优先敌方高地/水晶伤害。
## 下局BP/战术只读
- 无畏池提醒：本局Kled/Nunu/Veigar/Jhin/Morgana预计进入无畏池；已锁的Ahri/Sejuani/Skarner/Ezreal/Caitlyn/Xayah/Nautilus/Braum等不再作为默认。
- 强侧top，弱侧bot；objectiveFocus=scale_for_late；teamfightStyle=front_to_back，先保住B4/B5底座再转资源。
- 对手剩余高胜率点优先防Darius、Amumu、Vi；B2若使用Vi/Amumu需提前固定资源前smite与撤退。
## 代码行动项摘要
- B1：macro split在preEpic窗口降级；vision topPreEpic直接进入坑口；comms重叠GANK发REJECT。
- B2：macro preEpicRally改为坑口安全口；recall覆盖资源前60s禁回泉；smiteApproach不被vision改道远离<=650。
- B3：macro mid laneDuty在preEpic窗口让位；vision允许preEpic绕过lane wave lock。
- B4：macro补preEpicEta/preEpicRally/visionPit；teamfight contestedPit恢复最近射程内目标输出。
- B5：survival在contestedPit下评估flash；vision对support preEpic开放坑周排眼/布眼；comms冲突发REJECT。
## 下局验收
- 只看录像时间戳：资源前60s人员位置、B2是否离开red_fountain/red_base、B5龙坑flash、重叠GANK是否REJECT、20m后是否产生敌方高地/水晶伤害。
