# B1 (Top) Private Notes — Post BO5 #40 (S16.3)

## Key Telemetry (BO5 #40: 2W-2L, USA WINS BO5)
- G1 Gwen vs Fiora: L 38.8m, 5/11/2, CS@10=64 (+11), FinalCS=166, Vis=18, laneXp=72.8%.
- G2 Fiora vs Ambessa: W 60.9m, 24/4/8, CS@10=67 (+27), FinalCS=279, Vis=69, laneXp=68.3%, closing took 22.2m.
- G3 Riven vs Ambessa: L 41.6m, 9/8/6, CS@10=84 (+58), FinalCS=210, Vis=30, laneXp=73.8%, 27 reversals @ 21:05.
- G4 Fiora vs Darius: W 39.7m, 15/5/9, CS@10=69 (+19), FinalCS=212, Vis=26, laneXp=65.9%, 24 reversals @ 21:06, 2 deaths w/ TP unused.
- Aggregate: avgEnemyBasePresenceAfter20m=2.3%, endWindows highland=9%, avgPitOverpullWhileBaseThreat=9.6s/g (38.4s), avgDeaths=7.0 (up from 2.0).

## Confirmed Root Causes & Gen 41 Fixes
1. **Highland Closing (P0-1, `macro.js`)**: Side-wave claim (`collectedLane`) ran whenever `dist(here, enemyBase) >= 3200` and cleared `baseOpen = false`, pulling B1 back to side waves during closing windows. Added `closingFinish` guard so `baseOpen`/2+ death advantage closing windows stop side-wave claims and never clear `baseOpen` (own-base defense still overrides).
2. **Pit Overpull During Base Defense (P0-2, `teamfight.js` + `index.js`)**: `field()`'s `if (pit)` block ran before `if (o.defense) return`, allowing damaged pits to overwrite defense with `fieldTarget`. Gated `if (pit)` on `!o.defense && !o.criticalBase && !o.closing?.homeUrgent` and gated `order.fieldTarget` in `index.js` on `!order.defense && !order.criticalBase`.
3. **S16.3 Unified Pit Ledger (`jungle.js`, `teamfight.js`, `index.js`)**: Wired `inspectPit(ctx, best)` so all 5 seats share identical `COMMIT_FINISH` / `TURN_AND_FIGHT` / `BURN_WITH_ZONER` state, `pitBreachers`, `primaryFocusId`, and `zonerSeatId`. Allowed self-defense/dodge during `pitMode` when `pitDanger` triggers outside `inCommitFinishWindow`.
4. **S16.3 Long-Range P16 Beam Ult (`teamfight.js`, `index.js`)**: Restricted >3200u beam ults to executes, hard CC (>=12t), active epic pit contests, or `CROSS_MAP_SYNC`.
5. **20Hz Flank Ping-Pong (P1-4, `index.js`, `teamfight.js`)**: Latched `flankThreatUntil` (+35t), synced `mem.flank.exposedUntil`, and recorded `flank.waitHp = h.hp` while en route.
6. **Teleport Exits (P1-5, `macro.js`, `base.js`, `recall.js`)**: Added `tpDefAnchor` for base defense (`传送回防`) and `tpFlankAnchor` for 2v2+ remote teamfights (`传送侧翼`), with `tpSafe` enemy/skillshot checks.
7. **Gen 40 Death Regression & Cleanup (`base.js`, `comms.js`, `heroes/fiora.js`, `heroes/gwen.js`)**: Added `fogRisk` (`lastSeenEnemies`) and HP/range tightening on `collectAt`/`collectHold`; trimmed `comms.js` bloat; added Fiora vital quadrant Q targeting (`fiora_vital` / `fiora_r_vitals`) and Gwen `!order.hold` E gate.
