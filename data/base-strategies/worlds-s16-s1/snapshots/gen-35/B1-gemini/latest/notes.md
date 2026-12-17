# B1 (Top) Private Notes — Post BO5 #35

## Key Telemetry (BO5 #35: 3W-2L Series Win)
- G1 Ambessa 3/7/1 vs Renekton (L, CS@10=60 vs 53, laneXp=76.4%, Vis=17, 13670-13789 fm/stopTol 47 turns).
- G2 Fiora 6/9/4 vs Galio (W, CS@10=65 vs 57, laneXp=76.4%, Vis=33, peakDeadGold=1604g).
- G3 Garen 8/5/4 vs Vayne (W, CS@10=55 vs 62, laneXp=60.3%, recalls0-14m=5).
- G4 Gwen 7/5/2 vs Mordekaiser (L, CS@10=61 vs 51, Dmg=50496, 23698-23817 preEpicRotate<->laneAction 116 flips).
- G5 Riven 10/3/13 vs Tryndamere (W, CS@10=64 vs 28, Vis=41, 39 micro reversals on generic fallback).
- Series: CS@10=61.0 (regressed from 77.3), laneXp=68.3%, avgVis=28.4, outOfRange=1097, faults=0.

## Fixes Applied for BO5 #36
1. **Pre-Epic Rotate Hysteresis & Early Top Wave Priority (`base.js`, `macro.js`)**: Added `pitGatherUntil` 35-tick latch so `threatened` boundary flicker no longer ping-pongs `资源前落位` and `等待补刀` (fixing G4 116-flip stall); gated `<12:00` top `preEpicRotate` behind wave crash (unless `preEpicEta <= 480` on top pit) and tightened `firstGrubsSoon` for top to `9120..9800` while adding `herald`/`voidgrubs`/late `elemental_dragon` to `preEpicRally`.
2. **Farm Target Latch & Stand Deadband (`lane-safety.js`)**: Latched non-last-hit `fm` for `8..16` ticks and applied `decision.deadband` between `stopTol` and `moveTol` to eliminate G1/G5 `等待补刀` target/stop jitter.
3. **Recall Self-Cancel Lock & Threat Evidence Gate (`recall.js`, `base.js`)**: Cut self-canceled recall retry lock from 300t to 40t (with `<28%` HP bypass) and gated `avoidTrade`/`declinedTrade` behind real enemy range/cast threat to recover `laneXpAttend >= 70%` and `CS@10 >= 75`.
4. **1+1 Specialist (`heroes/riven.js`, `specialists.js`)**: Added dedicated Riven module with Runic Blade AA weaving, Q3 knockup cycle, W Ki Burst stun, E Valor shield/escape dash, and R1/R2 Wind Slash execute.

## BO5 #36 Targets
- Recover CS@10 >= 75 and laneXp >= 72%, cut intentPingPongs and two-tick reversals, add `heroes/gwen.js` or `heroes/garen.js` next.