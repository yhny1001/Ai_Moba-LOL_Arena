# team_notes.md（BO5 #22 第5局赛后下发，只读）

## 事实核对
- 本局全队通信1464次，锁定协同契约316次；全队插眼134个；史诗怪刷新前60s坑周存活眼位23个。
- 本局共3次大龙节点；刷新前60s处于大龙坑/上河道己方人次为3；全队携可用闪现阵亡1次。
- 01:40-01:45 B4/B5均参与bot_river交战，B4为0/0/1、B5为1/0/0；01:43同时记录B4 PROPOSE(GANK)与B5 REJECT(WAVE_TRAPPED)。

## 队内共同约定
1. 史诗资源刷新前60秒：B2+B5双实眼成立且坑周存活眼≥2，B3/B4先收线再到坑；未成立直接换边塔，不裸团。
2. 20分钟后大龙/远古龙只要视野内掉血或敌方减员≥1，B2先报惩并进坑，B4/B5从侧后方同步；任何推塔契约不得压过START_BARON。
3. B4前10分钟CS<70或B3经验<70时不进入资源团；B4先完成安全线清/回补，B5负责补视野并记录。
4. 所有主动装与商店互斥组每局前预检清零；可用闪现阵亡按P0复盘，水银/净化放action.cast，金身/闪现放action.instantCast。
5. 25分钟后高地/门牙优先于空龙坑；拿龙/先锋后10秒内一路兵线进塔，20后敌方高地占比<8%视为未终结，禁止资源后回龙坑。

## 下局BP/战术板
- 必防对手绝活：Fiora、Lissandra、Zac、Gwen、Camille、Jinx/Nautilus强开组合。
- 高胜率体系：B1 Gnar/Aatrox/Ornn弱侧抗压，前10硬保经验，拿龙后边线进塔；B2 Sejuani/Vi/Amumu容错开团，资源前B2+B5双实眼成立再接；B3 Orianna/Ahri/Annie清线先动，不作唯一中轴；B4 Xayah/Ezreal/Jinx弱侧补发育，14分钟后随队转中；B5 Milio/Lulu/Braum保排，先主动装快捷键与商店预检，再随B4抱团推进。
- 下局优先验收：B4 CS@10与实插眼；B3经验出席率与14后被动等刀；B2未交smite与泉水折返；全队20后敌方高地占比。

## 代码行动项
- B1：修正teamfight.js硬1650回退；base.js早退前补declinedTrade；截断/全球支援前先判laneHoldReason。
- B2：资源节点大龙/远古龙视野内掉血或敌减员≥1时强制报惩进坑；vision.js资源前插眼防抖；资源前45秒禁止非残血消费回城。
- B3：teamfight.js按就绪技能动态seekRange；资源前60秒双实眼成立时关闭earlyWaveLock；清线后立即转坑。
- B4：vision.js bot分支先检查o.request/o.lanePhase/o.waveCrashed；base.js laneHoldReason不得跳过塔下安全补刀；teamfight.js加入ccLockTicks优先与protectedCarrySeat载荷。
- B5：survival.js拆hardControl与softControl并闭环主动装；vision.js按control_ward=600、runic_compass/stealth=650分射程；teamfight.js友军选取纳入primaryEngageSeat与protectedCarrySeat。
