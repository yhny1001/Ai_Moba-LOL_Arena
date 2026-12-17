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
