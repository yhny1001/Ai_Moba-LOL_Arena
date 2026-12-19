import { expect, it } from 'vitest';
import { LOL_S16_CONSTANTS, LOL_S16_ITEM_IDS, LOL_XP_CUMULATIVE_BY_LEVEL, lolAttackSpeedPerThousandTicks,
  lolStatAtLevel, lolStatCentiAtLevel, resolveItemSpec } from '@arena/protocol';
import { CHAMPION_CATALOG, LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { spawnMinion, summonHerald, updateBattlefield } from '../src/battlefield.js';
import { basicAttack, mitigated, smiteDamage, updateHero } from '../src/combat.js';
import { baseAttackDamage, experience, refresh, skillPower } from '../src/entities.js';
import type { DamageSpec } from '../src/entities.js';
import { RiftWorld } from '../src/index.js';
import { buy, sell } from '../src/shop.js';
import { advance, arena, benchmarkRequest, controller, statParityArena, primitives, request, synthetic } from './fixtures.js';

const levels = [1, 6, 11, 18] as const;
const growthCases = {
  darius:   [[652,64,37,32],[1102,84,58,40],[1652,108,83,50],[2590,149,125,67]],
  caitlyn:  [[580,62,27,33],[1003,77,46,37],[1519,95,68,43],[2399,127,107,52]],
  vayne:    [[580,60,23,33],[967,69,41,37],[1440,81,63,43],[2246,100,101,52]],
  orianna:  [[565,44,20,26],[1000,54,37,31],[1530,67,57,37],[2435,88,91,48]],
  yasuo:    [[590,60,32,32],[1025,70,50,40],[1555,82,72,50],[2460,103,110,67]],
  malphite: [[665,62,40,28],[1076,78,60,36],[1578,97,83,46],[2433,130,124,63]],
};
it.each(Object.entries(growthCases))('matches the four frozen stat lines for %s', (slug, expected) => {
  const { h } = statParityArena(slug, 'zed');
  if (slug === 'malphite') h.skills.W.rank = 0; // Measure base growth before Thunderclap's armor bonus.
  for (const [i, level] of levels.entries()) {
    h.level = level; refresh(h, 0);
    const { health, attackDamage, armor, magicResist } = h.stats;
    expect([health, attackDamage, armor, magicResist]).toEqual(expected[i]);
    expect(baseAttackDamage(h)).toBe(attackDamage);
    const { baseStats, growthPerLevelCenti: growth } = h.spec;
    const mana = (h.spec.resourceType === 'mana') ? lolStatAtLevel(baseStats.mana, growth!.mana, level) : 0;
    expect(h.maxMana).toBe(mana);
  }
});

it.each([['caitlyn',6250,31],['malphite',6380,32]] as const)('uses the attack speed ratio and equipment cap for %s', (slug, bps, ratio) => {
  const { h, w } = statParityArena(slug, 'zed');
  expect(h.spec).toMatchObject({ useLolNonlinearGrowth:true, attackSpeedRatioBps:bps, attackSpeedRatioPerThousandTicks:ratio });
  h.level = 18; h.gold = 30000;
  expect(buy(h, 'phantom_dancer', 0)).toBe(true);
  expect(h.stats.attacksPerThousandTicks).toBe(lolAttackSpeedPerThousandTicks(h.spec.baseStats.attacksPerThousandTicks, ratio,
    h.spec.attackSpeedGrowthBps!, 5000, 18));
  const steroid = primitives.find(p => p.id === 'P18')!;
  w.skills.schedule(h, { ...steroid, castDelayTicks:0 }, h.position, null, 1, null);
  h.inspired = 120;
  for (const item of ['rapid_firecannon','trinity_force','ruined_blade','berserker_greaves','zeal'] as const)
    expect(buy(h, item, 0)).toBe(true);
  h.items = { ...h.items, attackSpeedBps: 50000 }; refresh(h, w.tick);
  expect(h.stats.attacksPerThousandTicks).toBe(150);
  w.place(w.heroes.R1, {x: h.position.x + 100, y: h.position.y}); w.fog.refresh();
  expect(w.skills.cast(h, {slot:'AA',targetUnitId:'R1'})).toBe(true);
  expect([h.nextAttack, h.attackRemainder]).toEqual([6, 100]);
});

it('lands more autos in 200 ticks after one dagger inside the same rounded interval', () => {
  function attackForTenSeconds(dagger: boolean) {
    const { w, h } = statParityArena('malphite', 'zed');
    h.level = 18; h.gold = 30000;
    for (const item of ['phantom_dancer','rapid_firecannon','berserker_greaves','ruined_blade'] as const) buy(h,item,0);
    if (dagger) expect(buy(h,'dagger',0)).toBe(true);
    const target = spawnMinion(w,'red','mid','melee',h.position);
    target.stunned = 1000; target.hp = target.maxHp = 100000;
    w.fog.refresh();
    const aa = controller(id => id === h.seatId ? {cast:{slot:'AA', targetUnitId:target.id}} : {});
    let previous = target.hp, hits = 0;
    const intervals = new Set<number>();
    for (let tick = 1; tick <= 200; tick++) {
      w.step(aa);
      if (h.lastAttack === tick) intervals.add(h.nextAttack - tick);
      if (target.hp < previous) hits++;
      previous = target.hp;
    }
    const remainder = h.attackRemainder;
    expect(w.skills.cast(h,{slot:'W'})).toBe(true);
    expect(h.attackRemainder).toBe(0);
    return { as: h.stats.attacksPerThousandTicks, hits, intervals: [...intervals].sort((a,b) => a-b), remainder };
  }
  expect(attackForTenSeconds(false)).toMatchObject({ as:100, hits:20, intervals:[10], remainder:0 });
  const faster = attackForTenSeconds(true);
  expect(faster).toMatchObject({ as:103, hits:21, intervals:[9,10] });
  expect(faster.remainder).toBeGreaterThan(0);
});

it.each([['aatrox',300,50],['darius',1000,95],['lux',550,55]] as const)('carries every centi of natural regeneration for %s', (slug, hp, growth) => {
  const { w, h } = statParityArena(slug, 'zed');
  for (const level of [1,6,11]) {
    h.level = level; refresh(h,0); h.hp = 10; h.mana = 0; h.hpRegenRemainder = h.mpRegenRemainder = 0;
    for (let sec = 1; sec <= 11; sec++) {
      w.tick = sec * 20; updateHero(w, h);
      const accumulated = sec * lolStatCentiAtLevel(hp,growth,level);
      expect(h.hp).toBe(10 + Math.floor(accumulated/500)); expect(h.hpRegenRemainder).toBe(accumulated%500);
      if (slug === 'lux') {
        const mana = sec * lolStatCentiAtLevel(900,80,level);
        expect(h.mana).toBe(Math.floor(mana/500)); expect(h.mpRegenRemainder).toBe(mana%500);
      }
    }
  }
});

it('settles S16 crit, the Yasuo penalty, Infinity Edge and Randuin in order', () => {
  for (const [slug, expected] of [['lux',[200,230]],['yasuo',[190,218]]] as const) {
    const { w, h, e } = statParityArena(slug, 'darius');
    h.items = {critChanceBps:10000}; h.stats.attackDamage = 100; e.stats.armor = 0;
    for (const [i, amount] of expected.entries()) {
      if (i) h.passives.add('crit_amp');
      e.hp = e.maxHp; basicAttack(w,h,e); expect(e.maxHp - e.hp).toBe(amount);
    }
    e.hp = e.maxHp; e.passives.add('crit_guard'); basicAttack(w,h,e);
    expect(e.maxHp - e.hp).toBe(slug === 'lux' ? 172 : 163);
  }
});

it('quotes, combines, equips and refunds the same S16 items seen by both SDK contexts', () => {
  const { w, h } = statParityArena('lux','zed');
  const shop = () => w.tickContext(h.seatId).shop;
  for (const id of LOL_S16_ITEM_IDS) {
    expect(shop().getItem(id)).toEqual(resolveItemSpec(id,true));
    expect(w.fog.borrowed(h).shop.goldNeeded(id)).toBe(resolveItemSpec(id,true).gold);
  }
  for (const [id, price] of [['dorans_ring',400],['dorans_shield',450],['dorans_blade',450],['deathcap',3500]] as const) {
    h.gold = price; expect(buy(h,id,0)).toBe(true); expect(h.gold).toBe(0);
    expect(h.items).toEqual(resolveItemSpec(id,true).stats);
    if (id === 'deathcap') expect(h.stats.abilityPower).toBe(169);
    sell(h,0,0); expect(h.gold).toBe(Math.floor(price*0.7)); expect(h.items).toEqual({});
  }
  h.gold = 3500; buy(h,'bf_sword',0); w.fog.refresh();
  expect(shop().goldNeeded('infinity_edge')).toBe(2200);
  expect(shop().buildPath('infinity_edge')).not.toContain('bf_sword');
  expect(buy(h,'infinity_edge',0)).toBe(true); expect(h.gold).toBe(0);
  expect(h.items).toEqual({attackDamage:75,critChanceBps:2500});
});

it('shreds six percent per Cleaver stack to five and reduces attacks by ten percent with Steelcaps', () => {
  const { w,h,e } = statParityArena('lux','darius');
  h.gold = e.gold = 6000; buy(h,'black_cleaver',0); e.stats.armor = 100;
  for (let i = 1; i <= 6; i++) {
    w.damage(h,e,1,'physical','attack');
    const stacks = Math.min(5,i); expect(e.armorStacks).toBe(stacks);
    expect(mitigated(h,e,1000,'physical',0)).toBe(Math.floor(100000/(200-6*stacks)));
  }
  buy(e,'plated_steelcaps',0); e.shredUntil = 0; e.stats.armor = 0;
  expect(w.damage(h,e,100,'physical','attack')).toBe(90);
  expect(w.damage(h,e,100,'physical','spell')).toBe(100);
});

it('levels exactly at all seventeen cumulative XP thresholds', () => {
  const { w,h } = statParityArena('lux','zed');
  for (let level = 2; level <= 18; level++) {
    const threshold = LOL_XP_CUMULATIVE_BY_LEVEL[level-1]!;
    experience(h,threshold-h.experience-1,w.tick); expect(h.level).toBe(level-1);
    experience(h,1,w.tick); expect(h.level).toBe(level);
  }
  expect(h.experience).toBe(18360);
});

it.each([1,2])('shares last-hit-independent wave XP between %i nearby laners', count => {
  const {w,h,ally} = statParityArena('lux','zed');
  if (count === 2) w.place(ally,{x:h.position.x + 1400,y:h.position.y});
  w.place(w.heroes.B3,{x:h.position.x+1401,y:h.position.y});
  const slain = (kind: 'melee'|'ranged') => { const m = spawnMinion(w,'red','mid',kind,h.position); w.damage(null,m,m.hp,'true'); };
  for (const kind of ['melee','melee','melee','ranged','ranged','ranged'] as const) slain(kind);
  expect(h.cs).toBe(0); expect(h.level).toBe(1);
  expect(h.experience).toBe(count === 1 ? 279 : 180); expect(w.heroes.B3.experience).toBe(0);
  slain('melee');
  if (count === 1) { expect(h.experience).toBe(341); expect(h.level).toBe(2); }
  else {
    slain('melee'); expect(h.experience).toBe(260); expect(ally.level).toBe(1);
    slain('melee'); expect(h.experience).toBe(300); expect(ally.experience).toBe(300);
    expect(h.level).toBe(2); expect(ally.level).toBe(2);
  }
});

it('shares champion kill XP among living participants, including the clamped catch-up modifier', () => {
  const {w,e} = statParityArena('lux','darius');
  e.level = 8; e.hp = e.maxHp = 3000;
  for (const [index,h] of w.teams.blue.entries()) {
    h.level = [1,8,9,18,8][index]!; w.damage(h,e,1,'true');
  }
  w.damage(w.heroes.B1,e,e.hp,'true');
  expect(w.teams.blue.map(h => h.experience)).toEqual([239,133,113,80,133]);
});

it.each(['melee','ranged','siege','super'] as const)('spawns, scales and pays S16 %s minions and forecasts the actual turret hit', kind => {
  const {w,h} = statParityArena('lux','zed'), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!;
  const s = LOL_S16_CONSTANTS.minions[kind], m = spawnMinion(w,'red','mid',kind,tower.position);
  expect(m).toMatchObject({maxHp:s.hp,attackDamage:s.ad,range:s.range,period:s.periodTicks,speed:17.5});
  const rell = LOL_CATALOG.find(hero => hero.slug === 'rell')!;
  expect(m.speed).toBeGreaterThan(rell.baseStats.moveSpeed / 10);
  if (kind === 'super') expect(m.armor).toBe(100);
  w.tick = 1; updateBattlefield(w);
  const damage = Math.round(s.hp * LOL_S16_CONSTANTS.turrets.minionDamage[`${kind}Bps`]/10000);
  expect(m.hp).toBe(s.hp-damage); expect(m.incomingTowerDamagePerTick).toBe(Math.ceil(damage/24));
  if (kind === 'melee') {
    w.tick = 24; updateBattlefield(w); expect(m.hp).toBe(s.hp-damage);
    w.tick = 25; updateBattlefield(w); expect(m.hp).toBe(42);
  }
  if (kind === 'ranged') expect(m.hp).toBe(82);
  const gold = h.gold; w.damage(h,m,m.hp,'true'); expect(h.gold-gold).toBe(s.gold);
  w.tick = 3600; const grown = spawnMinion(w,'red','mid',kind,h.position);
  const [hp,ad] = {melee:[68,2],ranged:[24,4],siege:[150,3],super:[200,20]}[kind]!;
  expect(grown.maxHp).toBe(s.hp+hp!); expect(grown.attackDamage).toBe(s.ad+ad!);
  const before = h.gold; w.damage(h,grown,grown.hp,'true'); expect(h.gold-before).toBe(s.gold + (kind === 'siege' || kind === 'super' ? 2 : 0));
});

it('applies permanent plate thresholds, stacking Bulwark and outer turret decay', () => {
  const { w, h, ally } = statParityArena('darius','zed','lux');
  h.skills.E.rank = 0; // Isolate turret resistance from Apprehend's innate penetration.
  for (const [suffix, hp, armor, mr] of [['mid-outer',9000,60,60],['mid-inner',5000,60,60],['mid-inhibitor',4750,60,60],
    ['gate-1',3500,60,60],['mid-crystal',4000,20,0],['nexus',5500,20,0]] as const) {
    expect(w.units.get('red-' + suffix)).toMatchObject({maxHp:hp,resistance:armor,magicResistance:mr});
  }
  const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
  w.place(h, tower.position);
  expect(w.damage(h, tower, 100, 'physical')).toBe(7);
  const wave = spawnMinion(w, 'blue', 'mid', 'melee', tower.position);
  const cannon = spawnMinion(w, 'blue', 'mid', 'siege', tower.position);
  expect(w.damage(h, tower, 100, 'physical')).toBe(37);
  expect(w.damage(ally, tower, 100, 'physical')).toBe(31);
  expect(w.damage(wave, tower, 100, 'physical')).toBe(18);
  expect(w.damage(cannon, tower, 100, 'physical')).toBe(26);
  w.tick = 6000;
  expect(w.damage(h, tower, 100, 'physical')).toBe(75);
  const gold = h.gold;
  w.damage(h, tower, tower.hp - 8100, 'true');
  expect([tower.platesRemaining, h.gold - gold]).toEqual([4, 120]);
  expect(w.damage(h, tower, 100, 'physical')).toBe(63);
  w.place(ally, tower.position);
  expect(w.damage(h, tower, 100, 'physical')).toBe(61);
  w.tick += 10;
  w.damage(h, tower, tower.hp - 6750, 'true');
  expect(w.damage(h, tower, 100, 'physical')).toBe(52);
  w.tick = 6400;
  expect(w.damage(h, tower, 100, 'physical')).toBe(61);
  for (const [minute, resist] of [[11,45],[12,30],[13,15],[14,0],[15,0]] as const) {
    w.tick = minute * 1200;
    expect(w.damage(ally, tower, 100, 'magic')).toBe(Math.floor(10000 / (100 + resist)));
  }
  expect(tower.platesRemaining).toBe(3);
  const before = h.gold;
  w.damage(h, tower, tower.hp - 4950, 'true');
  expect(h.gold - before).toBe(40);
});

it('preserves structure spell immunity, penetration rules, crystal regeneration and the Herald charge', () => {
  const { w, h, ally } = statParityArena('darius','zed','lux');
  const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
  w.tick = 6001;
  w.place(h, tower.position);
  w.place(ally, tower.position);
  spawnMinion(w, 'blue', 'mid', 'melee', tower.position).stunned = 20000;
  h.hp = 200;
  h.skills.E.rank = 0; // Isolate item penetration from Darius's passive penetration.
  h.items = {critChanceBps:10000, lifeStealBps:2000, armorPen:30, armorPenBps:4000};
  h.stats.attackDamage = 100;
  ally.items = {magicPen:20, magicPenBps:4000};
  const health = tower.hp;
  basicAttack(w, h, tower);
  expect([health - tower.hp, h.hp]).toEqual([Math.floor(12000 / 106), 200]);
  expect(w.damage(ally, tower, 100, 'magic')).toBe(Math.floor(10000 / 116));
  expect(w.skills.cast(ally, {slot:'Q',targetPos:tower.position})).toBe(true);
  const after = tower.hp;
  advance(w, 10);
  expect(tower.hp).toBe(after);
  const inner = w.units.get('red-mid-inner')!, crystal = w.units.get('red-mid-crystal')!;
  inner.hp = 1412; crystal.hp = 3990;
  w.tick = 6200;
  updateBattlefield(w);
  expect([inner.hp, crystal.hp]).toEqual([1412, 4000]);
  const herald = summonHerald(w, h, tower.position);
  expect(herald.maxHp).toBe(4000);
  herald.hp = 3000; tower.hp = 4500;
  updateBattlefield(w);
  expect([herald.charged, tower.hp, herald.hp]).toEqual([true, 1500, Math.round(3000 * 0.34)]);
});

it('caps defensive turret regeneration and revives nexus turrets after 180 seconds', () => {
  const { w, h } = statParityArena('darius','zed');
  const gate = w.turrets.find(s => s.id === 'red-gate-1')!;
  const inhibitor = w.turrets.find(s => s.id === 'red-mid-inhibitor')!;
  inhibitor.hp = 1424; gate.hp = 2448;
  w.tick = 400; updateBattlefield(w);
  expect([inhibitor.hp,gate.hp]).toEqual([1425,2450]);
  w.tick = 420; updateBattlefield(w);
  expect([inhibitor.hp,gate.hp]).toEqual([1425,2450]);
  gate.prerequisites[0]!.hp = 0;
  w.damage(h,gate,gate.hp,'true');
  w.tick += 3599; updateBattlefield(w); expect(gate.hp).toBe(0);
  w.tick++; updateBattlefield(w); expect(gate.hp).toBe(1400);
});

it('suppresses Overgrowth during a push, catches up, needs an escorted basic attack and then enters cooldown', () => {
  const { w, h } = statParityArena('darius','zed');
  const tower = w.turrets.find(s => s.id === 'red-mid-outer')!;
  w.place(h, tower.position); w.tick = 2000; updateBattlefield(w);
  expect(tower.overgrowthActive).toBeFalsy();
  w.place(h, { x: 0, y: 0 }); w.tick = 8000; updateBattlefield(w);
  expect(tower.overgrowthActive).toBe(true);
  w.place(h, tower.position); basicAttack(w,h,tower);
  expect(tower.overgrowthActive).toBe(true);
  spawnMinion(w,'blue','mid','melee',tower.position);
  for (const hero of w.teams.blue) hero.level = 18;
  const before = tower.hp; basicAttack(w,h,tower);
  expect(before - tower.hp).toBeGreaterThanOrEqual(1701);
  expect([tower.overgrowthActive, tower.overgrowthReadyAt]).toEqual([false, 9800]);
});

it.each([[1,182],[6001,242],[16801,350]])('ramps turret attacks on the same champion at tick %i', (tick, base) => {
  const {w,e} = statParityArena('lux','darius'), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!;
  w.place(e,tower.position); w.fog.refresh(); e.hp = e.maxHp = 6000; e.stats.armor = 0;
  for (let shot = 0; shot <= 4; shot++) {
    const before = e.hp; w.tick = tick + 24*shot; updateBattlefield(w);
    expect(before-e.hp).toBe(Math.round(base*(10000+Math.min(3,shot)*5000)/10000));
  }
});

it('enforces S16 turret 30% armor pen, Steelcaps exemption, tier AD scaling, heat retention on swap, AoE aggro and instant lock', () => {
  const { w, h, ally, e } = statParityArena('caitlyn', 'darius', 'lux');
  const other = w.heroes.R2;
  const outer = w.turrets.find(s => s.id === 'blue-mid-outer')!;
  const inner = w.turrets.find(s => s.id === 'blue-mid-inner')!;
  const inhib = w.turrets.find(s => s.id === 'blue-mid-inhibitor')!;
  const gate = w.turrets.find(s => s.id === 'blue-gate-1')!;
  const p = outer.position;

  // 1) 30% innate turret armor pen + Plated Steelcaps exemption at 14:00 (350 raw vs 100 armor => 70 effective armor => 205)
  e.gold = 5000; expect(buy(e, 'plated_steelcaps', 0)).toBe(true);
  e.stats.armor = 100; e.hp = e.maxHp = 6000;
  w.place(e, p); w.tick = 16801; updateBattlefield(w);
  expect(6000 - e.hp).toBe(Math.floor(350 * 100 / 170)); // 205 (not 157 without pen & Steelcaps)

  // 2) Warming Up keeps its stacks when divers juggle aggro or the turret shoots a minion; it resets 5 s after the last champion hit
  other.stats.armor = 0; e.stats.armor = 0; other.hp = other.maxHp = 6000;
  w.tick = 16825; updateBattlefield(w); // Shot 2 on e => heroShots becomes 2
  expect(outer.heroShots).toBe(2);
  w.place(other, p); w.place(e, { x: p.x + 805, y: p.y }); // e steps out, other steps in
  w.tick = 16829; updateBattlefield(w);
  expect(outer.target).toBe(other); // Snaps to remaining diver immediately
  const beforeSwapShot = other.hp;
  w.tick = 16849; updateBattlefield(w); // Fires kept 2.0x shot (350 * 2.0 = 700) on other!
  expect(beforeSwapShot - other.hp).toBe(700);
  expect(outer.heroShots).toBe(3);

  w.place(other, { x: p.x + 900, y: p.y });
  const straggler = spawnMinion(w, 'red', 'mid', 'melee', p);
  w.tick = 16873; updateBattlefield(w);
  expect(straggler.hp).toBeLessThan(straggler.maxHp);
  expect(outer.heroShots).toBe(3);

  w.tick = 16950; updateBattlefield(w);
  expect(outer.heroShots).toBe(0);
  if (straggler.hp) w.damage(outer, straggler, straggler.hp, 'true');

  // 3) Tiered late-game AD across inner (427), inhibitor (427) and nexus gate (405) turrets
  for (const [turret, expectedBase] of [[inner, 427], [inhib, 427], [gate, 405]] as const) {
    other.hp = 6000; turret.heroShots = 0; w.turretHeatUntil[turret.index] = 0;
    w.place(other, turret.position);
    w.tick = 24000; turret.nextAttack = 0; w.nextTurretScan = 0;
    updateBattlefield(w);
    expect(6000 - other.hp).toBe(expectedBase);
    w.place(other, { x: 8000, y: 8000 });
  }

  // 4) Zero-latency call-for-help lock switch during minion cooldown + AoE multi-victim protection
  outer.heroShots = 0; w.turretHeatUntil[outer.index] = 0; outer.nextAttack = 0; w.nextTurretScan = 0;
  const wave = spawnMinion(w, 'red', 'mid', 'siege', p);
  w.place(h, { x: p.x + 300, y: p.y }); // Defender A inside 850
  w.place(ally, { x: p.x + 950, y: p.y }); // Defender B outside 850
  w.place(e, { x: p.x + 600, y: p.y }); // Attacker inside 800
  w.tick = 21000; updateBattlefield(w);
  expect(outer.target).toBe(wave);
  expect(wave.incomingTowerDamagePerTick).toBeGreaterThan(0);

  // Mid-cooldown at tick 21005: e hits h (inside 850) AND then hits ally (outside 850) in the same tick
  w.tick = 21005;
  w.damage(e, h, 50, 'magic', 'spell');
  w.damage(e, ally, 50, 'magic', 'spell');
  expect(outer.target).toBe(e);
  expect(wave.incomingTowerDamagePerTick).toBe(0);
  w.fog.refresh();
  expect(w.observation(h.seatId).sense.structures.find(s => s.id === 'blue-mid-outer')).toMatchObject({ aggroTargetId: e.id });
  const beforePunish = e.hp;
  w.tick = 21023; updateBattlefield(w);
  expect(e.hp).toBe(beforePunish);
  w.tick = 21024; updateBattlefield(w);
  expect(beforePunish - e.hp).toBe(350);

  // 5) Ability Haste scales charge-skill rechargeTicks (Caitlyn W: 520 base -> 347 at 50 AH)
  h.items = { abilityHaste: 50 };
  expect(w.skills.cast(h, { slot: 'W', targetPos: h.position })).toBe(true);
  expect(h.skills.W.charges).toBe(2);
  expect(h.skills.W.rechargeTicks).toBe(347);
});

it('enforces S16 minion priority, unit-spell call-for-help, wave switch under turret and never chases heroes past an alive outer turret', () => {
  const { w, h, e } = statParityArena('malphite', 'caitlyn', 'lux');
  const outer = w.turrets.find(s => s.id === 'blue-bot-outer')!;
  const inner = w.turrets.find(s => s.id === 'blue-bot-inner')!;

  // 1) Unit-targeted spell (Malphite Q) triggers minion callForHelp in lane, whereas skillshot/AoE does not
  w.place(h, { x: 13200, y: 1700 });
  w.place(e, { x: 13450, y: 1750 });
  const redMelee = spawnMinion(w, 'red', 'bot', 'melee', { x: 13300, y: 1720 });
  const blueMelee = spawnMinion(w, 'blue', 'bot', 'melee', { x: 13250, y: 1720 });
  w.fog.refresh(); w.tick = 100; updateBattlefield(w);
  expect(redMelee.target).toBe(blueMelee);

  // AoE / raw non-unit spell damage does not pull minion aggro
  w.damage(h, e, 40, 'magic', 'spell');
  expect(redMelee.target).toBe(blueMelee);

  // Unit-targeted Malphite Q pulls minion callForHelp for 40 ticks
  expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id })).toBe(true);
  advance(w, 8);
  expect(redMelee.target).toBe(h);
  expect(redMelee.helpUntil).toBeGreaterThan(w.tick);
  w.damage(null, redMelee, redMelee.hp, 'true');
  w.damage(null, blueMelee, blueMelee.hp, 'true');

  // 2) Wave arriving at alive blue-bot-outer prioritizes turret over defending hero and NEVER chases retreating hero toward T2
  outer.hp = outer.maxHp;
  w.place(h, { x: 11450, y: 1320 }); // Defender starts slightly in front of T1
  w.place(e, { x: 11950, y: 1350 }); // Enemy outside T1 range
  const crashers = [
    spawnMinion(w, 'red', 'bot', 'melee', { x: 11520, y: 1300 }),
    spawnMinion(w, 'red', 'bot', 'ranged', { x: 11650, y: 1340 }),
  ];
  w.fog.refresh();
  basicAttack(w, h, e); // Defender trades in front of T1 -> pulls crashers briefly
  expect(crashers[0]!.target).toBe(h);

  // Defender retreats past blue-bot-outer toward blue-bot-inner (x = 11450 -> 7400)
  const retreat = controller(id => id === h.seatId ? { move: { mode: 'path_to', target: inner.position } } : {});
  for (let step = 0; step < 180; step++) {
    w.step(retreat);
    for (const m of crashers) if (m.hp > 0) {
      // No red minion may ever cross past blue-bot-outer (x=11250) toward inner (x=7400) while outer stands!
      expect(m.position.x).toBeGreaterThan(10900);
    }
  }
  expect(outer.hp).toBeLessThan(outer.maxHp); // Crashers stopped and attacked T1 instead of chasing to T2!

  // 3) Minions attacking a turret switch onto an arriving defending minion wave
  const survivor = spawnMinion(w, 'red', 'bot', 'melee', { x: outer.position.x + 150, y: outer.position.y });
  w.tick += 15; updateBattlefield(w);
  expect(survivor.target).toBe(outer);
  const defenderMinion = spawnMinion(w, 'blue', 'bot', 'melee', { x: outer.position.x + 120, y: outer.position.y });
  w.tick += 15; updateBattlefield(w);
  expect(survivor.target).toBe(defenderMinion);
});

it('takes each monster health sample at spawn and uses both Smite upgrade boundaries', () => {
  const {w,ally} = statParityArena('lux','zed','lee_sin');
  const expected = {red_buff:2300,blue_buff:2300,gromp:2050,wolves:1600,raptors:1200,krugs:1400,scuttle:1550};
  w.tick = 2401; updateBattlefield(w);
  for (const m of w.monsters) if (m.kind in expected) expect(m.hp).toBe(expected[m.kind as keyof typeof expected]);
  for (const h of w.heroList) h.level = 5;
  w.heroes.B1.level = 10; // A mean level of 5.5 must survive until HP is rounded.
  // Patch 26.01: drakes spawn at level 6 or higher (5106 HP), the Elder at level 13 or higher (17796 HP).
  for (const [tick,id,hp] of [[6000,'elemental-dragon',5106],[9600,'voidgrub-1',2269],[18000,'herald',11718],[24000,'baron',17792]] as const) {
    w.tick = tick; updateBattlefield(w); expect(w.units.get(id)?.maxHp).toBe(hp);
  }
  const elder = w.monsters.find(m => m.kind === 'elder_dragon')!;
  elder.respawnAt = w.nextMonsterSpawn = ++w.tick; updateBattlefield(w); expect(elder.hp).toBe(17796);
  const camp = w.monsters[0]!; w.place(ally,camp.position);
  for (const [cs,tick,damage] of [[0,1,600],[19,9599,600],[20,1,900],[0,9600,900],[40,1,1200],[0,16800,1200]]) {
    w.tick = tick!; ally.jungleCs = cs!; ally.summoners[1].cooldownTicks = 0; camp.hp = camp.maxHp; w.fog.refresh();
    expect(smiteDamage(ally,w.tick)).toBe(damage);
    expect(w.skills.cast(ally,{slot:'SUMMONER_2',targetUnitId:camp.id})).toBe(true);
    expect(camp.maxHp-camp.hp).toBe(damage);
  }
});

it.each(['lee_sin','pyke'])('survives a six-camp clear from level one with %s', slug => {
  const {w,ally:h} = statParityArena('lux','darius',slug);
  expect(buy(h,'dorans_blade',0)).toBe(true);
  w.tick = 599; advance(w,1);
  for (const kind of ['blue_buff','gromp','wolves','red_buff','raptors','krugs']) {
    const m = w.units.get('blue-'+kind)!; w.place(h,m.position); w.fog.refresh();
    const clear = controller(id => id === h.seatId ? { cast:{ slot:!h.summoners[1].cooldownTicks && m.hp <= smiteDamage(h,w.tick) ? 'SUMMONER_2' : 'AA', targetUnitId:m.id }} : {});
    const deadline = w.tick + 2000;
    while (m.hp && h.hp && w.tick < deadline) w.step(clear);
    expect(m.hp,kind).toBe(0); expect(h.deaths,kind).toBe(0);
  }
  expect(h.jungleCs).toBe(24);
}, 30_000);

it('keeps actual rank curves, target scaling, Pyke executes and Caitlyn crit scaling', () => {
  const { w,h,e } = statParityArena('caitlyn','pyke','darius');
  const q = h.spec.kit.Q.primitives[0]!, r = h.spec.kit.R.primitives[0]!, dq = w.heroes.B2.spec.kit.Q.primitives[0]!;
  if (q.id !== 'P02' || r.id !== 'P11' || dq.id !== 'P05') throw new Error('Unexpected M1 kit');
  expect(dq.damage.attackDamageBpsByRank).toEqual([10000,11000,12000,13000,14000]);
  expect(q.damage.attackDamageBpsByRank).toEqual([12500,14500,16500,18500,20500]);
  h.stats.attackDamage = 100; w.heroes.B2.stats.attackDamage = 100;
  expect([1,5].map(rank => skillPower(w.heroes.B2,dq.damage,rank))).toEqual([150,310]);
  expect([1,5,9].map(rank => skillPower(h,q.damage,rank))).toEqual([175,435,435]);
  expect(r.damage).toMatchObject({baseByRank:[300,475,650],bonusAttackDamageBpsByRank:[10000,10000,10000],critScaleBps:3000});
  h.stats.attackDamage = baseAttackDamage(h) + 100; h.items = {critChanceBps:10000};
  expect(skillPower(h,r.damage,1)).toBe(520); h.passives.add('crit_amp'); expect(skillPower(h,r.damage,1)).toBe(556);
  const pyke = e.spec.kit.R.primitives[0]!;
  if (pyke.id !== 'P15') throw new Error('Expected Pyke execute');
  e.items = {attackDamage:50,armorPen:20};
  const oldKit = { ...pyke, damage: { ...pyke.damage, baseByLevelByRank: undefined } };
  // 16.23.1 RDamage from levels 6–18 with 40 bonus AD damage and 30 lethality damage.
  const thresholds = [320, 360, 400, 440, 470, 500, 520, 540, 560, 580, 600, 610, 620];
  for (const [i, threshold] of thresholds.entries()) {
    e.level = 6 + i;
    const rank = e.level >= 16 ? 3 : e.level >= 11 ? 2 : 1;
    refresh(e, 0);
    expect(w.skills.executePower(e, h, pyke, rank)).toBe(threshold);
    expect(w.skills.executePower(e, h, oldKit, rank)).toBe(threshold);
  }
  const scaled: DamageSpec = {type:'true',base:1,baseByRank:[1,30,99],perRank:1,
    attackDamageBps:5,attackDamageBpsByRank:[1,1000], bonusAttackDamageBpsByRank:[1,2000],
    abilityPowerBps:5,abilityPowerBpsByRank:[1,3000],armorBpsByRank:[1,4000],
    maxHealthBpsByRank:[1,100],bonusHealthBpsByRank:[1,200],targetMaxHealthBpsByRank:[1,300],
    targetMissingHealthBpsByRank:[1,400],lethalityBpsByRank:[1,10000]};
  h.items = {health:200,armorPen:12}; h.maxHp = 1000; h.stats.abilityPower = 100; h.stats.armor = 50;
  e.maxHp = 2000; e.hp = 1000;
  expect(skillPower(h,scaled,3,e)).toBe(99+16+20+30+20+10+4+60+40+12);
});

it('collects Thresh souls from nearby deaths without last hits or duplicate credit', () => {
  const {w,h,ally,e} = statParityArena('thresh','zed');
  const {armor,abilityPower} = h.stats;
  const slain = (kind: 'melee'|'ranged'|'siege'|'super', dx: number, side: 'blue'|'red' = 'red') => {
    const m = spawnMinion(w,side,'mid',kind,{x:h.position.x+dx,y:h.position.y});
    w.damage(side === 'red' ? ally : e,m,m.hp,'true');
  };
  slain('melee',1400); slain('ranged',1401); slain('ranged',0,'blue'); slain('ranged',1400);
  expect(h.stacks.souls).toBeUndefined(); slain('melee',1400); expect(h.stacks.souls).toBe(1);
  slain('siege',1400); slain('super',0); w.damage(ally,e,e.hp,'true');
  const camp = w.monsters.find(m => m.kind === 'blue_buff')!; camp.hp = camp.maxHp; w.place(camp,h.position);
  w.damage(h,camp,camp.hp,'true'); expect(h.stacks.souls).toBe(5); expect(h.cs).toBe(4);
  expect(h.stats).toMatchObject({armor:armor+5,abilityPower:abilityPower+5});
  w.damage(null,h,h.hp,'true'); slain('siege',0); expect(h.stacks.souls).toBe(5);
});

it('selects rules from the locked lineup and preserves the 64-champion rules and seeded state hash', () => {
  const req = benchmarkRequest({seed:42,recordReplay:false});
  const legacy = new RiftWorld({...req,catalog:[...CHAMPION_CATALOG,...LOL_CATALOG]});
  expect(legacy.lolRules).toBe(false); expect(legacy.heroList.every(h => !h.lolRules)).toBe(true);
  while (legacy.step()) { /* Reference match from before numerical parity (without Blood Feat). */ }
  expect([legacy.tick,legacy.finalStateHash]).toEqual([43304,'0c8503a2d28d9864']);
  const mixed = new RiftWorld({...request(),catalog:synthetic.map((s,i) => i ? s : {...s,useLolNonlinearGrowth:true})});
  expect(mixed.lolRules).toBe(true); expect(mixed.heroList.every(h => h.lolRules)).toBe(true);
  const w = arena(), h = w.heroes.B1, e = w.heroes.R1;
  experience(h,126,0); expect(h.level).toBe(1); experience(h,1,0); expect(h.level).toBe(2);
  expect(h.maxHp).toBe(h.spec.baseStats.health+h.spec.growthPerLevel.health);
  h.items = {critChanceBps:10000}; h.stats.attackDamage = 100; e.stats.armor = 0;
  const hp = e.hp; basicAttack(w,h,e); expect(hp-e.hp).toBe(175);
  const wave = spawnMinion(w,'red','mid','melee',h.position);
  expect(wave).toMatchObject({attackDamage:22,maxHp:260,period:26}); expect([18,19]).toContain(wave.speed);
  expect(w.units.get('blue-mid-outer')).toMatchObject({maxHp:12000,resistance:100});
  expect(w.monsters.find(m => m.kind === 'blue_buff')?.maxHp).toBe(850);
  expect(w.tickContext(h.seatId).shop.getItem('infinity_edge').gold).toBe(3400);
}, 30_000);
