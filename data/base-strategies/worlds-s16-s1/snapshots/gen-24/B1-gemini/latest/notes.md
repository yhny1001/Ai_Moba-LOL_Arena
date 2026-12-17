# B1 (Top) Private Notes — Post BO5 #24

## Key Telemetry (BO5 #24: 3W-0L Series Win)
- G1 Gnar 6/10/13 CS@10=57, G2 Gwen 10/3/3 CS@10=85, G3 Ornn 4/3/7 CS@10=69.
- Wins kept: avgVis=36.3 (opp 19), fountainRingStalls=0, recalls0-14m=3.3, directTurretDeaths=0.
- Remaining P0/P1 issues: missedCsOutOfRange=684, latePassiveWaitAfter14m=26.5%, G3 Ornn ShopRejects=2 (boots:exclusive_group), teamfight ultDiscipline/comboRole wiring, comms urgentTactic gate.

## P0/P1 Fixes Applied for BO5 #25
1. `lane-safety.js`: Decoupled `keepSpacing` from unconditional `laneDisengage=hold=true` (only full disengage when `health<0.45 || hasCloseThreat || blocked && unsafe(here)`), restricted `unsafe(stand)` retreat to `health<0.35 || hasCloseThreat`, and replaced `!closeThreat` stop with `接线过河` safe-path approach when `waveToCollect`.
2. `base.js`: Replaced `!order.safeLanding(dest) -> stopMove()` in `BOUNCE_IN`/`SLOW_PUSH` with path waypoint `safeDest` search + safe step-back fallback to cut out-of-range CS leaks.
3. `macro.js`: Added 14m+ empty-lane release and 600-tick cap on `order.laneDuty`, with fallback to nearest active lane front; exposed `order.majorSoon`.
4. `shop.js`: Added `boots` exclusive-group guard in `groupConflict` (allowing component upgrades via `!buildPath(id).includes(s.itemId)`) and `hasCompletedBoots` check in `adapt` to zero out `boots:exclusive_group` rejects.
5. `teamfight.js`: Hoisted `executes` above `cast`, wired `myDirective.ultDiscipline` (`counter_enemy_dive`/`follow_ally_cc_or_engage`/`cross_map_snipe_or_save`) and `myDirective.comboRole` (`primary_engage`/`peel_warden`/`cleanup_carry`) into `sequence`.
6. `comms.js`: Added `urgentTactic` bypass (dive/crossMapTrade/protThreat/inBrushTrap) on the active-contract gate and attached `KNOCKUP_CHAIN`/`STACK_MARK` + `anchorSeat` using `ccLockTicks`/`alliedMarksOn`.
7. `vision.js`: Fixed `maxWardRange` to support `farsight_alteration` (4000u) alongside `control_ward` (600u) and sightstone/stealth (650u).

## BO5 #25 Targets
- CS@10 >= 80, missedCsOutOfRange < 450, latePassiveWaitAfter14m < 18%, ShopRejects = 0, timely 60s objective rallies.
