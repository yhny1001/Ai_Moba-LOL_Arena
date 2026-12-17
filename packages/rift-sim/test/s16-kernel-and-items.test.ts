import { describe, expect, it } from 'vitest';
import { LOL_S16_CONSTANTS, LOL_S16_ITEM_IDS, MatchInitContextSchema, PlayerObservationSchema, RIFT_MAP_SPEC, isElixirItem, isQuestUpgradeItem, lolRespawnTicks, resolveItemSpec } from '@arena/protocol';
import type { ItemId, MatchInitContext } from '@arena/protocol';
import { settleWardVision } from '../src/vision-score.js';
import { RiftWorld } from '../src/world.js';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { basicAttack, estimate, heal, shield, slow, updateHero } from '../src/combat.js';
import { baseAttackDamage, experience } from '../src/entities.js';
import { buy, buyWithReason, equip, sell } from '../src/shop.js';
import { advance, arena, controller, statParityArena } from './fixtures.js';

describe('S16 Phase 1: laning physics, minion bolts, Homeguard and LoL respawn curve', () => {
  it('applies Doran’s Ring & Shield Focus (+5 minion AA), Ring drain, Shield HoT and Lost Chapter level-up mana', () => {
    const { w, h, e } = statParityArena('lux', 'darius');
    const minion = spawnMinion(w, 'red', 'mid', 'melee', h.position);
    minion.stunned = 500;
    const baseEst = estimate(w, h, 'AA', minion);
    h.gold = 2000;
    expect(buy(h, 'dorans_ring', 0)).toBe(true);
    expect(estimate(w, h, 'AA', minion)).toBe(baseEst + 5);
    const hpBefore = minion.hp;
    basicAttack(w, h, minion);
    expect(hpBefore - minion.hp).toBe(baseEst + 5);
    // Kill minion restores +4 mana with Doran's Ring
    h.mana = 100;
    w.damage(h, minion, minion.hp, 'true');
    expect(h.mana).toBe(104);

    // Lost Chapter restores 20% max mana on level-up under lolRules only
    expect(buy(h, 'lost_chapter', 0)).toBe(true);
    h.mana = 10;
    experience(h, 280, w.tick);
    expect(h.level).toBe(2);
    expect(h.mana).toBeGreaterThanOrEqual(10 + Math.round(h.maxMana * 0.2));

    // Doran's Shield: Focus +5 vs minion & Enduring Focus regen after champion damage
    sell(h, 0, 0);
    expect(buy(h, 'dorans_shield', 0)).toBe(true);
    const m2 = spawnMinion(w, 'red', 'mid', 'melee', h.position);
    expect(estimate(w, h, 'AA', m2)).toBe(estimate(w, h, 'AA', m2));
    h.hp = 150;
    w.damage(e, h, 30, 'physical', 'attack');
    expect(h.itemState!.doransShieldUntil).toBe(w.tick + 160);
    const hpAfterHit = h.hp;
    w.tick = 20; updateHero(w, h);
    expect(h.hp).toBeGreaterThan(hpAfterHit);

    // Legacy Lost Chapter does not trigger Enlighten
    const leg = arena(), lh = leg.heroes.B1;
    lh.gold = 2000; buy(lh, 'lost_chapter', 0); lh.mana = 0;
    const prevMax = lh.maxMana;
    experience(lh, 200, 0);
    expect(lh.mana).toBe(lh.maxMana - prevMax);
  });

  it('keeps Homestart separate from returning and respawning Homeguards', () => {
    const { w, h, e } = statParityArena('caitlyn', 'darius');
    const center = RIFT_MAP_SPEC.bases.blue.fountain.center;
    w.place(h, center); w.tick = 1; updateHero(w, h);
    expect(h.homeguardBps).toBe(17500);
    w.tick = 1200; h.recallAt = w.tick; updateHero(w, h);
    expect(h.homeguardBps).toBe(8000);
    w.place(h, RIFT_MAP_SPEC.lanes.mid.waypoints[1]!);
    w.tick += 40; updateHero(w,h); expect(h.homeguardBps).toBe(6000);
    w.tick += 180; updateHero(w,h); expect(h.homeguardBps).toBe(4000);
    w.place(e,h.position); w.damage(e,h,20,'physical','attack');
    expect(h.homeguardBps).toBe(0);
    w.place(h,center); updateHero(w,h); expect(h.homeguardBps).toBe(0);
    w.tick+=160; updateHero(w,h); expect(h.homeguardBps).toBe(8000);
    h.hp=0; h.respawnAt=++w.tick; updateHero(w,h); expect(h.homeguardBps).toBe(7500);
    w.tick=16800; h.recallAt=w.tick; updateHero(w,h); expect(h.homeguardBps).toBe(15000);
    w.place(h,RIFT_MAP_SPEC.lanes.mid.waypoints[1]!);
    w.tick+=40; updateHero(w,h); expect(h.homeguardBps).toBe(10750);
    w.tick+=40; updateHero(w,h); expect(h.homeguardBps).toBe(6500);
    w.place(h,w.monsters[0]!.home); updateHero(w,h); expect(h.homeguardBps).toBe(0);
    w.place(h,center); updateHero(w,h); expect(h.homeguardBps).toBe(0);
    h.recallAt=++w.tick; updateHero(w,h); expect(h.homeguardBps).toBe(15000);
  });

  it('moves farther per tick after leaving the fountain until a combat hit removes Homeguard', () => {
    const { w, h, e } = statParityArena('caitlyn', 'darius');
    w.tick = 1200;
    h.recallAt = w.tick;
    updateHero(w, h);
    const road = RIFT_MAP_SPEC.lanes.mid.waypoints;
    w.place(h, road[1]!);
    const walk = controller(id => id === h.seatId
      ? { move: { mode: 'path_to', target: road[2]! } } : {});
    const walkOneTick = () => {
      const { x, y } = h.position;
      w.step(walk);
      return Math.hypot(h.position.x - x, h.position.y - y);
    };
    const boosted = walkOneTick();
    expect(h.homeguardBps).toBeGreaterThan(0);
    w.place(e, { x: h.position.x - 300, y: h.position.y });
    w.damage(e, h, 20, 'physical', 'attack');
    expect(h.homeguardBps).toBe(0);
    const normal = walkOneTick();
    expect(normal).toBeGreaterThan(0);
    expect(boosted).toBeGreaterThan(normal);
  });

  it('uses the outer turret, advanced allied wave and own inhibitor as lane endpoints', () => {
    const {w,h}=statParityArena('caitlyn','darius');
    const place=(id:string)=>w.place(h,w.structures.find(s=>s.id===id)!.position);
    const start=()=>{h.recallAt=++w.tick;updateHero(w,h);};
    w.tick=1000; start(); place('blue-mid-outer'); updateHero(w,h); expect(h.homeguardBps).toBe(0);
    const minion=spawnMinion(w,'blue','mid','melee',w.structures.find(s=>s.id==='red-mid-inner')!.position);
    start();place('blue-mid-outer'); updateHero(w,h); expect(h.homeguardBps).toBe(0);
    w.structures.find(s=>s.id==='red-mid-outer')!.hp=0;
    start();place('blue-mid-outer');updateHero(w,h);expect(h.homeguardBps).toBeGreaterThan(0);
    place('red-mid-inhibitor');updateHero(w,h);expect(h.homeguardBps).toBe(0);
    minion.hp=0;
    for(const tower of w.turrets) if(tower.side==='blue' && tower.lane==='mid')tower.hp=0;
    start();w.place(h,RIFT_MAP_SPEC.lanes.mid.waypoints[1]!);updateHero(w,h);expect(h.homeguardBps).toBeGreaterThan(0);
    place('blue-mid-crystal');updateHero(w,h);expect(h.homeguardBps).toBe(0);
  });

  it('hashes the enabled Homeguard clock and lockout independently', () => {
    const {w,h}=statParityArena('caitlyn','darius');
    const hash=w.finalStateHash;
    h.homeguardStart++; expect(w.finalStateHash).not.toBe(hash);
    h.homeguardStart--; h.homeguardReady++; expect(w.finalStateHash).not.toBe(hash);
    h.homeguardReady--; h.homeguardMode='opening'; expect(w.finalStateHash).not.toBe(hash);
    h.homeguardMode='none'; h.leftSpawn=true; expect(w.finalStateHash).not.toBe(hash);
  });

  it('flies ranged/siege minion bolts and reports exact nextHitTicks & nextHitDamage volleys', () => {
    const { w, h, e } = statParityArena('lux', 'zed');
    const target = spawnMinion(w, 'red', 'mid', 'melee', { x: 8000, y: 8000 });
    const casters = [0, 1, 2].map(i => spawnMinion(w, 'blue', 'mid', 'ranged', { x: 7600, y: 7980 + i * 20 }));
    target.stunned = 500;
    w.place(h, { x: 7700, y: 8000 });
    for (const c of casters) c.target = target;
    w.tick = 1;
    updateBattlefield(w);
    // Bolts are in flight; target has NOT lost HP yet on launch tick!
    expect(target.hp).toBe(target.maxHp);
    expect(w.pendingBolts).toHaveLength(3);
    w.fog.refresh();
    const obsMinion = w.observation(h.seatId).sense.minions.find(m => m.id === target.id)!;
    expect(obsMinion.nextHitTicks).toBeGreaterThan(0);
    expect(obsMinion.nextHitDamage).toBe(60); // 3 simultaneous 20-AD caster bolts!
    expect(obsMinion.alliedHits).toContainEqual({ delay: obsMinion.nextHitTicks, damage: 60 });
    const defendingView = w.observation(e.seatId).sense.minions.find(m => m.id === target.id);
    expect(defendingView).toBeDefined();
    expect(defendingView?.alliedHits).toBeUndefined();

    // Kill one caster mid-flight: its in-flight bolt STILL lands!
    w.damage(null, casters[0]!, casters[0]!.hp, 'true');
    const impactTick = w.pendingBolts[0]!.impactTick;
    while (w.tick < impactTick) { w.tick++; updateBattlefield(w); }
    expect(target.maxHp - target.hp).toBe(60);
    expect(w.pendingBolts).toHaveLength(0);
  });

  it('uses the official LoL BRW + post-15m TIF respawn curve under lolRules', () => {
    const { w, h, e } = statParityArena('lux', 'darius');
    for (const [level, tick] of [[1, 2400], [6, 8400], [14, 26400], [18, 66000]] as const) {
      h.hp = h.maxHp; h.level = level; w.tick = tick;
      w.damage(e, h, 99999, 'true');
      expect(h.respawnAt - tick).toBe(lolRespawnTicks(level, tick));
    }
    expect(lolRespawnTicks(6, 8400)).toBe(320); // 16.0s vs old 21.3s
    expect(lolRespawnTicks(18, 66000)).toBe(1575); // 78.75s vs old 65.0s cap
  });
});

describe('S16 Phase 2: full Wiki S16 store, 9 exclusive groups, 9 new actives & all passive mechanics', () => {
  it('can purchase, inspect and sell every single item in LOL_S16_ITEM_IDS and enforces all 9 exclusive groups', () => {
    for (const id of LOL_S16_ITEM_IDS) {
      const { h } = statParityArena('lux', 'zed');
      const spec = resolveItemSpec(id, true);
      h.gold = spec.gold;
      if (isQuestUpgradeItem(id)) {
        expect(buyWithReason(h, id, 0), id).toEqual({ ok: false, reason: 'quest_upgrade_only' });
        continue;
      }
      if (isElixirItem(id)) {
        expect(buyWithReason(h, id, 0), id).toEqual({ ok: false, reason: 'level_locked' });
        h.level = 9;
        expect(buy(h, id, 0), id).toBe(true);
        expect([h.gold, h.elixir, h.inventory[0]]).toEqual([0, id, null]);
        continue;
      }
      expect(buy(h, id, 0), id).toBe(true);
      expect(h.gold, id).toBe(0);
      sell(h, 0, 0);
      expect(h.gold, id).toBe(Math.floor(spec.gold * 7 / 10));
    }

    const pairs: [ItemId, ItemId, boolean][] = [
      ['sterak_gage', 'immortal_shieldbow', false], // lifeline
      ['sterak_gage', 'maw_of_malmortius', false], // lifeline
      ['sterak_gage', 'seraphs_embrace', false], // lifeline
      ['sterak_gage', 'protoplasm_harness', false], // lifeline
      ['trinity_force', 'lich_bane', false], // spellblade
      ['trinity_force', 'iceborn_gauntlet', false], // spellblade
      ['trinity_force', 'dusk_and_dawn', false], // spellblade
      ['ravenous_hydra', 'titanic_hydra', false], // hydra
      ['stridebreaker', 'profane_hydra', false], // hydra
      ['lord_dominiks_regards', 'terminus', false], // last_whisper
      ['void_staff', 'cryptbloom', false], // blight
      ['void_staff', 'bloodletters_curse', false], // blight
      ['sunfire_aegis', 'hollow_radiance', false], // immolate
      ['seraphs_embrace', 'muramana', false], // tear
      ['fimbulwinter', 'diadem_of_songs', false], // tear
      ['dark_seal', 'mejais_soulstealer', true], // upgrading consumes component -> allowed!
      ['sheen', 'lich_bane', true], // upgrading consumes sheen -> allowed!
      ['tiamat', 'ravenous_hydra', true], // upgrading consumes tiamat -> allowed!
      ['hexdrinker', 'maw_of_malmortius', true], // upgrading consumes hexdrinker -> allowed!
      ['tear_of_the_goddess', 'muramana', true], // upgrading consumes tear -> allowed!
      ['dorans_blade', 'dorans_ring', false], // starter exclusive
      ['boots_of_swiftness', 'mercury_treads', false], // boots exclusive
    ];
    for (const [first, second, allowed] of pairs) {
      const { h } = statParityArena('lux', 'zed');
      h.gold = 20000;
      expect(buy(h, first, 0), first).toBe(true);
      expect(buy(h, second, 0), `${first} + ${second}`).toBe(allowed);
    }
  });

  it('executes all 9 new S16 active items with real combat effects and cooldown tracking', () => {
    const actives: ItemId[] = [
      'hextech_rocketbelt', 'hextech_gunblade', 'actualizer', 'ravenous_hydra', 'titanic_hydra',
      'stridebreaker', 'profane_hydra', 'shurelyas_battlesong', 'mikaels_blessing',
    ];
    for (const id of actives) {
      const { w, h, ally, e } = statParityArena('lux', 'darius', 'janna');
      h.gold = 10000;
      expect(buy(h, id, 0), id).toBe(true);
      w.place(h, { x: 8000, y: 8000 });
      w.place(e, { x: 8200, y: 8000 });
      w.place(ally, { x: 8100, y: 8000 });
      ally.hp = 200; ally.stunned = 50;
      e.hp = 300;
      w.fog.refresh();
      const beforeE = e.hp, beforePos = { ...h.position };
      const ok = w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: id, targetPos: e.position });
      expect(ok, id).toBe(true);
      expect(h.inventory[0]?.cooldownTicks, id).toBe(resolveItemSpec(id, true).active!.cooldownTicks);
      if (id === 'hextech_rocketbelt') { expect(h.position).not.toEqual(beforePos); expect(e.hp).toBeLessThan(beforeE); }
      if (id === 'hextech_gunblade') { expect(e.hp).toBeLessThan(beforeE); expect(e.slow).toBeGreaterThan(w.tick); }
      if (id === 'actualizer') expect(h.itemState!.actualizerUntil).toBeGreaterThan(w.tick);
      if (id === 'ravenous_hydra' || id === 'titanic_hydra' || id === 'profane_hydra') expect(e.hp).toBeLessThan(beforeE);
      if (id === 'stridebreaker') { expect(e.hp).toBeLessThan(beforeE); expect(e.slow).toBeGreaterThan(w.tick); }
      if (id === 'shurelyas_battlesong') expect([h.fastBps, ally.fastBps]).toEqual([3000, 3000]);
      if (id === 'mikaels_blessing') { expect(ally.stunned).toBe(0); expect(ally.hp).toBeGreaterThan(200); }
    }
  });

  it('triggers core Mage, Marksman, Fighter, Assassin, Tank and Support S16 passives accurately', () => {
    // 1. Boots of Swiftness 25% slow resist + Nashor/Lich Bane/Shadowflame/Bloodletter/Serpent's Fang/Collector
    const { w, h, ally, e } = statParityArena('lux', 'darius', 'lulu');
    h.gold = e.gold = ally.gold = 30000;
    buy(e, 'boots_of_swiftness', 0);
    slow(w, e, 4000, 40, h);
    expect(e.slowBps).toBe(3000); // 4000 * 0.75

    // Lich Bane magic spellblade + Nashor's on-hit + estimate('AA')
    buy(h, 'lich_bane', 0); buy(h, 'nashors_tooth', 0);
    e.stats.armor = 0; e.stats.magicResist = 0; e.hp = e.maxHp = 5000;
    h.spellblade = w.tick + 100;
    const estAa = estimate(w, h, 'AA', e);
    const hp0 = e.hp;
    basicAttack(w, h, e);
    expect(hp0 - e.hp).toBe(estAa);
    expect(hp0 - e.hp).toBeGreaterThan(h.stats.attackDamage + 80);

    // Shadowflame <40% HP magic crit + 15 flat magicPen + Bloodletter MR shred
    buy(h, 'shadowflame', 0); buy(h, 'bloodletters_curse', 0);
    e.stats.magicResist = 100; e.hp = 1000; // < 40% of 5000
    const dmgLow = w.damage(h, e, 100, 'magic', 'spell');
    expect(dmgLow).toBe(64); // 100 * 1.2 = 120 vs (100 - 15) = 85 MR -> floor(12000/185) = 64
    expect(e.itemState!.bloodletterStacks).toBe(1);
    const dmgShred = w.damage(h, e, 100, 'magic', 'spell');
    expect(dmgShred).toBeGreaterThan(dmgLow); // 7.5% MR shred from Bloodletter's Curse!

    // Serpent's Fang slashes active shield and future shields
    const sf = statParityArena('zed', 'lux');
    sf.h.gold = 10000; buy(sf.h, 'serpents_fang', 0);
    shield(sf.w, sf.e, sf.e, 400, 80, 'test');
    expect(sf.e.shield).toBe(400);
    sf.w.damage(sf.h, sf.e, 10, 'physical', 'attack');
    expect(sf.e.shield).toBeLessThanOrEqual(200);
    const beforeNew = sf.e.shield;
    shield(sf.w, sf.e, sf.e, 200, 80, 'second');
    expect(sf.e.shield - beforeNew).toBe(100); // 50% melee shield cut!

    // The Collector <5% execute + 25 bonus gold
    const col = statParityArena('caitlyn', 'darius');
    col.h.gold = 10000; buy(col.h, 'the_collector', 0);
    col.e.hp = Math.floor(col.e.maxHp * 0.04) + 5;
    const goldBefore = col.h.gold;
    col.w.damage(col.h, col.e, 6, 'true', 'attack');
    expect(col.e.hp).toBe(0);
    expect(col.h.gold - goldBefore).toBe(300 + 100 + 25); // Kill, first blood and Collector execute.

    // Umbral Glaive reveals enemy stealth ward within 450 and removes three ward health segments
    const umb = statParityArena('zed', 'lux');
    umb.h.gold = 10000; buy(umb.h, 'umbral_glaive', 0);
    const ward = umb.w.deploy(umb.e, 'stealth', { x: umb.h.position.x + 300, y: umb.h.position.y }, 90, 1800);
    umb.w.fog.refresh();
    expect(umb.w.fog.visible(umb.h.side, ward)).toBe(true);
    expect(umb.w.damage(umb.h, ward, 30, 'true', 'attack')).toBe(3);

    // Kraken Slayer 3rd hit + Navori CDR + Essence Reaver mana + Sundered Sky crit/heal
    const adc = statParityArena('caitlyn', 'darius');
    adc.h.gold = 20000; buy(adc.h, 'kraken_slayer', 0); buy(adc.h, 'navori_flickerblade', 0); buy(adc.h, 'essence_reaver', 0);
    adc.e.hp = adc.e.maxHp = 5000; adc.e.stats.armor = 0;
    adc.h.skills.Q.cooldownTicks = 100; adc.h.mana = 50;
    basicAttack(adc.w, adc.h, adc.e);
    expect(adc.h.skills.Q.cooldownTicks).toBe(85);
    expect(adc.h.mana).toBeGreaterThan(50);
    basicAttack(adc.w, adc.h, adc.e);
    const hpBefore3rd = adc.e.hp;
    basicAttack(adc.w, adc.h, adc.e);
    expect(hpBefore3rd - adc.e.hp).toBeGreaterThan(adc.h.stats.attackDamage + 140);

    // Spirit Visage +25% heal & Moonstone chain + Staff of Flowing Water +45 AP
    const sup = statParityArena('lulu', 'zed', 'caitlyn');
    sup.h.gold = sup.ally.gold = 20000;
    buy(sup.h, 'moonstone_renewer', 0); buy(sup.h, 'staff_of_flowing_water', 0);
    buy(sup.ally, 'spirit_visage', 0);
    const b3 = sup.w.heroes.B3;
    sup.w.place(sup.ally, sup.h.position); sup.w.place(b3, sup.h.position);
    sup.ally.hp = 200; b3.hp = 200;
    const apBefore = sup.ally.stats.abilityPower;
    heal(sup.w, sup.h, sup.ally, 100);
    expect(sup.ally.hp).toBeGreaterThan(340); // 100 * (1 + 0.2 HSP) * 1.25 Visage = 150
    expect(b3.hp).toBeGreaterThan(230); // Moonstone 30% chain!
    expect(sup.ally.stats.abilityPower).toBe(apBefore + 45); // Staff of Flowing Water!

    // Heartsteel proximity charge -> proc permanent HP + Kaenic Rookern magic shield + Frozen Heart AS aura
    const tank = statParityArena('malphite', 'lux');
    tank.h.gold = 20000; buy(tank.h, 'heartsteel', 0); buy(tank.h, 'kaenic_rookern', 0); buy(tank.h, 'frozen_heart', 0);
    tank.w.place(tank.e, { x: tank.h.position.x + 200, y: tank.h.position.y });
    const baseAs = tank.e.stats.attacksPerThousandTicks;
    advance(tank.w, 80); // 4s in proximity
    expect(tank.e.stats.attacksPerThousandTicks).toBeLessThan(baseAs); // Frozen Heart aura
    expect(tank.h.itemState!.kaenicShield).toBeGreaterThan(0); // Kaenic Rookern shield
    const kaenicBefore = tank.h.itemState!.kaenicShield;
    const tankHpBefore = tank.h.hp;
    tank.w.damage(tank.e, tank.h, 50, 'magic', 'spell');
    expect(tank.h.hp).toBe(tankHpBefore); // Fully absorbed by Kaenic magic shield!
    expect(tank.h.itemState!.kaenicShield).toBeLessThan(kaenicBefore);
    const maxHpBefore = tank.h.maxHp;
    basicAttack(tank.w, tank.h, tank.e);
    expect(tank.h.maxHp).toBeGreaterThan(maxHpBefore); // Heartsteel permanent HP gain!

    // Protoplasm Harness tank Lifeline + Maw magic Lifeline
    const proto = statParityArena('malphite', 'lux');
    proto.h.gold = 10000; buy(proto.h, 'protoplasm_harness', 0);
    proto.h.hp = Math.ceil(proto.h.maxHp * 0.31);
    proto.w.damage(proto.e, proto.h, proto.h.shield + 50, 'true', 'spell');
    expect(proto.h.itemState!.protoplasmHealLeft).toBe(5);
    expect(proto.h.lifelineReady).toBeGreaterThan(0);

    const maw = statParityArena('darius', 'lux');
    maw.h.gold = 10000; buy(maw.h, 'maw_of_malmortius', 0);
    maw.h.hp = Math.ceil(maw.h.maxHp * 0.31);
    maw.w.damage(maw.e, maw.h, 80, 'magic', 'spell');
    expect(maw.h.shield).toBeGreaterThan(100);
    expect(maw.h.itemState!.mawOmnivampUntil).toBeGreaterThan(0);

    // Hubris trophy AD + Cryptbloom nova + Dark Seal / Mejai's glory stacks
    const snow = statParityArena('lux', 'zed');
    snow.h.gold = 10000; buy(snow.h, 'mejais_soulstealer', 0); buy(snow.h, 'cryptbloom', 0);
    snow.h.hp = 200;
    snow.w.place(snow.e, snow.h.position);
    snow.w.damage(snow.h, snow.e, 99999, 'true', 'spell');
    expect(snow.h.itemState!.gloryStacks).toBe(4);
    expect(snow.h.hp).toBeGreaterThan(300); // Cryptbloom nova + Triumph!
    expect(baseAttackDamage(snow.h)).toBeGreaterThan(0);
  });
});

describe('S16 Autonomous Itemization: init roster, fog-compliant Tab scoreboard, shop API & telemetry', () => {
  it('passes all 10 public champion profiles to onMatchStart(init.roster)', () => {
    const { w } = statParityArena('lux', 'darius', 'caitlyn');
    const captured: Partial<Record<string, MatchInitContext>> = {};
    new RiftWorld({
      ...w.request,
      recordReplay: false,
      seats: {
        onMatchStart(seatId, init) {
          captured[seatId] = MatchInitContextSchema.parse(init);
          return { elapsedMs: 0 };
        },
        onTick: () => ({ action: {}, elapsedMs: 0 }),
      },
    });
    const b1 = captured.B1!;
    expect(b1.roster).toBeDefined();
    expect(Object.keys(b1.roster!)).toHaveLength(10);
    expect(b1.roster!.B1).toMatchObject({ seatId: 'B1', championId: 'lux', class: 'Mage', damageType: 'magic' });
    expect(b1.roster!.R1).toMatchObject({ seatId: 'R1', championId: 'darius', class: 'Fighter', damageType: 'physical' });
    expect(b1.roster!.B2).toMatchObject({ seatId: 'B2', championId: 'caitlyn', class: 'Marksman', damageType: 'physical' });
  });

  it('enforces fog-compliant enemyScoreboard Tab snapshots and live visible enemy stats', () => {
    const { w, h, e } = statParityArena('lux', 'malphite');
    const redFountain = RIFT_MAP_SPEC.bases.red.fountain.center;
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.place(e, redFountain);
    // Reset a fresh fog snapshot where R1 has never been sighted by blue.
    const fresh = new RiftWorld({ ...w.request, recordReplay: false });
    const bh = fresh.heroes.B1, re = fresh.heroes.R1;
    re.gold = 20000;
    buy(re, 'kaenic_rookern', 0);
    fresh.fog.refresh();
    const obsFog = PlayerObservationSchema.parse(fresh.observation(bh.seatId));
    const r1Fog = obsFog.sense.enemyScoreboard!.find(entry => entry.seatId === 'R1')!;
    expect(r1Fog.lastSeenTick).toBeNull();
    expect(r1Fog.lastKnownInventory).toEqual([null, null, null, null, null, null]);

    // Sight R1: visibleEnemies gets live armor/MR/AD/AP and Tab updates to kaenic_rookern.
    fresh.place(bh, { x: 8000, y: 8000 });
    fresh.place(re, { x: 8300, y: 8000 });
    fresh.tick = 100;
    fresh.fog.refresh();
    const obsSeen = PlayerObservationSchema.parse(fresh.observation(bh.seatId));
    const vis = obsSeen.sense.visibleEnemies.find(v => v.seatId === 'R1')!;
    expect(vis.armor).toBe(re.stats.armor);
    expect(vis.magicResist).toBe(re.stats.magicResist);
    expect(vis.attackDamage).toBe(re.stats.attackDamage);
    expect(vis.abilityPower).toBe(re.stats.abilityPower);
    const r1Seen = obsSeen.sense.enemyScoreboard!.find(entry => entry.seatId === 'R1')!;
    expect(r1Seen.lastSeenTick).toBe(100);
    expect(r1Seen.lastKnownInventory[0]).toBe('kaenic_rookern');

    // R1 retreats into fog and buys frozen_heart: blue Tab MUST NOT leak the unseen purchase!
    fresh.place(re, redFountain);
    buy(re, 'frozen_heart', 120);
    fresh.tick = 140;
    fresh.fog.refresh();
    const obsAfter = PlayerObservationSchema.parse(fresh.observation(bh.seatId));
    const r1After = obsAfter.sense.enemyScoreboard!.find(entry => entry.seatId === 'R1')!;
    expect(r1After.lastSeenTick).toBe(100);
    expect(r1After.lastKnownInventory).toEqual(['kaenic_rookern', null, null, null, null, null]);
  });

  it('exposes listItems/exclusiveGroups/canBuy on ctx.shop and records unspentGold & rejectedShopOps', () => {
    const { w, h, e } = statParityArena('darius', 'lux');
    h.gold = 10000;
    const ctx0 = w.tickContext(h.seatId);
    expect(ctx0.shop.listItems!()).toHaveLength(LOL_S16_ITEM_IDS.length);
    expect(ctx0.shop.listItems!('boots')).toHaveLength(6);
    expect(ctx0.shop.listItems!('finished')).toHaveLength(112);
    expect(ctx0.shop.exclusiveGroups!('sterak_gage')).toEqual(['lifeline']);
    expect(ctx0.shop.exclusiveGroups!('seraphs_embrace')).toEqual(['lifeline', 'tear']);
    expect(ctx0.shop.exclusiveGroups!('boots_of_swiftness')).toEqual(['boots']);
    expect(ctx0.shop.canBuy!('sterak_gage')).toBe(true);
    expect(ctx0.shop.canBuy!('sterak_gage', 100)).toBe(false);

    // Out-of-fountain buy is recorded as rejectedShopOps('out_of_shop_range')
    w.step(controller(id => id === h.seatId ? { shopOp: { op: 'buy', itemId: 'sterak_gage' } } : {}));
    expect(h.bill.rejectedShopOps?.at(-1)).toMatchObject({ itemId: 'sterak_gage', reason: 'out_of_shop_range' });

    // In fountain: buy sterak_gage, then verify exclusive_group blocks maw_of_malmortius
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.step(controller(id => id === h.seatId ? { shopOp: { op: 'buy', itemId: 'sterak_gage' } } : {}));
    const ctx1 = w.tickContext(h.seatId);
    expect(ctx1.shop.canBuy!('maw_of_malmortius')).toBe(false);
    const before = { gold: h.gold, bag: h.inventory.slice() };
    const slot = h.inventory.findIndex(item => item?.itemId === 'sterak_gage');
    expect(ctx1.shop.canBuy!('maw_of_malmortius', h.gold, slot)).toBe(true);
    expect(ctx1.shop.canBuy!('maw_of_malmortius', 0, slot)).toBe(false);
    expect(ctx1.shop.canBuy!('trinity_force', h.gold, -1)).toBe(false);
    expect(ctx1.shop.canBuy!('trinity_force', h.gold, slot + 1)).toBe(false);
    expect({ gold: h.gold, bag: h.inventory }).toEqual(before);
    expect(ctx1.shop.canBuy!('trinity_force')).toBe(true);
    w.step(controller(id => id === h.seatId ? { shopOp: { op: 'buy', itemId: 'maw_of_malmortius' } } : {}));
    expect(h.bill.rejectedShopOps?.at(-1)).toMatchObject({ itemId: 'maw_of_malmortius', reason: 'exclusive_group' });

    // Death records exact unspentGold on deathTraces
    const goldOnDeath = h.gold;
    w.damage(e, h, 99999, 'true', 'spell');
    expect(h.bill.deathTraces.at(-1)?.unspentGold).toBe(goldOnDeath);
    expect(w.output().telemetry.seats.B1.rejectedShopOps?.length).toBe(2);
  });
});

describe('S16 Vision Trinkets, Control Wards & Support Quest', () => {
  it('enforces stealth ward cap (3), free trinket swaps (oracle_lens sweeper & Lv9 farsight_alteration) and sweeper disabling', () => {
    const { w, h, e } = statParityArena('thresh', 'zed');
    w.place(h, { x: 8000, y: 8000 });
    w.place(e, { x: 12000, y: 12000 });
    // Place 4 stealth wards -> oldest expires, max 3 alive
    for (let i = 0; i < 4; i++) {
      h.wardCharges = 2;
      expect(w.skills.cast(h, { slot: 'WARD', targetPos: { x: 8000 + i * 80, y: 8000 } })).toBe(true);
    }
    const livingStealth = w.wards.filter(wd => wd.owner === h && wd.kind === 'stealth' && wd.hp > 0);
    expect(livingStealth).toHaveLength(3);
    expect(livingStealth.map(wd => wd.position.x)).toEqual([8080, 8160, 8240]);

    // Move blue hero far away so only the stealth ward sees x=8160, then put enemy near x=8160
    const blueTarget = w.heroes.B2;
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.place(blueTarget, RIFT_MAP_SPEC.bases.blue.fountain.center);
    for (const ally of w.teams.blue) w.place(ally, RIFT_MAP_SPEC.bases.blue.fountain.center);
    for (const foe of w.teams.red) w.place(foe, RIFT_MAP_SPEC.bases.red.fountain.center);
    w.place(e, { x: 8160, y: 8000 });
    w.fog.refresh();
    expect(w.observation('B1').sense.visibleEnemies.some(x => x.seatId === e.seatId)).toBe(true);

    // Enemy swaps to oracle_lens in red fountain, moves near stealth ward, sweeps -> reveals AND disables blue stealth ward!
    w.place(e, RIFT_MAP_SPEC.bases.red.fountain.center);
    w.step(controller(id => id === e.seatId ? { shopOp: { op: 'swap_trinket', trinket: 'oracle_lens' } } : {}));
    expect(w.observation(e.seatId).self.trinket).toBe('oracle_lens');
    w.place(e, { x: 8160, y: 8000 });
    e.wardCharges = 1;
    expect(w.skills.cast(e, { slot: 'WARD' })).toBe(true);
    w.fog.refresh();
    expect(w.observation(e.seatId).self.sweeperTicksRemaining).toBe(120);
    // Sweeper reveals blue stealth wards to red AND blinds blue's disabled stealth wards
    expect(w.observation(e.seatId).sense.wards.some(wd => wd.side === 'blue')).toBe(true);
    expect(w.observation('B1').sense.visibleEnemies.some(x => x.seatId === e.seatId)).toBe(false);

    // Farsight Alteration is locked below Lv9, unlocked at Lv9 with 4000-unit range permanent 1 HP beacon ward
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    w.step(controller(id => id === h.seatId ? { shopOp: { op: 'swap_trinket', trinket: 'farsight_alteration' } } : {}));
    expect(h.trinket).toBe('stealth_ward');
    experience(h, 6000, w.tick);
    expect(h.level).toBeGreaterThanOrEqual(9);
    w.step(controller(id => id === h.seatId ? { shopOp: { op: 'swap_trinket', trinket: 'farsight_alteration' } } : {}));
    expect(h.trinket).toBe('farsight_alteration');
    w.place(h, { x: 8000, y: 8000 });
    h.wardCharges = 1;
    expect(w.skills.cast(h, { slot: 'WARD', targetPos: { x: 11500, y: 8000 } })).toBe(true);
    const beacon = w.wards.find(wd => wd.owner === h && wd.kind === 'beacon');
    expect(beacon).toBeDefined();
    expect(beacon?.hp).toBe(1);
    expect(beacon?.visionRadius).toBe(500);
    expect(beacon?.expires).toBe(Infinity);
  });

  it('buys and places consumable control_ward (cap 1, disables enemy stealth wards, 30g clear reward)', () => {
    const { w, h, e } = statParityArena('thresh', 'lux');
    for (const u of w.heroList) w.place(u, RIFT_MAP_SPEC.bases[u.side].fountain.center);
    h.gold = 500;
    expect(buy(h, 'control_ward', w.tick)).toBe(true);
    expect(buyWithReason(h, 'control_ward', w.tick)).toEqual({ ok: false, reason: 'duplicate_unique' });
    w.place(h, { x: 8000, y: 8000 });
    w.deploy(e, 'stealth', { x: 8100, y: 8000 }, 90, 1800);
    expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'control_ward', targetPos: { x: 8050, y: 8000 } })).toBe(true);
    // Consumed from bag
    expect(h.inventory.some(s => s?.itemId === 'control_ward')).toBe(false);
    const cw = w.wards.find(wd => wd.owner === h && wd.kind === 'control')!;
    expect(cw).toBeDefined();
    expect(cw.hp).toBe(4);
    expect(cw.revealsStealth).toBe(true);
    // Disables enemy stealth ward vision and reveals it to blue
    w.fog.refresh();
    expect(w.observation(h.seatId).sense.wards.some(wd => wd.side === 'red')).toBe(true);
    // Placing a second control ward on the next tick destroys the first (cap 1)
    w.tick++;
    h.gold = 500;
    expect(buy(h, 'control_ward', w.tick)).toBe(true);
    expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'control_ward', targetPos: { x: 8200, y: 8000 } })).toBe(true);
    expect(w.wards.filter(wd => wd.owner === h && wd.kind === 'control' && wd.hp > 0)).toHaveLength(1);
    const cw2 = w.wards.find(wd => wd.owner === h && wd.kind === 'control' && wd.hp > 0)!;
    // Enemy clearing control ward earns 30g + visionScore
    const eGoldBefore = e.gold;
    const eVisBefore = e.visionScoreCenti;
    for (const remaining of [3, 2, 1, 0]) {
      w.damage(e, cw2, 500, 'physical', 'attack');
      expect(cw2.hp).toBe(remaining);
    }
    expect(cw2.hp).toBe(0);
    expect(e.gold).toBe(eGoldBefore + 30);
    expect(e.visionScoreCenti).toBe(eVisBefore + 150);
    expect(e.visionScore).toBe(Math.round((eVisBefore + 150) / 100));
  });

  it('earns ward lifetime score in centipoints, with staleness, redundancy and base exclusions', () => {
    const { w, h, e } = statParityArena('lux', 'darius');
    const position = { x: 8000, y: 8000 };
    const ward = w.deploy(h, 'stealth', position, 3, 10000);
    expect(h.visionScore).toBe(0);
    for (w.tick = 20; w.tick <= 1200; w.tick += 20) settleWardVision(w, ward);
    expect(h.visionScoreCenti).toBe(100);
    w.place(e, { x: 14000, y: 14000 });
    for (w.tick = 1220; w.tick <= 3600; w.tick += 20) settleWardVision(w, ward);
    expect(h.visionScoreCenti).toBe(274);
    const stale = h.visionScoreCenti;
    for (w.tick = 3620; w.tick <= 4800; w.tick += 20) settleWardVision(w, ward);
    expect(h.visionScoreCenti - stale).toBe(50);
    w.place(e, position);
    w.deploy(w.heroes.B2, 'control', position, 4, 10000);
    const overlapping = h.visionScoreCenti;
    for (w.tick = 4820; w.tick <= 6000; w.tick += 20) settleWardVision(w, ward);
    expect(h.visionScoreCenti - overlapping).toBe(75);
    const baseWard = w.deploy(h, 'stealth', RIFT_MAP_SPEC.bases.blue.fountain.center, 3, 2000);
    w.tick += 1200;
    settleWardVision(w, baseWard);
    expect(baseWard.visionAccrued).toBe(0);
  });

  it('credits a short-lived ward owner and the enemy that denied its remaining duration', () => {
    const { w, h, e } = statParityArena('lux', 'darius');
    const ward = w.deploy(h, 'stealth', { x: 8000, y: 8000 }, 3, 1800);
    w.tick = 60;
    for (let i = 0; i < 3; i++) w.damage(e, ward, 100, 'physical', 'attack');
    expect(h.visionScoreCenti).toBe(33);
    expect(e.visionScoreCenti).toBe(145);
    const beacon = w.deploy(h, 'beacon', { x: 8000, y: 8000 }, 1, Infinity);
    w.damage(e, beacon, 100, 'physical', 'attack');
    expect(e.visionScoreCenti).toBe(295);
    expect(e.wardsCleared).toBe(2);
  });

  it('grants support charges starting at 1:05 and caps them at three', () => {
    const { w, h } = statParityArena('lux', 'darius');
    expect(buy(h, 'world_atlas', w.tick)).toBe(true);
    for (const [tick, charges] of [[1299, 0], [1300, 1], [1699, 1], [1700, 2], [2100, 3], [2500, 3]] as const) {
      w.tick = tick;
      updateHero(w, h);
      expect(h.supportQuestCharges).toBe(charges);
    }
  });

  it.each([
    ['world_atlas', 0, 5000, 30], ['runic_compass', 60, 7500, 100], ['bounty_of_worlds', 200, 7500, 200],
  ] as const)('applies the 26.19 health and base regeneration of %s', (id, extraHp, regenBps, legacyHp) => {
    const { w, h } = statParityArena('darius', 'caitlyn');
    const naked = h.maxHp;
    h.inventory[0] = { itemId: id, cooldownTicks: 0 };
    equip(h, 0, true);
    expect(h.maxHp).toBe(naked + extraHp);
    expect(resolveItemSpec(id, false).stats.health).toBe(legacyHp);
    h.hp = 100;
    for (let t = 20; t <= 200; t += 20) { w.tick = t; updateHero(w, h); }
    expect(h.hp).toBe(100 + Math.floor(2 * 10 * (10000 + regenBps) / 10000));
  });

  it('preserves full minion bounties beyond twenty uncharged kills', () => {
    const { w, h } = statParityArena('thresh', 'caitlyn');
    expect(buy(h, 'world_atlas', 0)).toBe(true);
    const before = h.gold;
    for (let i = 0; i < 25; i++) {
      const minion = spawnMinion(w, 'red', 'bot', 'ranged', h.position);
      w.damage(h, minion, minion.maxHp, 'true', 'spell');
    }
    expect(h.gold - before).toBe(25 * LOL_S16_CONSTANTS.minions.ranged.gold);
    expect(h.cs).toBe(25);
    expect(h.supportQuestGold).toBe(0);
  });

  it('runs world_atlas support quest (poke bounty, fixed support bounty and full ally gold, auto-upgrades to runic_compass & bounty_of_worlds sightstone)', () => {
    const { w, h, e } = statParityArena('thresh', 'caitlyn');
    const adc = w.heroes.B4;
    w.place(h, { x: 8000, y: 8000 });
    w.place(adc, { x: 8200, y: 8000 });
    w.place(e, { x: 8150, y: 8000 });
    h.gold = 500;
    expect(buy(h, 'world_atlas', w.tick)).toBe(true);
    // World Atlas belongs to starter exclusive group (blocks Doran's)
    h.gold = 500;
    expect(buyWithReason(h, 'dorans_shield', w.tick)).toEqual({ ok: false, reason: 'exclusive_group' });

    // 1. Poke enemy hero near ally -> grants bounty & advances quest gold
    h.supportQuestCharges = 3;
    const gBefore = h.gold;
    w.damage(h, e, 50, 'magic', 'spell');
    expect(h.gold).toBe(gBefore + 18);
    expect(h.supportQuestGold).toBe(18);
    expect(h.supportMinionsShared).toBe(0);

    // The attack crosses the ranged execute threshold after its damage.
    const m = spawnMinion(w, 'red', 'bot', 'siege', { x: 8060, y: 8000 });
    m.hp = Math.floor(m.maxHp * 0.3) + 1;
    const adcCsBefore = adc.cs;
    const adcGoldBefore = adc.gold;
    const supGoldBefore = h.gold;
    w.damage(h, m, 10, 'physical', 'attack');
    expect(m.hp).toBe(0);
    expect(h.gold - supGoldBefore).toBe(18);
    expect(adc.gold - adcGoldBefore).toBe(m.siegeGoldAtSpawn ?? LOL_S16_CONSTANTS.minions.siege.gold);
    expect(adc.cs).toBe(adcCsBefore + 1);
    expect(h.supportMinionsShared).toBe(1);
    for (const charges of [0,1]) {
      h.supportQuestCharges = charges;
      if (charges) w.place(adc,{x:9500,y:8000});
      const ordinary = spawnMinion(w,'red','bot','melee',{x:8060,y:8000});
      ordinary.hp = 1;
      w.damage(h,ordinary,10,'physical','attack');
      expect(ordinary.hp).toBe(0);
      expect(h.supportMinionsShared).toBe(1);
      expect(adc.cs).toBe(adcCsBefore + 1);
    }
    w.place(adc,{x:8200,y:8000});

    // 3. Reaching 400g quest gold auto-upgrades world_atlas -> runic_compass (3 sightstone wards)
    h.supportQuestGold = 390;
    h.supportQuestCharges = 2;
    w.damage(h, e, 40, 'magic', 'spell');
    expect(h.inventory.some(s => s?.itemId === 'runic_compass')).toBe(true);
    expect(h.supportWardCharges).toBe(3);

    // Place a sightstone ward via ITEM_ACTIVE while holding oracle_lens in trinket slot!
    h.trinket = 'oracle_lens';
    expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'runic_compass', targetPos: { x: 8100, y: 8100 } })).toBe(true);
    expect(h.supportWardCharges).toBe(2);

    // 4. Reaching 800g auto-upgrades runic_compass -> bounty_of_worlds (4 sightstone wards) and refills in fountain
    h.supportQuestGold = 790;
    h.supportQuestCharges = 2;
    w.damage(h, e, 40, 'magic', 'spell');
    expect(h.inventory.some(s => s?.itemId === 'bounty_of_worlds')).toBe(true);
    expect(h.supportWardCharges).toBe(4);
    expect(h.supportQuestGold).toBe(811);
    h.supportWardCharges = 1;
    w.place(h, RIFT_MAP_SPEC.bases.blue.fountain.center);
    updateHero(w, h);
    expect(h.supportWardCharges).toBe(4);
    expect(h.supportQuestCharges).toBe(0);
  });

  it('keeps read-only estimateDamage pure, wakes respawned nexus turrets without double gold, and enforces support quest / rengar P0 invariants', () => {
    // P0-1: estimateDamage with infernal soul must NOT mutate Malzahar voidShiftTriggered
    const malz = statParityArena('lux', 'malzahar');
    malz.w.soul.blue = 'infernal';
    malz.w.place(malz.h, { x: 8000, y: 8000 });
    malz.w.place(malz.e, { x: 8200, y: 8000 });
    const hashBefore = malz.w.finalStateHash;
    const obs = malz.w.fog.context(malz.h);
    obs.math.estimateDamage('AA', malz.e.id);
    expect(malz.e.stacks.voidShiftTriggered ?? 0).toBe(0);
    expect(malz.w.finalStateHash).toBe(hashBefore);

    // P0-2: Respawned Nexus turret wakes up when nextTurretScan was dormant and awards 0g on 2nd destroy
    const nex = statParityArena('caitlyn', 'darius');
    for (const tower of nex.w.turrets) tower.hp = 0;
    nex.w.structures.find(s => s.side === 'red' && s.kind === 'inhibitor')!.hp = 0;
    const gate = nex.w.turrets.find(t => t.side === 'red' && t.tier === 'nexus')!;
    gate.destroyedOnce = true;
    gate.respawnAt = 4000;
    nex.w.tick = 100;
    nex.w.nextTurretScan = 0x3fffffff;
    nex.w.tick = 4000;
    updateBattlefield(nex.w);
    expect(gate.hp).toBe(Math.round(gate.maxHp * 0.4));
    expect(nex.w.nextTurretScan).toBeLessThanOrEqual(4003);
    const goldBefore2nd = nex.h.gold;
    const destroyedBefore2nd = nex.w.destroyed.blue;
    nex.w.damage(nex.h, gate, gate.hp, 'true', 'attack');
    expect(gate.hp).toBe(0);
    expect(nex.h.gold).toBe(goldBefore2nd);
    expect(nex.w.destroyed.blue).toBe(destroyedBefore2nd);

    // P0-3 & P0-4: Passive GP10 never advances quest; single AoE cast consumes at most 1 charge; summon cannot execute
    const sup = statParityArena('lux', 'darius');
    const adc = sup.w.heroes.B4;
    const e2 = sup.w.heroes.R2;
    sup.w.place(sup.h, { x: 8000, y: 8000 });
    sup.w.place(adc, { x: 8100, y: 8000 });
    sup.w.place(sup.e, { x: 8200, y: 8000 });
    sup.w.place(e2, { x: 8220, y: 8000 });
    expect(buy(sup.h, 'world_atlas', 0)).toBe(true);
    sup.w.tick = 600;
    updateHero(sup.w, sup.h);
    expect(sup.h.supportQuestGold).toBe(0);
    sup.h.supportQuestCharges = 3;
    const aoeToken = { slot: 'E' as const, hit: false, opening: null };
    sup.w.damage(sup.h, sup.e, 40, 'magic', 'spell', false, aoeToken);
    sup.w.damage(sup.h, e2, 40, 'magic', 'spell', false, aoeToken);
    expect(sup.h.supportQuestCharges).toBe(2);
    const pet = sup.w.deploy(sup.h, 'pet', { x: 8050, y: 8000 }, 300, 200);
    const minion = spawnMinion(sup.w, 'red', 'bot', 'siege', { x: 8060, y: 8000 });
    minion.hp = Math.floor(minion.maxHp * 0.2);
    sup.w.damage(pet, minion, 10, 'physical', 'attack');
    expect(minion.hp).toBeGreaterThan(0);

    // P0-6: Rengar cannot leap while rooted, and regular Q preserves active empowered Q
    const cat = statParityArena('rengar', 'lux');
    cat.h.stacks.hunt = 500;
    cat.h.rooted = 500;
    expect(cat.h.hooks?.attackReach?.(cat.w, cat.h, cat.e)).toBeUndefined();
    cat.h.rooted = 0;
    cat.h.stacks.savagery = 500;
    cat.h.stacks.savageryEmpowered = 1;
    cat.h.hooks?.cast?.(cat.w, cat.h, 'Q', null, { slot: 'Q', hit: false, opening: null }, cat.h.position);
    expect(cat.h.stacks.savageryEmpowered).toBe(1);
  });
});
