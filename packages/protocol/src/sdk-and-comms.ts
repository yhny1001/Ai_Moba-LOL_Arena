import { z } from 'zod';
import { COMMS_BOARD_TTL_TICKS, COMMS_PLAN_TTL_TICKS, COMMS_RESPONSE_WINDOW_TICKS, CommsOperationSchema, CommsViewSchema } from './comms.js';
import { CoachPlaybookSchema } from './draft.js';
import {
  ChampionIdSchema, CompanionKindSchema, CompanionVariantSchema, CountSchema, distinct, EntityIdSchema, IdSchema, JunglePetSchema, KeystoneIdSchema,
  LaneSchema, MapPointSchema, SeatIdSchema, seatsForSide, sideOf, SideSchema, SkillSlotSchema, SummonerSpellSchema,
  TickSchema, TICK_RATE_HZ, Vec2Schema,
} from './ids.js';
import type { DeepReadonly, EntityId, SeatId, SkillSlot, Vec2 } from './ids.js';
import { ElixirItemIdSchema, INVENTORY_SLOTS, ItemIdSchema } from './items.js';
import type { ItemExclusiveGroup, ItemId, ItemSpec, ItemTier } from './items.js';
import { CampKindSchema, DragonElementSchema, EpicMonsterSchema, TurretTierSchema } from './map-spec.js';
import { KeystoneTreeSchema } from './ids.js';
import { RunePageSchema, RuneStatesSchema } from './runes.js';
import type { LolChampionSpec } from './skills-and-heroes.js';
import { ChampionArchetypeSchema, PowerSpikeSchema, ChampionClassSchema, ChampionStatsSchema, HeroKitMetadataSchema, PrimitiveIdV2Schema, ResourceTypeSchema } from './skills-and-heroes.js';
export * from './comms.js';
export { CompanionKindSchema, type CompanionKind } from './ids.js';

// Legacy replay CPU scale. New seats are metered in deterministic steps.
export const SEAT_CPU_BUDGET_MS = 8;
export const SEAT_FUEL_STEPS = 32_768;
export const SEAT_MEMORY_LIMIT_BYTES = 8 * 1024 * 1024;
export const WORKSPACE_LIMIT_BYTES = 512 * 1024;
export const WORKSPACE_FILE_LIMIT_BYTES = 64 * 1024;
export type CastSlot = z.infer<typeof CastSlotSchema>;
export const CastSlotSchema = z.enum(['AA', 'Q', 'W', 'E', 'R', 'SUMMONER_1', 'SUMMONER_2', 'ITEM_ACTIVE', 'WARD']);
export const TrinketIdSchema = z.enum(['stealth_ward', 'oracle_lens', 'farsight_alteration']);
export type TrinketId = z.infer<typeof TrinketIdSchema>;
export const IntentTagSchema = z.string().refine(s => !/[\r\n\u2028\u2029]/u.test(s) && [...s].length <= 32, 'Use one line of at most 32 characters');
export const InventorySlotSchema = z.strictObject({ itemId: ItemIdSchema, cooldownTicks: TickSchema }).nullable();
export const InventorySchema = z.array(InventorySlotSchema).length(INVENTORY_SLOTS);
const spellState = z.strictObject({ spell: SummonerSpellSchema, cooldownTicks: TickSchema });
export const SkillStateSchema = z.strictObject({
  rank: CountSchema.max(6), stance: z.literal(true).optional(), cooldownTicks: TickSchema, charges: CountSchema.optional(), maxCharges: z.int().positive().optional(),
  rechargeTicks: TickSchema.optional(), recastUntil: TickSchema.optional(), recastReadyAt: TickSchema.optional(), stage: CountSchema.optional(), activeUntil: TickSchema.optional(),
  charging: z.boolean().optional(), chargeTicks: TickSchema.optional(),
}).refine(s => s.stance || s.rank <= 5, 'A sixth rank requires a stance')
  .refine(s => s.charges === undefined || s.maxCharges === undefined || s.charges <= s.maxCharges, 'Charges exceed maximum');
export type SkillState = DeepReadonly<z.infer<typeof SkillStateSchema>>;
export const SkillStatesSchema = z.strictObject({
  Q: SkillStateSchema, W: SkillStateSchema, E: SkillStateSchema, R: SkillStateSchema.refine(s => s.stance || s.rank <= 3, 'Ultimate rank exceeds three'),
});
export const UnitMarkSchema = z.strictObject({
  stacks: CountSchema, maxStacks: z.int().positive(), expiresTick: TickSchema, sourceSeat: SeatIdSchema, payload: z.int().optional(),
}).refine(m => m.stacks <= m.maxStacks, 'Mark stacks exceed maximum');
export type UnitMark = DeepReadonly<z.infer<typeof UnitMarkSchema>>;
const health = { hp: CountSchema, maxHp: z.int().positive() };
const mana = { mana: CountSchema, maxMana: CountSchema };
const entity = { id: EntityIdSchema, position: MapPointSchema };
export const CompanionStateSchema = z.strictObject({
  ...entity, kind: CompanionKindSchema, owner: SeatIdSchema, side: SideSchema, expiresTick: TickSchema.optional(),
  attachedTo: EntityIdSchema.optional(), variant: CompanionVariantSchema.optional(), radius: CountSchema.optional(),
}).refine(c => c.side === sideOf(c.owner), 'Companion belongs to another side');
export type CompanionState = DeepReadonly<z.infer<typeof CompanionStateSchema>>;
const hero = { ...entity, ...health, ...mana, seatId: SeatIdSchema, championId: ChampionIdSchema,
  resourceType: ResourceTypeSchema.optional(), resource: CountSchema.optional(), maxResource: CountSchema.optional(),
  stacks: z.record(IdSchema, CountSchema).optional(), marks: z.record(IdSchema, UnitMarkSchema).optional(),
  airborneTicks: TickSchema.optional(), transformedUntil: TickSchema.optional(),
  level: z.int().min(1).max(18), velocity: Vec2Schema };
const validVitals = (s: { hp: number; maxHp: number; mana: number; maxMana: number; resource?: number; maxResource?: number }) =>
  s.hp <= s.maxHp && s.mana <= s.maxMana && (s.resource === undefined || s.maxResource === undefined || s.resource <= s.maxResource);
export const MinionKindSchema = z.enum(['melee', 'ranged', 'siege', 'super']);
export const HeroBuffKindSchema = z.enum(['red', 'blue', 'baron', 'elder']);
export const HeroBuffStateSchema = z.strictObject({ kind: HeroBuffKindSchema, remainingTicks: TickSchema });
export type HeroBuffState = DeepReadonly<z.infer<typeof HeroBuffStateSchema>>;
export const SelfHeroStateSchema = z.strictObject({
  groveInteractionRange: z.int().positive().optional(),
  lolRules: z.literal(true).optional(), smiteDamage: CountSchema.optional(),
  keystone: KeystoneIdSchema.optional(), keystoneStacks: CountSchema.optional(), keystoneCooldownTicks: TickSchema.optional(),
  runePage: RunePageSchema.optional(), runeStates: RuneStatesSchema.optional(),
  junglePet: JunglePetSchema.optional(), skillPoints: CountSchema.optional(),
  elixir: ElixirItemIdSchema.nullable().optional(), elixirTicksRemaining: TickSchema.optional(),
  potionTicksRemaining: TickSchema.optional(), refillableCharges: CountSchema.optional(), voidgrubStacks: CountSchema.optional(),
  baronBuffTicksRemaining: TickSchema.optional(),
  tauntedTicks: TickSchema.optional(), blindedTicks: TickSchema.optional(), suppressedTicks: TickSchema.optional(),
  fearedTicks: TickSchema.optional(), charmedTicks: TickSchema.optional(),
  berserkedTicks: TickSchema.optional(), nearsightedTicks: TickSchema.optional(),
  polymorphedTicks: TickSchema.optional(), stunnedTicks: TickSchema.optional(),
  silencedTicks: TickSchema.optional(), rootedTicks: TickSchema.optional(), stasisTicks: TickSchema.optional(),
  spellbookSwapCooldownTicks: TickSchema.optional(),
  ...hero, stats: ChampionStatsSchema, gold: CountSchema, experience: CountSchema, cs: CountSchema,
  kills: CountSchema, deaths: CountSchema, assists: CountSchema, shield: CountSchema,
  skills: SkillStatesSchema, summoners: z.tuple([spellState, spellState]), inventory: InventorySchema,
  wardCharges: CountSchema, wardCooldownTicks: TickSchema,
  trinket: TrinketIdSchema.optional(), sweeperTicksRemaining: TickSchema.optional(),
  supportQuestGold: CountSchema.optional(), supportQuestCharges: CountSchema.optional(), heraldEye: z.boolean().optional(), supportWardCharges: CountSchema.optional(),
  attackWindupTicks: TickSchema, attackCooldownTicks: TickSchema, castLockTicksRemaining: TickSchema.optional(),
  teleportTicksRemaining: TickSchema.optional(), grounded: z.boolean().optional(), dashing: z.boolean().optional(),
  /** Remaining lifetime of the longest grounding effect currently covering this hero. */
  groundedTicks: TickSchema.optional(),
  cleanseable: z.boolean().optional(), recallTicksRemaining: TickSchema, respawnTicksRemaining: TickSchema,
  buffs: z.array(HeroBuffStateSchema).optional(),
}).refine(validVitals, 'Current health, mana or resource exceeds maximum').refine(
  s => s.summoners[0].spell !== s.summoners[1].spell, 'Summoners must be distinct',
);
export type SelfHeroState = DeepReadonly<z.infer<typeof SelfHeroStateSchema>>;
export const AllyStateSchema = SelfHeroStateSchema;
export type AllyState = SelfHeroState;
export const VisibleEnemyStateSchema = z.strictObject({
  ...hero, attackRange: CountSchema.optional(), bountyGold: CountSchema.optional(), shield: CountSchema,
  stunnedTicks: TickSchema.optional(), rootedTicks: TickSchema.optional(), silencedTicks: TickSchema.optional(),
  suppressedTicks: TickSchema.optional(), tauntedTicks: TickSchema.optional(), charmedTicks: TickSchema.optional(),
  fearedTicks: TickSchema.optional(), polymorphedTicks: TickSchema.optional(), stasisTicks: TickSchema.optional(),
  nearsightedTicks: TickSchema.optional(), grounded: z.boolean().optional(),
  armor: CountSchema.optional(), magicResist: CountSchema.optional(),
  attackDamage: CountSchema.optional(), abilityPower: CountSchema.optional(),
  observedCasts: z.array(z.strictObject({ slot: CastSlotSchema, tick: TickSchema, summonerSpell: SummonerSpellSchema.optional() })),
  buffs: z.array(HeroBuffStateSchema).optional(),
}).refine(validVitals, 'Current health, mana or resource exceeds maximum');
export type VisibleEnemyState = DeepReadonly<z.infer<typeof VisibleEnemyStateSchema>>;
export const EnemyScoreboardEntrySchema = z.strictObject({
  seatId: SeatIdSchema, championId: ChampionIdSchema, level: z.int().min(1).max(18),
  kills: CountSchema, deaths: CountSchema, assists: CountSchema, cs: CountSchema,
  lastKnownInventory: z.array(ItemIdSchema.nullable()).length(INVENTORY_SLOTS),
  lastSeenTick: TickSchema.nullable(),
});
export type EnemyScoreboardEntry = DeepReadonly<z.infer<typeof EnemyScoreboardEntrySchema>>;
export const MatchRosterEntrySchema = z.strictObject({
  seatId: SeatIdSchema, championId: ChampionIdSchema, class: ChampionClassSchema,
  attackRange: CountSchema, damageType: z.enum(['physical', 'magic', 'mixed']), resourceType: ResourceTypeSchema,
  powerSpike: PowerSpikeSchema.optional(), archetype: ChampionArchetypeSchema.optional(), kit: HeroKitMetadataSchema.optional(),
  keystone: KeystoneIdSchema.optional(), junglePet: JunglePetSchema.optional(),
  secondaryTree: KeystoneTreeSchema.optional(),
  summoners: z.tuple([SummonerSpellSchema, SummonerSpellSchema]).refine(s => s[0] !== s[1], 'Summoners must be distinct').optional(),
});
export type MatchRosterEntry = DeepReadonly<z.infer<typeof MatchRosterEntrySchema>>;
export const LastSeenRecordSchema = z.strictObject({ position: MapPointSchema, lastSeenTick: TickSchema, elapsedTicks: TickSchema });
export type LastSeenRecord = DeepReadonly<z.infer<typeof LastSeenRecordSchema>>;
export const MinionStateSchema = z.strictObject({
  spellShardCarrier: z.boolean().optional(),
  marks: z.record(IdSchema, UnitMarkSchema).optional(),
  ...entity, ...health, side: SideSchema, lane: LaneSchema, kind: MinionKindSchema, velocity: Vec2Schema,
  targetId: EntityIdSchema.nullable(), incomingTowerDamagePerTick: CountSchema, incomingMinionDamagePerTick: CountSchema,
  nextHitTicks: TickSchema.optional(), nextHitDamage: CountSchema.optional(),
  alliedHits: z.array(z.strictObject({ delay: z.int().min(1).max(20), damage: CountSchema })).max(20).optional(),
}).refine(s => s.hp <= s.maxHp, 'Minion health exceeds maximum');
export type MinionState = DeepReadonly<z.infer<typeof MinionStateSchema>>;
const structure = { ...entity, ...health, side: SideSchema };
export const StructureStateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...structure, kind: z.literal('turret'), tier: TurretTierSchema, lane: LaneSchema.nullable(),
    aggroTargetId: EntityIdSchema.nullable(), platesRemaining: CountSchema.max(5), towerHeatStacks: CountSchema.max(3).optional() }),
  z.strictObject({ ...structure, kind: z.literal('inhibitor'), lane: LaneSchema, respawnTicksRemaining: TickSchema }),
  z.strictObject({ ...structure, kind: z.literal('nexus') }),
]).refine(s => s.hp <= s.maxHp && (s.kind !== 'turret' ||
  ((s.tier === 'nexus') === (s.lane === null) && (s.lane !== null || s.platesRemaining === 0))), 'Invalid structure health, lane or plates');
export type StructureState = DeepReadonly<z.infer<typeof StructureStateSchema>>;
export const IVERN_GROVE_INTERACTION_RANGE = 275;
export const MonsterKindSchema = z.enum([...CampKindSchema.options, ...EpicMonsterSchema.options, 'scuttle']);
export const MonsterCampStateSchema = z.strictObject({
  ...entity, kind: MonsterKindSchema, homeSide: SideSchema.nullable(), hp: CountSchema.nullable(),
  groveReadyInTicks: TickSchema.optional(),
  maxHp: z.int().positive().nullable(), respawnTicksRemaining: TickSchema.nullable(), element: DragonElementSchema.optional(),
  marks: z.record(IdSchema, UnitMarkSchema).optional(),
}).refine(m => (m.hp === null ? m.maxHp === null : m.maxHp !== null && m.hp <= m.maxHp) &&
  (m.homeSide !== null) === CampKindSchema.safeParse(m.kind).success &&
  (m.groveReadyInTicks === undefined || (m.hp !== null && m.hp > 0 && (m.homeSide !== null || m.kind === 'scuttle'))) &&
  (m.element === undefined || m.kind === 'elemental_dragon'), 'Invalid camp ownership, visible health or element');
export type MonsterCampState = DeepReadonly<z.infer<typeof MonsterCampStateSchema>>;

export const SkillshotGeometrySchema = z.discriminatedUnion('shape', [
  z.strictObject({ shape: z.literal('line'), origin: MapPointSchema, direction: Vec2Schema, width: z.int().positive(), range: CountSchema }),
  z.strictObject({ shape: z.literal('circle'), center: MapPointSchema, radius: z.int().positive() }),
  z.strictObject({ shape: z.literal('ring'), center: MapPointSchema, innerRadius: CountSchema, radius: z.int().positive() })
    .refine(s => s.innerRadius < s.radius, 'Invalid ring'),
  z.strictObject({ shape: z.literal('cone'), origin: MapPointSchema, direction: Vec2Schema, radius: z.int().positive(), angleDeg: z.number().positive().max(360) }),
  z.strictObject({ shape: z.literal('wall'), from: MapPointSchema, to: MapPointSchema, width: z.int().positive() }),
]);
export const SkillshotEntitySchema = z.strictObject({
  ...entity, sourceId: EntityIdSchema, side: SideSchema, primitiveId: PrimitiveIdV2Schema, geometry: SkillshotGeometrySchema,
  velocity: Vec2Schema, ticksToImpact: TickSchema, ticksToExpire: TickSchema,
}).refine(s => s.ticksToImpact <= s.ticksToExpire, 'Impact follows expiration');
export type SkillshotEntity = DeepReadonly<z.infer<typeof SkillshotEntitySchema>>;
export const WardStateSchema = z.strictObject({
  ...entity, side: SideSchema, owner: SeatIdSchema, kind: z.enum(['stealth', 'control', 'beacon']),
  visionRadius: z.int().positive(), ticksRemaining: TickSchema.nullable(),
}).refine(w => w.side === sideOf(w.owner), 'Ward belongs to another side');
export type WardState = DeepReadonly<z.infer<typeof WardStateSchema>>;

const cast = z.strictObject({ slot: CastSlotSchema, targetUnitId: EntityIdSchema.optional(), targetPos: MapPointSchema.optional() });
export const InstantCastSchema = cast.extend({ slot: CastSlotSchema.exclude(['AA', 'WARD']) });
export type InstantCast = DeepReadonly<z.infer<typeof InstantCastSchema>>;
export const TickActionSchema = z.strictObject({
  move: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('path_to'), target: MapPointSchema, kiteKeepDistance: CountSchema.optional() }),
    z.strictObject({ mode: z.literal('step_dir'), dir: Vec2Schema }),
    z.strictObject({ mode: z.literal('stop') }), z.strictObject({ mode: z.literal('recall') }),
  ]).optional(),
  cast: cast.optional(), instantCast: InstantCastSchema.optional(),
  levelUpSkill: SkillSlotSchema.optional(),
  spellbookSwap: z.strictObject({ slot: z.enum(['SUMMONER_1', 'SUMMONER_2']), spell: SummonerSpellSchema }).optional(),
  shopOp: z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('buy'), itemId: ItemIdSchema }),
    z.strictObject({ op: z.literal('sell'), slotIndex: CountSchema.max(INVENTORY_SLOTS - 1) }),
    z.strictObject({ op: z.literal('swap_trinket'), trinket: TrinketIdSchema }),
  ]).optional(),
  commsOp: CommsOperationSchema.optional(), intentTag: IntentTagSchema.optional(),
});
export type TickAction = DeepReadonly<z.infer<typeof TickActionSchema>>;

export const PublicEpicStatusSchema = z.enum(['not_spawned', 'alive', 'respawning', 'retired']);
export const PublicEpicStateSchema = z.strictObject({
  kind: EpicMonsterSchema, status: PublicEpicStatusSchema,
  respawnTick: TickSchema.optional(), element: DragonElementSchema.optional(),
});
export type PublicEpicState = DeepReadonly<z.infer<typeof PublicEpicStateSchema>>;
export const PublicTeamBuffSchema = z.strictObject({
  side: SideSchema, kind: z.enum(['baron', 'elder']), expiresTick: TickSchema, holders: z.array(SeatIdSchema).max(5),
});
export const PublicKillFeedEntrySchema = z.strictObject({
  tick: TickSchema, killer: SeatIdSchema.nullable(), victim: SeatIdSchema,
  assists: z.array(SeatIdSchema).max(4).refine(distinct),
});
export const PublicStructureFeedEntrySchema = z.strictObject({
  id: EntityIdSchema, side: SideSchema, tick: TickSchema,
});
export const PublicInhibitorRespawnSchema = z.strictObject({
  id: EntityIdSchema, respawnTick: TickSchema,
});
export const SensePublicSchema = z.strictObject({
  epics: z.array(PublicEpicStateSchema),
  dragons: z.strictObject({ blue: CountSchema, red: CountSchema }),
  soul: z.strictObject({ blue: DragonElementSchema.optional(), red: DragonElementSchema.optional() }),
  teamBuffs: z.array(PublicTeamBuffSchema),
  killFeed: z.array(PublicKillFeedEntrySchema).max(32),
  enemyRespawnTicks: z.partialRecord(SeatIdSchema, TickSchema),
  structureFeed: z.array(PublicStructureFeedEntrySchema),
  inhibitors: z.array(PublicInhibitorRespawnSchema),
});
export type SensePublic = DeepReadonly<z.infer<typeof SensePublicSchema>>;
export const CampIntelSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('alive'), hp: CountSchema, maxHp: z.int().positive() }),
  z.strictObject({ state: z.literal('respawning'), respawnTick: TickSchema }),
  z.strictObject({ state: z.literal('empty'), lastSeenAliveTick: TickSchema.nullable(), firstSeenEmptyTick: TickSchema }),
  z.strictObject({ state: z.literal('unknown'), lastSeenAliveTick: TickSchema.nullable() }),
]);
export type CampIntel = DeepReadonly<z.infer<typeof CampIntelSchema>>;
export const ObservedCastIntelSchema = z.strictObject({
  slot: CastSlotSchema, tick: TickSchema, spell: SummonerSpellSchema.optional(),
});
export type ObservedCastIntel = DeepReadonly<z.infer<typeof ObservedCastIntelSchema>>;
export const SenseIntelSchema = z.strictObject({
  camps: z.record(EntityIdSchema, CampIntelSchema),
  enemyCasts: z.partialRecord(SeatIdSchema, z.array(ObservedCastIntelSchema).max(16)),
});
export type SenseIntel = DeepReadonly<z.infer<typeof SenseIntelSchema>>;

export const SenseSnapshotSchema = z.strictObject({
  // Public death announcements and allied siege resources carry no enemy positions.
  riftElement: DragonElementSchema.optional(),
  voidgrubs: z.strictObject({ blue: CountSchema, red: CountSchema }).optional(),
  objectiveBounties: z.strictObject({
    blueActive: z.boolean(), redActive: z.boolean(), turretBonus: CountSchema, epicBonus: CountSchema,
  }).optional(),
  riftZones: z.array(z.discriminatedUnion('kind', [
    z.strictObject({kind:z.enum(['burned_brush','brush']), polygon:z.array(MapPointSchema)}),
    z.strictObject({kind:z.literal('wall'), a:MapPointSchema, b:MapPointSchema, width:CountSchema}),
    z.strictObject({kind:z.literal('wind'), center:MapPointSchema, radius:CountSchema, moveSpeedBps:CountSchema}),
    z.strictObject({kind:z.literal('hex_field'), center:MapPointSchema, radius:CountSchema,
      moveSpeedBps:CountSchema, abilityHaste:CountSchema}),
    z.strictObject({kind:z.literal('chem_zone'), polygon:z.array(MapPointSchema),
      tenacityBps:CountSchema, healShieldBps:CountSchema}),
  ])).optional(),
  deadEnemies: CountSchema.max(5).optional(), alliedSiegeBuff: z.boolean().optional(),
  visibleEnemies: z.array(VisibleEnemyStateSchema).max(5), lastSeenEnemies: z.partialRecord(SeatIdSchema, LastSeenRecordSchema),
  enemyScoreboard: z.array(EnemyScoreboardEntrySchema).max(5).optional(),
  minions: z.array(MinionStateSchema), structures: z.array(StructureStateSchema), monsters: z.array(MonsterCampStateSchema),
  activeSkillshots: z.array(SkillshotEntitySchema), wards: z.array(WardStateSchema),
  companions: z.array(CompanionStateSchema).optional(),
  public: SensePublicSchema.optional(),
  intel: SenseIntelSchema.optional(),
});
export type SenseSnapshot = DeepReadonly<z.infer<typeof SenseSnapshotSchema>>;
/** Serializable, fog-filtered input. Missing last-seen keys mean the enemy has never been seen. */
export const PlayerObservationSchema = z.strictObject({
  tick: TickSchema, gameTimeSec: z.number().nonnegative(), self: SelfHeroStateSchema, myHeroSpec: HeroKitMetadataSchema,
  acceptedCasts: z.array(CastSlotSchema).max(2).optional(),
  playbook: CoachPlaybookSchema, allies: z.array(AllyStateSchema).length(4), sense: SenseSnapshotSchema, comms: CommsViewSchema,
}).superRefine((obs, ctx) => {
  const { tick, self, sense, comms } = obs;
  const side = sideOf(self.seatId);
  const allies = [self.seatId, ...obs.allies.map(a => a.seatId)];
  if (obs.gameTimeSec !== tick / TICK_RATE_HZ || !seatsForSide(side).every(s => allies.includes(s)) || !obs.playbook.seatDirectives[self.seatId])
    ctx.addIssue({ code: 'custom', message: 'Clock, playbook or allied roster does not match the observing seat' });
  const visible = sense.visibleEnemies.map(e => e.seatId);
  if (!distinct(visible) || visible.some(s => sideOf(s) === side) || sense.visibleEnemies.some(e => e.observedCasts.some(c => c.tick > tick)))
    ctx.addIssue({ code: 'custom', path: ['sense', 'visibleEnemies'], message: 'Invalid observed enemy' });
  for (const seat of SeatIdSchema.options) {
    const record = sense.lastSeenEnemies[seat];
    if (record && (sideOf(seat) === side || visible.includes(seat) || record.lastSeenTick + record.elapsedTicks !== tick))
      ctx.addIssue({ code: 'custom', path: ['sense', 'lastSeenEnemies', seat], message: 'Invalid last sighting' });
  }
  const validContractAtTick = (contract: NonNullable<typeof comms.activeContract>) =>
    sideOf(contract.initiator) === side && contract.openedTick <= tick &&
    !contract.responses.some(r => r.tick > tick) &&
    (contract.status !== 'PENDING' || tick <= contract.openedTick + COMMS_RESPONSE_WINDOW_TICKS);
  const contract = comms.activeContract;
  if (contract && !validContractAtTick(contract))
    ctx.addIssue({ code: 'custom', path: ['comms', 'activeContract'], message: 'Invalid team contract at this tick' });
  if (!distinct(comms.activeContracts.map(c => c.proposalId)) || comms.activeContracts.some(c => !validContractAtTick(c)))
    ctx.addIssue({ code: 'custom', path: ['comms', 'activeContracts'], message: 'Invalid active team contracts at this tick' });
  if (comms.inbox.some(m => m.tick !== tick || sideOf(m.from) !== side))
    ctx.addIssue({ code: 'custom', path: ['comms', 'inbox'], message: 'Inbox contains non-current or opposing traffic' });
  if (comms.board.some(m => {
    const ttl = m.operation.kind === 'PING' && m.operation.pingKind === 'PLAN' ? COMMS_PLAN_TTL_TICKS : COMMS_BOARD_TTL_TICKS;
    return m.tick > tick || sideOf(m.from) !== side || tick - m.tick > ttl;
  }))
    ctx.addIssue({ code: 'custom', path: ['comms', 'board'], message: 'Board contains expired, future or opposing traffic' });
  if (sense.public) {
    if (sense.public.killFeed.some(k => k.tick > tick) ||
        Object.keys(sense.public.enemyRespawnTicks).some(s => sideOf(s as SeatId) === side))
      ctx.addIssue({ code: 'custom', path: ['sense', 'public'], message: 'Invalid public observation state' });
  }
  if (sense.intel) {
    for (const seat of SeatIdSchema.options) {
      const casts = sense.intel.enemyCasts[seat];
      if (casts && (sideOf(seat) === side || casts.some(c => c.tick > tick)))
        ctx.addIssue({ code: 'custom', path: ['sense', 'intel', 'enemyCasts', seat], message: 'Invalid observed enemy casts' });
    }
  }
});
export type PlayerObservation = DeepReadonly<z.infer<typeof PlayerObservationSchema>>;

export interface NavHelper {
  findPath(from: Vec2, to: Vec2): readonly Vec2[];
  isWalkable(point: Vec2): boolean;
  isBrush(point: Vec2): boolean;
}
export interface CombatMathHelper {
  predictIntercept(origin: Vec2, target: Vec2, velocity: Vec2, speedPerTick: number): Vec2 | null;
  isBlockedByMinion(from: Vec2, to: Vec2, width: number): boolean;
  estimateDamage(slot: SkillSlot | 'AA', targetId: EntityId): number;
  canExecute?(slot: SkillSlot, targetId: EntityId): boolean;
}
export interface ShopHelper {
  getItem(id: ItemId): ItemSpec;
  goldNeeded(id: ItemId): number;
  buildPath(id: ItemId): readonly ItemId[];
  listItems?(tier?: ItemTier): readonly ItemId[];
  exclusiveGroups?(id: ItemId): readonly ItemExclusiveGroup[];
  /** Optional sellSlot previews one sale, including its refund, against the current inventory. */
  canBuy?(id: ItemId, gold?: number, sellSlot?: number): boolean;
}
export interface TacticsHelper {
  heroSpec(championId: string): LolChampionSpec | null;
  ccLockTicks(targetId: EntityId): number;
  stasisTicks(targetId: EntityId): number;
  alliedMarksOn(targetId: EntityId): DeepReadonly<{
    markId: string; stacks: number; maxStacks: number; remainingStacks: number; expiresTick: number; sourceSeat: SeatId;
  }[]>;
}
export interface TickContext extends PlayerObservation {
  readonly tactics?: TacticsHelper;
  readonly nav: NavHelper;
  readonly math: CombatMathHelper;
  readonly shop: ShopHelper;
}
// Helpers are host functions. Validate their presence only when attaching them to a serialized observation.
const sdkMethod = <F>() => z.custom<F>(value => typeof value === 'function', 'Expected an SDK method');
export const TickContextSchema = PlayerObservationSchema.safeExtend({
  tactics: z.strictObject({
    heroSpec: sdkMethod<TacticsHelper['heroSpec']>(),
    ccLockTicks: sdkMethod<TacticsHelper['ccLockTicks']>(), stasisTicks: sdkMethod<TacticsHelper['stasisTicks']>(),
    alliedMarksOn: sdkMethod<TacticsHelper['alliedMarksOn']>(),
  }).optional(),
  nav: z.strictObject({ findPath: sdkMethod<NavHelper['findPath']>(), isWalkable: sdkMethod<NavHelper['isWalkable']>(),
    isBrush: sdkMethod<NavHelper['isBrush']>() }),
  math: z.strictObject({ predictIntercept: sdkMethod<CombatMathHelper['predictIntercept']>(),
    isBlockedByMinion: sdkMethod<CombatMathHelper['isBlockedByMinion']>(), estimateDamage: sdkMethod<CombatMathHelper['estimateDamage']>(),
    canExecute: sdkMethod<NonNullable<CombatMathHelper['canExecute']>>().optional() }),
  shop: z.strictObject({ getItem: sdkMethod<ShopHelper['getItem']>(), goldNeeded: sdkMethod<ShopHelper['goldNeeded']>(),
    buildPath: sdkMethod<ShopHelper['buildPath']>(),
    listItems: sdkMethod<NonNullable<ShopHelper['listItems']>>().optional(),
    exclusiveGroups: sdkMethod<NonNullable<ShopHelper['exclusiveGroups']>>().optional(),
    canBuy: sdkMethod<NonNullable<ShopHelper['canBuy']>>().optional() }),
});
const rosterSchema: z.ZodRecord<typeof SeatIdSchema, typeof MatchRosterEntrySchema> = z.record(SeatIdSchema, MatchRosterEntrySchema);
type MatchInitShape = {
  matchId: typeof IdSchema; seatId: typeof SeatIdSchema; championId: typeof ChampionIdSchema;
  myHeroSpec: typeof HeroKitMetadataSchema; playbook: typeof CoachPlaybookSchema; roster: z.ZodOptional<typeof rosterSchema>;
};
export const MatchInitContextSchema: z.ZodObject<MatchInitShape, z.core.$strict> = z.strictObject({
  matchId: IdSchema, seatId: SeatIdSchema, championId: ChampionIdSchema, myHeroSpec: HeroKitMetadataSchema, playbook: CoachPlaybookSchema,
  roster: rosterSchema.optional(),
}).refine(c => !!c.playbook.seatDirectives[c.seatId], 'Playbook does not belong to this seat');
export type MatchInitContext = DeepReadonly<z.infer<typeof MatchInitContextSchema>>;
export interface PlayerAgent {
  onMatchStart?(init: MatchInitContext): void;
  onTick(ctx: TickContext): TickAction;
}
export type CreateAgent = () => PlayerAgent;
