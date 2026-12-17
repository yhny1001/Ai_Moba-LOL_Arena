import { CHAMPION_CLASS_COUNTS, ChampionCatalogSchema, LolChampionCatalogSchema, freezeData } from '@arena/protocol';
import type { ChampionClass, ChampionSpec, LolChampionSpec, SkillPrimitiveSpec } from '@arena/protocol';
import { trainingStats } from '@arena/sandbox';

const geometry = {
  range: 1050,
  radius: 160,
  width: 60,
  angleDeg: 60,
  projectileSpeed: 90,
  castDelayTicks: 2,
  blockedByMinions: false,
  canPierceTerrain: false,
};
const damage = { type: 'magic', base: 55, perRank: 12, attackDamageBps: 3500, abilityPowerBps: 6500 } as const;
const primitives: readonly SkillPrimitiveSpec[] = [
  { ...geometry, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', blockedByMinions: true, damage },
  {
    ...geometry,
    id: 'P02',
    kind: 'LINEAR_PIERCING_SHOT',
    blockedByMinions: false,
    damageFalloffBps: 1000,
    heroesOnly: false,
    damage,
  },
  { ...geometry, id: 'P03', kind: 'HOOK_DISPLACE', blockedByMinions: true, pullDistance: 320, stunTicks: 12, damage },
  { ...geometry, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', detonationTicks: 12, knockupTicks: 6, damage },
  {
    ...geometry,
    id: 'P05',
    kind: 'RING_SWEETSPOT_SLASH',
    innerRadius: 60,
    innerDamageBps: 5000,
    healPerChampion: 30,
    damage,
  },
  {
    ...geometry,
    id: 'P06',
    kind: 'CONE_SWEEP_CC',
    control: { kind: 'slow', durationTicks: 12, slowBps: 3000 },
    damage,
  },
  { ...geometry, id: 'P07', kind: 'DASH_STRIKE', dashDistance: 400, dashTicks: 4, hitMode: 'path', damage },
  { ...geometry, id: 'P08', kind: 'KITE_VAULT_BACK', vaultDistance: 250, vaultTicks: 3, damage },
  { ...geometry, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', durationTicks: 50 },
  {
    ...geometry,
    id: 'P10',
    kind: 'DEPLOY_TURRET_OR_WARD',
    deployable: { kind: 'ward', visionRadius: 650, revealsStealth: false },
    hitPoints: 3,
    durationTicks: 300,
  },
  {
    ...geometry,
    id: 'P11',
    kind: 'CHANNEL_SNIPE',
    minRange: 350,
    minChargeTicks: 10,
    maxChargeTicks: 24,
    selfSlowBps: 4500,
    damage,
  },
  { ...geometry, id: 'P12', kind: 'TETHER_LOCK', breakRadius: 560, tetherTicks: 30, rootTicks: 12 },
  { ...geometry, id: 'P13', kind: 'TERRAIN_PILLAR_WALL', length: 320, durationTicks: 80 },
  { ...geometry, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks: 60, moveSpeedBonusBps: 1000, openingDamage: damage },
  {
    ...geometry,
    id: 'P15',
    kind: 'EXECUTE_RESET',
    healthThresholdBps: 1600,
    missingHealthDamageBps: 6000,
    assistWindowTicks: 40,
    resetSlot: 'E',
    damage,
  },
  { ...geometry, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT', effect: { kind: 'beam', damage } },
  { ...geometry, id: 'P17', kind: 'ALLY_HEAL_SHIELD', radius: 550, mode: 'heal', base: 48, perRank: 18, abilityPowerBps: 2600, durationTicks: 0 },
];
const houses = ['Ash', 'Tide', 'Mist', 'Dawn', 'Thorn', 'Frost', 'Dusk', 'Storm', 'Flint', 'Jade', 'Ember', 'Moon'];
const titles: Record<ChampionClass, string> = {
  Fighter: 'Duelist',
  Tank: 'Warden',
  Assassin: 'Stalker',
  Mage: 'Weaver',
  Marksman: 'Ranger',
  Support: 'Herald',
};
function fallbackCatalog() {
  let serial = 0;
  const heroes = (Object.keys(titles) as ChampionClass[]).flatMap((role) =>
    Array.from({ length: CHAMPION_CLASS_COUNTS[role] }, (_, i) => {
      const n = serial++,
        title = titles[role],
        name = houses[i] + ' ' + title,
        slug = name.toLowerCase().replace(' ', '_');
      function skill(k: number) {
        const primitive = primitives[k % primitives.length]!;
        return {
          name: primitive.kind,
          description: name + ' / ' + primitive.kind,
          targeting: 'direction',
          primitives: [primitive],
          cooldownTicksByRank: [60, 54, 48, 42, 36],
          manaCostByRank: [20, 20, 20, 20, 20],
        } as const;
      }
      return {
        slug,
        name,
        title,
        class: role,
        weaponId: slug + '_arm',
        powerSpike: ['early', 'mid', 'late', 'balanced'][n % 4],
        powerBudget: 1000,
        prototype: {
          modelId: 'offline/' + slug,
          displayName: name,
          contextLength: 8192,
          architecture: { inputModalities: ['text'], outputModalities: ['text'] },
          traits: [],
        },
        baseStats: {
          ...trainingStats,
          attackDamage: role === 'Marksman' ? 68 : 58,
          health: role === 'Tank' ? 720 : 600,
        },
        growthPerLevel: {
          health: 65,
          mana: 12,
          attackDamage: 3,
          abilityPower: 2,
          armor: 2,
          magicResist: 1,
          moveSpeed: 0,
          attackRange: 0,
          attacksPerThousandTicks: 1,
        },
        kit: {
          passive: {
            name: 'Resonance',
            description: 'Bonus damage on hit',
            trigger: 'on_hit',
            cooldownTicks: 20,
            effect: { kind: 'damage', damage },
          },
          Q: skill(n % 2 ? 0 : 2),
          W: skill(n),
          E: skill(n + 5),
          R: { ...skill(n + 9), cooldownTicksByRank: [500, 400, 300], manaCostByRank: [60, 70, 80] },
        },
      };
    }),
  );
  return freezeData(ChampionCatalogSchema.parse(heroes));
}
let baseline: readonly ChampionSpec[] | undefined;
export function resolveChampionCatalog(injected?: readonly ChampionSpec[]): Promise<readonly ChampionSpec[]>;
export function resolveChampionCatalog(injected?: readonly LolChampionSpec[]): Promise<readonly LolChampionSpec[]>;
export async function resolveChampionCatalog(injected?: readonly LolChampionSpec[]): Promise<readonly LolChampionSpec[]> {
  if (injected?.length && injected.every(h => h.lolPatch || h.lolChampionKey)) return LolChampionCatalogSchema.parse(injected);
  if (injected) return ChampionCatalogSchema.parse(injected);
  const mod: Record<string, unknown> = { ...(await import('@arena/hero-catalog')) };
  for (const value of [mod.CHAMPION_CATALOG, mod.CHAMPIONS, mod.championCatalog, mod.default, ...Object.values(mod)]) {
    if (Array.isArray(value) && value.length === 64 && value[0]?.kit) return ChampionCatalogSchema.parse(value);
  }
  for (const fn of [mod.getChampionCatalog, mod.createChampionCatalog, mod.loadChampionCatalog]) {
    if (typeof fn === 'function') return ChampionCatalogSchema.parse(await fn());
  }
  return (baseline ??= fallbackCatalog());
}
