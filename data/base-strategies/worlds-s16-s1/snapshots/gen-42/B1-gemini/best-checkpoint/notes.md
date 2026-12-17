# B1 (Top) Private Notes — Post BO5 #26

## Key Telemetry (BO5 #26: 3W-1L Series Win)
- G1 Fiora 17/1/5 (W, CS@10=76, Vis=48, laneXp=79.9%), G2 Mordekaiser 6/19/5 (W 55.5m, recalls0-14m=0, laneXp=50.7%, unusedActive=1 zhonya), G3 Gnar 5/11/2 (L vs Wukong, Vis=31, 塔前控线 took 437 dmg, 39 two-tick reversals at 40:03), G4 Darius 4/7/4 (W, CS@10=65, Vis=47, laneXp=59.9%).
- Kept clean: doorBounces=0, fountainRingStalls=0, faults=0, shopRejections=0, directTurretDeaths=0, pitOverpullWhileBaseThreat=0.0s/g.
- Regressions & P0/P1 issues addressed for BO5 #27:
  1. `closing.js`: Fixed `fit.length < alive + 2`, `group.length < alive + 2`, `push()` respawn index `n - alive - 1`, and `act()` `together.length < Math.min(p.seats.length, defenders + 1)` so 4v3 / Baron / base-target windows convert into highland pushes (was 5.5% highland presence).
  2. `base.js`: Raised `execute` HP floor from 0.14 to 0.30 (0.25 with shield), blocked low-HP `commit` (<0.25, and <0.45 requires `supported && alliesNear > enemiesNear`), relaxed `allowLowRecall` to <0.32 and added pre-`laneAction` low-HP safe recall check (fixes G2 0 recalls 0-14m), and guarded `BOUNCE_IN`/`SLOW_PUSH` hold with `!trade && !underHeroFire` (fixes G3 Gnar 11:22 taking 437 free dmg).
  3. `vision.js`: Allowed top pit/river warding during `laneDuty` (capped at 1800u walk) and added 350-550u walkable Baron/river offset fallback (fixes vision drop 70.0 -> 41.5).
  4. `lane-safety.js`: Raised `waveToCollect` radius from 1350 to `max(1550, attackRange+300)` to close the 1351-1500 deadzone and approach safe waves instead of returning undefined (fixes missedCsOutOfRange=945).
  5. `teamfight.js`: Separated defensive escape dashes (`!isEnemyTarget && (movingAway || hp<0.35 || laneDisengage || towerEscape)`) from offensive `order.hold` lock so Gnar E / Fiora Q can escape.
  6. `survival.js`: Expanded `nearFoes` to `max(750, attackRange+150)` so long-range burst triggers Zhonya/defensives.

## BO5 #27 Targets
- enemyHighlandDuringEndWindows >= 20%, laneXpAttend2-14m >= 72%, CS@10 >= 80, avgVis >= 60, missedCsOutOfRange < 150/g, unusedActives = 0, avgDeaths < 6.5.
