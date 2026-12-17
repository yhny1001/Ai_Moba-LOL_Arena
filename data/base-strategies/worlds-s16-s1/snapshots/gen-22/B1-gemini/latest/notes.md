# B1 (Top) Private Notes — Post BO5 #22

## Key Telemetry (BO5 #22: 3W-2L Series Win)
- Wins/Improvements: CS@10 72.5 -> 78 (+13.2 vs opp), avgVision 40.8 -> 54.8 (+8.6), structureCastsAfter20m=31.4/g, enemyBasePresenceAfter20m=9%.
- P0 Issues Fixed for BO5 #23:
  1. doorBounces=20 (G1=17): `recall.js` extends pre-14m non-critical `retryRecallAt` to 300t and restricts post-interrupt shelter walk to `criticalRecall`.
  2. 14m+ passiveWait=30% & missedCsOutOfRange=1589: `lane-safety.js` tightens `threats` HP/nextWindow thresholds (0.38/40 + range edge), gates `unsafe(here)` on `health<0.42`, and adds 8-tick retreat cap + hysteresis.
  3. avgPitOverpullWhileBaseThreat=128.7s/g: `macro.js` expands `criticalBase` to 3600u + base-hitting minions, blocks `cutWave` override during `criticalBase`, and forces `order.anchor=order.defense.position` while clearing pit/siege fields.
  4. Teamfight targeting & ally payloads: `teamfight.js` keeps targeting under `order.hold` during defense/contestedPit/fieldTarget, replaces hardcoded 1650 fallback with `seekRange`, and checks `heroSpec` P27/P17/P18 payload delivery.
  5. Objective comms: `comms.js` detects `urgentBoss` (damaged baron/elder/dragon or deadEnemies>=2) even during non-push contracts.
  6. Unused actives (5): `survival.js` removes `holdForFarm`/`laneDisengage` block on non-emergency actives and enables defensive actives at <45% HP while farming.
  7. Early-return safety: `base.js` sets `order.declinedTrade` on regroup `farmAction` return and gates `cutWave`/`globalArrival` on `laneHold`.

## BO5 #23 Watchlist
- Keep CS@10 >= 80, cut doorBounces -> 0, 14m+ passiveWait < 20%, pitOverpullWhileBaseThreat < 30s/g, unusedActives -> 0.
