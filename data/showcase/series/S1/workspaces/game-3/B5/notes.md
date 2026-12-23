# B5 private notebook - BO5#26 -> #27
- G4 nautilus 4/3/17 Vis67 vs opp47, laneXpAttend 80.6%达标；G2 renata 0/16/8 peak4720g卡散件，G3 nami 2/10/9 wait55%偏高。
- Fix tick0 no-undef: laneAction补 tick=ctx.tick 与 adc=carry查找，消除170行adc/tick未定义。
- Next BO27: 保shop满格合成分支检查，support回撤只看recall/hp/威胁，前14回城压到3次内，资源前30s双实眼成立再接。
# BO5#28 0-3 self-check
- laneXpAttend 68.5%<70 (66.8/65/73.7), 20m后高地占比5%, DeadGold峰值2651g, G2 19:24 30次两tick反向。
- closing: fit/group <alive+2 -> <alive+1, down>=2时允许1人不在仍推进。
- lane-safety: 游走需waveCrashed且!waveToCollect, roamUntil 180->90, 下一波回bot。
# BO5#29 0-3 self-check
- avgVis58.7 vs opp59.7, laneXp62%<70, 高地存6.7%->1%, pitOverpull15.7s, G3阵亡4117g卡散件, 20Hz反向G1-27/G2-36/G3-20。
- vision: pitMode/secure不再全禁support眼, request=BARON/DRAGON保留pitTactical, oracle需wardCharges>0&&sweeper==0。
- dodgeLane过滤width18/P01平A弹道, 保留真实技能避让。
# BO5#32 2-3 self-check
- G5 Rakan峰值4555g满格死锁(5散件全是build组件), G2 2698g同样卡死; G2/G4 support regroup 23/20次两跳反转, laneXp59.5%<70, vis57.6<62.4。
- shop: 去掉makeRoom对build.includes一刀切, 只保护reserved(当前goal缺件链), 允许卖非reserved散件腾格, 靠sell->buy两tick解满格。
- base: supportRegroup加380/540滞回锁, <300或脱离support/manageWave才释放, 断开与lane-safety持球来回抢权。
- vision: pit预布控!threatened改为(!threatened||escort), 有队友护航时不断坑周视野。
# BO5#34 0-3 self-check
- G1 braum 1/7/9 vs alistar, G2 tahm 7/7/7 R33次空吞多, G3 nautilus 1/13/13 vs morgana被风筝; Q62.8% W21.4% E16.1% R33.3%, 红圈62/68命中91%, 钩21/26被钩77%, 27死均9死/局。
- hook_engage: W先手改为Q先手(QWER), 保W留作peel/灯笼/潜行, 降tahm式千码W空跳送头; 下局先验证tahm Q命中/W peel率。
- Next: tahm R只救<50%carry+近550有刺客, W只在safe+walkable+人数不劣时跳; morgana E保<80%carry, R>=2人或刺客贴carry才开, W优先clump/被禁锢目标。
# BO5#33 1-3 self-check
- G2 rell峰值3917g满格6格散件卡死无locket/redemption, G2对morgana 11死root压力大, G4 0-14m仅1次回城低于均值3.3。
- shop:满格时按goals顺序逐个try makeRoom,不只试goals[0],解G2式满格高金停滞。
- survival:rooted不再进cantItem,仅保留cantFlash/qssNeed,root下可开locket/redemption/zhonya。
- recall: safeToRecall过滤P01/width18普攻弹道,与lane-safety一致,防远程普攻误打断回城。
# BO5#35 3-2 self-check
- G1 40次2tick反向17868(3964,11184 vs 14258,3067), G3/G4/G5同类; 前14 laneXp 59.4%<70, 视野73.6保住但坑周未闭环。
- base: preEpicRally加hold/stop(<=140停留), tick<16800+baron坑+gap>4500无supportRoamSafe时留bot陪B4, 断550阈值振荡。
- vision: pitKey=o.visionPit||o.preEpicPit消费preEpicPit, 防默认dragon错坑。
- 新建heroes/maokai.js: W非劣势 root, Q 600锥 peel 380近战, E 1100树苗封口, R>=2成团开, 保locket/redemption时序。
# BO5#39 3-2 self-check
- G4 galio无专精19.6s史前alive停点掉591HP, G1/G3/G4共99次两tick反转; laneXp53.5%<70, 2-10 wait49%游走亏经验。
- lane-safety: weakHold(bot/safe_farm/freeze)硬闸, 直接roamUntil=tick跳过中路游走; 仅非weakHold+adc>=55%+1050内才可游走。
- base: preEpic alive(eta0)到点+activePit/contestedPit/弹道即清hold落正常逻辑, 同一rally超60tick强制退出。
- 新建heroes/galio.js: W需人数不劣/血>40%才蓄力嘲讽, E人数不劣才冲拳, R只救<80%carry被2人围+5200内, Q clump/消耗。
# BO5#36 1-3 self-check
- G4 blitz 1/7/6无专精, G1/G2 39/27次双tick反转, 2-10 wait46% laneXp59.6%<70; 修index preEpicMarch门控field+补survival/vision, base supportRegroup 720/340+威胁门控不删资源合约; 新建heroes/blitzcrank.js Q无遮挡才钩 E220击飞 R>=2/破盾 W仅追逃且Q CD时开。
# BO5#39 1-0 self-check
- G1 maokai 3/1/11 Vis59 vs56, recalls0-14m 8次, laneXp70.7%, wait48%, 51次两tick反转(31:12前后40次), 27:47破水晶后28:05团灭未拆门牙拖到34:05。
- recall: handleInterrupted加P01/width18过滤与safeToRecall对齐, 非残血前14分钟retry 120->300, 消普攻假躲避自打断。
- shop: oracle推迟到18000tick或wardCharges用尽且有真眼, Lv4+资源前900tick内放行control_ward保双实眼。
- macro: conversion纳入tier nexus门牙塔(优先级>baron), 接closing-core zeroThreat+onHighGround直指门牙/主堡并禁resetAfterWave; 预告提前到8400保巢虫60s。
- base: 免费窗(zeroThreat/baseOpen+siege)且eta>300禁史前落位, hold超时60->600去单帧回落。
- vision: approachWard加4500/9500距离闸+check+5迟滞, 前期无roamSafe不去baron坑, 断兵线/坑点来回抢权。
# BO5#44 1-3 finals self-check
- G4 maokai 2/8/17, 2523s大龙前60s在red_base距坑9082u丢坑, 22:24破晶后125s未终结; 携闪阵亡1次(1446s bot_river捏闪)。
- jungle: BURN_WITH_ONE_FRONTLINER->BURN_WITH_ZONER对齐, 修L193反向reduce, _bill存在时不再退回个人1180码威胁口径, IDLE显式不进坑。
- teamfight: pit两处force()加脱战补给/ disengaging门控, 只同步pitMode不改fieldTarget; incoming统一过滤line&&width<=18 P01。
- base: 免费攻城改zeroThreat&&onHighGround&&!homeUrgent&&canRace, aliveStall原地守坑口, releasedKey按坑位记忆, 16800前baron坑gap>4500留bot。
- survival: 残血闪现改8向扫描, exhaust去恒真alliesNear>=1改carry贴身/优先集火才交。
- recall: atShop出圈0.95/0.65加10%迟滞, 找不到shelter原地停留不离开。
- Next BO45: 验证G2 15死龙坑force不再拽残血, G1 17次折返降到<=2, laneXp回70%。
# BO5#40 2-2 self-check
- B5 laneXp61%<70(G3 53.5/G4 48.5), 高地占比2.7%, 基地受胁逗留73.9s全队最差, 史前30s实眼6次为0, G1 tick16336静止12.8s掉117HP, 40次两tick反转x4局。
- base: preEpic全eta豁免(freePush/baseOpen&siege/conversion/convert/criticalBase), eta0仅B2在1500内/activePit/contestedPit才前压, 600tick超时记releasedKey+eta防立刻重hold, 16800前!supportRoamSafe一律不落位保下路经验。
- macro: criticalBase/defense后清preEpicRally/Eta补死代码, 高地被攻B5优先回防。 jungle/teamfight统一inspectPit: shouldTurnAndFight全员peel集火primaryFocus, inCommitFinishWindow全员burn, 单前排才zone。
- shop/recall: oracle需wardCharges>0或有真眼才换, 史前90-150s无眼强制回城补给。 Next: 验证G1 16336与laneXp低谷action_trace, 跑基地被攻clip确认intentTag回防而非史前落位。
# BO5#45 G1自查
- G1 braum 7/9/18 Vis106胜opp86, 但2154s/2601s/3094s前60s仍在red_base 9000u+外, ACK79次过高, idle120t(4465-4584)为回城读条, 高地占比待查。
- base: baron/elder去600超时/9500限+convert/conversion/baseOpen&siege/criticalBase不跳过(仅closing-core freePush例外), 窗口900->1200。
- macro: bestEta950->1200, baron/elder优先(-10000分), travel=dist*10/moveSpeed计入score+travel>eta+600不可达过滤, 防voidgrubs/herald/元素龙抢目标。
- Next BO45: 验证大龙前30s五人到坑口+双真眼, ACK150tick门控下局再修comms.js, laneXp回70%。
# BO5#45 finals 0-3自查
- G1 braum 7/9/18 Vis106, G2 maokai 1/5/2, G3 milio 1/9/19卡blasting_wand+dagger; 738.8s坑口空耗换1龙, 高地335.7s多打少0%上高, B4 -4176g; 红圈91/141命中, 钩17/33。
- base: 史前豁免补baseOpen&siege/conversion/convert/criticalBase(大小龙一致, 仅freePush外), 大龙600tick窗+9500硬顶+绑定B4/B2(1500/650), 600tick超时释放, eta0+activePit/contestedPit交坑道不再原地stall, 删无每次弹道stall。
- index burn: support坑战保留micro/躲技能, 有敌1300/残血50%/真技能才转fight micro, 否则继续clearCamp, 不拖COMMIT_FINISH爆发。
- survival/teamfight/recall统一P01/width18过滤, 防普攻飞弹误交闪/回城; tank辅(R<350)用0.16/0.08/0.22降G2式7次回城; milio fallback限2500, redemption限2200+700内有敌, locket需900内有敌。
- recall: support阈值min(base,1200-1600)解1998g卡死, 1800->1200, needWards改600-1200对齐macro; shop/jungle/comms清BURN_WITH_ONE_FRONTLINER与不可达三元。Next: 验证大龙前600tick才拉+双实眼, 高地freePush零史前落位, burn期E/W/R>0。
# BO5#45 G1自查(B5 rell 0/8/2)
- 971s dragon_pit单进被R4击杀(B4在mid 5766u外,无ACK),1603s red_jungle掉点,全队9史诗0取,携闪阵亡3次;1470通信/86锁约,视野70但坑周存活17。
- base: 史前窗900/1200收至600统一,baseOpen单列豁免(水晶破不拉高地),_freePush/_cc内联收为isFreePush, escort收为pitEscort: support需B4 3000内或B4-ACK且B4距rally<=9500+同侧(同半区或3500内),打野650仅附加不再单独放行,删16800空分支。
- Next: 验证资源前600tick不单进坑,前300 B4无ACK则停留陪B4,高地freePush零史前落位。
# BO5#45 G2自查(B5 nami 2/4/10胜)
- 395s/607s下河道单进被开：无B4本次资源ACK+同侧条件不进河道，hasAdcAck收紧为CONTEST_DRAGON/START_BARON+rally距坑1800内+B4 ACK；删supportRegroupHold滞回，720固定+base统一regroup。
- 16420-16748囤积兵线静止掉231HP：holdBand前加waitingUnderFire+enemiesNear>0则回撤，不原地stop。
- survival crit加P07/P20/P26+硬控原语burstFoe，55%血+贴脸即提前交保命，不只看22%/35%。
# BO5#44 G2自查
- G2 maokai 1/5/2 0史诗0/8, herald933s前60s在7969u外, dragon1112s前60s在6233u外, baron1243s前30s掉回red_base, 1352s带1606g死blue_base, 全队-12799g。
- base: 史前超时600->1200且eta>300才释放, 同坑releasedKey按eta新周期可重进, 16800前无roamSafe仅eta>600才留bot, eta<=600强制9500外也落位。
- lane-safety: CONTEST_DRAGON/START_BARON不再被无pitInvitation清掉request, 保史诗合约到坑口。
- Next: 验证史前60s三人坑口+视野+惩戒, 无打野承诺时辅助先叫停, 不让B4先到白给。