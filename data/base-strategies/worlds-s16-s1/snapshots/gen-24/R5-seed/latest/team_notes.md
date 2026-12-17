# BO5 #24 第3局赛后复盘会 team_notes.md（只读）

## 开场事实核对
- 全队通信1040次，锁定协同契约181次。
- 全队插眼98个；史诗怪刷新前60s坑周存活眼位合计8个。
- 本局2次大龙节点；baron@1315s、baron@1730s刷新前60s，大龙坑/上河道己方人次均为0。
- 全队携可用闪现阵亡4次。
- R2 baron@1315s前60s在red_jungle距坑4426u；baron@1730s前60s在red_jungle距坑2527u；多次未用smite。
- R3 1204s@mid_lane击杀=B4，未用召唤=[flash,ghost]，当时金币523。

## 本局客观问题
1. 资源前落位为0：两次大龙刷新前60s大龙坑/上河道无人，R2被red_jungle清野锁在远端。
2. 视野未转化为资源控制：总眼98个不等于坑周实眼，资源刷新前60s坑周存活眼仅8个。
3. 保命资源浪费：全队携可用闪现阵亡4次；R3 1204s有闪有鬼步未交。
4. 打野惩戒节点缺失：R2多次可用smite未使用，资源争抢前置条件不足。

## 队内共同约定
1. 史诗怪刷新前60秒全员收线并发集结信号；R2/R5提前45秒到坑口，真眼按600码内可执行点布置。
2. 资源前60秒禁止进入远端野区或远线；R2不得被red_jungle清野锁住，R5不得只做普通路眼。
3. 被贴脸或低血时先解控再交闪/金身/屏障；R3不得再节省可用闪现。
4. baron/elder可开时START_BARON允许覆盖PUSH_TOWER长锁；契约退出距离与进入距离分离。
5. 下局BP先处理剩余绝活，赛前检查preEpicRally、smite、flash三处代码闭环。

## 下局执行
- strongSide=bot，weakSide=mid；objectiveFocus=dragon_soul_first；teamfightStyle=front_to_back。
- R2/R5资源前45秒先占坑；R3带闪并优先自保；R4保持下路线权转小龙。
- R2在major pit掉血或死亡差>=1时不再被order.siege跳过；R5资源前60秒读取public.epics。
