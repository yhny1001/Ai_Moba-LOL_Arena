# B1 (Top) Private Notes — Post BO5 #30

## Key Telemetry (BO5 #30: 0W-3L Series Loss)
- G1 Renekton 6/4/2 vs Olaf (CS@10=88 vs 43, Vis=20).
- G2 Fiora 22/5/6 vs Gwen (CS@10=68 vs 69, recalls0-14m=8, Vis=26, t40009 stationary 16.6s).
- G3 Gnar 1/21/5 vs Vayne (CS@10=43 vs 86, R 1/2 in 57.6m, Vis=25).
- Series: CS@10=66.3, laneXp=67.3%, recalls0-14m=5.0, avgPitOverpullWhileBaseThreat=24.1s/g, faults=0.

## Fixes Applied for BO5 #31
1. **Gnar Ranged-Matchup E/Kite & Wall-Slam R** (`heroes/gnar.js`): Removed `<300` ranged blindness for Mini-Gnar E escape hop and post-AA kiting; aimed Mega-Gnar R toward nearby non-walkable walls.
2. **Pre-Epic Vision Wiring & Critical Base Defense** (`macro.js`): Set `order.majorSoon` & `order.visionPit` in `bestKind` branch for `vision.js`; always compute `criticalBase` and clear pit/prep rally on base defense (only skipping defense if enemy nexus <=25% HP within 1050u).
3. **In-Face Counter-Attack** (`index.js`): Clear `order.hold` before `fight()` when `inFaceFoe && !order.laneDisengage && hp >= 35%` (excluding base-recall/defense-walk) so stationary hold never blocks AA/skills.
4. **Lane Spacing Hysteresis & Recall Discipline** (`lane-safety.js`, `base.js`, `recall.js`): Added `decision.deadband` (`+90u` hysteresis) to `hasCloseThreat`, relaxed healthy `allowDeepRetreat` cascade, preserved `waitSpacingActive` across tag flickers, and blocked non-emergency pre-14m recalls before wave crash.

## BO5 #31 Targets
- CS@10 >= 75, laneXp >= 72%, recalls0-14m <= 4, pitOverpullWhileBaseThreat < 5s/g, faults = 0.