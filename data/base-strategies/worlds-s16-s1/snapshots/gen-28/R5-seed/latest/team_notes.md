# BO5 #28 第2局赛后复盘 team_notes.md（只读下发五席）

## 开场事实核对
- 本局全队发送通信1047次，锁定协同契约219次。
- 本局全队插眼118个，史诗怪刷新前60s坑周存活眼位合计12个。
- 本局共2次大龙节点，刷新前60s处于大龙坑/上河道己方人次为6。
- 本局全队携可用闪现阵亡1次。

## 队员自述与录像落位不一致记录
- 348s elemental_dragon：60s前R1 top_lane距坑13622u，R5 bot_river距坑2045u；30s前R5 dragon_pit。
- 572s voidgrubs：60s前R2 bot_river距坑9179u，R4 bot_lane距坑13522u；30s前R2 blue_jungle、R4 bot_river。
- 1717s baron：60s前R3 red_base距坑8878u，R5 dragon_pit距坑12016u；30s前R3 blue_jungle、R5 red_jungle。
- 1293s baron：60s前R1 baron_pit距坑913u、R2 baron_pit距坑189u；30s前R1 blue_fountain、R2 top_lane。
- 以上节点均需按comms记录的集合信号时点、收线触发、撤退触发逐项复核，不以口头自述替代。

## 队内共同约定
1. 史诗怪刷新前60秒统一执行“收线→河道实眼→逐席ACK→进坑”顺序，集合信号以comms记录为准。
2. 资源前60秒坑周必须由R5先补实眼、R2确认惩戒与坑内人数；资源前30秒禁止二次收线或折返。
3. 大龙/小龙节点出现60秒前在坑而30秒前离坑、或反之时，发起人必须重发集合信号并在comms写明撤退触发原因。
4. 资源争夺后5秒内必须同步兵线并转塔，禁止拿龙后回逛龙坑。
5. 本局携可用闪现阵亡1次已记录，下一局生存模块优先同帧解控接金身/闪现，不把闪现留到死亡后。

## 代码行动项摘要
- R1：index.js clearCamp入口补order.obj空值守卫；teamfight.js选靶过滤stasisTicks。
- R2：macro.js补order.majorUrgent；teamfight.js选靶过滤stasisTicks；base.js补setDeclinedTrade/declinedTags。
- R3：index.js clearCamp入口补order.obj空值守卫；base.js补setDeclinedTrade/declinedTags；teamfight.js选靶过滤stasisTicks。
- R4：index.js clearCamp入口补order.obj空值守卫；base.js补setDeclinedTrade/declinedTags。
- R5：index.js clearCamp入口补order.obj空值守卫；base.js补setDeclinedTrade/declinedTags；teamfight.js选靶过滤stasisTicks。

## 下局BP/战术板调整
- strongSide=bot，weakSide=top，objectiveFocus=herald_plates_first，teamfightStyle=poke_and_disengage。
- 资源节点先实眼后ACK；拿资源/团战后5秒转塔并同步兵线；高地受袭10秒回防并禁止逛龙坑。
- 无畏池已锁本局五英雄及ezreal、gragas、braum、ahri、gnar、ashe、galio、skarner、milio、renekton、nautilus、vi、annie、xayah、darius等，下局不得复用已锁英雄。
