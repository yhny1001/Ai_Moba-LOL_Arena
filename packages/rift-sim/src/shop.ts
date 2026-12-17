import { ITEM_CATALOG, ITEM_IDS, LOL_S16_ITEM_IDS, exclusiveGroupsForItem, isElixirItem, isPotionItem, isQuestUpgradeItem, resolveItemSpec } from '@arena/protocol';
import type { ItemActive, ItemExclusiveGroup, ItemId, ItemStats, ItemTier, SelfHeroState, ShopHelper, ShopRejectReason, TrinketId } from '@arena/protocol';
import { refresh } from './entities.js';
import type { Hero, Mutable } from './entities.js';
import { cashBackRefund, onRunePurchase, onRuneSell, runeBlocksPurchase, runeTrinketCooldown } from './rune-effects.js';
import { onS16ItemBought } from './s16-items.js';

const BOOTS_ONLY_GROUPS: readonly ItemExclusiveGroup[] = Object.freeze(['boots']);
const EMPTY_EXCLUSIVE_GROUPS: readonly ItemExclusiveGroup[] = Object.freeze([]);
const TIERS: readonly ItemTier[] = ['basic', 'intermediate', 'boots', 'finished'];
const LEGACY_BY_TIER: Readonly<Record<ItemTier, readonly ItemId[]>> = Object.freeze(
  Object.fromEntries(TIERS.map(t => [t, Object.freeze(ITEM_IDS.filter(id => resolveItemSpec(id, false).tier === t))])) as Record<ItemTier, readonly ItemId[]>,
);
const S16_BY_TIER: Readonly<Record<ItemTier, readonly ItemId[]>> = Object.freeze(
  Object.fromEntries(TIERS.map(t => [t, Object.freeze(LOL_S16_ITEM_IDS.filter(id => resolveItemSpec(id, true).tier === t))])) as Record<ItemTier, readonly ItemId[]>,
);

function recipe(id: ItemId, inventory: SelfHeroState['inventory'], lolRules: boolean) {
  const consumed = new Set<number>(), missing: ItemId[] = [];
  let saved = 0;
  function visit(part: ItemId) {
    const index = inventory.findIndex((slot, i) => slot?.itemId === part && !consumed.has(i));
    const item = resolveItemSpec(part, lolRules);
    if (index >= 0) { consumed.add(index); saved += item.gold; return; }
    for (const sub of item.recipe) visit(sub);
    missing.push(part);
  }
  const item = resolveItemSpec(id, lolRules);
  for (const part of item.recipe) visit(part);
  missing.push(id);
  return { consumed, missing, cost: item.gold - saved };
}
function saleRefund(id: ItemId, lolRules: boolean): number {
  return Math.floor(resolveItemSpec(id, lolRules).gold * 7 / 10);
}
function isBootItem(id: ItemId, lolRules: boolean): boolean {
  return id === 'boots' || resolveItemSpec(id, lolRules).tier === 'boots';
}
function itemGroups(id: ItemId, lolRules: boolean): readonly ItemExclusiveGroup[] {
  if (lolRules) return exclusiveGroupsForItem(id);
  return isBootItem(id, false) ? BOOTS_ONLY_GROUPS : EMPTY_EXCLUSIVE_GROUPS;
}
type BuyCheck = { ok: true; consumed: Set<number>; cost: number; free: number } | { ok: false; reason: ShopRejectReason };
function evaluateBuy(
  inventory: SelfHeroState['inventory'],
  gold: number,
  id: ItemId,
  lolRules: boolean,
  level: number,
  championId?: string,
  footwearLocked = false,
): BuyCheck {
  if (lolRules && (championId === 'cassiopeia' || footwearLocked) && isBootItem(id, lolRules)) {
    return { ok: false, reason: 'exclusive_group' };
  }
  if (isElixirItem(id) || isPotionItem(id)) {
    if (!lolRules) return { ok: false, reason: 'level_locked' };
    if (isElixirItem(id) && level < 9) return { ok: false, reason: 'level_locked' };
  }
  if (lolRules && isQuestUpgradeItem(id)) {
    return { ok: false, reason: 'quest_upgrade_only' };
  }
  const item = resolveItemSpec(id, lolRules), tier = item.tier;
  if ((tier === 'finished' || (lolRules && id === 'control_ward')) && inventory.some(slot => slot?.itemId === id)) {
    return { ok: false, reason: 'duplicate_unique' };
  }
  const { consumed, cost } = recipe(id, inventory, lolRules);
  const groups = itemGroups(id, lolRules);
  if (groups.length) {
    for (let i = 0; i < inventory.length; i++) {
      const slot = inventory[i];
      if (!slot || consumed.has(i)) continue;
      const ownedGroups = itemGroups(slot.itemId, lolRules);
      if (ownedGroups.length && groups.some(g => ownedGroups.includes(g))) {
        return { ok: false, reason: 'exclusive_group' };
      }
    }
  }
  const free = inventory.findIndex((s, i) => !s || consumed.has(i));
  if (free < 0 && !isElixirItem(id)) return { ok: false, reason: 'inventory_full' };
  if (gold < cost) return { ok: false, reason: 'insufficient_gold' };
  return { ok: true, consumed, cost, free };
}
export function createShopHelper(
  inventory: SelfHeroState['inventory'],
  lolRules = false,
  gold = 0,
  level = 1,
  championId?: string,
  footwearLocked = false,
  cashBack = 0,
): ShopHelper {
  const noBoots = lolRules && (championId === 'cassiopeia' || footwearLocked);
  return {
    getItem: id => {
      if (!Object.hasOwn(ITEM_CATALOG, id)) throw new RangeError('Unknown shop item');
      return resolveItemSpec(id, lolRules);
    },
    goldNeeded: id => {
      if (!Object.hasOwn(ITEM_CATALOG, id)) throw new RangeError('Unknown shop item');
      return recipe(id, inventory, lolRules).cost;
    },
    buildPath: id => {
      if (!Object.hasOwn(ITEM_CATALOG, id)) throw new RangeError('Unknown shop item');
      const { missing } = recipe(id, inventory, lolRules);
      if (!lolRules || isElixirItem(id) || inventory.some(slot => !slot)) return missing;
      // A full inventory can still purchase a recipe in place, including its missing ingredients.
      return missing.filter(part => recipe(part, inventory, lolRules).consumed.size > 0);
    },
    listItems: tier => {
      if (tier === undefined) {
        const all = lolRules ? LOL_S16_ITEM_IDS : ITEM_IDS;
        return noBoots ? all.filter(id => !isBootItem(id, lolRules)) : all;
      }
      const map = lolRules ? S16_BY_TIER : LEGACY_BY_TIER;
      if (!Object.hasOwn(map, tier)) throw new RangeError('Unknown item tier');
      if (noBoots && tier === 'boots') return [];
      return noBoots ? map[tier].filter(id => !isBootItem(id, lolRules)) : map[tier];
    },
    exclusiveGroups: id => {
      if (!Object.hasOwn(ITEM_CATALOG, id)) throw new RangeError('Unknown shop item');
      return itemGroups(id, lolRules);
    },
    canBuy: (id, availableGold = gold, sellSlot) => {
      if (!Object.hasOwn(ITEM_CATALOG, id)) throw new RangeError('Unknown shop item');
      if (sellSlot !== undefined) {
        const sold = Number.isInteger(sellSlot) && inventory[sellSlot];
        if (!sold) return false;
        const bag = inventory.slice();
        bag[sellSlot] = null;
        const refund = saleRefund(sold.itemId, lolRules) - (lolRules ? cashBackRefund(sold.itemId, cashBack) : 0);
        return evaluateBuy(bag, availableGold + refund, id, lolRules, level, championId, footwearLocked).ok;
      }
      return evaluateBuy(inventory, availableGold, id, lolRules, level, championId, footwearLocked).ok;
    },
  };
}
const activeGroups: Record<ItemActive['kind'], number> = {
  zhonya_stasis: 0, redemption_heal: 1, locket_shield: 2, ghostblade_haste: 3, gargoyle_fortify: 4,
  rocketbelt_dash: 5, gunblade_bolt: 6, actualizer_overdrive: 7, ravenous_crescent: 8,
  titanic_crescent: 9, breaking_shockwave: 10, heretical_cleave: 11, shurelya_rush: 12, mikael_purify: 13,
  place_control_ward: 14, place_sightstone_ward: 15, consume_health_potion: 16, consume_refillable_potion: 17, consume_elixir: 18, qss_cleanse: 19,
};
export const ITEM_ACTIVE_GROUP_COUNT = 20;
export const activeIndex = (h: Hero, kind: ItemActive['kind']) => h.index * ITEM_ACTIVE_GROUP_COUNT + activeGroups[kind];
export function trinketSpec(trinket: TrinketId): { maxCharges: number; cooldownTicks: number } {
  switch (trinket) {
    case 'oracle_lens': return { maxCharges: 1, cooldownTicks: 1500 };
    case 'farsight_alteration': return { maxCharges: 1, cooldownTicks: 1800 };
    default: return { maxCharges: 2, cooldownTicks: 1800 };
  }
}
export function swapTrinket(h: Hero, next: TrinketId, tick: number): boolean {
  if (!h.lolRules || h.trinket === next) return false;
  if (next === 'farsight_alteration' && h.level < 9) return false;
  const spec = trinketSpec(next);
  const cd = runeTrinketCooldown(h, spec.cooldownTicks);
  const rem = h.wardReady > tick ? h.wardReady - tick : 0;
  h.trinket = next;
  if (h.wardCharges > 0) {
    h.wardCharges = Math.min(spec.maxCharges, Math.max(1, h.wardCharges));
    h.wardReady = h.wardCharges < spec.maxCharges ? tick + (rem > 0 ? Math.min(cd, rem) : cd) : 0;
  } else {
    h.wardReady = tick + (rem > 0 ? Math.min(cd, rem) : cd);
  }
  return true;
}
export function equip(h: Hero, tick: number, lolRules: boolean) {
  const totals: Mutable<ItemStats> = {}; h.passives.clear();
  for (const slot of h.inventory) if (slot) {
    const item = resolveItemSpec(slot.itemId, lolRules);
    for (const name of item.uniquePassives) h.passives.add(name);
    for (const [key, n] of Object.entries(item.stats) as [keyof ItemStats, number][]) {
      const unique = key === 'moveSpeed' || key === 'armorPenBps' || key === 'magicPenBps';
      totals[key] = unique ? Math.max(totals[key] ?? 0, n) : (totals[key] ?? 0) + n;
    }
  }
  h.items = totals; refresh(h, tick);
}
export function buyWithReason(h: Hero, id: ItemId, tick: number, lolRules = h.lolRules, cooldowns?: Int32Array): { ok: true } | { ok: false; reason: ShopRejectReason } {
  if (!h.lolRules && (isElixirItem(id) || isPotionItem(id))) return { ok: false, reason: 'level_locked' };
  if (h.lolRules && lolRules && runeBlocksPurchase(h, id)) return { ok: false, reason: 'exclusive_group' };
  const check = evaluateBuy(h.inventory, h.gold, id, lolRules, h.level, h.spec.slug);
  if (!check.ok) return check;
  const item = resolveItemSpec(id, lolRules);
  if (h.lolRules && lolRules && item.active?.kind === 'consume_elixir') {
    h.gold -= check.cost; h.sorceryManaRemainder = 0; h.elixir = item.active.elixir; h.elixirUntil = tick + item.active.durationTicks;
    refresh(h, tick);
    return { ok: true };
  }
  if (h.lolRules && lolRules && id === 'refillable_potion') h.refillableCharges = 2;
  for (const i of check.consumed) h.inventory[i] = null;
  const remaining = lolRules && cooldowns && item.active ? Math.max(0, cooldowns[activeIndex(h, item.active.kind)]! - tick) : 0;
  h.inventory[check.free] = { itemId: id, cooldownTicks: remaining }; h.gold -= check.cost;
  if (lolRules) { onS16ItemBought(h, id, tick); onRunePurchase(h, id); }
  equip(h, tick, lolRules);
  return { ok: true };
}
export function buy(h: Hero, id: ItemId, tick: number, lolRules = h.lolRules, cooldowns?: Int32Array): boolean {
  return buyWithReason(h, id, tick, lolRules, cooldowns).ok;
}
export function sell(h: Hero, index: number, tick: number, lolRules = h.lolRules) {
  const slot = h.inventory[index]; if (!slot) return;
  if (h.lolRules && slot.itemId === 'refillable_potion') h.refillableCharges = 0;
  if (h.lolRules && (slot.itemId === 'world_atlas' || slot.itemId === 'runic_compass')) {
    h.supportQuestCharges = 0;
    h.supportQuestReady = 0;
  }
  h.gold += saleRefund(slot.itemId, lolRules);
  if (h.lolRules && lolRules) onRuneSell(h, slot.itemId);
  h.inventory[index] = null; equip(h, tick, lolRules);
}
