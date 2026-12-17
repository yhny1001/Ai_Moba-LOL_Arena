# B2 notes
- BO5#22: doorBounces 62, pit-while-base 323.4s, CS@10 72→61.4 after Gen21. Reinforce 3600 was the CS leak; outer-ring shop.purchase was the bounce.
- Fixed: recall outer ring no longer probes buys; shopCooldown 120t; defense on crystal/inhib/nexus/gate hits; non-request reinforce 1800; baron/elder smite approach 1800 / 4.5x, cast still 550.
- BO5#23 2-3: vis 48, post-20 structure casts 0.6/g, missedSmiteInPit 1, smite held on deaths. majorPush now beats camp/pit; approach peel 18% / 1400 / +320; smite cast stays 550. Oracle scan no longer returns without wardCharges.
- Next: if CS@10 < 70, do not widen gank radius. If structure casts stay <1 after 20m, check pitMode still preempts majorPush. If vis<45, confirm control ward still places when oracle charges are 0.
- Smoke tick 12133 rammus: postWaveRecall read camp.hp while camp was undefined (200 faults). Guard camp before hp; prepPit/camp skip while majorPush so baron buff stays on structures.
- BO5#25: deaths 17.3 after Gen24 solo fieldTarget (o.role===jungle) and 1800 smite walk-in. doorBounces 28. ShopRejects boots exclusive x2. Pit-before-60s presence 1/5.
- Recalibrated: no solo force unless GANK+1 ally and victim<45% HP; smite approach cap 1400 and only near smiteDmg; flash uses smiteDmg; shop cooldown 240 + mana cooled; boots tier blocks second boots; defense if invaders within 2400; prepPit sets visionPit.
- Smite held on 319/670/1176 deaths was out of 550 execute (telemetry 550-1400). Do not spend smite above threshold; flash only when hp<=smiteDmg or steal.
- Next: if deaths stay >8, check field() still forces on friends.length>=2 only. If CS@10<70, do not widen gank. If doorBounces>8, confirm cooled includes mana.
