# B1 (Top) Private Notes — Post BO5 #44 (Gen 45)

## BO5 #44 Telemetry (1W-3L)
- G1 Gwen vs Mordekaiser (L, 33.98m): 7/7/7, CS@10=47 (opp 80), CS=130 (opp 176), laneXP=62.1%, outOfRange=210, pre14Recalls=6, peakUnspentGold=1590.
- G2 Aatrox vs Ambessa (L, 48.38m): 12/10/7, CS@10=65 (opp 43), CS=246 (opp 141), laneXP=56.2%, outOfRange=381, pre14Recalls=5, peakUnspentGold=2004.
- G3 Riven vs Malphite (W, 30.81m): 5/4/3, CS@10=57 (opp 51), CS=104 (opp 193), laneXP=54.4% (opp 72.6%), outOfRange=236, pre14Recalls=6.
- G4 Garen vs Vayne (L, 45.61m): 13/12/3 (opp 29/4/13), CS@10=53 (opp 60), CS=213 (opp 332), laneXP=59.4% (opp 77.2%), outOfRange=293, peakUnspentGold=2115.
- Aggregate: 33 deaths, missedCs.outOfRange=1120 vs mistimed=32, proposalsSent=417.

## Confirmed Root Causes & Gen 45 Fixes
1. **Laning Lane-Swap Bug (`macro.js`)**: `vacant` outer-tower swap fired at tick 9600–21600, counted own outer tower loss, and reassigned `role==='top'` to `bot` while masking top waves (`coveredWave`). Disabled top swap during `tick < 16800 || laneDuty || collectLane`, removed own-outer trigger, and cleared stale `dragonSide`.
2. **Pre-Epic Over-Rotation, Threat Override & Enemy Epic Steal (`base.js`, `vision.js`)**:
   - `pitLatchLive` no longer overrides `threatened`.
   - Added walk-ETA gating (`walkEtaToRally`) and `topSkipDragon` so top stays for lane waves instead of rotating 60s early or walking cross-map to non-soul dragons.
   - Added enemy epic-taken detection (`foeTookEpic` -> `epicJustLost`) to clear `pitGatherUntil`, immediately disengage/recall, and ping `RETREAT`.
   - Added 2-ally pit-choke latch (`坑口等队友`) for unstarted baron/dragon contracts.
   - `vision.js` now reuses `order.preEpicRotate`, never overrides wave-farming intentTags, and dedupes stealth wards within 120t/1600u.
3. **Mid/Late High-Gold Recall (`base.js`)**: Added post-laning high-gold recall branch using `shop.state.nextCombine` outside `passiveLane` so B1 resets instead of dying with 1500–2115g.
4. **Retreat `order.hold` & Garen E Chase (`index.js`, `heroes/garen.js`)**: Exempted `disengaging`, outnumbered states, and `'等待队友'`/`'保持兵线距离'` from `inFaceFoe` hold-clearing; preserved `retreatMove` across `micro()` unless lethal execute; gated Garen E chase and Q into ranged kiters on `!hold && !disengaging`.
5. **`survival.js` `hasBurstPrim` Bug**: Fixed `spec[k]` -> `(spec.kit || spec)[k]` so enemy dash/execute primitives trigger defensive shields/actives properly while keeping Flash HP threshold disciplined.
6. **TP Flank & Comms Discipline (`macro.js`, `comms.js`)**: Gated `tpFlankAnchor` on `!laneDuty`, safe landing, and healthy ally fight; added per-target `PROPOSE(GANK)` cooldown (20s send / 30s on REJECT) and honest 15s-ETA ACK/REJECT discipline.

## BO5 #44 G2 Post-Game Hotfix (0/16/0 Gnar vs Vayne)
- **X-Ray Stationary Damage (ticks 7724..7786, hpLost=291)**: `dropAggro()` in `lane-safety.js` fell back to unwalkable `toward(here, back, 420)` near top-left wall, and `underFireNow`/`sheddingMinionAggro` pathed to `order.retreat` within 90u of turret center. Fixed with `passable(stepBack) ? stepBack : safeBack` and `dist(here, back) > 220 ? back : o.fountain`.
- **Fed/Level-Ahead Enemy Respect (`base.js`, `lane-safety.js`)**: Added scoreboard+level `isFedFoe`/`fedFoe` detection to raise disengage threshold (+12%), block 1v1 trades/commits into fed foes, widen `spacingEntry` (+180u) and `lanePad` (+110u), and enable deep retreat.
- **Pit Confirmation & Safe Choke (`base.js`)**: Staged pre-epic/prep gather at `preEpicRally` choke (1275u toward fountain) instead of pit center; required 3+ healthy allies (or 2+ with jungler & 0 enemies on non-Baron/Elder) before entering pit, with immediate `fallBack` when outnumbered/under fire.

## BO5 #45 Telemetry (0W-3L) & Gen 46 Fixes
- G1 Darius vs Mordekaiser (L, 58.74m): 20/4/10, CS@10=59 (+9), CS=289, highGround=102.9/620.1s, pitStall=45.6s.
- G2 Gnar vs Vayne (L, 32.52m): 0/16/0, CS@10=58 (+4), CS=153, tradeNet=-1373.
- G3 Gwen vs Ambessa (L, 46.15m): 14/8/10, CS@10=62 (+13), CS=161 (opp 245, -84 CS), highGround=0/335.7s, pitStall=209.1s.
- **Gen 46 Root-Cause Fixes**:
  1. `macro.js` + `recall.js`: Stopped setting `preEpicEta = 0` for alive idle epics (`epicIdleAlive`), unlocking `split` and `safeToRecall`; hoisted `closingFinish` above `majorSoon` so high-ground closing suppresses pit rallies; unified epic arrival & `readyTick` to 600t; tightened `baronActive` to 2+ enemies or damaged; removed unreachable `laneDutySince`.
  2. `base.js` + `comms.js`: `坑口等队友` now reads `order.pitInfo.recommendedTeamState` + B2 in pit (<=650u) to commit immediately on burn states, enforces a 100t hard timeout + 240t cooldown releasing idle pit camps back to lane, and stops `majorPrepCall` spam on idle full-HP epics; added Flash-CD cross-river REJECT guard.
  3. `closing.js`: Replaced fountain `path_to` in `收官避火` with zeroThreat turret-rim step-out or short step behind allied minions.
  4. `teamfight.js` + `index.js` + `heroes/gnar.js`: Filtered P01 autos (`width > 18`) in `incoming()`, required `movingAway` on `escapeDash`, revoked non-lethal forward P07/P20/P26 dashes during `hold`/`disengaging`, gated Mega Gnar E on `!hold && !disengaging`, and derived Gnar `pullThreat` from `heroSpec` kit primitives.

## BO5 #45 G1 Post-Game Hotfix (4/12/1 Garen vs Fiora, 65 faults)
- **65 Runtime Faults (`base.js:427`)**: `idleRelease` cleared `camp = undefined` while local `const epic` stayed truthy, causing `camp.hp > 0` to throw `TypeError`. Changed `epic`/`pitMode` to `let`, cleared them alongside `camp`, and guarded `camp?.hp > 0`.
- **High-Gold Recall & Fed Foe Respect (`base.js`)**: Opened laning high-gold recall (`waveCrashed && !waveToCollect` or `>=1250g` with `fedThreat`/`!waveToCollect` when `safeToRecall`) and kept `fedThreat` active even with 1 ally when `<68%` HP.
- **Early-Return Combat Swallow & Dying Ignite (`index.js`)**: Exempted `farmDamaged || inEnemyRange` from L199/L244 passive-farm early return; moved Ignite to `finish()` so both execute and dying (`<=28%` eff HP within 600u) fire Ignite on every non-recall tick.
- **BO5 #45 G2 Post-Game Hotfix (5/7/1 Gnar vs Darius, W, 0 faults, CS@10=74/+9)**:
  - `index.js`: Fixed `laneDisengage` operator-precedence early return swallowing Q/E slows & escapes while chased; temporarily cleared `order.hold` around `fight()` when `disengaging` under fire so `f.enemy` resolves while preserving `retreatMove` and stripping forward dashes/AAs; wired `waitingUnderFire` into `farmDamaged` + step-back guard to cure the 83t/312hp `等待补刀` stationary-damage window.
  - `shop.js`: Added physical-matchup `plated_steelcaps` boot adaptation (via `roster.damageType`, moved to index 1 so tier-2 boots finish after 1st core instead of sitting on 300g boots at 29m).
- **Next Backlog (post-G3 / full window)**: `base.js` L208 weak-side post-epic-lost mandatory `fallBack` when `fedNear` or enemy JG missing; `comms.js` weak-side GANK cooldown x2 + Flash-CD / 30s enemy-JG-intel gating.
