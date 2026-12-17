# B1 (Top) Private Notes — Post BO5 #32

## Key Telemetry (BO5 #32: 2W-3L Series Loss)
- G1 Gnar 3/3/10 vs Fiora (W, CS@10=74 vs 58, laneXp=51.2%, Vis=20).
- G2 Darius 4/5/3 vs Renekton (L, CS@10=68 vs 59, laneXp=64.6%, Vis=22).
- G3 Yasuo 5/12/6 vs Tryndamere (L, CS@10=85 vs 35, laneXp=77.9%, Vis=27).
- G4 Garen 14/2/3 vs Jax (W, CS@10=73 vs 32, laneXp=69.2%, Vis=29).
- G5 Gwen 2/9/3 vs Vayne (L, CS@10=75 vs 35, laneXp=63.2%, Vis=19).
- Series: CS@10=75.0 (opp 43.8), recalls0-14m=2.4, laneXp=65.2%, redCircleExposure=101/115, avgVis=23.4, structureCastsAfter20m=12.4/g, highGroundAfter20m=7.8%, faults=0.

## Fixes Applied for BO5 #33
1. **Circle-AoE Zero-Vector Dodge Fix** (`lane-safety.js`): Replaced `if (!len) return;` abort in `dodgeLane` with fallback direction toward `retreat/fountain` and 8-way escape outside `(radius + 75)` to stop eating centered red circles (101/115 in BO5 #32).
2. **Lane XP & Mid-HP Cascade Retreat Fix** (`lane-safety.js`, `base.js`): Lowered melee `bullied` and `allowDeepRetreat` thresholds from 48% to 34-36% unless enemy has recent `observedCasts` or CC; cleared `recallState.resetting` when safely above `disengageRatio + 0.05` with no threat/minion aggro.
3. **Under-Fire Stationary Stop Fix** (`base.js`): Decoupled `underFire` from `dist(here, back) > 90` in both `waitSpacingActive` and `spacingTarget` so taking damage near `retreat` routes to `fountain` instead of `stopMove()`.
4. **Pre-Epic -30s Lock & Comms Sync** (`base.js`, `comms.js`): Blocked `cutWave`/`collectAt` and tightened `pitGatherActive` (950/1350u) when `0 < preEpicEta <= 600`; synced `preEpicRally` into `majorPrepCall`.
5. **inFaceFoe Hysteresis & Early Top Vision** (`index.js`, `vision.js`): Latched `mem.inFaceFoe` via `decision.latch` to cure 2-tick lane reversals; enabled top 550u river/pit warding from 4:00 on crashed waves.

## BO5 #33 Targets
- Push laneXpAttend >= 70%, CS@10 >= 78, avgVis >= 27, cut redCircleExposure < 50%, keep faults = 0.