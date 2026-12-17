# team_notes.md — BO5 #20 第3局赛后

## 录像事实核对
- 全队通信1176次，锁定协同契约270次；全队插眼94个，史诗怪刷新前60秒坑周存活眼位9个。
- 本局未发生大龙击杀事件（0次大龙节点）；全队携可用闪现阵亡2次。
- B4时间轴：01:49 REJECT(WAVE_TRAPPED)；01:59-02:04 bot_lane交战（0/1/0，施法4次）；124s@bot_lane阵亡（击杀=R4）。
- B5时间轴：01:38 PROPOSE(GANK)、01:49 PROPOSE(GANK)；B4同刻01:38 REJECT(LOW_HP_MP)、01:49 REJECT(WAVE_TRAPPED)。

## 队内约定
1. 史诗怪刷新前60秒提前收线并发送集结信号；B2+B5双实眼未成立直接换边线塔。
2. 所有龙/巢虫坑B2提前报smite并放宽抢惩距离；未交smite死亡按P0复盘。
3. B4/B5眼只落350-550码可行走点；禁止超距、无效落点与固定全图坐标。
4. WAVE_TRAPPED后B4不得进入bot_lane交战；B5同刻PROPOSE(GANK)必须等待B4 ACK或兵线脱困确认。
5. 前14分钟考核：B3回城≤4、B4/B3/B1 CS@10≥70、经验≥70。
6. 拿龙/先锋后10秒内一路兵线进塔；20后持续核查敌方高地占比与拆建筑，禁止资源后回龙坑、B3被动等刀、B5只保排不拆塔。
7. 可用闪现阵亡逐帧复盘：B4/B5的撤退触发条件、技能未交依据与350-550眼位同帧检查。
8. BP战术板开关必须进入局内代码：teamfight/jungle/macro消费ctx.playbook的teamfightStyle、priorityTargets、seatDirectives、objectiveFocus与earlyObjectiveTrade。
