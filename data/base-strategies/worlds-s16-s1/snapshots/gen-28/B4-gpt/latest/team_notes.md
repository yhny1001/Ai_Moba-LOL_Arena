# team_notes.md（BO5 #28 第2局赛后 · quick R4 教练定案）

## 一、事实核对
- 本局全队通信1106次，锁定协同契约225次；全队插眼108个；史诗怪刷新前60s坑周存活眼位合计14个。
- 本局共2次大龙节点，刷新前60s处于大龙坑/上河道己方人次为2；全队携可用闪现阵亡0次。
- 资源前反向节点：348s小龙前60s B1=top_lane距坑13781u、B2=red_jungle距坑8716u；1293s大龙前60s B3=mid_lane距坑7651u、B4=red_jungle距坑8966u、B5=red_jungle距坑8812u；1717s大龙前60s B4=red_jungle距坑9368u、B5=top_lane距坑1804u。
- B2：1113s小龙前60s top_river距坑5703u、30s前mid_lane；1532s小龙前60s top_lane距坑10682u、30s前red_jungle。
- B3：1293s大龙前60s mid_lane距坑7651u、30s前red_jungle；1717s大龙前60s red_jungle距坑3173u、30s前baron_pit。
- 03:03 B5=PROPOSE(GANK)与B4=REJECT(WAVE_TRAPPED)同秒出现；04:03 B5=REJECT(WAVE_TRAPPED)。

## 二、五条队内约定
1. 任何龙/男爵/先锋刷新前60秒，B2与B5先到坑周完成双实眼；前30秒若坑周实眼=0或出现双人反向，直接放弃资源换边塔，禁止先收线后落位。
2. 史诗资源前60秒集合通信由B2发起、B5确认眼位；B1/B3/B4收到集合后先推线再落位，不得反向收线或继续边线补刀。
3. 同秒通信冲突处理：B5 PROPOSE(GANK)与B4 REJECT(WAVE_TRAPPED)不得同秒对冲；B5发起前读取B4兵线状态，B4拒绝时给出替代窗口。
4. 未交smite/TP/净化/QSS/redemption死亡按P0逐条复盘；B2每局资源前清零抢惩距离检查，B5每局主动装预检。
5. 拿首水晶/大龙后10秒内至少一路兵线进塔；20分钟后敌方高地占比<8%按未终结复盘。

## 三、下局BP/战术板
- strongSide=mid，weakSide=bot，objectiveFocus=herald_plates_first，teamfightStyle=front_to_back。
- Ban优先：Camille、VelKoz、Smolder、Ambessa。
- 执行：B2+B5资源前双实眼先占坑周；资源前30s实眼=0或双人反向即换边塔。

## 四、代码行动项摘要
- B1：teamfight.js L59补stasis过滤；index.js L16-L20资源前60s不得被order.hold/action.cast阻断落位。
- B2：index.js L25-L55补smite抢惩分支；macro.js L54-L56补objectiveFocus与pitRally。
- B3：macro.js L54-L56把objectiveFocus与资源前集合写入order；index.js资源前允许提前落位。
- B4：macro.js L37-L38 pitFor接入objectiveFocus/earlyObjectiveTrade；base.js L28 declinedTrade不得跳过安全补刀。
- B5：index.js L5 applySurvivalAndActives在撤退/龙坑接团前调用；macro.js L54-L56补pitRally优先级。
