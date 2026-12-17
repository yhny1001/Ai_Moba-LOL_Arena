# B1 (Top) Private Notes — Post BO5 #38

## Key Telemetry (BO5 #38: 0W-3L)
- G1 Gnar vs Renekton 2/9/1: CS@10=46 (opp=76), laneXp=57.1%, recalls0-14m=11, Vis=38.
- G2 Garen vs Darius 11/11/0: CS@10=67 (opp=51), peakUnspentGoldOnDeath=1826g, Vis=20.
- G3 Riven vs Mordekaiser 7/4/1: CS@10=54 (opp=63), laneXp=58.5%, Vis=28.
- Series Regression: CS@10 66.7 -> 55.7 (-11.0), missedCs.outOfRange=491, avgStructureCastsAfter20m=0.0, avgLatePassiveWaitAfter14m=25%.

## Root Causes & Fixes for BO5 #39
1. **Revert `heldFm` Last-Hit Lockout (`lane-safety.js`)**: `gapTo(last) > range + 27` kept `heldFm` locked for 10..18 ticks instead of walking to imminent `last`. Reverted so `last` always takes immediate priority and `stableFm` only latches when `!last` (6..10t).
2. **Clear Stale Post-14m Lane State (`lane-safety.js`)**: Explicitly reset `o.waveToCollect = false; o.holdWave = false; o.pitInvitation = undefined;` when `!o.lanePhase`.
3. **Pre-Epic Two-Stage Rally & Vision (`macro.js`, `base.js`, `vision.js`)**: Moved `preEpicRally` to 1275u safe choke (1200-1350u band), tightened top `tightPreEpic` rally band with 1200-1350u pit-distance check, and added two-stage pre-epic vision movement in `vision.js` (rally to `preEpicRally`, then push into 550u ward circle with allies) while preserving 550u ward cap.
4. **Champion Micro Fixes (`heroes/gnar.js`, `heroes/garen.js`)**: Tightened Mini Gnar E escape threshold from 95% HP to 66% / real threat to stop abandoning waves vs Renekton; gated Garen Q gap-close engage with safe landing, advantage/recent-cast check, and anti-pull-punisher guard vs Darius.

## BO5 #39 Targets
- Recover CS@10 >= 70, laneXp >= 70%, outOfRange < 250/g, post-20m structure attacks > 0, and close pre-epic 60s/30s safe-choke + double-ward loop.