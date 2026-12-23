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

## BO5#44 → #45（3W-1L，G4 45.61m 8/3/20，CS@10 56，peakUnspentGoldOnDeath 2281g）
- 回答教练「先改哪一项」：先改**带钱消费 + 站错坑**这两项 100% 在我手上的账，惩戒仍只按坑内斩杀窗验收（393/1082/2037 三帧都是 mid_lane/bot_river 的普通战斗，把惩戒当逃生解释死亡是错的口径，本轮不动 smiteTarget/finishPull）。
- 核实成立①（站错坑，macro.js preEpic）：旧代码把 baron/elder 无条件排在候选首位，且不排除 status==='alive'，
  于是小龙先刷时我仍拿到 baron_pit 的 rally（G4 1439/2532），herald 窗口也可能被过期节点占用。
  改为「按 eta 最近选下一个真实刷新的 epic」，并导出 preEpicPit/preEpicCoordinate 作为全队同坑名真源；760/1000 staging 半径按队内约定保留。
- 核实成立②（无条件清空）：macro.js 尾部 `if (order.defense || order.criticalBase)` 把 preEpicRally/preEpicEta/visionPit 全抹掉，
  1123s/1345s 水晶掉后长期挂起 → 1439s 之后所有坑侧集结与眼任务消失。改为只有 criticalBase 或 defense.targetId 指向 nexus 才让位。
- 核实成立③（criticalBase 拉全队，教练 P0 #3）：needed=criticalBase?5 等于让 closer.length<needed 恒真。
  现在 finishing（closing-core zeroThreat+onEnemyHighGround 或我方 3+ 人已在敌方破口高地）压制 criticalBase 与 defense，
  needed 上限 3，删掉 role==='jungle'&&baseEmergency 的一票回防。
- 核实成立④（消费锁）：base.js 在 shopStep 之后新增 gold>1000 && preEpicEta>1800 && !firstClear && !fullyBuilt && safeToRecall 的硬回城，
  清 request/reinforce，避免 1082s(2281g)/2037s(1484g) 型带钱死；fullyBuilt 时交给药剂兜底，杜绝回城死循环。
- 核实成立⑤（burn 被提前 return，教练 P0 #1/#2）：clearCamp 的 epicThreat 把 1600 内任意可见敌人当停手信号，
  与 inspectPit 的 COMMIT_FINISH/UNCONTESTED_BURN 冲突；L308 又让 burn 分支跳过接团。
  现在 burn 只认 pitBreachers/贴脸威胁/stopPitBurn，且 contestedPit||stopPitBurn 时不再提前 return。
  teamfight 顶层 foes 的 contestedPit 过滤改为「focus 仍存活才生效」，pitFoes 在 primaryFocusId 缺失时回退最近入坑敌人。
- 核实成立⑥（recall 读条，教练 P0 #4）：maintainChannel 只判 recallTicksRemaining+safeToRecall，零威胁窗内仍读完 160t。
  改为读 closing-core，命中即返回显式 path_to(structure||anchor) 取消回城（不能返回空对象）。
- jarvan R 加落点局部人数门槛（friends+1>=700 内敌数），E-Q 探视野/消耗与 W 吃伤害不动。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、全局惩戒扫描、finishPull、vision/shop 门控、集结接触双档迟滞、rallyFarm/rallyFill 锁存、
  Amumu Q 二段/Sejuani 4 层 frost/Poppy E 撞墙与 W 反突进。
- 验收：①907s herald 前 30s 与 1439/2532s 小龙前 30s 的 preEpicPit 必须等于真实下一节点坑名；②1082/2037 型帧改为先回城消费，peakUnspentGoldOnDeath<=1200；
  ③burn 帧放 1100 外敌人仍持续输出、breacher 进坑立刻 peel；④零威胁窗内不再读完回城；⑤CS@10>=60、faults=0、missedSmiteInPit<=1。
- 下一步：若 CS@10 仍 <60，量化消费锁回城的往返 tick（而不是放宽 gold 门槛），再考虑只在 nextCombine 可达时触发。

## BO5#44 G1 → G2（amumu 10/10/15 胜，CS@10 72，peakUnspentGoldOnDeath 3575g，missedSmiteInPit=1）
- 时序认错并撤回：1296s 大龙早于 1561s 死亡，正确链条是 1197s(23937t) 我在 dragon_pit 带 1351g、惩戒可用被 B5 杀 → 1208s 丢元素龙 → 1296s 丢首条大龙；
  1561/1663/1788 对应的是 1731/2154 两条。根因在我自己的消费/闸门，不记在 R5 眼位上。
- 核实成立①（消费锁形同虚设）：base.js 硬回城要求 `!camp?.hp`，而 order.obj 几乎恒有活营目标 → 该分支整局基本不触发，
  这就是 avgUnspentGoldOnDeath 1135 / 峰值 3575 的直接来源。改为 `!finishCamp`（只保护眼前快清完的营地），
  并把 eta 门槛 1800→600（30s，够 160t 读条+返程），另加 `gold>=nextCombine || gold>2000` 防止拿不可用金币来回跑泉。
- 核实成立②（队规 6 消费与保命解耦）：新增 funded 标记——gold>1200 且未成装、非史诗/回防/斩杀帧时，
  若受威胁或局部人数劣势则置 avoidTrade，禁止非安全换血；惩戒/闪现链路（smiteTarget/finishPull/闪惩）一行未动。
- 核实成立③（X-Ray idle 25440..25559，120t 零动作，hpLost=0，intentTag=等待队友）：写权在 base.js 的 spacing/regroup 分支。
  打野 hp>=55% 且没有任何敌人在其射程+150 内时，不再进 spacing 持距/regroup 站桩，落到既有清野/接线/坑口分支。
  真实贴脸、血量<55%、人数劣势的脱战判定全部保留。
- 核实成立④（教练 P0 macro）：preEpic 生成被“任意小兵打水晶/抑制器”一票阻断，掉中水晶后资源链长期挂起。
  baseUnderSiege 收窄为只认 -nexus/-gate-；水晶/抑制器压力仍由 criticalBase/defense 与尾部 nexus 判据处理。
  jungle.js 的 rallyHold 本轮不动（文件预算），macro 的 preEpicRally 仍是 base.js 集结的真源。
- 未采纳：teamfight beam >3200 飞行弹道限制（本席位 amumu 已进禁用池，且该分支不在本局死亡链上，留待有全球流英雄时再改）。
- 验收：peakUnspentGoldOnDeath<=1500 且 avgUnspentGoldOnDeath<=600；120t 级 idle 窗消失（同 tick 有清野/补刀/插眼）；
  掉中水晶后下一史诗仍有 preEpicRally+坑侧眼；CS@10>=72；missedSmiteInPit<=1；faults=0。
- 下一步：若消费回城仍不触发，取 gold>1500 的帧核对 safeToRecall 是被 threatened 还是 knownTurrets(870) 拒绝，而不是继续放宽金币线。

## BO5#45（3W-0L，G1 amumu 10/10/15、G3 poppy 8/5/5；节点周边存活眼仅 6，G3 收官 19.8 分钟）
- 回答教练「谁拥有取消进坑/换边的最终决定权、如何用时间戳证明不是 SOS 临时拉人」：决定权在我（惩戒席），但用硬门槛代替临场拉扯——
  ①退坑锁写进 jungle.js：epicHp 记录每帧史诗血量，只有 hp 明确变 0（迷雾 null 不算）且我在坑心 1400 内时置 exitLock(t+60)，
    锁内同一坑不再被 best 选中（除非已锁契约 + preEpicVisionReady），base.js 在 shopStep 之后、非 threatened/非 contestedPit 时强制走向 1250 码安全入口。
    这就是 726s/1362s「开怪后没退出线」的机器化答案：不需要临场判断，3 秒必退。
  ②集合信号仍走 comms 的 preEpic PROPOSE（按 epic id+respawnTick 每节点一次，带 anchorSeat/etaTicks），SOS 只在 low-hp 且非节点分支；
    本轮未新增任何节点 SOS 路径，可用 PROPOSE/LOCK 时间戳逐条对齐。
- 核实成立①（教练 #2 免费拆塔窗被清野分流）：closingBook 原来在 finishCamp 之后才读，clearing 分支仍会选附近营地。
  改为在选营地之前读 closing-core 并写 order.freeClose，freeClose 时整条 jungle() 不执行（camp/epic/pitMode 皆空），
  并新增 freeClose 拆建筑分支（<=3000 码）。G1 64.2/333.2s vs G2 104.8/297.7s 的高地停留差就是这条。
- 核实成立②（教练 #1 满装消费）：base.js 硬回城与 recall.postWaveRecall 的 canBuy 都以 !fullyBuilt 为前提，六件套后经济路被关死。
  两处同口径加 consumableFund/consumableBuy（Lv9+、gold>=575、无药剂在身），shop 的 elixir 分支满格可喝，喝完即自动关闭该窗口，杜绝泉水死循环。
- 核实成立③（教练 #3 敌方男爵误判）：majorConvert 的 dead-epic 析取不看归属，删掉，只留 baronBuffTicksRemaining/alliedSiegeBuff/deathAdvantage>=2。
- 核实成立④（教练 #5 enemyCasts 索引）：intel.enemyCasts 是最近 16 条数组，按 seatId 下标取永远 undefined；改为遍历匹配 seatId/sourceSeat + spell/summonerSpell。
- 核实成立⑤（教练 #4 Poppy W）：speed>22 在 30~38u/tick 的常规移速下恒真；改为 dashing/dashTicks/目击位移 primitive/速度>基线 1.7 倍，保留两人合围与低血自保分支。
- 未采纳：jungle.js 的 rallyHold 全删（macro 的 preEpic 明确排除 status==='alive'，alive 大龙/远古的坑口落位目前只有 rallyHold 覆盖，删了会丢这条；
  接触双档迟滞已验证 pitOscillations=0，本轮不动）。760/1000 staging 仍按队内约定。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、全局斩杀扫描、finishPull/闪惩、vision/shop 门控、rallyFarm/rallyFill 锁存、G2 jarvan 安全阈值。
- 验收：①史诗死亡后 60tick 内出现 intentTag=取怪后退坑 且离坑心>1150；②零威胁窗内 intentTag 为拆门牙、无清野；
  ③peakUnspentGoldOnDeath<=1200 且满装后出现 elixir_of_iron 购买；④敌方 baron 死亡后我方 pushLane 不再被置真；⑤CS@10>=70、missedSmiteInPit<=1、faults=0。
- 下一步：把 base/recall 的 600/700/900/1200 散阈值统一换成 preEpicArriveBy/preEpicTravelTicks 单源，并让 comms 的 T-90 PROPOSE 用同一 lead。

## BO5#44 G2 → G3（jarvan 3/0/19 胜，CS@10 70，全队 +12799g，132 眼只有 14 个活在节点周边）
- 回答教练「如何用距离/移速反推出发秒 + 真眼数进门槛」：
  ① macro.js preEpic 不再用 600/1200 固定窗选坑：候选窗放宽到 eta<=1800，选出最近真实刷新节点后，
     用 ctx.nav.findPath(here, entry) 的真实路径长度 / (moveSpeed/10) 得 travelTicks，
     lead = travel + 200(T-20 到达截止) + 400(T-60 ACK/真眼窗)，major 下限 900、early 下限 600、上限 1800。
     eta<=lead 才写 preEpicRally（= 现在必须出发），否则只公布契约字段（kind/pit/coordinate/entry/eta/arriveBy/travel），
     这样 -60s 采样点由“我在哪”决定，而不是被固定阈值在半张图外点亮。base/recall 的 600/700/900 消费口径本轮未动（2 文件预算），
     但 preEpicEta 现在提前到 1800 就存在，消费锁 (>600) 与 T-75 语义天然对齐。
  ② 真眼数进入门槛（软门槛，不接 R3 反对的硬 REJECT）：macro 统计坑心 900 内己方存活眼 preEpicWards / preEpicControlWards，
     并给出 preEpicVisionReady（早期>=1；大龙/远古>=2 且含 control）。不达标时我仍去坑口，但目的是补眼而不是站桩；
     comms 的 WOMBO_ENGAGE 门槛（2 人 + 坑侧实眼）保持不变，下一轮把 preEpicVisionReady 直接接进 propose 的 tactic 选择。
- vision.js 假放修：新增 pitNow（jungle 且 preEpic/visionPit eta<=900）。
  pitNow 时禁用 wardSites 与河道 400 码默认点兜底（这正是 bot_lane 施法→blue_jungle 落点的来源），
  眼位候选把契约安全入口 preEpicEntry 排在 ambushBrushes/visionLine 之前；
  夹取分支加防呆：pull 偏离原 aim>800u 或 !isWalkable/!open/!safeLanding 一律 return，不消耗眼位。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先与全局斩杀扫描、finishPull、peel 进圈/闪惩、集结接触双档迟滞、
  rallyFarm/rallyFill 锁存、shop 真眼窗口、closing-core 免费拆塔窗。
- 验收：①每个史诗 -60s 采样点距安全入口 <= travelTicks 对应距离（不再出现 10342u 的 blue_base）；
  ②22 眼里 blue_jungle 落点 0 次，坑心 900 内我方存活眼 >= 早1/大龙2；③CS@10>=70、missedSmiteInPit<=1、faults=0。
- 下一步：把 base.js/recall.js 的 600/700/900/1200 散阈值统一替换成 order.preEpicArriveBy/preEpicTravelTicks（单源），
  并让 comms 的 preEpic 提案在 T-90 用同一 lead 发出（本轮受 2 文件热修上限限制未做）。

## BO5#45 G1 → G2（skarner 13/3/11 胜，CS@10 69 对 82，180s/280s 带 854g/408g 死于 bot_river）
- 认账：180s/280s 两帧都是「未消费金币 + 无河道深眼 + 敌打野动线未知」下我自己走进河道，判据在 jungle.js 的 invade/反蹲只看 visibleEnemies/threatened，没有 lane-safety 那套同源否决；不是 R5 眼位的账。
- 本轮只改 2 文件（base.js / jungle.js，约 55 行）：
  ① base.js 新增单源资源时钟 epicEta/epicKind（public.epics 的 respawnTick ?? spawnTick ?? nextSpawnTick，排除 alive/retired），
     epicLock = T-90(1800t) 且非「己方抑制器/水晶/门牙被兵线打」且非 criticalBase。epicLock 高于 urgentHome：
     已在读条也返回显式 path_to(preEpicRally) 取消回城（hp>=35%、有集结点、非 baseOpen 才强拉）；
     消费锁回城门槛由 preEpicEta>600 改为 !epicLock && epicEta>1800（消费必须在 T-90 之前完成）；
     坑口集结分支去掉 earlyRally 的双口径，epicLock 时高金币也一律离泉向坑，hp 门槛 45%→30%。
  ② X-Ray idle(12460..12579, 120t 零动作, base.js:222)：到点后 rallyFarm 只允许「路上」营地，坑口内有营地也不给清 → 站桩。
     现在坑口 1100 内营地也能锁存候场清野（rallyNearPit 时允许重新按 campId 锁一次），并要求营地距集结点<=1400，
     营地清空才回坑；140/260 边界与接触双档迟滞一行未动。
  ③ jungle.js 新增 riverOk（活深眼在河道带且距目标<=2200 + 敌打野可见或 lastSeen<=240t 且离目标>1800 + hp>=55%/mana>=25% + 未消费金币<1200 或已锁契约），
     14 分钟前的敌方野区入侵与「线已推过」的反蹲必须先过这道门；自家营地/河蟹/史诗/惩戒链路一行未动（保 CS 与 missedSmiteInPit=0）。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先、全局斩杀扫描、finishPull/闪惩、vision/shop 门控、rallyFill 3 刀上限、macro 760/1000 staging。
- 未做（文件预算）：comms 的 T-60 真眼坐标/存活眼数上报、recall.js 的 urgentHome 与 epicLock 同源化 —— 下一局优先这两项。
- 验收：①180s/280s 型帧不再出现「gold>800 且河道无深眼」的入河；②男爵 T-60 距安全入口 <= travel 距离，T-90 后无 recall；
  ③12460 型 120t idle 窗内出现清野/补刀 cast；④CS@10>=75、missedSmiteInPit<=1、faults=0。
- 下一步：若 CS 仍 <75，量化 riverOk 拒绝的入侵次数与自家营地清空率，再决定是否把金币门槛从 1200 降到 900（而不是放宽深眼要求）。

## BO5#45 G2 → G3（amumu 5/2/7 失利，CS@10 71 对 58，团队 -3333g，建筑 2 : 13）
- 先纠教练前提：本局 teamEpics 我方 dragons1/herald1/baron1/grubs1，敌方全 0，missedSmiteInPit=0、peakUnspentGoldOnDeath=148g。
  「四只史诗 T-60 我在 6457/9732/4159/8345u」是真的，但把它们记成「弃权」不成立——坑都拿到了；
  真正的输因是**增益没变成建筑**：拿满资源只拆 2 座，对面拆 13 座，中单 -2058g。+752g/29min≈26g/min 确实不是值得权衡的收益。
- 核实成立①（base.js baseHit 才是那道无时限一票否决，不是 jungle.js）：
  baseHit 正则含 crystal/inhibitor，815s 起外塔连掉后长期置位 → epicLock=false →
  earlyRally 回落到 `rallyDist<=2600` 硬距离，早期史诗（虫/龙/先锋）结构性弃权。
  改为只认 -nexus/-gate-（与 macro 的 baseUnderSiege 同口径），水晶/抑制器压力仍由 defense/criticalBase 处理。
- 核实成立②（硬距离 → 路径 ETA）：earlyRally 的 2600 改为 `rallyEta <= preEpicTravelTicks + 400`；
  候场清野闸门补 `rallyEta <= preEpicTravelTicks + 200`，即「必须现在出发」由真实路径反推，而不是固定 900/2600。
  9732u 时 travel≈280t，T-60 物理到不了坑——我不接受「T-60 必在坑口」的验收，只接受「T-20 到达 + 出发秒可回放」。
- 核实成立③（本轮真正冲胜负的一条，jungle.js）：男爵/先锋增益或手持 heraldEye 时，
  距 anchor>1500 且不在攻击距离内的自家营地一律不选 → camp 为空，base.js 落到默认 walkTo(anchor)，
  与队伍抱团破点、vision 的 herald 落点条件（护送兵线近塔）自然接上。回防/criticalBase/首轮清野/史诗优先级一行未动。
- 未动（达标不改坏）：smiteTarget 坑内史诗优先与全局斩杀扫描、finishPull/闪惩、退坑锁、freeClose、
  vision/shop 门控、rallyFarm/rallyFill 锁存、集结接触双档迟滞、macro 760/1000 staging。
- 验收：①我方持男爵/先锋增益期间 intentTag 为推线/集中拆建筑而非清野，20m 后拆建筑 >= 6/g；
  ②外塔连掉后早期史诗仍有 preEpicRally（不再被 crystal 兵线抹掉）；③出发帧满足 rallyEta ≈ travel+200；
  ④CS@10 >= 68、missedSmiteInPit <= 1、faults=0、pitOscillations=0。
- 下一步：把 base/recall 的 600/700/900/1200 散阈值统一成 preEpicArriveBy/preEpicTravelTicks 单源，并让 comms 的 T-150 PROPOSE 用同一 lead。

## 提交修复（attempt-0 运行时门：macro.js:511 TypeError ×939）
- 报错 `((intermediate value) || []).some is not a function`：Gen45 把 `enemyCasts?.[seatId]?.some` 改成
  `(sense.intel.enemyCasts || []).some(...)`，但**本引擎的 intel.enemyCasts 不是数组**（旧写法取到 undefined 才一直没炸）。
  `|| []` 只能兜 null/undefined，兜不了非数组对象 → 每帧抛异常。
- 修法：新增 flashSeen(intel, seatId, tick) 做形状归一——Array 走 seatId/sourceSeat 匹配；
  字典优先取 src[seatId]（数组或单条对象）；其余容器只遍历一层，非对象条目跳过；c.tick 必须是 number。
  任何形状都只返回 true/false，绝不抛。focus 的 120 分记闪修正语义不变。
- 教训（写进个人纪律）：**任何 SDK 字段在 `.some/.filter/.map` 之前必须 Array.isArray 判定**，
  `x || []` 不是类型守卫。下次动 intel/public/comms 这类共享记忆字段，先按“可能是字典”写读取器。
- 其余 Gen45 改动（退坑锁、freeClose 单源、满装药剂消费、majorConvert 归属、Poppy W 真突进）本轮一行未动，
  待冒烟通过后按 #45 验收项复核（faults=0 是硬门）。