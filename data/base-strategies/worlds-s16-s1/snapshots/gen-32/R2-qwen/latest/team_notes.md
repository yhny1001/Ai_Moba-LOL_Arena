# BO5 #32 G5 赛后复盘 team_notes.md（只读下发五席）

## 一、客观事实核对
- 本局全队通信 1196 次，锁定协同契约 257 次；插眼 126 个，史诗怪刷新前 60s 坑周存活眼位 14 个；大龙节点 1 次，刷新前 60s 大龙坑/上河道己方 2 人；全队携可用闪现阵亡 0 次。
- baron@1553s 前 60s：R1 mid_lane 距 7867u，R2 baron_pit 距 960u，R3 red_base 距 8657u，R4 red_base 距 8139u，R5 baron_pit 距 961u；大龙坑/上河道己方人次=2。
- 召唤师技能未交节点：R2 1046s/1231s/1299s 阵亡未用 smite；R3 123s/699s 阵亡未用 teleport；R5 1325s 阵亡未用 ignite。
- 五席自述 KDA 与插眼数与录像计数一致；五席共同诉求为大龙与小龙刷新前 60 秒提前发信号集合。

## 二、队内共同约定
1. 史诗资源刷新前 60s，已生成 preEpicRally 的席位必须优先于清线、回城、清野；集合信号由打野/辅助发起，目标席位需 ACK，未到必须记录原因与时间戳。
2. preEpicRally 统一使用 {x,y} 点结构，禁止混用 {position,until}；计时、目标与邀请席位分字段保存，任何席位读取前先校验坐标有限。
3. 资源前 45s 河道布控按分工执行：R2/R5 负责坑口与上河道真眼，R1/R3 负责侧翼/入口假眼，R4 保持安全距离补位；0 实眼节点必须停手换边塔，不盲抢。
4. 阵亡前可用召唤师技能需在 survival.js、recall.js、teamfight.js 统一检查：smite/teleport/ignite 按物理可用性进入资源、支援或反打分支，禁止因普通技能 action.cast 占用而吞掉。
5. 下一局 BP 与战术不以本局 KDA 覆盖资源协同优先级；历史必防位与无畏锁池冲突时，优先 Ban 未锁的强开中野、边线单带、后期保排炮台替代。

## 三、下局执行口径
- strongSide=mid，weakSide=top，objectiveFocus=herald_plates_first，teamfightStyle=front_to_back。
- 资源前 60s 先收线再集合，集合点统一走 preEpicRally；0 实眼停手换边塔。
- R2/R3/R5 的 smite/teleport/ignite 预检纳入资源节点清单，逐时间戳复账。
