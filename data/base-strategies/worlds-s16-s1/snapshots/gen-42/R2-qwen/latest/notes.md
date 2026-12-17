# R2 私有笔记（BO5#27 → #28）

## 本局事实
- 3W-2L，但 avgD 8.4（上一轮 5.3），pitOverpullWhileBaseThreat 37.2s/g，campContact0-10m 49.5%（上轮 56），missedSmiteInPit=4。
- G1 赵信 30:11 满血站桩 15.4s（等待队友 308t），旁边就有野怪 → 不是视野抖动，是 spacing/regroup 分支在满血打野身上生效。

## 本轮外科修正（只改判据，不叠补丁）
1. macro.js 高地威胁改结构距离：own inhibitor/crystal/gate/nexus 任一被敌人贴到 max(950, 射程+300) 即进 invaders/criticalBase/baseEmergency，
   打野因此无条件写 order.defense，并在既有分支里清空 preEpicRally/preEpicEta/visionPit。
2. macro.js preEpic 扩展到 voidgrubs/herald/elemental_dragon，但只给 eta<=600 且 tick>=9000（保首轮清野），大龙/远古仍 1200。
   base.js 早期集结额外要求距集结点<=2600，避免被拉穿半张图。
3. 消费截止：recall.js 两处 preEpic 门槛由 eta<=900&&gold<1200 改成 eta<=700（35s）不看金币；
   base.js 集结分支 eta<=900 即离泉向坑，高金币只在 eta>700 时才允许先消费。
4. vision.js objectiveUrgent（eta<=600、无 900 内敌人）可越过 clearingCamp/farmFirst 走向坑侧眼点，
   且超距时直接 return，不再 clamp 到 596/646 做假放。
5. teamfight.js 爆发收割不再短路 hold/laneDisengage/holdForFarm（仅 GANK 锁定目标例外），
   并要求 hp>=38%、落点安全；force 前核对 victim 附近友军数 >= 局部敌军数。这是 avgD +3.1 的直接回收。
6. closing.js defense.urgent 时直接放弃 gate/crystal 收官，只有 3 人以上阵亡或首个复活>250t 且己方主堡无兵线才允许 nexus race。
7. base.js 满血打野（hp>=65%、有营地、未贴脸）不再进 regroupUntil / spacing 站桩，修 15s 空转与刷野接触率。

## G4 资源前置集结 vs 清野路径抖动（30:01.50 起 206 帧 167 次意图切换）
- 根因：base.js 的 rallyContact 用“1300 内可见敌人>=2”做硬计数，两名敌人距离在 1296~1314 之间抖动，
  每帧在集结/清野之间翻转；jungle.js 的 rallyHold 也用同一判据，被解除后 macro.js 仍每帧重算 preEpicRally，于是立刻重启。
- 修复（通用、无距离对/时刻/英雄硬编码）：接触进入只认 max(720, 敌射程+180) 的威胁圈或 1050 内两人合围；
  1300 只作为脱离带（迟滞），接触 latch 40tick；刚发起集结即遇敌时 120tick 内不重启集结。
  jungle.js 的 hold 解除改用同一进入判据。真实贴脸/合围、抢龙、回防分支未改动，仍即时让位。
- 下一步：若仍有折返，检查 threatened(1050) 与 finishCamp 的边界是否也需要同样的双档迟滞，而不是继续加冷却。

## 验收
- pitOverpullWhileBaseThreat <= 10s/g；avgD <= 6；campContact0-10m >= 58%；missedSmiteInPit <= 1。
- 8:00/15:00/20:00 前坑侧至少 1 颗有效实眼，落点在可行走点（无 clamp 假放）。
- 保留：faults=0、doorBounces=0、missedCsOutOfRange=0、earlyUltSelfCancels=0、base.reset(init)、applySurvivalAndActives、threatens。
- 若 avgD 仍高，下一步查 field 的 flank/zone 分支是否也在 hold 下改写移动，而不是继续收紧 victim。

## BO5#28 → #29（3W-0L，但 pitOverpullWhileBaseThreat 123.5s/g）
- 核对结论：不是集结抖动复发（pitOscillations=0，intentPingPongs 83 主要来自团战），而是**回防被两道门槛锁死**：
  1) recall.js safeToRecall 的资源前 45s 禁回与 o.threatened 都不豁免 defense/criticalBase；
  2) base.js 提前回防分支要求 !threatened，坑口有敌方视野就整条跳过，只能步行回家。
- 本轮修正：safeToRecall 增 urgentHome=defense||criticalBase 豁免这两项（真实打断/技能/兵线判定全部保留）；
  base.js 回防分支去掉 !threatened；jungle.js 复用 macro 的 baseUnderSiege 判据，高地被兵线打时不生成 preEpicRally 并清 rallyHold。
- 第二处：smiteTarget 把坑内可斩杀史诗提到最前（baron/elder/herald/dragon），voidgrubs 与小野优先逻辑不变，修 missedSmiteInPit=2。
- 未动：clearCamp groveInteractionRange 清野、lane-safety 补刀/塔圈、vision 650 取整与 oracle、集结接触双档迟滞。
- 验收：pitOverpullWhileBaseThreat <= 15s/g；missedSmiteInPit <= 1；20m 后拆建筑 >= 12/g；campContact0-10m 保持 >= 60%；faults=0。
- 下一步若仍逛坑：查 defense 置位前 laneAction/postWaveRecall 的早退是否先于回防分支返回，而不是继续放宽 threatened。

## BO5#29 → #30（3W-0L，avgD 2.0，CS@10 79.7，missedSmiteInPit=0）
- 事实核对：三局 lastDeath 的 unusedSummoners 都是 smite（不是 flash），且都发生在 top_lane 而非坑内 → 不是抢惩失败，
  是“惩戒只对野怪出手”的既有设计；本轮不动 smiteTarget（已达 missedSmiteInPit=0），避免把坑内优先级改坏。
- 真硬伤两处：①携闪阵亡的落点判据太窄——survival.js 只算 toward(-400) 一个反向点，被墙/塔圈/safeLanding 拒绝就直接不交闪；
  recall.js fallBack 把 retreat/fountain 当闪现 targetPos（常 >400 码）写进 action.cast，引擎拒收还堵住 E/W/Q 逃生。
  改为 16 方向 400 码候选 + isWalkable/safeLanding 过滤 + 离敌/塔净空评分，recall 改写 instantCast，无合法落点就不写 cast。
- ②首个 baron 无 respawnTick：macro.js L64 与 comms.js 的 preEpic 提案都只读 respawnTick，eta=Infinity → 刷新前 60s 既无 preEpicRally 也无集合信号。
  两处统一改 respawnTick ?? spawnTick ?? nextSpawnTick（past 值被 eta>=0 过滤，不会误集结）。
- 未动（已达标的不要改坏）：vision 取整/oracle、shop control_ward、smiteTarget 坑内史诗优先、集结接触双档迟滞、
  recall 阈值（CS@10 79.7 与 campContact 56% 的取舍本轮先不叠加，避免重演 Gen28 的过度收紧）。
- 验收：携闪阵亡 0；baron/herald 首刷前 60s 有 preEpicRally + 一条 PROPOSE；faults=0；CS@10 >= 78；missedSmiteInPit <= 1。
- 下一步：若前 10 刷野接触率仍 <60%，再单独给 jungle 的 homeUpgrade 加 !firstClear && !clearingCamp 门控并用同 seed 验证 CS 不降。

## BO5#30 → #31（3W-0L，avgD 3.7，CS@10 72，missedSmiteInPit=0，faults=0）
- 先核对教练 P0，两条与源码不符，本轮不按它改：
  1) “base.js 未定义 smiteTarget”——实际定义在 base.js L533-L546 并 module.exports，坑内史诗优先已在 #28 修好，missedSmiteInPit=0，不动。
  2) “pitRally 未消费 order.preEpicRally/preEpicEta”——base.js L136-L144 已直接读这两个字段（含 eta<=700/900 门控），不是 request-only。
  3) 五次“阵亡未交 smite”节点（1063/1300/2137/2667/2916）与 #29 结论一致：惩戒只对野怪出手，且 lastDeath.unusedSummoners 恒为 smite，非坑内漏惩。
- 本轮只改两处经代码核实的问题：
  ① vision.js L70 的 preEpic 只读 respawnTick，首刷/not_spawned 时 eta=Infinity → objectiveUrgent 不触发，坑侧提前落眼缺失。
     改为 respawnTick ?? spawnTick ?? nextSpawnTick，与 macro.js L64 / comms.js L106 / jungle.js L87 同口径；spawning/alive 判据与 650 取整未动。
  ② closing.js L309-L311 defenders = recent(lastSeen) + 可见守军，同一 seat 被重复计数（2 人→4 人），
     together<defenders+2 几乎恒真，act 长期走 stage 并在 120 码内 stop → G2 44:33 起 28.4s、G3 55:48 起 23.6s 无新施法且净掉血。
     改为按 seatId 去重；并加保护：守军已在我射程+HERO_RADIUS+120 内时不再干等，落到集火/拆建筑分支。
- 未动（达标或本轮不叠加）：smiteTarget、集结接触双档迟滞、recall/survival 的 Gen29 阈值（CS@10 已从 79.7 掉到 72，先不再收紧）。
- 验收：G2 44:33 / G3 55:48 无新施法时长与净掉血下降；8:00/15:00/20:00 前 600tick 内出现 WARD 且落点距坑<=650；CS@10 不低于 72；faults=0。
- 下一步：若 CS@10 仍 <78，先审 Gen29 recall.js/survival.js 的保守阈值（而不是再加新分支），用同 seed 对比刷野接触率。

## BO5#31 → #32（3W-1L，avgD 3.3，CS@10 78.3，missedSmiteInPit=3，peakUnspentGoldOnDeath=5964g）
- 先核对教练五条假设：
  1) “base.js L69 未接入 preEpicRally”不成立：L136-L139 已直接读 order.preEpicRally/preEpicEta（eta<=700/900 门控），macro.js L56-L75 也在生成，不改。
  2) “index.js L102-L109 惩戒只对普通 camp”不成立：base.js L104-L110 每帧对 camp 调 smiteTarget，L533-L546 已把坑内可斩杀史诗提最前，不改。
  3) 5964g 未花：G4 六格已满（death_dance/steelcaps/cleaver/trinity/sterak/GA），不是回城被 preEpic 锁死的单一原因；
     真正可花的是 Lv9+ 500g 药剂（满格也能喝）。shop.js L206-L229 未展示，本轮不盲改，下轮先读该段再决定是否补 elixir 兜底。
- 本轮只改两处经代码核实的问题：
  ① base.js L210-L221：pitMode==='peel' 一票否决进坑惩戒接近，且闪惩只覆盖 pitMode==='steal' + gap<=975 + 必须绕路。
     遥测“史诗死亡时惩戒就绪、距坑 550~1400”正好落在这两个排除口。改为：peel 阶段若 camp.hp<=2.2*smiteDamage 仍进圈；
     闪惩放宽到任意 pitMode、gap<=950 且 camp.hp<=2*smiteDamage，落点 425 码（gap-425<=525<550）且 isWalkable。
     hp>22%、gap<=1400、urgentEpic、smiteApproach 屏蔽 field 全部保留，不改 smiteTarget 与斩杀优先级。
  ② vision.js wardBlocked：o.pitMode 无条件禁插眼，preEpic 走到坑口后 pitMode 置真 → 坑侧实眼永远补不上（G2/G3/G4 的 0 眼节点）。
     只给 vision() 传 pitSetup=true 放宽 burn；clearWard 仍用旧判据（避免 burn 期被排眼路径拽出坑），
     contestedPit/peel/steal/secure 与 800 内可见敌人过滤全部保留。
- 未动：集结接触双档迟滞、recall/survival 阈值（CS@10 已回到 78.3，不再叠加）、closing 去重与 3 人转线阈值（需先读 L121-L145 完整段）。
- 验收：missedSmiteInPit<=1；史诗前 600tick 内出现 WARD 且距坑<=650；pitOverpullWhileBaseThreat 不上升；CS@10>=78；faults=0。
- 下一步：读 shop.js L206-L229 确认满格药剂兜底，再读 closing.js L121-L145 复核 need=Math.max(3,alive+1) 的 3 人终结阈值。

## BO5#32 → #33（3W-2L，CS@10 68.6↓9.7，avgVis 44.4，missedSmiteInPit=1，peakUnspentGoldOnDeath=4034g）
- 自查 Gen30→31 的三处改动（base.js/vision.js/specialists.js）：base.js 的 peel 进圈+闪惩放宽有效（missedSmiteInPit 3→1，G5 pitOsc=1 待观察），保留不动。
  回归来自 vision.js：
  1) 我自建的 preEpic 没有 macro.js 的 tick>=9000 门控，elemental_dragon spawnTick=6000 → eta<=600 在 4:30 就点亮 objectiveUrgent，正撞首轮清野；
  2) L117-L120 的 objectiveUrgent 一票越过 firstClear/clearingCamp/farmFirst，允许 2200 码步行插眼。
  证据：G3 CS@10=51(opp 73)、campContact 45.9%、vis=84（远高于其余四局 26/35/43/34），G4 CS@10=64、contact 56.7%。
  修正：非 baron/elder 的 spawning 需 tick>=9000（与 macro 同口径）；步行插眼分支加硬守卫 clearingNow=firstClear||clearingCamp，
  已在射程内(<=600)的眼位仍照常放，坑侧提前布控与 Gen31 的 pitSetup 放宽全部保留。
- 第二处（教练 Suggestion#1 核实成立）：shop.js L178 只筛 respawnTick!==undefined，首刷 grubs/herald/baron 为 not_spawned 只有 spawnTick，
  真眼窗口永不生成；L186 还要求 >1 空格。改为 respawnTick ?? spawnTick ?? nextSpawnTick + Number.isFinite，空格要求降为已有的 includes(null)。
  这对应 G3 05:52、G4 09:29、G5 16:18 等首刷前 0 实眼节点。购买顺序/互斥组/makeRoom 未动。
- 未动（本轮不叠加）：base.js smiteTarget 与 peel 进圈阈值、recall/survival 阈值、closing 去重、comms preEpic（L104 的 !c 限制确有可能压提案，但需要 activeContract 样本先验证）。
- 验收：CS@10 >= 76 且 campContact0-10m >= 62%；首刷史诗前 1800tick 内出现 control_ward 购买；史诗前 600tick 坑侧 WARD 仍在；missedSmiteInPit <= 1；faults=0。
- 下一步：若 comms 仍无 R2 主动 preEpic 提案，用 tick=22800 + activeContract=GANK 片段验证 L68 早退，再决定是否放行非坑合约。

## BO5#33 → #34（3W-1L，CS@10 77.5，avgVis 46.3，missedSmiteInPit=0，unusedActives=4 全在 G1）
- 先核对 Gen31→32 自身改动是否复发：vision.js 的 tick>=9000 门控 + clearingNow 硬守卫有效（CS@10 68.6→77.5、campContact 66.6%），
  shop.js 的 spawnTick/nextSpawnTick 真眼窗口保留（vis 44.4→46.3）。基准分下降但 BO5 队内指标全面回升，本轮回滚这两处会重演 Gen31 的 CS 崩盘，故不动。
- 教练 Suggestion#1 核实成立：index.js L191-196 的 ambushHoldFire/flankAt/zoneAt 分支 `delete cast/instantCast` 后直接 return action，
  **完全绕过 finish 里的 applySurvivalAndActives**。G1 xin_zhao 2/10/7、unusedActives=4(mercurial_scimitar)、peakUnspentGoldOnDeath=1804g 就落在这条早退上。
  修正：return 前补 applySurvivalAndActives + guardMove/guardCasts（保留蹲伏不被 vision/clearWard 抢动作，仍不走完整 finishTick）。
- 教练 Suggestion#2 核实成立：survival.js L108 外层 nearFoe(<=900)/shot/twr/threatened/eff<65% 会挡住 need。
  skarner R 是压制（只有 qss_cleanse 能解），控制来源可能在 900 码外或未进视野。改为 hardCc(cc||charm||fear) 独立触发，
  softCc(root<70%/sil<45%) 仍需 inFight；只加 !order.secure 与 !order.nearFountain 两道硬保护，cleared→canItem/canFlash 同帧链路不变。
- 未动（本轮不叠加）：base.js peel 进圈/闪惩阈值（missedSmiteInPit=0）、smiteTarget 斩杀优先级、集结双档迟滞、
  recall/survival 的 Gen29 闪现 16 方向落点、closing 去重、vision/shop 的 Gen32 门控。
- 未采纳：Suggestion#3 的 P01 普攻飞弹过滤（threatens 来自只读 SDK combat-geom，本地无法核实其是否已过滤，先不改四处调用点）；
  Suggestion#4/#5 的 0 眼停手与消费回城（会直接压 CS@10 与坑口集结，且 team_notes 的 0 眼底线已由 vision pitSetup 覆盖，需先取眼数切片）。
- 验收：unusedActives=0、阵亡未花峰下降；CS@10>=76、campContact>=62%、missedSmiteInPit<=1、faults=0 不变。
- 下一步：若仍有带主动装暴毙，用 G1 死亡前 10tick 切片核对 order.ambushHoldFire/zoneAt 与 mercurial 冷却，再查 fieldTarget 分支的 guardCasts 是否删掉 ITEM_ACTIVE。

## BO5#34 → #35（3W-0L，CS@10 70↓7.5，avgVis 57↑10.7，missedSmiteInPit=0，peakUnspentGoldOnDeath=2574g）
- 自查 Gen32→33（index.js/survival.js）：unusedActives 4→0、unusedActiveItems 全空，蹲伏分支补 applySurvivalAndActives 与硬控独立解控**有效，保留不回滚**。
  CS@10 77.5→70 与 avgVis 46.3→57 同时发生：视野/真眼窗口（Gen32）换来的插眼步行占了刷野时间，本轮不再收紧 vision/shop（回滚会重演 Gen31 的 CS 崩盘），
  改从「到点站桩」这条纯浪费的时间里把 CS 拿回来。
- 核实成立①（X-Ray 直接归因 base.js:144）：三局各 120tick 零动作 idle（31737/23429/9176），intentTag 全是资源前45秒坑口集结，hpLost=0、casts=0。
  L144 在 dist<=140 时无条件 stopMove，与 L116 注释「eta>15s 可先清近身营地」自相矛盾。
  修正：新增 rallyFarm（到点 + eta>300 + camp.hp>0 + !epic + !threatened + gap<=1200）时**不进集结分支**，落到既有 camp 分支清野；
  eta<=300 或无营地仍照旧 stop（60s 落位契约不破）。这同时回收 campContact 63.7% 与 CS@10。
- 核实成立②（消费回城）：recall.js L23 在 eta<=700 且 hp>=25% 时无条件禁回城，且 base.js L138 的 gold<1200||eta<=700 会把高金币直接押到坑口 → G3 带 2574g 死。
  两处同口径开一个窗口：gold>=1200 且 eta>420（21s > 160tick 回城+返程）时允许消费；eta<=420 一律离泉向坑，不改 urgentHome 豁免与真实打断判定。
- 新增 heroes/poppy.js（核心池唯一无专精英雄）：E 只在 wallBehind(P25, 击退300) 或残血+友军时冲，W 在 420 内出现 velocity>22 的突进/两人合围时开grounding，
  Q 按 velocity 提前量瞄准并 clip 到 430（两段爆同一区域），R 只做斩杀或 1200 码驱逐解围。specialists.js 同步登记。
- 未采纳：P01 普攻飞弹过滤（threatens 在只读 SDK，无法核实是否已过滤，四处调用点先不动）；0 眼停手（会直接压 CS@10，pitSetup 已覆盖坑侧布控）。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先与 peel 进圈/闪惩（missedSmiteInPit=0）、vision/shop 的 Gen32 门控、集结接触双档迟滞、macro L284 高地清 preEpicRally。
- 验收：三局 idle 窗口消失（同 tick 有 清野 cast）；CS@10>=76 且 campContact>=66%；peakUnspentGoldOnDeath<=1500；avgVis>=55；missedSmiteInPit<=1；faults=0。
- 下一步：若 CS 仍 <76，再量化 vision 步行插眼占用的 tick（而不是降阈值），考虑只给 objectiveUrgent 加「往返<=400tick」预算。

## BO5#35 → #36（3W-0L，avgD 4.7，CS@10 70，missedSmiteInPit=0，faults=0）
- 核心硬伤（代码核实，非猜测）：ammo 英雄的子弹数在 self.mana（lolChampions.graves.synergy 明写「self.mana 为当前子弹 0..2」），
  但 teamfight.js L206 的 aa() 与 index.js L311 都读 h.resource → 格雷福斯（核心池 3 pick，winRate 0.33）普攻门恒假、
  且每帧把已写好的 AA 删掉。两处统一改 !(h.mana || h.resource)，与 ready() 的 ammo 口径一致；其余判定不动。
- 新增 heroes/graves.js：E 只做「保持 ar-60≈365 间距 / 脱离近战圈 / 空弹装填」的 12 方向 425 落点搜索
  （isWalkable+safe+落点 300 内不得有敌人，孤立残血除外），绝不 0 距离贴脸；Q 优先撞墙即爆否则按 velocity 提前 14tick；
  W 先保命近视贴脸刺客再进攻；R 只在斩杀/有友军/被贴脸（自带 300 后跃）时出手。
- 新增 heroes/elise.js：人形 E 结茧走 shot()（拦截+小兵阻挡校验），Q 只在目标当前血>40% 时放（当前生命百分比），
  W 按 detonationTicks=12 提前量并 clip 到 950；蜘蛛形（125 射程）只在残血/被控且有友军时进，d>420 或残血被合围立刻变回人形。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、peel 进圈/闪惩、vision/shop 的 Gen32 门控、集结双档迟滞、rallyFarm。
- 验收：graves 局 castsTargetingEnemyHeroes 与 AA 出手数明显>0（不再 0 普攻）；Q 命中率从 99/350(28%) 回升；
  elise/graves 无 0-hit 技能循环；CS@10>=72；missedSmiteInPit<=1；faults=0。
- 下一步：若 graves 仍低输出，取死亡前 20tick 切片核对 E 落点是否被 safe()/order.hold 拒绝，而不是放宽 crowd 半径。

## BO5#36 → #37（3W-1L，KDA 9.89，CS@10 66，missedSmiteInPit=0，peakUnspentGoldOnDeath=5253g）
- 先自查 Gen34→35：那次只改 team_notes.md（只读，被回滚），基准分下降不是我的代码回归；本轮不回滚 Gen33/34 的 vision/shop/survival 门控。
- 核实成立①（X-Ray 归因 base.js:147）：三局仍各 120tick 零动作 idle（22286/25016/23688），intentTag=资源前45秒坑口集结。
  Gen34 的 rallyFarm 只覆盖 1200 内营地，到点无营地就 stop+hold。本轮：rallyFarm 半径 1200→1800 且要求 safeFarmPath；
  仍无营地时用坑口 1800 内最近的安全兵线补刀填窗口（rallyFill，不置 hold，让 vision 继续布眼），eta<=300 照旧站定，60s 契约不破。
- 核实成立②（teamfight.js L672）：坑内 diver 每 tick 重排且无 tie-break，两个敌人都在 650 圈时 fieldTarget 两帧互换 →
  G1 8818/G2 38587/G3 27939/G4 33494 的 22~40 次两帧反向。改为按 pit.id 锁存 mem.pitDiver，目标死亡/离开 650/换坑才释放，
  并用 seatId+id 做确定性排序。pit burn 的 smite/committed/volley 判据一行未动（missedSmiteInPit=0 保住）。
- 核实成立③（recall.js L281 与 safeToRecall L24 口径不一致）：postWaveRecall 无条件拦 preEpicEta<=700 的回城，
  没有复用 gold>=1200 && eta>420 的消费例外 → G2 带 5253g 死。两处现已同口径；eta<=420 仍一律离泉向坑。
- heroes/skarner.js 几何修正：R(P21,direction,center:self) 原来 targetPos=自己脚下（方向退化），改为瞄 prey 位置；
  W(P06,targeting:self) 原来传敌方 unitId，改为 self 施法；Q 加 activeUntil 守卫，empower 3 刀未打完不重复掘石。阈值全部保留。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、peel 进圈/闪惩、vision/shop 的 Gen32 门控与 clearingNow 守卫、集结接触双档迟滞。
- 未采纳：shop 满包 makeRoom 卖件买真眼（makeRoom 实现段未展示，盲改可能卖掉 build 组件）；vision 窗口 600→1200（会重演 Gen31 的首轮清野崩盘）。
- 验收：三段 120tick idle 降到 40tick 内且同 tick 有补刀/插眼；四局两帧反向次数明显下降；peakUnspentGoldOnDeath<=2000；
  CS@10>=72、campContact>=60%、missedSmiteInPit<=1、faults=0。
- 下一步：若 idle 仍在，取 rallyFill 为空时的切片核对 order.safeFarm 是否把坑口兵线全判危险，而不是再放宽 eta 门槛。

## BO5#37 → #38（3W-0L，CS@10 79，avgD 1.0，missedSmiteInPit=0，faults=0，但 intentPingPongs=66）
- **致命格式伤**：Gen36 的 rally 改写在 base.js 留下一个多余 `}`（展示版 L178），整文件解析失败。
  本轮删除该行并重写整段，提交前逐行数过 if/{} 配平（142/143-148/152-160/161-177 各自闭合）。
- 两帧反向根因（G1 23579-23698 turns=75、G2 23536-23655 turns=113）：rallyFarm 依赖“当前在坑口 260 内 + jungle 返回 camp”。
  一旦向营地迈步，jungle 的候场 hold/视野导致 camp 消失 → rallyFarm=false → 集结分支反打回坑 → 下一 tick 又清野。
  修正：候场清野只在**未到坑口**（rallyDist 300~2400）的路上一次性锁存；进入坑口 300 内立刻 rallyFarmedKey=rallyKey，
  本窗口不再为营地离坑。这样无论 jungle 的 hold 如何切换，坑口内都只剩“站定/补刀”两个稳定态。
- rallyFill 改用坑口 300/900 双档迟滞（rallyNearPit）+ 目标 id 锁存，候选收紧到自身 1200/坑 1500，避免追刀走出小圈就反打。
- heroes/sejuani.js：E 门槛 1→4 层 frost（synergy 明写 4 层，E 54/154）；W 第一段是瞬时锥形，提前量改按 P02 弹速 75 的一半且上限 6tick，
  落点超锥形就回退到当前位置（W 129/621）。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、peel 进圈/闪惩、vision/shop 门控、集结接触双档迟滞、macro 高地清 preEpicRally。
- 未采纳：canSiege 无 cover 拆塔（turretDeaths=0，无兵线只有 20% 伤害，先不动）；vision lead 600→1200（会重演 Gen31 首轮清野崩盘）。
- 验收：语法门通过；G1/G2 该窗口每 20tick intent 切换 ≤1；坑口 idle 有补刀/插眼；CS@10>=78、campContact>=58%、missedSmiteInPit<=1、faults=0。
- 下一步：若结构数仍 15/g，先取 20m 后 canSiege 为假的切片核对 structureCover 定义，再决定是否给 baronBuff 开有限窗口。

## BO5#38 → #39（2W-3L，avgD 6.8，CS@10 74.4，missedSmiteInPit=2，peakUnspentGoldOnDeath=7189g）
- 自查 Gen37→38（base.js 候场重写 / sejuani / macro）：pitOscillations=0、两帧反向从 75/113 降到 32/40/39，坑口候场重写**有效不回滚**；
  死亡上升集中在 rek_sai(11)、lee_sin(11)，这两局都是被 fieldTarget 拉进低血交战，不是集结分支。
- 核实成立①（teamfight.js L646-648）：commitGate 只写在 victim 第二 disjunct，第一 disjunct 完全不看血量/落点，
  随后 force 清掉 hold/avoidTrade → 低血打野被 open carry 强拉。改为整个 find 的硬门槛（GANK 锁定目标例外），
  force 前再断言 hp>=30%（peel 30~38% 仍可执行，不影响保排）。
- 核实成立②（base.js L237 早于 L242）：低血 recall 的 return 在惩戒进坑之前，22%~35% 血区间永远回城；
  且 peel 门槛 2.2*smite 太窄。新增 smitePull（jungle+smite 就绪+epic+550<gap<=1400+hp<=6*smite+hp>22%）挡住该 return，
  peel 门槛放宽到 6*smite 或 contestedPit。闪惩 425 落点校验与 smiteTarget 优先级一行未动。
- 核实成立③（base.js L168 金币门槛）：baron/elder 的 45s 落位被 gold>=1200 推迟到 21s。改为 major 默认 eta<=600 即离泉向坑，
  只有 safeToRecall 为真且 eta>480 才允许先消费一次；早期史诗（虫/先锋/龙）保持旧口径不动，避免压 CS@10。
- 新增 heroes/vi.js（G5 唯一无专精，28/5/11 却只拆 3 建筑）：R 只锁可跟进的后排/残血（满血高甲前排不押），
  Q 蓄力保持引导并按 velocity 提前 4tick 释放、只在射程外且有友军时起手，E 两层充能卡在 attackCooldown 里重置，W 被动不主动放。
- 未动（避免与 team_notes 冲突/避免重演 Gen31）：macro 760 / jungle 1150 的 staging 半径（队内约定 760，教练建议 1200-1350 相冲，先不改）、
  vision/shop 门控、集结接触双档迟滞、rallyFarm/rallyFill 锁存。
- 验收：avgD<=4；missedSmiteInPit<=1；baron 前 45s intentTag 为坑口集结而非清野/回城；CS@10>=74；vi 局 R 命中/结构数上升；faults=0。
- 下一步：若仍带 smite 阵亡，取死亡前 20tick 切片核对 smitePull 是否被 urgentEpic 或 pitMode 拒绝，而不是继续放宽血量。

## BO5#39 → #40（0W-1L，CS@10 54↓20.4，campContact 74%，20m 后敌高地时间 0%，携 smite 阵亡）
- 自查 Gen38→39：commitGate 硬门槛与 smitePull/peel 放宽保留（avgD 6.8→5.0，missedSmiteInPit 0），不滚回。
  CS 回归的可疑口是候场补刀 rallyFill：它把打野从自家营地拉到线上，且没有次数上限（farm 42%/trade 39%，CS@10 只有 54 而 campContact 74%）。
  本轮按教练 #4 收紧：jungle 只在 1200 内没有自家存活营地时才候场补刀，且每个 rallyKey 最多 3 刀（rallyFillShots），坑口 300/900 双档迟滞与 id 锁存不动。
- 核实成立①（S16.2 自回归）：base.js 集结分支与 recall.postWaveRecall 都不读 closing-core。
  两处统一消费 inspect(ctx)：zeroThreatTicks>0 && onEnemyHighGround 时 base 清 preEpicRally/preEpicEta/rallyPlan/rallyFillId（落到既有拆建筑分支），
  postWaveRecall 直接 return（不再 fallBack→recall）。20m 后 21s 免费窗、敌高地 0% 就是这条。
- 核实成立②（emergency smite）：base.js 只对 jungle 当前 best camp 调 smiteTarget，camp 为空/远端/被 rally 改写时整帧不扫其他可斩杀目标。
  新增全局扫描（monsters 中 hp<=smiteDamage 且 dist<=smiteRange 的最低血量目标），保留 smiteTarget 的坑内史诗优先；
  男爵/远古在 1600 内或其刷新前 300tick 时只为史诗保留惩戒，避免清野把抢龙惩戒烧掉。
- 核实成立③（comms 少人盲区）：preEpic 提案只过滤 hp>0，22:55/30:14 那种 1 实眼、多人阵亡也发 WOMBO_ENGAGE。
  保留队内约定的 60s 信号本体，但 tactic 只在「2500 内>=2 名 40% 血以上友军 + 坑侧 900 内己方实眼」时才带 WOMBO_ENGAGE，否则只发 VISION_SWEEP 集合信号；
  零威胁免费窗内直接 pingFallback，不再用未刷新史诗抢高地。
- 未动（达标不改坏）：smiteTarget 斩杀优先级、peel 进圈/闪惩、vision/shop 门控、集结接触双档迟滞、macro 760/1000 staging（队内约定）。
- 验收：CS@10>=72 且 campContact 不降；20m 后零威胁窗内 intentTag 为拆建筑而非坑口集结/回城；携 smite 阵亡节点旁有可斩杀野怪时必交惩；faults=0。
- 下一步：若 CS 仍 <72，量化 trade 39% 的来源（amumu Q 28/93 命中）而不是再放宽集结半径。

## BO5#40 → #41（2W-2L，CS@10 78，avgD 4.8，missedSmiteInPit=1，pitOscillations=1，intentPingPongs=144）
- 自查 Gen39→40：rallyFill 收紧（3 刀上限 + 1200 内无自家营地）+ closing-core 免费窗 + 全局惩戒扫描**有效**：
  CS@10 54→78、campContact 74%→53.8% 但 CS 达标、20m 后敌高地 0%→4.4%、missedSmiteInPit 2→1。不回滚。
- 逐条核对教练 P0：
  ① macro 760 锚点：preEpicRally 只在 eta∈[0,1200]（刷新前）生成，男爵尚未存活，760 不在活的 955 攻击圈内；
     且 team_notes 明写 staging 760 为队内约定。**本轮不改 760**，jungle 的 alive 分支本来就是 1150。教练该条假设不成立。
  ② 低血漏惩成立：base.js smitePull 与进坑惩戒都卡 hp>22%，22% 以下整帧走 recall.fallBack。
     新增 finishPull（史诗 hp<=2*smite 且 gap 550~950，闪现可进圈）豁免两处血量门槛；其余（1400 上限、6*smite、闪惩 425 落点校验）不动。
  ③④ 坑内分裂成立：jungle 本地 threats/enemiesAtPit 与 teamfight 的 carry||seat2 筛选不同源。
     两处统一接 inspectPit（带 typeof 守卫，SDK 缺失时回落本地账单）：shouldTurnAndFight && !inCommitFinishWindow → peel + primaryFocusId；
     inCommitFinishWindow/COMMIT_FINISH/UNCONTESTED_BURN/BURN_WITH_ZONER → burn；steal 仍最高优先。
     teamfight 的 pitFoes 并入 pitBreachers（全职业冲坑），bookFocus 优先于 mem.pitDiver 锁存，卡口只派 zonerSeatId。
  ⑤ 两帧反向成立：jungle 每 tick 用瞬时 d/respawn 重算 weight，无 best 锁存。新增 bestLock（非史诗、hp>0、d<=attackRange+220 时 -1500），
     首轮清野与 invited(-20000)/epic(-16000) 优先级不受影响。
  ⑥ comms 成立：L68 早退 + preEpic 块的 !c 限制，使推塔/GANK 合约期间 R2 永远发不出 60s 集合信号。
     新增 junglePreEpic 例外（baron/elder 且 eta<=900）绕过早退；推塔分支内按 preEpicKey 每节点发一次带 anchorSeat 的提案；
     非坑合约也允许走原 preEpic 块。WOMBO_ENGAGE 的 2 人+实眼门槛保持不动。
- 未动（达标不改坏）：smiteTarget 斩杀优先级、全局惩戒扫描与男爵保留、vision/shop 门控、集结接触双档迟滞、rallyFarm/rallyFill 锁存、macro 760。
- 验收：missedSmiteInPit=0；pitOscillations=0 且 G1/G2/G3 那三个窗口的两帧反向消失；baron 刷新前 60s 有带 anchorSeat 的 START_BARON 提案；
  CS@10>=78、campContact>=55%、faults=0。
- 下一步：若 G4 33:07 那种 10.7s 站桩仍在，取该窗口切片核对是 rally stop 还是 order.hold 下的 flow 短路，而不是先改 760。

## 提交修复（attempt-0 语法门）
- 静态门报 jungle.js:217 [no-const-assign]：Gen40 新增的 bestLock 迟滞用 `weight -= 1500`，但 weight 仍是 const。
  只把该行声明改成 let，锁存判据（非史诗 + hp>0 + d<=attackRange+220）与其余权重项一字未动。
- 其余 Gen40 改动（inspectPit 同源坑道账单、finishPull 临死惩戒、comms junglePreEpic 例外）保持原样，待冒烟通过后按 #41 验收项复核。