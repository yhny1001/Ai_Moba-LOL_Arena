import type { AnimStyle, CompanionKind, LolSnapshotSpell, SkillSlot } from '@arena/protocol';
import { TICK_RATE_HZ } from '@arena/protocol';
import { bonusAfterAttack, damage, geometry as g, noDamage } from './snapshot-builder.js';
import type { ChampionDesign, Damage, Primitive, SnapshotRow, SpellDesign } from './snapshot-builder.js';

type Part<I extends Primitive['id']> = Extract<Primitive, { id: I }>;
type Impact = Damage | Damage['type'] | 'none';
type Recipes = Record<SkillSlot, (spell: FrozenSpell) => SpellDesign>;
type DesignOptions = Pick<ChampionDesign, 'traits' | 'resourceType'> & {
  instantHookSlots?: readonly SkillSlot[];
  passive?: (row: SnapshotRow) => ChampionDesign['passive'];
  signatures?: Partial<Record<SkillSlot, string>>;
};

export const neutralPassive = {
  trigger: 'always',
  cooldownTicks: 0,
  effect: { kind: 'stat_bonus', stat: 'attack_damage', bonusBps: 0, durationTicks: 0 },
} as const;

export const takedownRefresh = (durationTicks = 0): ChampionDesign['passive'] => ({
  ...neutralPassive,
  trigger: 'on_takedown',
  effect: { ...neutralPassive.effect, durationTicks },
});

export function champion(
  weaponId: string,
  weaponStance: ChampionDesign['weaponStance'],
  vfxTheme: ChampionDesign['vfxTheme'],
  archetype: ChampionDesign['archetype'],
  powerSpike: ChampionDesign['powerSpike'],
  recipes: Recipes,
  options: DesignOptions = {}
) {
  return (row: SnapshotRow): ChampionDesign => {
    const build = (slot: SkillSlot) => {
      const source = row.spells[slot],
        spell = recipes[slot](new FrozenSpell(source));
      // Cast delay belongs to the whole cast. Follow-up primitives start on the same impact tick.
      const [first, ...rest] = spell.primitives;
      const delay = options.instantHookSlots?.includes(slot) ? 0 : source.communityDragon?.castDelayTicks || first!.castDelayTicks;
      const id = options.signatures?.[slot];
      return {
        ...spell,
        primitives: [{ ...first!, castDelayTicks: delay }, ...rest],
        ...(id && { vfxOverride: id, anim: { ...spell.anim, trailPreset: id } }),
      };
    };
    return {
      weaponId,
      weaponStance,
      vfxTheme,
      archetype,
      powerSpike,
      resourceType: options.resourceType,
      traits: options.traits,
      passive: options.passive?.(row) ?? neutralPassive,
      spells: { Q: build('Q'), W: build('W'), E: build('E'), R: build('R') },
    };
  };
}

export type LaneDesigns = Readonly<Record<string, (row: SnapshotRow) => ChampionDesign>>;

/** Source numbers are in Riot units. Geometry arguments are map units, tick counts and basis points. */
export class FrozenSpell {
  constructor(readonly source: LolSnapshotSpell) {}
  get range() {
    return this.source.range[0]!;
  }
  private get speed() {
    return this.source.communityDragon?.projectileSpeed || 75;
  }
  value(key: string, rank = 0) {
    const value = this.source.communityDragon?.dataValuesByRank[key]?.[rank];
    if (value === undefined) throw new Error(this.source.id + ' has no frozen value for ' + key);
    return value;
  }
  bps(key: string) {
    return Math.round(this.value(key) * 10000);
  }
  values(key: string) {
    return Array.from({ length: this.source.maxrank }, (_, rank) => this.value(key, rank));
  }
  ticks(key: string, rank = 0) {
    return Math.round(this.value(key, rank) * TICK_RATE_HZ);
  }
  ticksByRank(key: string) {
    return Array.from({ length: this.source.maxrank }, (_, rank) => this.ticks(key, rank));
  }
  private hit(input: Impact, formula?: string, divisor = 1): Damage {
    if (input === 'none') return noDamage;
    if (typeof input !== 'string') return input;
    if (this.source.damage.source === 'role_placeholder' && this.source.damage.formulas[0]?.name !== 'no_direct_damage_listed')
      throw new Error('Select a source value for ' + this.source.id);
    return damage(this.source, input, formula, divisor);
  }
  formula(type: Damage['type'], name: string, divisor = 1) {
    return damage(this.source, type, name, divisor);
  }
  attackBonus(type: Damage['type'], name: string) {
    return bonusAfterAttack(this.formula(type, name));
  }
  named(type: Damage['type'], key: string, ratios: Partial<Damage> = {}): Damage {
    const baseByRank = Array.from({ length: this.source.maxrank }, (_, rank) => Math.round(this.value(key, rank)));
    const base = baseByRank[0]!;
    return { ...noDamage, type, base, baseByRank, perRank: (baseByRank[1] ?? base) - base, ...ratios };
  }
  private bind(targeting: SpellDesign['targeting'], style: AnimStyle, primitives: Primitive[]): SpellDesign {
    const upper = ['rapid_cast', 'card_flick', 'aa_shoot_recoil', 'dual_barrage', 'boomerang_throw', 'axe_spin_catch'].includes(style);
    const airArc = ['leap_slam', 'high_arc_pounce', 'sky_ascend_drop', 'suplex_slam', 'flying_kick'].includes(style) ? 1 : undefined;
    return {
      targeting,
      anim: { style, ...(upper && { upperBodyOnly: true }), ...(airArc && { airArc }) },
      primitives,
      ...(primitives.some((p) => p.id === 'P29') && { resetsAutoAttack: true }),
    };
  }
  self(style: AnimStyle, ...p: Primitive[]) {
    return this.bind('self', style, p);
  }
  point(style: AnimStyle, ...p: Primitive[]) {
    return this.bind('point', style, p);
  }
  unit(style: AnimStyle, ...p: Primitive[]) {
    return this.bind('unit', style, p);
  }
  direction(style: AnimStyle, ...p: Primitive[]) {
    return this.bind('direction', style, p);
  }

  shot(d: Impact, width = 90, range = this.range): Part<'P01'> {
    return {
      ...g,
      id: 'P01',
      kind: 'LINEAR_BLOCKABLE_SHOT',
      range,
      width,
      projectileSpeed: this.speed,
      blockedByMinions: true,
      damage: this.hit(d),
    };
  }
  line(d: Impact, width = 100, range = this.range): Part<'P02'> {
    return {
      ...g,
      id: 'P02',
      kind: 'LINEAR_PIERCING_SHOT',
      range,
      width,
      projectileSpeed: this.speed,
      damage: this.hit(d),
      damageFalloffBps: 0,
      heroesOnly: false,
    };
  }
  hook(d: Impact, pullDistance: number, stunTicks: number): Part<'P03'> {
    return { ...this.shot(d), id: 'P03', kind: 'HOOK_DISPLACE', pullDistance, stunTicks };
  }
  blast(d: Impact, radius: number, range = this.range, detonationTicks = 1, knockupTicks = 0): Part<'P04'> {
    return { ...g, id: 'P04', kind: 'DELAYED_CIRCLE_BLAST', damage: this.hit(d), range, radius, detonationTicks, knockupTicks };
  }
  ring(d: Impact, radius: number, innerRadius: number, innerDamageBps: number): Part<'P05'> {
    return { ...g, id: 'P05', kind: 'RING_SWEETSPOT_SLASH', damage: this.hit(d), radius, innerRadius, innerDamageBps, healPerChampion: 0 };
  }
  cone(d: Impact, range: number, angleDeg: number, slowBps = 0, durationTicks = 1): Part<'P06'> {
    return {
      ...g,
      id: 'P06',
      kind: 'CONE_SWEEP_CC',
      range,
      angleDeg,
      damage: this.hit(d),
      control: { kind: 'slow', slowBps, durationTicks },
    };
  }
  dash(distance = this.range, d: Impact = 'none', ticks = 5): Part<'P07'> {
    return {
      ...g,
      id: 'P07',
      kind: 'DASH_STRIKE',
      range: distance,
      dashDistance: distance,
      dashTicks: ticks,
      hitMode: 'path',
      damage: this.hit(d),
    };
  }
  vault(d: Impact, vaultDistance: number): Part<'P08'> {
    return { ...g, id: 'P08', kind: 'KITE_VAULT_BACK', range: this.range, vaultDistance, vaultTicks: 5, damage: this.hit(d) };
  }
  barrier(width: number, durationTicks: number): Part<'P09'> {
    return { ...g, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', width, durationTicks };
  }
  ward(visionRadius: number, durationTicks: number): Part<'P10'> {
    return {
      ...g,
      id: 'P10',
      kind: 'DEPLOY_TURRET_OR_WARD',
      range: this.range,
      deployable: { kind: 'ward', visionRadius, revealsStealth: false },
      hitPoints: 1,
      durationTicks,
    };
  }
  snipe(d: Impact, minRange: number, range: number, maxChargeTicks: number, maxDamageMultiplierBps?: number): Part<'P11'> {
    return {
      ...g,
      id: 'P11',
      kind: 'CHANNEL_SNIPE',
      range,
      minRange,
      width: 100,
      minChargeTicks: 1,
      maxChargeTicks,
      maxDamageMultiplierBps,
      selfSlowBps: 2000,
      projectileSpeed: this.speed,
      damage: this.hit(d),
    };
  }
  tether(rootTicks: number, tetherTicks = 1, range = this.range, breakRadius = range): Part<'P12'> {
    return { ...g, id: 'P12', kind: 'TETHER_LOCK', range, rootTicks, tetherTicks, breakRadius };
  }
  wall(length: number, durationTicks: number, width = 60): Part<'P13'> {
    return { ...g, id: 'P13', kind: 'TERRAIN_PILLAR_WALL', range: this.range, width, length, durationTicks };
  }
  stealth(durationTicks: number, moveSpeedBonusBps = 0, opening: Impact = 'none'): Part<'P14'> {
    return { ...g, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks, moveSpeedBonusBps, openingDamage: this.hit(opening) };
  }
  execute(d: Impact): Part<'P15'> {
    return {
      ...g,
      id: 'P15',
      kind: 'EXECUTE_RESET',
      range: this.range,
      healthThresholdBps: 10000,
      missingHealthDamageBps: 0,
      assistWindowTicks: 1,
      resetSlot: 'R',
      damage: this.hit(d),
    };
  }
  /** The scheduler accumulates relative windups; distribute all waves within the frozen channel duration. */
  barrage(p: Primitive, shots: number, seconds: number): Primitive[] {
    return Array.from({ length: shots }, (_, i) => ({
      ...p,
      castDelayTicks: i === 0 ? 0 : Math.round((i * seconds * 20) / shots) - Math.round(((i - 1) * seconds * 20) / shots),
    }));
  }
  beam(d: Impact, width: number, range = this.range): Part<'P16'> {
    return {
      ...g,
      id: 'P16',
      kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT',
      range,
      width,
      projectileSpeed: this.speed,
      effect: { kind: 'beam', damage: this.hit(d) },
    };
  }
  arrival(radius: number, shield: number, knockupTicks: number): Part<'P16'> {
    return {
      ...g,
      id: 'P16',
      kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT',
      radius,
      range: this.range,
      effect: { kind: 'ally_arrival', shield, knockupTicks },
    };
  }
  aid(mode: 'heal' | 'shield', baseKey: string | number, radius: number, durationTicks: number, scaling: number | string = 0): Part<'P17'> {
    const amounts =
      typeof baseKey === 'number'
        ? this.source.communityDragon!.effectAmountsByRank[baseKey]!
        : this.source.communityDragon!.dataValuesByRank[baseKey]!;
    if (typeof scaling === 'string' && !(scaling in this.source.communityDragon!.calculations))
      throw new Error(this.source.id + ' has no frozen support calculation ' + scaling);
    const binding = typeof scaling === 'string' ? { numberKey: scaling, abilityPowerBps: 0 } : { abilityPowerBps: scaling };
    const base = Math.round(amounts[0]!),
      perRank = Math.round(amounts[1] ?? base) - base;
    return { ...g, id: 'P17', kind: 'ALLY_HEAL_SHIELD', mode, base, perRank, radius, range: this.range, ...binding, durationTicks };
  }
  steroid(
    durationTicks: number,
    attackSpeedBps = 0,
    moveSpeedBps = 0,
    extra: Partial<Pick<Part<'P18'>, 'lifestealBps' | 'tenacityBps' | 'onHitDamage' | 'attackSpeedBpsByRank' | 'onChampionHitHaste'>> = {}
  ): Part<'P18'> {
    return {
      ...g,
      id: 'P18',
      kind: 'SELF_EMPOWER_STEROID',
      durationTicks,
      attackSpeedBps,
      moveSpeedBps,
      lifestealBps: 0,
      tenacityBps: 0,
      ...extra,
    };
  }
  zone(
    type: Damage['type'] | 'none',
    radius: number,
    durationTicks: number,
    pulseIntervalTicks: number,
    options: {
      formula?: string; damagePeriod?: 'total' | 'perSecond'; slowBps?: number;
      range?: number; grounding?: boolean; followCaster?: boolean;
    } = {}
  ): Part<'P19'> {
    const divisor = options.damagePeriod === 'total' ? Math.ceil(durationTicks / pulseIntervalTicks)
      : options.damagePeriod === 'perSecond' ? TICK_RATE_HZ / pulseIntervalTicks : 1;
    return {
      ...g,
      id: 'P19',
      kind: 'ZONE_CONTROL_FIELD',
      radius,
      range: options.followCaster ? 1 : Math.max(1, options.range ?? this.range),
      durationTicks,
      pulseIntervalTicks,
      slowBps: options.slowBps ?? 0,
      grounding: options.grounding ?? false,
      ...(options.followCaster && { followCaster: true }),
      damage: this.hit(type, options.formula, divisor),
    };
  }
  charge(d: Impact, range: number, radius: number, knockupTicks: number, dashTicks = 7): Part<'P20'> {
    return { ...g, id: 'P20', kind: 'UNSTOPPABLE_CHARGE_KNOCKUP', range, radius, dashTicks, knockupTicks, damage: this.hit(d) };
  }
  pull(d: Impact, radius: number, knockupTicks: number, center: 'self' | 'point' = 'self'): Part<'P21'> {
    return { ...g, id: 'P21', kind: 'PULL_TO_CENTER', center, range: this.range, radius, pullTicks: 5, knockupTicks, damage: this.hit(d) };
  }
  mark(markId: string, maxStacks: number, durationTicks: number, effect: Part<'P22'>['effect']): Part<'P22'> {
    return { ...g, id: 'P22', kind: 'STACK_MARK_PROC', markId, maxStacks, durationTicks, trigger: 'max_stacks', effect };
  }
  recast(
    trigger: Part<'P23'>['trigger'],
    windowTicks: number,
    followup: Part<'P23'>['followup'],
    options?: Pick<Part<'P23'>, 'minRecastTicks' | 'cooldownMode' | 'autoDetonateOnExpire' | 'trackMissile'>,
  ): Part<'P23'> {
    return { ...g, id: 'P23', kind: 'RECAST_FOLLOWUP', trigger, windowTicks, followup, ...options };
  }
  cycle(resetTicks: number, stages: Part<'P24'>['stages']): Part<'P24'> {
    return { ...g, id: 'P24', kind: 'MULTI_STAGE_CYCLE', resetTicks, stages };
  }
  kick(d: Impact, distance: number, stun = 0, ticks = 6): Part<'P25'> {
    return {
      ...g,
      id: 'P25',
      kind: 'KNOCKBACK_WALL_SLAM',
      range: this.range,
      knockbackDistance: distance,
      knockbackTicks: ticks,
      wallSlamStunTicks: stun,
      damage: this.hit(d),
      ...(stun && { wallDamage: this.hit(d) }),
    };
  }
  spawn(kind: CompanionKind, durationTicks: number, maxActive = 1): Part<'P27'> {
    return {
      ...g,
      id: 'P27',
      kind: 'COMPANION_SPAWN_CONTROL',
      range: this.range,
      companionKind: kind,
      command: { kind: 'spawn', durationTicks, maxActive },
    };
  }
  form(
    formId: string,
    options: Partial<
      Pick<Part<'P28'>, 'durationTicks' | 'attackRange' | 'attackDamageBonusBps' | 'moveSpeedBonusBps' | 'transformGear'>
    > = {}
  ): Part<'P28'> {
    return { ...g, id: 'P28', kind: 'TRANSFORM_BUFF_STATE', formId, ...options };
  }
  empower(d: Impact, durationTicks: number, attacks = 1, control?: Part<'P29'>['control']): Part<'P29'> {
    return { ...g, id: 'P29', kind: 'AA_RESET_EMPOWER', durationTicks, attacks, onHitDamage: this.hit(d), control };
  }
  pop(markId: string, durationTicks: number, recordedDamageBps: number, d: Impact): Part<'P30'> {
    return { ...g, id: 'P30', kind: 'DELAYED_MARK_POP', markId, durationTicks, recordedDamageBps, damage: this.hit(d) };
  }
}
