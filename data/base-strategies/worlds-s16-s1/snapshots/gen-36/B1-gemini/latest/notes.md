# B1 (Top) Private Notes — Post BO5 #36

## Key Telemetry (BO5 #36: 1W-3L Series Loss)
- G1 Renekton 2/6/8 vs Fiora (L, CS@10=70 vs 34, laneXp=82%, Vis=26).
- G2 Darius 10/8/10 vs Garen (W, CS@10=60 vs 44, laneXp=60.8%, Vis=44, tick 4461 20 two-tick reversals).
- G3 Gnar 4/7/7 vs Gwen (L, CS@10=61 vs 64, laneXp=53%, Vis=16, tick 30171 flankAt idle 12s & tick 30996 等待补刀 stop -821HP).
- G4 Rumble 6/7/6 vs Ambessa (L, CS@10=71 vs 37, Dmg=51223, tick 3005-3124 56 reversals 等待补刀<->等待队友).
- Series: CS@10=65.5 (opp=44.8), laneXp=61.7%, avgVis=27.3, outOfRange=982, intentPingPongs=214, faults=0.

## Fixes Applied for BO5 #37
1. **Stop Reversal Loop (`base.js`, `lane-safety.js`)**: Removed `spacingTookDmg` clearing `waitSpacingActive`, kept the 28-tick latch active across non-cast ticks, gated `regroupUntil` forward `path_to` override behind `hp >= 50%`, and fixed `stableFm` latch (`ctx.tick >= stableFmUntil` instead of `|| last`).
2. **Stop Stationary Damage (`index.js`, `lane-safety.js`)**: Cleared `flankAt`/`zoneAt`/`ambushHoldFire` on damage or close enemy and routed through `finishTick()`; exited passive `等待补刀` when `!lanePhase && !last && waitingUnderFire` (fixing G3 -821HP stop).
3. **Pre-Epic 3-Stage Rotation (`macro.js`, `base.js`)**: Removed top hard gates on `voidgrubs`/`elemental_dragon` in `macro.js` so pre-epic signals fire at T-60s..T-45s, widened top-pit rotation release to 900 ticks (45s) while keeping pre-10m top lane protected from walking 14,000u to dragon.
4. **1+1 Specialist (`heroes/garen.js`, `specialists.js`)**: Added dedicated Garen module (R true-damage execute, W shield/tenacity reactive cast, Q AA-reset & gap-close, E spin stickiness).

## BO5 #37 Targets
- Cut intentPingPongs < 100, recover laneXp >= 72% and CS@10 >= 75, improve pre-epic top-pit vision/presence, add `heroes/gwen.js` next.
