# B2 notes
- BO5#22: doorBounces 62, pit-while-base 323.4s, CS@10 72→61.4 after Gen21. Reinforce 3600 was the CS leak; outer-ring shop.purchase was the bounce.
- Fixed: recall outer ring no longer probes buys; shopCooldown 120t; defense on crystal/inhib/nexus/gate hits; non-request reinforce 1800; baron/elder smite approach 1800 / 4.5x, cast still 550.
- BO5#23 2-3: vis 48, post-20 structure casts 0.6/g, missedSmiteInPit 1, smite held on deaths. majorPush now beats camp/pit; approach peel 18% / 1400 / +320; smite cast stays 550. Oracle scan no longer returns without wardCharges.
- Next: if CS@10 < 70, do not widen gank radius. If structure casts stay <1 after 20m, check pitMode still preempts majorPush. If vis<45, confirm control ward still places when oracle charges are 0.
- Smoke tick 12133 rammus: postWaveRecall read camp.hp while camp was undefined (200 faults). Guard camp before hp; prepPit/camp skip while majorPush so baron buff stays on structures.
