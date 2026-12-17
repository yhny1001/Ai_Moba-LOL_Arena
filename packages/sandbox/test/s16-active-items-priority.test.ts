import { expect, it } from 'vitest';
import { PlayerObservationSchema, RIFT_MAP_SPEC, type ItemId, type PlayerObservation, type SeatId, type SummonerSpell } from '@arena/protocol';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, SeatRuntime } from '../src/index.js';

const workspace = createLolBaselineWorkspace();

type FixtureObservation = Omit<ReturnType<typeof PlayerObservationSchema.parse>, 'myHeroSpec'> & { myHeroSpec: PlayerObservation['myHeroSpec'] };

function obs(seat: SeatId = 'B3', championId = 'orianna', tick = 18000): FixtureObservation {
  const o = PlayerObservationSchema.parse(createSmokeObservation(seat, tick));
  Object.assign(o.self, {
    lolRules: true,
    championId,
    position: { x: 8000, y: 8000 },
    hp: o.self.maxHp,
    shield: 0,
    gold: 0,
    stunnedTicks: 0,
    silencedTicks: 0,
    rootedTicks: 0,
    stasisTicks: 0,
    suppressedTicks: 0,
    tauntedTicks: 0,
    polymorphedTicks: 0,
    airborneTicks: 0,
  });
  return o;
}

function runTick(o: ReturnType<typeof obs>) {
  const vm = new SeatRuntime(workspace);
  try {
    const init = vm.onMatchStart({
      matchId: 'active-priority',
      seatId: o.self.seatId,
      championId: o.self.championId,
      myHeroSpec: o.myHeroSpec,
      playbook: o.playbook,
    });
    expect(init.error).toBeUndefined();
    const res = vm.onTick({ ...o, ...createSdkHelpers(o) });
    expect(res.error).toBeUndefined();
    return res.action;
  } finally {
    void vm.close();
  }
}

function setItems(o: ReturnType<typeof obs>, items: readonly ItemId[]) {
  o.self.inventory = [null, null, null, null, null, null];
  items.forEach((itemId, i) => { o.self.inventory[i] = { itemId, cooldownTicks: 0 }; });
}

function setSummoners(o: ReturnType<typeof obs>, s0: SummonerSpell, s1: SummonerSpell) {
  o.self.summoners = [{ spell: s0, cooldownTicks: 0 }, { spell: s1, cooldownTicks: 0 }];
}

function addEnemy(o: ReturnType<typeof obs>, x = 8320, y = 8000, hp = 1200) {
  o.sense.visibleEnemies.push({
    id: 'R3', seatId: 'R3', championId: 'zed', hp, maxHp: 1500, level: 11,
    mana: 200, maxMana: 200, position: { x, y }, shield: 0, velocity: { x: 0, y: 0 }, observedCasts: [],
  });
}

it('queues same-tick QSS in cast + Zhonya in instantCast when suppressed at low HP', () => {
  const o = obs('B3', 'orianna');
  o.self.hp = Math.round(o.self.maxHp * 0.18);
  o.self.suppressedTicks = 30;
  setItems(o, ['quicksilver_sash', 'zhonya_hourglass']);
  setSummoners(o, 'flash', 'cleanse');
  addEnemy(o);
  const a = runTick(o);
  expect(a.cast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'quicksilver_sash' });
  expect(a.instantCast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' });
});

it('does not waste Zhonya while stunned without cleanse, falling back to Barrier', () => {
  const o = obs('B3', 'orianna');
  o.self.hp = Math.round(o.self.maxHp * 0.16);
  o.self.stunnedTicks = 25;
  setItems(o, ['zhonya_hourglass']);
  setSummoners(o, 'flash', 'barrier');
  addEnemy(o);
  const a = runTick(o);
  expect(a.instantCast).toEqual({ slot: 'SUMMONER_2' });
});

it('queues Cleanse + Flash in the same tick when stunned at low HP without Zhonya', () => {
  const o = obs('B4', 'vayne');
  o.self.hp = Math.round(o.self.maxHp * 0.16);
  o.self.stunnedTicks = 20;
  setItems(o, ['infinity_edge']);
  setSummoners(o, 'flash', 'cleanse');
  addEnemy(o);
  const a = runTick(o);
  expect(a.cast).toEqual({ slot: 'SUMMONER_2' });
  expect(a.instantCast?.slot).toBe('SUMMONER_1');
});

it('still activates Zhonya during towerEscape at critical HP', () => {
  const o = obs('B3', 'orianna');
  o.self.hp = Math.round(o.self.maxHp * 0.18);
  setItems(o, ['zhonya_hourglass']);
  setSummoners(o, 'flash', 'teleport');
  o.sense.structures.push({
    id: 'red-mid-outer', position: { x: 8300, y: 8000 }, kind: 'turret', side: 'red',
    tier: 'outer', lane: 'mid', hp: 3000, maxHp: 5000, platesRemaining: 0, aggroTargetId: 'B3',
  });
  const a = runTick(o);
  expect(a.intentTag).toBe('脱离防御塔');
  expect(a.instantCast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' });
});

it('uses Mikael for a stunned ally and weaves S16 combat actives safely', () => {
  const sup = obs('B5', 'lulu');
  setItems(sup, ['mikaels_blessing']);
  setSummoners(sup, 'flash', 'heal');
  const carry = sup.allies.find(a => a.seatId === 'B4')!;
  carry.position = { x: 8250, y: 8000 };
  carry.stunnedTicks = 25;
  addEnemy(sup, 8450, 8000);
  expect(runTick(sup).instantCast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'mikaels_blessing' });

  const fighter = obs('B1', 'darius');
  setItems(fighter, ['stridebreaker']);
  setSummoners(fighter, 'flash', 'ghost');
  addEnemy(fighter, 8250, 8000);
  expect(runTick(fighter).instantCast?.targetUnitId).toBe('stridebreaker');

  const mage = obs('B3', 'ekko');
  setItems(mage, ['hextech_rocketbelt']);
  setSummoners(mage, 'flash', 'ignite');
  addEnemy(mage, 8550, 8000);
  expect(runTick(mage).instantCast?.targetUnitId).toBe('hextech_rocketbelt');
});

it('classifies Darius, Katarina, Ornn and Twisted Fate into accurate S16 item archetypes and avoids exclusive-group shop clashes', async () => {
  const { LOL_CATALOG } = await import('../../hero-catalog/src/index.js');
  const { createShopHelper } = await import('@arena/rift-sim');
  const catalogWs = createLolBaselineWorkspace(LOL_CATALOG);

  const firstCoreBuy = (seat: SeatId, slug: string) => {
    const spec = LOL_CATALOG.find(c => c.slug === slug)!;
    const o = obs(seat, slug, 12000);
    const resourceType = spec.resourceType ?? 'mana';
    o.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
    o.playbook.seatDirectives[seat] = { ...o.playbook.seatDirectives[seat]!, recommendedCounterStat: undefined };
    o.self.gold = 4000;
    o.self.stats.attackRange = spec.baseStats.attackRange;
    o.self.inventory = [{ itemId: 'dorans_blade', cooldownTicks: 0 }, null, null, null, null, null];
    o.myHeroSpec = spec.kit;
    const vm = new SeatRuntime(catalogWs);
    try {
      vm.onMatchStart({
        matchId: 'classify-check',
        seatId: seat,
        championId: slug,
        myHeroSpec: spec.kit,
        playbook: o.playbook,
        roster: {
          B1: { seatId: 'B1', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          B2: { seatId: 'B2', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          B3: { seatId: 'B3', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          B4: { seatId: 'B4', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          B5: { seatId: 'B5', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          R1: { seatId: 'R1', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          R2: { seatId: 'R2', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          R3: { seatId: 'R3', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          R4: { seatId: 'R4', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
          R5: { seatId: 'R5', championId: slug, class: spec.class, attackRange: spec.baseStats.attackRange, damageType: 'mixed', resourceType },
        },
      });
      const res = vm.onTick({ ...o, ...createSdkHelpers(o), shop: createShopHelper(o.self.inventory, true) });
      expect(res.error).toBeUndefined();
      return res.action.shopOp?.op === 'buy' ? res.action.shopOp.itemId : undefined;
    } finally {
      void vm.close();
    }
  };

  expect(firstCoreBuy('B1', 'darius')).toBe('trinity_force');
  expect(firstCoreBuy('B1', 'garen')).toBe('trinity_force');
  expect(firstCoreBuy('B1', 'ornn')).toBe('sunfire_aegis');
  expect(firstCoreBuy('B2', 'amumu')).toBe('sunfire_aegis');
  expect(firstCoreBuy('B3', 'katarina')).toBe('riftmaker');
  expect(firstCoreBuy('B3', 'fizz')).toBe('riftmaker');
  expect(firstCoreBuy('B1', 'gwen')).toBe('riftmaker');
  expect(firstCoreBuy('B3', 'twisted_fate')).toBe('luden_echo');
  expect(firstCoreBuy('B5', 'thresh')).toBe('mercury_treads');
  expect(firstCoreBuy('B5', 'pyke')).toBe('umbral_glaive');

  // Component in the same exclusive group (sheen -> spellblade) must still upgrade to Trinity Force!
  const dariusSpec = LOL_CATALOG.find(c => c.slug === 'darius')!;
  const dar = obs('B1', 'darius', 14000);
  dar.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
  dar.self.gold = 3500;
  dar.self.stats.attackRange = dariusSpec.baseStats.attackRange;
  dar.myHeroSpec = dariusSpec.kit;
  dar.playbook.seatDirectives.B1 = { ...dar.playbook.seatDirectives.B1!, recommendedCounterStat: undefined };
  dar.self.inventory = [{ itemId: 'sheen', cooldownTicks: 0 }, null, null, null, null, null];
  const dvm = new SeatRuntime(catalogWs);
  try {
    dvm.onMatchStart({ matchId: 'sheen-upgrade', seatId: 'B1', championId: 'darius', myHeroSpec: dariusSpec.kit, playbook: dar.playbook });
    const res = dvm.onTick({ ...dar, ...createSdkHelpers(dar), shop: createShopHelper(dar.self.inventory, true) });
    expect(res.error).toBeUndefined();
    expect(res.action.shopOp).toEqual({ op: 'buy', itemId: 'trinity_force' });
  } finally {
    void dvm.close();
  }

  // Exclusive-group protection: marksman with anti_heal replaces LDR with Mortal Reminder instead of attempting both
  const adcSpec = LOL_CATALOG.find(c => c.slug === 'jinx')!;
  const adc = obs('B4', 'jinx', 30000);
  adc.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
  adc.self.gold = 4000;
  adc.self.stats.attackRange = adcSpec.baseStats.attackRange;
  adc.myHeroSpec = adcSpec.kit;
  adc.playbook.seatDirectives.B4 = { ...adc.playbook.seatDirectives.B4!, recommendedCounterStat: 'anti_heal' };
  adc.self.inventory = [
    { itemId: 'ruined_blade', cooldownTicks: 0 },
    { itemId: 'berserker_greaves', cooldownTicks: 0 },
    { itemId: 'mortal_reminder', cooldownTicks: 0 },
    { itemId: 'infinity_edge', cooldownTicks: 0 },
    { itemId: 'bloodthirster', cooldownTicks: 0 },
    null,
  ];
  const vm = new SeatRuntime(catalogWs);
  try {
    vm.onMatchStart({ matchId: 'excl-check', seatId: 'B4', championId: 'jinx', myHeroSpec: adcSpec.kit, playbook: adc.playbook });
    const res = vm.onTick({ ...adc, ...createSdkHelpers(adc), shop: createShopHelper(adc.self.inventory, true) });
    expect(res.error).toBeUndefined();
    expect(res.action.shopOp).toEqual({ op: 'buy', itemId: 'guardian_angel' });
  } finally {
    void vm.close();
  }
});

it.each([
  ['jinx', 'mercurial_scimitar'], ['veigar', 'quicksilver_sash'],
] as const)('buys a cleanse after %s actually faces suppression', async (slug, counter) => {
  const { LOL_CATALOG } = await import('../../hero-catalog/src/index.js');
  const { createShopHelper } = await import('@arena/rift-sim');
  const spec = LOL_CATALOG.find(c => c.slug === slug)!;
  const o = obs('B4',slug);
  o.self.stats.attackRange = spec.baseStats.attackRange;
  o.myHeroSpec = spec.kit;
  setItems(o,slug === 'jinx' ? ['ruined_blade','berserker_greaves'] : ['luden_echo','sorcerer_shoes']);
  const vm = new SeatRuntime(createLolBaselineWorkspace(LOL_CATALOG));
  try {
    const tick = () => vm.onTick({ ...o,...createSdkHelpers(o),shop:createShopHelper(o.self.inventory,true) });
    vm.onMatchStart({ matchId:'suppression-shop',seatId:'B4',championId:slug,myHeroSpec:spec.kit,playbook:o.playbook });
    o.self.suppressedTicks = 15;
    expect(tick().error).toBeUndefined();
    o.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
    o.self.suppressedTicks = 0;
    o.self.gold = 3500;
    o.tick++;
    expect(tick().action.shopOp).toEqual({op:'buy',itemId:counter});
  } finally { await vm.close(); }
});

it.each(['health_potion','refillable_potion'] as const)('preserves the recall channel instead of drinking %s on initiation or while channeling', item => {
  const o=obs('R3','orianna',9922);
  o.self.hp=Math.round(o.self.maxHp*0.18);
  o.self.attackWindupTicks=0;
  o.self.refillableCharges=1;
  setItems(o,[item]);
  const start=runTick(o);
  expect(start.move?.mode).toBe('recall');
  expect(start.instantCast).toBeUndefined();
  o.self.recallTicksRemaining=159;
  expect(runTick(o).instantCast).toBeUndefined();
  o.self.recallTicksRemaining=0;
  addEnemy(o,9150,8000);
  const retreat=runTick(o);
  expect(retreat.move?.mode).toBe('path_to');
  expect(retreat.instantCast).toEqual({slot:'ITEM_ACTIVE',targetUnitId:item});
});
