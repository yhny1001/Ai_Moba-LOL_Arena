# B1 (Top) Private Notes — Post BO5 #25

## Key Telemetry (BO5 #25: 3W-1L Series Win)
- G1 Shen 10/16/33 (L 105m, CS@10=59, doorBounces=15, unusedActives=1 QSS), G2 Wukong 6/11/1 (W, CS@10=78), G3 Renekton 11/11/15 (W, CS@10=76, laneXp=49.4%), G4 Aatrox 7/9/9 (W, CS@10=72, doorBounces=10, laneXp=51.5%).
- Wins kept: avgVis=70 (opp 41.5), faults=0, shopRejections=0, directTurretDeaths=0, enemyBasePresenceAfter20m=9.4%, structureCastsAfter20m=35.3/g.
- P0/P1 Regressions fixed for BO5 #26: doorBounces=25, laneXpAttend2-14m=60.8%, outOfRange=1731, latePassiveWaitAfter14m=30.4%, pitOverpullWhileBaseThreat=16.4s/g, unusedActives=1(QSS).

## P0/P1 Fixes Applied for BO5 #26
1. `recall.js`: Tightened outer-ring `injured` to `hp<maxHp*.62` (keeping `atShop` heal to 85%), raised `leavingShop` hysteresis to `hp>=maxHp*.72`, and only reset `leavingShop` in-shop when `h.hp >= h.maxHp * 0.85` to zero out `doorBounces`.
2. `lane-safety.js`: Relaxed cascading retreat thresholds (`bullied` 0.62->0.48, `threats` 0.36->0.28 / `nextWindow` 40->90, `keepSpacing` 0.45->0.32, `quickLh` 0.42->0.32, retreat gate 0.42/0.35->0.30/0.28) and gated deep `back/fountain` retreat to `health<0.30 || cutOffPartner || (enemiesNear>alliesNear && !last && nextWindow>120)` to preserve 2-14m lane XP and cut OOR CS leaks.
3. `macro.js`: Narrowed `majorSoon` to <=300t for Baron/Elder or damaged elemental dragon, wired `order.prepPit`/`order.visionPit`, raised `laneDuty` timeout 600->1200 gated on `majorSoon || activePitContract`, and cleared `prepPit`/`visionPit` on `order.defense` to cut `pitOverpullWhileBaseThreat`.
4. `teamfight.js`: Added `split_1_3_1` targeting branch, explicit stasis check on `order.focus` fallback to `styledEnemy`, and allowed `ccLockTicks>=6` follow-up targets during `contestedPit`.
5. `comms.js`: Added `!order.criticalBase` guard to `urgentBoss`, `boss`, `inBrushTrap`, and `urgentTactic`; removed dead ternary branch in `propIntent` while keeping schema-valid PROPOSE intents.
6. `survival.js`: Added `|| cc || root || sil` to outer QSS/Cleanse trigger so long-range CC immediately invokes QSS/Cleanse.
7. `vision.js`: Extended pit-warding branch to include `o.majorSoon` and top-lane pit vision when `!o.laneDuty`.

## BO5 #26 Targets
- doorBounces = 0, laneXpAttend2-14m >= 72%, CS@10 >= 80, pitOverpullWhileBaseThreat < 5s/g, unusedActives = 0, avgDeaths < 7.
