# B1 (Top) Private Notes — Post BO5 #20

## Key Telemetry (BO5 #20: 0W-3L)
- CS@10=90 (+31 vs opp), lane XP=73.9%, Vision=78 (+28 vs opp): keep laning/farming/vision base intact.
- Regressions fixed: avgDeaths=17.3/g (base.js early-return missed declinedTrade), avgPitOverpullWhileBaseThreat=16.3s/g (macro.js defense didn't clear pit/request or force recall on criticalBase), unusedActives=5 QSS/Scimitar (survival.js missed charm/fear and low-HP escape).

## BO5 #21 Plan
1. Verify declinedTrade + lowHpMp farm-range tighten cuts lane deaths without hurting CS@10.
2. Confirm criticalBase defense immediately drops pit contracts/TP calls.
3. Track playbook consumption: teamfightStyle/priorityTargets/alliedMarksOn/stasisTicks in teamfight.js, CROSS_MAP_SYNC/WOMBO_ENGAGE/PEEL_CARRY/BAIT_TRAP in comms.js, objectiveFocus in jungle.js, level1Plan in macro.js.
