# B1 (Top) Private Notes — Post BO5 #34

## Key Telemetry (BO5 #34: 0W-3L Series Loss)
- G1 Gnar 5/9/6 vs Fiora (L, CS@10=75 vs 45, laneXp=52.7%, Vis=21, peakDeadGold=1656g).
- G2 Aatrox 6/8/5 vs Gwen (L, CS@10=77 vs 42, laneXp=76.4%, Vis=29, peakDeadGold=1305g, 35:10 等待补刀/资源前落位/清野 oscillation).
- G3 Darius 3/12/9 vs Malphite (L, CS@10=80 vs 35, laneXp=83.0%, Vis=21, JglCS=16, 24:36 推线 stop 62/80t took 1015 HP).
- Series: CS@10=77.3 (opp 40.7), laneXp=70.7%, avgVis=23.7, enemyBasePresenceAfter20m=1.3%, structureCastsAfter20m=6.3/g, latePassiveWaitAfter14m=22.9%, faults=0.

## Fixes Applied for BO5 #35
1. **Post-20m Conversion Structure Filter (`macro.js`)**: Included exposed living `inner`, `inhibitor`, and `nexus` turrets in `order.conversion` alongside `outer`/crystal/`nexus` so `deathAdvantage >= 2` windows convert into mid/highland towers instead of stalling.
2. **Post-14m Push Wait & Stationary Damage Fix (`base.js`)**: Restricted `order.wait = waitForLastHit(...)` in `推线` to `lanePhase && !order.pushLane && !waitingUnderFire(ctx)` (eliminating G3 24:36 62-tick stop taking 1015 HP and cutting 22.9% late passive wait); locked `tightPreEpic` (<=30s) against distant passive `等待补刀` pull-back (G2 35:10 oscillation).
3. **Pre-Epic High-Gold Recall Exemption (`recall.js`)**: Decoupled `highGoldExempt` from uncapped `nextCombine` to `gold >= 1500` so B1 spends 1500g+ spikes safely before objectives.
4. **Non-Jungler CarryCamp Gate (`jungle.js`)**: Disabled top `carryCamp` during `majorSoon`, `baseOpen`, `convert`, `conversion`, `siege`, or active `pushLane` near a structure.
5. **KiteOut / ZoneEdge Single-Writer & Hysteresis (`index.js`, `teamfight.js`)**: Prevented `zoneEdge` from competing with `kiteOut`, fixed `blockedZone` fallback to `mem.retreat?.id`, and widened `zoneEdge` exit band by +48u to stop 2-tick boundary reversals.
6. **Pre-Objective Ward Unblock (`vision.js`)**: Allowed `top` to ward during `path_to` when `visionPit || majorSoon` is active.

## BO5 #35 Targets
- Keep CS@10 >= 75 and laneXp >= 72%, lift enemyBasePresenceAfter20m >= 10% and structureCastsAfter20m >= 15/g, cut latePassiveWaitAfter14m <= 10%, peakUnspentGoldOnDeath <= 1500g, avgDeaths <= 6.

## Offline Specialist Bootcamp Additions
- Added `heroes/shen.js` (global R ally save prior to enemy check, P07 600u path-taunt E with landing safety & escape fallback, W P09 projectile/trade block, Q P29 instant AA-reset).
- Added `heroes/rumble.js` (heat 50..99 Danger Zone & overheat gating, R P19 cluster/CC/all-in placement before overheat, E P01 harpoon lead/heat-build, Q P06 cone burn + melee kite, W P17/P18 shield/chase).
- Added `heroes/ambessa.js` (passive AA weaving between 70-energy skills, R P20 14t-delay lead/CC/cluster engage with landing safety, Q P06 375u range clamp, W P04 incoming/trade shield-blast, E P05 outer-ring spacing).