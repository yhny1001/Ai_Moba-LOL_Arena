# team_notes.md（第3局赛后·只读下发五席）

## 开场事实核对
- 上一局 team_notes.md 共提取8条记录约定；本局按录像逐条核对资源前实眼、前10分钟CS/经验、团前金币与主动装、大龙坑落位、TP/净化/惩戒节点。
- 本局全队通信2047次，锁定协同契约395次；插眼232个；史诗怪刷新前60s坑周存活眼位合计20个。
- 本局共5次大龙节点，刷新前60s处于大龙坑/上河道己方人次为5；全队携可用闪现阵亡5次。

## R1队员自述
- R1(top, vayne)：KDA 31/9/5，插眼38；自查base.js/comms.js资源落位与撤退触发；诉求为史诗怪刷新前60秒提前发信号集合。
- 录像事实：R1阵亡2035s@bot_lane未用flash；baron@1855s前60s位置mid_lane、距坑8359u，30s前red_base。

## R2队员自述与教练追问
- R2(jungle, sejuani)：KDA 10/5/16，插眼38；自查base.js/comms.js资源落位与撤退触发；诉求为史诗怪刷新前60秒提前发信号集合。
- 录像事实：R2阵亡1063s@bot_river未用smite、1300s@baron_pit未用smite、2137s@bot_river未用smite、2667s@baron_pit未用smite、2916s@blue_jungle未用smite。
- 代码事实：R2 base.js L103-L109在smite可用时调用module.exports.smiteTarget，但base.js L1-L120未见该函数定义；R2 macro.js生成preEpicRally，但base.js L68-L70的pitRally只接request intent，未消费order.preEpicRally。

## R3/R4/R5录像事实
- R3阵亡268s@top_river、415s@bot_river、560s@top_river未用teleport、644s@top_river、815s@top_river、932s@top_river未用teleport。
- R4通信SOS=52；阵亡1023s@mid_lane未用cleanse、1349s@mid_lane未用cleanse。
- R5自述KDA 0/11/14，插眼75；历史待修项含未花金币峰5071g与主动装暴毙1次。

## 队内约定
1. 史诗怪刷新前60秒：R2先发集结与惩戒状态，R5在坑周补实眼，R1/R3/R4按录像时间戳收线并进入大龙坑或上河道；刷新前30秒坑周双实眼为0时改为换边塔或先停手，禁止盲抢。
2. 进坑抢惩与接团期间，R2报惩并记录未交惩tick；进坑人员保持550码惩戒圈，大龙掉血后按满编接团响应。
3. 携可用闪现/净化/传送阵亡后次一帧回放并标注未交原因；R1/R2/R3/R4/R5节点逐条对录像时间戳。
4. 资源前45至60秒不以清野、推塔或非残血回城锁死集结路线；真实威胁圈才解散集结。
5. 团前清空未花金币峰并预检主动装；QSS/净化同帧解控后再开金身/闪现，并过滤P01普通攻击飞弹与stasisTicks>0目标。
