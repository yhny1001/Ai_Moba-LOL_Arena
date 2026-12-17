import { MAP_SIZE } from '@arena/protocol';
import type { SkillPrimitiveSpec, SkillSlot } from '@arena/protocol';

export type Damage = Extract<SkillPrimitiveSpec, { id: 'P01' }>['damage'];
export type Technique = (damage: Damage) => SkillPrimitiveSpec;
export function dealsDamage(p: SkillPrimitiveSpec): boolean {
  return 'damage' in p || (p.id === 'P18' && !!p.onHitDamage) || p.id === 'P14' || (p.id === 'P10' && p.deployable.kind === 'turret') ||
    (p.id === 'P16' && p.effect.kind === 'beam');
}

const geometry = {
  range: 0, radius: 0, width: 0, angleDeg: 0, projectileSpeed: 0, castDelayTicks: 0,
  blockedByMinions: false, canPierceTerrain: false,
} as const;

export function protect(mode: 'heal' | 'shield', radius: number): Technique {
  return () => ({ ...geometry, id: 'P17', kind: 'ALLY_HEAL_SHIELD', mode, radius,
    base: mode === 'heal' ? 48 : 64, perRank: 18, abilityPowerBps: 2600, durationTicks: mode === 'shield' ? 50 : 0 });
}
export function shot(range: number, width = 60): Technique {
  return damage => ({ ...geometry, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', range, width, projectileSpeed: 90,
    castDelayTicks: 3, blockedByMinions: true, damage });
}
export function pierce(range: number, type?: Damage['type'], heroesOnly = false): Technique {
  return damage => ({ ...geometry, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range, width: 70, projectileSpeed: 105,
    castDelayTicks: 4, damageFalloffBps: 1200, heroesOnly, damage: { ...damage, type: type ?? damage.type } });
}
export function hook(range: number, pullDistance: number): Technique {
  return damage => ({ ...geometry, id: 'P03', kind: 'HOOK_DISPLACE', range, width: 55, projectileSpeed: 80,
    castDelayTicks: 4, blockedByMinions: true, pullDistance, stunTicks: 8, damage });
}
export function blast(range: number, radius: number, detonationTicks: number): Technique {
  return damage => ({ ...geometry, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', range, radius,
    detonationTicks, knockupTicks: 6, damage });
}
export function ring(radius: number, healPerChampion = 22): Technique {
  return damage => ({ ...geometry, id: 'P05', kind: 'RING_SWEETSPOT_SLASH', radius,
    innerRadius: Math.floor(radius * 0.58), innerDamageBps: 4500, healPerChampion, castDelayTicks: 4, damage });
}
export function sweep(kind: 'slow' | 'silence' | 'knockback', range: number, angleDeg = 85): Technique {
  const control = kind === 'slow' ? { kind, durationTicks: 28, slowBps: 3500 }
    : kind === 'knockback' ? { kind, durationTicks: 6, distance: 165 } : { kind, durationTicks: 16 };
  return damage => ({ ...geometry, id: 'P06', kind: 'CONE_SWEEP_CC', range, angleDeg, castDelayTicks: 3, control, damage });
}
export function dash(dashDistance: number, hitMode: 'path' | 'next_attack', canPierceTerrain = false): Technique {
  return damage => ({ ...geometry, id: 'P07', kind: 'DASH_STRIKE', range: dashDistance, width: 75,
    dashDistance, dashTicks: 5, hitMode, canPierceTerrain, damage });
}
export function vault(vaultDistance: number, range = 625): Technique {
  return damage => ({ ...geometry, id: 'P08', kind: 'KITE_VAULT_BACK', range, vaultDistance, vaultTicks: 5, damage });
}
export function shieldWall(width: number): Technique {
  return () => ({ ...geometry, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', width, durationTicks: 50 });
}
// Divide every damage term, including tank scalings, across repeated hits.
function portion(d: Damage, hits: number): Damage {
  const share = (n: number) => Math.round(n / hits);
  return { type: d.type, base: share(d.base), perRank: share(d.perRank),
    attackDamageBps: share(d.attackDamageBps), abilityPowerBps: share(d.abilityPowerBps),
    ...(d.maxHealthBps !== undefined && { maxHealthBps: share(d.maxHealthBps) }),
    ...(d.bonusHealthBps !== undefined && { bonusHealthBps: share(d.bonusHealthBps) }),
    ...(d.armorBps !== undefined && { armorBps: share(d.armorBps) }) };
}
export function steroid(durationTicks: number, attackSpeedBps: number, tenacityBps = 0): Technique {
  return damage => ({ ...geometry, id: 'P18', kind: 'SELF_EMPOWER_STEROID', durationTicks, attackSpeedBps,
    moveSpeedBps: 1000, lifestealBps: 800, tenacityBps, onHitDamage: portion(damage, 6) });
}
export function controlField(range: number, radius: number, durationTicks: number, grounding = false): Technique {
  const pulseIntervalTicks = 10;
  return damage => ({ ...geometry, id: 'P19', kind: 'ZONE_CONTROL_FIELD', range, radius, durationTicks,
    pulseIntervalTicks, slowBps: grounding ? 2000 : 3000, grounding,
    damage: portion(damage, Math.ceil(durationTicks / pulseIntervalTicks)) });
}
export function turret(range: number, attackRange: number): Technique {
  return damage => ({ ...geometry, id: 'P10', kind: 'DEPLOY_TURRET_OR_WARD', range, hitPoints: 175, durationTicks: 140,
    deployable: { kind: 'turret', attackRange, attackPeriodTicks: 24,
      damage: { ...damage, base: Math.ceil(damage.base / 4), perRank: Math.ceil(damage.perRank / 4),
        attackDamageBps: Math.floor(damage.attackDamageBps / 4), abilityPowerBps: Math.floor(damage.abilityPowerBps / 4),
        ...(damage.maxHealthBps !== undefined && { maxHealthBps: Math.floor(damage.maxHealthBps / 4) }),
        ...(damage.bonusHealthBps !== undefined && { bonusHealthBps: Math.floor(damage.bonusHealthBps / 4) }),
        ...(damage.armorBps !== undefined && { armorBps: Math.floor(damage.armorBps / 4) }) } } });
}
export function ward(visionRadius: number, revealsStealth = true): Technique {
  return () => ({ ...geometry, id: 'P10', kind: 'DEPLOY_TURRET_OR_WARD', range: 650, hitPoints: 90, durationTicks: 300,
    deployable: { kind: 'ward', visionRadius, revealsStealth } });
}
export function snipe(range: number, minRange = 580): Technique {
  return damage => ({ ...geometry, id: 'P11', kind: 'CHANNEL_SNIPE', range, minRange, width: 65,
    projectileSpeed: 155, minChargeTicks: 10, maxChargeTicks: 30, selfSlowBps: 4500, damage });
}
export function tether(range: number, rootTicks = 22): Technique {
  return () => ({ ...geometry, id: 'P12', kind: 'TETHER_LOCK', range, breakRadius: range + 180, tetherTicks: 30, rootTicks });
}
export function pillar(length: number, range = 650): Technique {
  return () => ({ ...geometry, id: 'P13', kind: 'TERRAIN_PILLAR_WALL', range, width: 100, length, durationTicks: 80 });
}
export function ambush(durationTicks: number): Technique {
  return openingDamage => ({ ...geometry, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks, moveSpeedBonusBps: 2200, openingDamage });
}
export function execute(resetSlot: SkillSlot, type?: Damage['type']): Technique {
  return damage => ({ ...geometry, id: 'P15', kind: 'EXECUTE_RESET', range: 370, healthThresholdBps: 3000,
    missingHealthDamageBps: 1600, assistWindowTicks: 40, resetSlot, damage: { ...damage, type: type ?? damage.type } });
}
export function arrival(range: number, radius: number): Technique {
  return damage => ({ ...geometry, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT', range, radius, castDelayTicks: 18, canPierceTerrain: true,
    effect: { kind: 'ally_arrival', shield: damage.base + damage.perRank * 4, knockupTicks: 12 } });
}
export function beam(width: number): Technique {
  return damage => ({ ...geometry, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT', range: Math.ceil(MAP_SIZE * Math.SQRT2),
    width, projectileSpeed: 440, castDelayTicks: 18, canPierceTerrain: true, effect: { kind: 'beam', damage } });
}
