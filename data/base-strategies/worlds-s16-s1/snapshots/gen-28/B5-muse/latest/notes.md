# B5 private notebook - BO5#26 -> #27
- G4 nautilus 4/3/17 Vis67 vs opp47, laneXpAttend 80.6%达标；G2 renata 0/16/8 peak4720g卡散件，G3 nami 2/10/9 wait55%偏高。
- Fix tick0 no-undef: laneAction补 tick=ctx.tick 与 adc=carry查找，消除170行adc/tick未定义。
- Next BO27: 保shop满格合成分支检查，support回撤只看recall/hp/威胁，前14回城压到3次内，资源前30s双实眼成立再接。
# BO5#28 0-3 self-check
- laneXpAttend 68.5%<70 (66.8/65/73.7), 20m后高地占比5%, DeadGold峰值2651g, G2 19:24 30次两tick反向。
- closing: fit/group <alive+2 -> <alive+1, down>=2时允许1人不在仍推进。
- lane-safety: 游走需waveCrashed且!waveToCollect, roamUntil 180->90, 下一波回bot。
