# B1 (Top) Private Notes — Post BO5 #28

## Key Telemetry (BO5 #28: 0W-3L Series Loss)
- G1 Gnar 4/9/10 (L vs Renekton, CS@10=60 vs 91, Vis=44, laneXp=55.4%, pitGather 2200u boundary reversed 98x).
- G2 Darius 5/7/1 (L vs Sett, CS@10=75 vs 35, Vis=20, laneXp=70.6%).
- G3 Ornn 15/7/13 (L vs Gwen, CS@10=67 vs 63, Vis=35, laneXp=68.3%, T9212-9331 66 turns from vision.js distant ward approach erasing farm wait; 29:11首水晶未终结).
- Series: KDA 2.09 (avgD 7.7), outOfRange=858, intentPingPongs=180, enemyBasePresenceAfter20m=1.7% (8% in end windows), faults=0, unusedActives=0.

## Fixes Applied for BO5 #29
1. `macro.js`: Added voidgrubs/herald pre-spawn windows and full-HP baron/elder/soul dragon to `majorSoon` + `visionPit`, enabling 30-45s pre-objective warding.
2. `base.js`: Added 2200u->1550u hysteresis latch (`pitGatherActive`) to eliminate G1 98-reversal oscillation; raised low-HP `execute` & recall-reset thresholds (>=38%-40% HP); required 2+ dead enemies, pit contract, or active pit vision before starting baron/elder.
3. `closing.js`: Enabled partial-damage (>=20% HP, 4s+ window, 3+ allies) push takeover on `gate` and `nexus` targets to convert首水晶 windows.
4. `lane-safety.js`: Gated ranged `kiteWave` on enemy champion threat or <45% HP so Gnar/ranged tops stop stepping out of AA range when healthy.
5. `vision.js`: Prevented distant (>600u) pit-ward walks from overwriting `holdForFarm` / active lane wave waits (fixing G3 T9212 66-turn oscillation).
6. `teamfight.js`: Added `stasisTicks` filter to `foes` and guarded `field()` `force` against overriding `laneDisengage`/`defense`/low-HP outnumbered retreats or clearing `holdForFarm`.

## BO5 #29 Targets
- outOfRange < 500, intentPingPongs < 100, avgDeaths < 5.5, CS@10 >= 78, enemyBasePresenceAfter20m >= 12%, faults = 0.