// Itemization, kit classification, counter-building, consumables, and fountain opening buy.
const builds = {"meleeSupport":["mercury_treads","locket","redemption","thornmail","force_of_nature","gargoyle_plate"],"rangedSupport":["lucidity_boots","redemption","locket","ardent_censer","chemtech_putrifier","rylai_scepter"],"mage":["luden_echo","sorcerer_shoes","zhonya_hourglass","deathcap","void_staff","liandry_mask"],"apFighter":["riftmaker","sorcerer_shoes","lich_bane","zhonya_hourglass","deathcap","void_staff"],"tank":["sunfire_aegis","plated_steelcaps","thornmail","force_of_nature","randuin_omen","gargoyle_plate"],"marksman":["ruined_blade","berserker_greaves","infinity_edge","lord_dominiks_regards","bloodthirster","guardian_angel"],"assassin":["ghostblade","lucidity_boots","axiom_arc","serylda_grudge","edge_of_night","guardian_angel"],"fighter":["trinity_force","plated_steelcaps","black_cleaver","sterak_gage","death_dance","guardian_angel"]};
builds.skillMarksman = ['trinity_force','lucidity_boots','serylda_grudge','muramana','bloodthirster','guardian_angel'];
const roleHints = require('./roles');
const spawnFountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
let rosterSelf, enemySuppression, facedSuppression;
let archetype, starter, build, appliedCounter;
let equipped = false, openingMove, openingCost;
const state = { nextCombine: Infinity, fullyBuilt: false };
const catalog = new Map();
function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id, { tier: spec.tier, gold: spec.gold, recipe: spec.recipe });
  }
  return catalog.get(id);
}
function skillDamages(p) {
  return [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage, ...(p.stages?.map(s => s.damage) || [])];
}
function scalesWith(p, keys, rankOnly) {
  return skillDamages(p).some(d => d && (keys.some(key => d[key] > 0 || d[key + 'ByRank']?.some(v => v > 0)) ||
    rankOnly && d[rankOnly]?.some(v => v > 0)));
}
const hasAdScaling = p => scalesWith(p, ['attackDamageBps', 'bonusAttackDamageBps'], 'lethalityBpsByRank');
const hasTankScaling = p => scalesWith(p, ['armorBps', 'bonusArmorBps', 'maxHealthBps', 'bonusHealthBps']);
function kitProfile(kit) {
  let phys = 0, mag = 0, apSum = 0;
  for (const p of kit) for (const d of skillDamages(p)) {
    if (!d) continue;
    const apBps = Math.max(d.abilityPowerBps || 0, ...(d.abilityPowerBpsByRank || [0]));
    apSum += apBps;
    if (!(d.base > 0) && !(d.attackDamageBps > 0) && !(d.bonusAttackDamageBps > 0) && !(apBps > 0) && !d.baseByRank?.some(v => v > 0)) continue;
    if (d.type === 'physical') phys++;
    else if (d.type === 'magic') mag++;
  }
  return { phys, mag, apSum };
}
function classify(ctx, role) {
  const range = ctx.self.stats.attackRange;
  const kit = ['Q', 'W', 'E', 'R'].flatMap(k => ctx.myHeroSpec[k].primitives);
  const ad = kit.some(hasAdScaling) || ctx.self.resourceType === 'fury' || ctx.self.resourceType === 'ammo';
  const { phys, mag, apSum } = kitProfile(kit), ap = apSum >= 4000, cls = rosterSelf?.class, hint = roleHints?.[ctx.self.championId];
  const lethality = kit.some(p => skillDamages(p).some(d => d && d.lethalityBpsByRank?.some(v => v > 0)));
  const apAssassin = (!ad && ap) || (ap && mag > phys);
  const apBruiser = (!ad && ap && ctx.self.championId !== 'nasus') || ctx.self.championId === 'mordekaiser';
  if (lethality && range < 350) archetype = 'assassin';
  else if (role === 'support') archetype = range < 350 || cls === 'Tank' || hint === 'hook_engage' ? 'meleeSupport' : 'rangedSupport';
  else if (['ezreal','corki','smolder','lucian'].includes(ctx.self.championId)) archetype = 'skillMarksman';
  else if (cls === 'Tank' || (!cls && (hint === 'hook_engage' || kit.some(hasTankScaling)))) archetype = hint === 'control_orb' ? 'apFighter' : 'tank';
  else if (cls === 'Mage' || (!cls && (hint === 'artillery_mage' || hint === 'control_orb'))) archetype = range < 350 ? 'apFighter' : 'mage';
  else if (cls === 'Marksman' || (!cls && (hint === 'hyper_adc' || hint === 'poke_adc'))) archetype = !ad && ap ? 'mage' : 'marksman';
  else if (cls === 'Assassin' || (!cls && hint === 'assassin_shadow')) archetype = apAssassin ? (range < 350 ? 'apFighter' : 'mage') : 'assassin';
  else if (cls === 'Fighter' || (!cls && (hint === 'juggernaut' || hint === 'diver' || hint === 'skirmisher_wind'))) archetype = apBruiser ? 'apFighter' : 'fighter';
  else if (!ad) archetype = range < 350 ? (ap && !kit.some(hasTankScaling) ? 'apFighter' : 'tank') : 'mage';
  else if (range >= 400) archetype = 'marksman';
  else archetype = 'fighter';
  starter = role === 'support' || archetype === 'tank' ? 'ruby_crystal' : (archetype === 'mage' || archetype === 'apFighter') ? 'amp_tome' : 'long_sword';
  build = builds[archetype];
  if (role === 'support' && archetype === 'assassin') build = ['umbral_glaive', ...build.slice(1)];
  if (ctx.self.championId === 'cassiopeia') {
    build = build.filter(id => item(ctx, id).tier !== 'boots');
    if (!build.includes('rylai_scepter')) build = [...build, 'rylai_scepter'];
  }
}
const pen = { skillMarksman: 'serylda_grudge', marksman: 'lord_dominiks_regards', assassin: 'serylda_grudge', fighter: 'black_cleaver' };
function counterItem(stat) {
  const support = archetype.endsWith('Support'), physical = pen[archetype], apCarry = archetype === 'mage' || archetype === 'apFighter';
  if (stat === 'qss_tenacity') return enemySuppression || facedSuppression ? physical ? 'mercurial_scimitar' : 'quicksilver_sash' : 'mercury_treads';
  if (stat === 'armor_pen' || stat === 'penetration' && physical) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') return apCarry ? 'void_staff' : undefined;
  if (stat === 'anti_heal') {
    if (archetype === 'skillMarksman') return 'chempunk_chainsword';
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (apCarry || support) return apCarry ? 'morellonomicon' : 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush') return physical ? 'guardian_angel' : support || apCarry ? 'zhonya_hourglass' : undefined;
  if (stat === 'anti_shield') return archetype === 'assassin' ? 'serpents_fang' : undefined;
  if (stat === 'armor_defense') return archetype === 'tank' || archetype === 'meleeSupport' ? 'randuin_omen' : archetype === 'fighter' ? 'death_dance' : apCarry ? 'zhonya_hourglass' : undefined;
  if (stat === 'mr_defense') return archetype === 'tank' || archetype === 'meleeSupport' ? 'kaenic_rookern' : physical ? 'maw_of_malmortius' : apCarry ? 'banshees_veil' : undefined;
}
function adapt(ctx, order, owns) {
  const needsSash = order.role === 'bot' && (enemySuppression || facedSuppression ||
    order.directive.recommendedCounterStat === 'qss_tenacity' && !ctx.self.summoners.some(s => s.spell === 'cleanse'));
  const counter = needsSash ? (['marksman','skillMarksman'].includes(archetype) ? 'mercurial_scimitar' : 'quicksilver_sash') :
    facedSuppression && counterItem('qss_tenacity') || counterItem(order.directive.recommendedCounterStat) || counterItem(order.scoutedCounter);
  if (!counter || counter === appliedCounter) return;
  const next = build.slice(), boots = next.findIndex(id => item(ctx, id).tier === 'boots');
  if (counter === 'mercury_treads') {
    if (boots >= 0 && !owns(next[boots])) next[boots] = counter;
    else return;
  } else {
    const groups = ctx.shop.exclusiveGroups ? ctx.shop.exclusiveGroups(counter) : [];
    const sharesGroup = id => id !== counter && groups.some(g => ctx.shop.exclusiveGroups(id).includes(g));
    if (groups.length && ctx.self.inventory.some(s => s && item(ctx, s.itemId).tier === 'finished' && sharesGroup(s.itemId))) {
      appliedCounter = counter;
      return;
    }
    // Move an existing counter forward, or replace a conflicting/unfinished non-boot goal.
    let index = next.indexOf(counter);
    if (index < 0 && groups.length) index = next.findIndex((id, i) => i !== boots && !owns(id) && sharesGroup(id));
    if (index < 0) {
      for (let i = next.length - 1; i >= 0; i--) {
        if (i !== boots && !owns(next[i])) { index = i; break; }
      }
    }
    if (index >= 0) {
      next.splice(index, 1);
      next.splice(order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2, 0, counter);
    }
  }
  build = next;
  appliedCounter = counter;
}
// Only count orders actually issued in the shop. Passive income can arrive between failed buys.
const buyAttempts = new Map();
let lastShopBag, lastShopGold, lastObservation, stableTicks=0;
function observeShop(h,tick,atShop=true) {
  const bag = h.inventory.map(slot => slot?.itemId || '').join('/');
  const changed=bag!==lastShopBag || h.gold<lastShopGold;
  if (!atShop || changed || lastObservation!==tick && lastObservation!==tick-1) stableTicks=0;
  else if (tick!==lastObservation && buyAttempts.size) stableTicks++;
  lastObservation=tick;
  if (changed || stableTicks>=20) {
    stableTicks=0;
    buyAttempts.clear();
    state.fullyBuilt = false;
  }
  lastShopBag = bag;
  lastShopGold = h.gold;
}
function canTryBuy(id) { return (buyAttempts.get(id) || 0) < 3; }
const boughtHere = new Set();
let replaceSlot, lastShopTick;
function recordOrder(h, op) {
  if (h.lolRules && op?.op === 'buy') {
    buyAttempts.set(op.itemId, (buyAttempts.get(op.itemId) || 0) + 1);
    boughtHere.add(op.itemId);
  }
  return op;
}
function startVisit(ctx, order) {
  if (!order.atShop) return;
  if (lastShopTick === undefined || ctx.tick > lastShopTick + 1) {
    boughtHere.clear();
    replaceSlot = undefined;
  }
  lastShopTick = ctx.tick;
  const next = replaceSlot;
  replaceSlot = undefined;
  if (next && !ctx.self.inventory[next.slot] && ctx.shop.canBuy(next.id, ctx.self.gold))
    return { op: 'buy', itemId: next.id };
}
function makeRoom(ctx, order, goal, completed) {
  const h = ctx.self, reserved = new Set(), missing = [];
  function visit(id) {
    const i = h.inventory.findIndex((s, i) => s.itemId === id && !reserved.has(i));
    if (i >= 0) { reserved.add(i); return; }
    if (canTryBuy(id) && !(id === 'sapphire_crystal' && h.resourceType && !['mana','ammo'].includes(h.resourceType))) missing.push(id);
    for (const sub of item(ctx, id).recipe) visit(sub);
  }
  visit(goal);
  const spares = [];
  for (const [slot, s] of h.inventory.entries()) {
    const id = s.itemId, part = item(ctx, id);
    if (reserved.has(slot) || build.includes(id) || order.atShop && boughtHere.has(id) ||
        ['world_atlas','runic_compass','bounty_of_worlds'].includes(id) ||
        id === 'refillable_potion' && completed < 3 && h.level < 11 ||
        part.tier !== 'basic' && part.tier !== 'intermediate') continue;
    spares.push({slot, value:id.startsWith('dorans_') ? 0 : part.gold});
  }
  spares.sort((a,b) => a.value-b.value || a.slot-b.slot);
  for (const id of missing) {
    if (id !== goal && ctx.shop.goldNeeded(id) > h.gold) continue;
    if (ctx.shop.canBuy(id, h.gold)) return {op:'buy', itemId:id};
    const spare = spares.find(s => ctx.shop.canBuy(id, h.gold, s.slot));
    if (!spare) continue;
    if (order.atShop) replaceSlot = {slot:spare.slot, id};
    return {op:'sell', slotIndex:spare.slot};
  }
}
function purchase(ctx, order, openingItem) {
  const replacement = startVisit(ctx, order);
  if (replacement) return replacement;
  const h = ctx.self, inventory = h.inventory;
  if (!build) classify(ctx, order.role);
  if (!equipped && !inventory.some(Boolean) && canTryBuy(openingItem || starter)) {
    const first = openingItem || starter;
    if (h.gold >= ctx.shop.goldNeeded(first)) return { op: 'buy', itemId: first };
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  adapt(ctx, order, owns);
  const groupConflict = id => h.lolRules && ctx.shop.exclusiveGroups && ctx.shop.exclusiveGroups(id).some(g =>
    g !== 'boots' && inventory.some(s => s && s.itemId !== id && item(ctx, s.itemId).tier === 'finished' && ctx.shop.exclusiveGroups(s.itemId).includes(g)));
  if (h.lolRules && order.role === 'support' && h.trinket === 'stealth_ward' &&
      (owns('runic_compass') || owns('bounty_of_worlds'))) return { op: 'swap_trinket', trinket: 'oracle_lens' };
  const reserveWard = h.lolRules && order.role === 'bot' && h.level >= 4 && ctx.tick >= 5400 &&
    !owns('control_ward') && !ctx.sense.wards.some(w => w.owner === h.seatId && w.kind === 'control' && w.hp !== 0);
  if (order.role === 'bot' && ['mercurial_scimitar','quicksilver_sash'].includes(appliedCounter) &&
      !owns('quicksilver_sash') && !owns('mercurial_scimitar') && h.gold >= ctx.shop.goldNeeded('quicksilver_sash') &&
      inventory.includes(null) && canTryBuy('quicksilver_sash')) return { op: 'buy', itemId: 'quicksilver_sash' };
  if (h.lolRules && order.atShop && order.role === 'bot' && h.trinket === 'farsight_alteration')
    return { op: 'swap_trinket', trinket: 'stealth_ward' };
  const goals = build.filter(id => !owns(id) && canTryBuy(id) && !groupConflict(id));
  state.fullyBuilt = !goals.length;
  const free = inventory.includes(null);
  state.nextCombine = goals.length ? ctx.shop.goldNeeded(goals[0]) : Infinity;
  if (order.atShop && reserveWard && inventory.filter(s => !s).length > 1 && h.gold >= 75 && (!goals.length || h.gold + 75 < state.nextCombine) && canTryBuy('control_ward'))
    return { op: 'buy', itemId: 'control_ward' };
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    // Later goals may spend spare cash, but must leave the primary goal's ingredients intact.
    const fullCost=item(ctx,goal).gold;
    const consumesOwned=goalCost<fullCost && ctx.shop.buildPath(goal).some(id=>id!==goal && owns(id));
    if (goalCost<=h.gold && (free ? !index || goalCost===fullCost : !index && consumesOwned) && ctx.shop.canBuy(goal, h.gold)) return { op: 'buy', itemId: goal };
    if (!free && !index && !consumesOwned) break;
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id) &&
      !(id === 'sapphire_crystal' && h.resourceType && !['mana', 'ammo'].includes(h.resourceType)));
    const ordered = parts.filter(id => item(ctx, id).tier !== 'basic').concat(parts.filter(id => item(ctx, id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < item(ctx, id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx, id).gold) && ctx.shop.canBuy(id, h.gold)) return { op: 'buy', itemId: id };
    }
  }
  if (order.role === 'support' && h.level < 4 && free && h.gold >= 75 && !owns('control_ward') &&
      !ctx.sense.wards.some(w => w.owner === h.seatId && w.kind === 'control')) return { op: 'buy', itemId: 'control_ward' };
  if (h.lolRules && h.level <= 7 && free && h.gold >= 50 && h.gold < (h.level === 1 ? 300 : 150) &&
      (h.level > 1 || inventory.filter(Boolean).length === 1) &&
      !owns('health_potion') && !owns('refillable_potion') && !(h.potionTicksRemaining > 0) && canTryBuy('health_potion')) return { op: 'buy', itemId: 'health_potion' };
  if (h.lolRules && h.level >= 2 && h.level <= 8 && free && h.gold >= 150 && h.gold < 450 &&
      !owns('health_potion') && !owns('refillable_potion') && canTryBuy('refillable_potion')) return { op: 'buy', itemId: 'refillable_potion' };
  const completed = h.lolRules ? inventory.filter(s => s && ['finished', 'boots'].includes(item(ctx, s.itemId).tier)).length : 0;
  if (h.lolRules && (order.role === 'support' || order.role === 'jungle') && h.level >= 4 && free &&
      !owns('control_ward') && h.gold >= 75 && (!goals.length || h.gold + 75 < state.nextCombine) &&
      !ctx.sense.wards.some(w => w.owner === h.seatId && w.kind === 'control')) return { op: 'buy', itemId: 'control_ward' };
  if (!free && goals.length) {
    const sale = makeRoom(ctx, order, goals[0], completed);
    if (sale) return sale;
  }
  const remaining = h.elixirTicksRemaining || 0;
  const refresh = order.role === 'bot' && (remaining <= 60 || h.gold >= 2500 && remaining <= 2400);
  if (h.lolRules && h.level >= 9 && (!remaining || refresh) && h.gold >= 500 &&
      (!goals.length || completed >= 5 || !free && h.gold >= 2000)) {
    const elixir = ['mage', 'apFighter', 'rangedSupport'].includes(archetype) ? 'elixir_of_sorcery' :
      ['tank', 'meleeSupport'].includes(archetype) ? 'elixir_of_iron' : 'elixir_of_wrath';
    if (canTryBuy(elixir)) return { op: 'buy', itemId: elixir };
  }
}
// Buy on the way out of fountain. Once equipped, use the normal wave, combat and objective decisions.
function opening(ctx, openingItem) {
  if (equipped) return;
  const h = ctx.self;
  if (h.inventory.some(Boolean)) { equipped = true; return; }
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const fountain = spawnFountains[side];
  const shopRadius = h.lolRules ? fountain.radius / 4 : fountain.radius;
  const distance = Math.hypot(h.position.x - fountain.center.x, h.position.y - fountain.center.y);
  if (distance > shopRadius) { equipped = distance > fountain.radius; return; }
  if (!h.hp || h.hp < h.maxHp * 0.85 || ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length || ctx.comms.activeContract) return;
  if (!openingMove) {
    const role = ['top', 'jungle', 'mid', 'bot', 'support'][Number(h.seatId[1]) - 1];
    if (!build) classify(ctx, role);
    const first = openingItem || starter;
    openingCost = ctx.shop.goldNeeded(first);
    openingMove = {
      move: { mode: 'stop' },
      shopOp: { op: 'buy', itemId: first },
      intentTag: role === 'jungle' ? '前往野区' : '分路上线',
    };
  }
  if (h.gold < openingCost) return;
  if (!h.lolRules) return openingMove;
  observeShop(h,ctx.tick);
  if (canTryBuy(openingMove.shopOp.itemId)) {
    recordOrder(h, openingMove.shopOp);
    return openingMove;
  }
}
function noteSuppression() { facedSuppression = true; }
function reset(init) {
  rosterSelf = init?.roster?.[init.seatId];
  facedSuppression = false;
  enemySuppression = Object.values(init?.roster || {}).some(e =>
    e.seatId[0] !== init.seatId[0] && ['malzahar', 'skarner', 'urgot', 'warwick'].includes(e.championId));
  boughtHere.clear();
  lastShopTick = replaceSlot = undefined;
  buyAttempts.clear();
  lastShopBag = lastShopGold = lastObservation = undefined;
  stableTicks=0;
  build = undefined;
  state.nextCombine = Infinity;
  state.fullyBuilt = false;
  equipped = false;
  openingMove = undefined;
  appliedCounter = undefined;
}
module.exports = { state, observeShop, recordOrder, purchase, opening, noteSuppression, reset };
