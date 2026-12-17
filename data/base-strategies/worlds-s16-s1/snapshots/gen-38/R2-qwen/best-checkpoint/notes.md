# R2 私有笔记（BO5#20 → #21）

## 本局事实
- 3-0 胜，KDA 5.82，CS@10 78.7（对手 65.7），Vis 76（对手 66.7）。
- 硬伤：doorBounces=95（G1 66/G2 29/G3 0）、shopRejects=2（boots 互斥）、pitOverpullWhileBaseThreat=46.3s/g、intentPingPongs=53、peakUnspentGoldOnDeath=13761g。
- G3 946s herald：我在 blue_jungle 距坑 9012u，30s 前才到 mid_lane —— 集合信号没有由我在刷新前 60s 明确发起并锁定，这是口径事实，认。

## 本轮已落地修改
1. recall.js：前 14 分钟非残血打断 retryRecallAt=+300tick；retry 期间非残血且不需泉水回复且无防御任务时直接早退（resetting=false），不再走 shelter 折返。目标 doorBounces 95→<25。
2. shop.js：exclusiveGroups 不再豁免 boots，adapt 冲突判定扩到 [finished,boots]，已有钢靴不会再写第二双鞋。目标 shopRejects=0。
3. vision.js + teamfight.js：field 写 o.visionPitEta；打野在资源前 600tick 内可绕过 threatened 早退落坑周眼，点位过滤 900 内可见敌人 + safeLanding，>600 时写 mem.objectiveWardTarget 持久目标，落眼前统一夹取（真眼 595 / 假眼 645）。目标资源前 30s CHN=0 眼次数归零。
4. jungle.js：majorUrgent（t>=24000 且敌方有阵亡或史诗怪已掉血）豁免 hp>65% 与队友 2000 门槛及 siege/baseOpen 跳过；自家高地 3000 内受袭且不在惩戒斩杀窗口时释放龙坑回防；objectiveFocus 参与资源权重；首轮清野权重 2200→2600 提接触率。
5. comms.js：防御期（defense/criticalBase）不再被龙坑 LOCKED_CONTRACT 压住，改发 PLAN DEFEND_STRUCTURE（低血先 SOS）；PROPOSE 附 tactic（CROSS_MAP_SYNC/WOMBO_ENGAGE/PEEL_CARRY/BAIT_TRAP）、needTag、anchorSeat。
6. teamfight.js：foes 过滤 stasisTicks（别把爆发砸金身），索敌半径按技能射程动态（1650..2600），按 teamfightStyle/priorityTargets/comboRole 调权；满血 primaryEngageSeat/protectedCarrySeat 在被贴脸时也可作为附着/护盾载荷目标。
7. index.js：clearCamp 开头补 camp/camp.hp 空值早退。

## 下局验收口径（自查）
- 资源前 60s：由我（R2）发 START_BARON/CONTEST_DRAGON 并记录时间戳，R5 双真眼；30s 双实眼不足不接团。
- 拿龙/巢虫后 5s 内转塔；20m 后高地受袭先回防再回补，龙坑滞留目标 <10s/g。
- 前 10 分刷野接触率 52%→60%+，优先河蟹与反野后落龙/虫。
- 死亡前未花金币峰值压到 3000g 以下：泉水内一次完成回城+购买，禁止门口乒乓。
- base.js 惩戒分支已确认 smiteTarget 内部对 camp 空值安全（camp?. / camp &&），未加外层 camp 门槛，避免丢失无 camp 时的巢虫斩杀。
