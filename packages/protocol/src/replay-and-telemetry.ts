import { z } from 'zod';
import { CommsMessageSchema, LockedContractSchema } from './comms.js';
import { CoachPlaybookSchema, LockedDraftSchema } from './draft.js';
import { FamilyIdSchema } from './families.js';
import { ItemIdSchema } from './items.js';
import {
  ChampionIdSchema, CompanionVariantSchema, CountSchema, distinct, EntityIdSchema, IdSchema, LaneSchema, MapPointSchema, SeatIdSchema, SEAT_IDS,
  seatsForSide, sideOf, SideSchema, SIDES, SkillSlotSchema, TickSchema, TICK_RATE_HZ,
} from './ids.js';
import type { DeepReadonly } from './ids.js';
import { RIFT_MAP_ID, RIFT_MAP_SPEC, EpicMonsterSchema, DragonElementSchema } from './map-spec.js';
import {
  decodeReplayChunk, ReplayFrameEncodingSchema, ReplayChunkEnvelopeSchema,
} from './replay-frames.js';
import {
  CastSlotSchema, IntentTagSchema, InventorySchema, MinionKindSchema, MonsterKindSchema, SkillshotGeometrySchema, SkillStatesSchema,
} from './sdk-and-comms.js';
import { PrimitiveIdV2Schema, TransformGearSchema } from './skills-and-heroes.js';
export * from './replay-frames.js';
export * from './telemetry.js';

export const ECONOMY_SAMPLE_INTERVAL_TICKS = 10 * TICK_RATE_HZ;
export const SeedSchema = z.string().regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine(s => s.length < 20 || s <= '18446744073709551615', 'Expected decimal uint64 seed');
export const ReplaySeatSchema = z.strictObject({
  family: FamilyIdSchema, modelId: IdSchema, championId: ChampionIdSchema, workspaceVersion: IdSchema,
});
export const ReplayHeaderSchema = z.strictObject({
  version: z.literal(1), mapId: z.literal(RIFT_MAP_ID), tickRateHz: z.literal(TICK_RATE_HZ),
  matchId: IdSchema, seriesId: IdSchema.optional(), catalogVersion: IdSchema, seed: SeedSchema,
  combatTelemetryVersion: z.literal(1).optional(),
  s16RulesVersion: z.literal(2).optional(),
  // Ticks are inclusive: the initial state at 0 plus durationTicks simulation steps.
  durationTicks: TickSchema, winner: SideSchema, roster: z.record(SeatIdSchema, ReplaySeatSchema),
  draft: LockedDraftSchema, playbooks: z.strictObject({ blue: CoachPlaybookSchema, red: CoachPlaybookSchema }),
}).superRefine((header, ctx) => {
  for (const id of SEAT_IDS) {
    if (header.roster[id].championId !== header.draft.assignments[id].championId)
      ctx.addIssue({ code: 'custom', path: ['roster', id], message: 'Champion differs from locked draft' });
  }
  for (const side of SIDES) {
    if (!header.playbooks[side].seatDirectives[seatsForSide(side)[0]])
      ctx.addIssue({ code: 'custom', path: ['playbooks', side], message: 'Playbook belongs to opposing team' });
  }
});
export type ReplayHeader = DeepReadonly<z.infer<typeof ReplayHeaderSchema>>;

const identity = { id: EntityIdSchema };
const structures = new Map(RIFT_MAP_SPEC.structures.map(s => [s.id, s]));
const structureId = EntityIdSchema.refine(id => structures.has(id), 'Unknown map structure');
export const ReplayEntitySpecSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...identity, kind: z.literal('hero'), seatId: SeatIdSchema }),
  z.strictObject({ ...identity, kind: z.literal('minion'), side: SideSchema, lane: LaneSchema, minionKind: MinionKindSchema, spellShardCarrier: z.boolean().optional() }),
  z.strictObject({ id: structureId, kind: z.literal('structure') }),
  z.strictObject({ ...identity, kind: z.literal('monster'), monsterKind: MonsterKindSchema, campId: IdSchema,
    elementHistory: z.array(z.strictObject({ tick: TickSchema, element: DragonElementSchema })).min(1).optional(),
    healthGrowth: z.array(z.strictObject({ tick: TickSchema, maxHp: CountSchema })).optional() }),
  z.strictObject({ ...identity, kind: z.literal('ward'), owner: SeatIdSchema }),
  z.strictObject({ ...identity, kind: z.literal('summon'), owner: SeatIdSchema, summonKind: z.enum(['turret', 'beacon', 'herald']),
    variant: CompanionVariantSchema.optional(), radius: CountSchema.optional() }),
  z.strictObject({ ...identity, kind: z.literal('skillshot'), owner: SeatIdSchema, primitiveId: PrimitiveIdV2Schema, geometry: SkillshotGeometrySchema,
    sourceCast: z.strictObject({ slot: SkillSlotSchema, tick: TickSchema, impactTick: TickSchema.optional() }).optional() }),
]);
const event = { tick: TickSchema, position: MapPointSchema };
export const HERO_STATUS_BITS = {
  SUPPRESSED: 1 << 0,
  AIRBORNE: 1 << 1,
  CHARMED: 1 << 2,
  FEARED: 1 << 3,
  BERSERK: 1 << 4,
  TAUNTED: 1 << 5,
  POLYMORPHED: 1 << 6,
  SLEEPING: 1 << 7,
  STUNNED: 1 << 8,
  ROOTED: 1 << 9,
  SILENCED: 1 << 10,
  BLINDED: 1 << 11,
  NEARSIGHTED: 1 << 12,
  IGNITED: 1 << 13,
  EXHAUSTED: 1 << 14,
  GHOSTED: 1 << 15,
  GRIEVOUS: 1 << 16,
  RED_BUFF: 1 << 17,
  BLUE_BUFF: 1 << 18,
  CONQUEROR_MAX: 1 << 19,
  BONE_PLATING: 1 << 20,
  TELEPORTING: 1 << 21,
  ROLLING_SNOWBALL: 1 << 22,
} as const;
export const HeroStatusEventSchema = z.strictObject({
  ...event, kind: z.literal('hero_status'), seatId: SeatIdSchema, bits: CountSchema, sourceSeat: SeatIdSchema.optional(),
  markStacks: z.record(IdSchema, CountSchema).optional(),
});
export const CombatProcKindSchema = z.enum([
  'ignite_tick', 'red_burn', 'elder_burn', 'elder_execute', 'teleport_arrive',
  'electrocute', 'arcane_comet', 'summon_aery', 'aftershock_arm', 'aftershock_burst',
  'grasp_of_the_undying', 'press_the_attack', 'lethal_tempo', 'fleet_footwork',
  'first_strike', 'dark_harvest', 'hail_of_blades', 'glacial_augment', 'guardian', 'phase_rush',
  'scorch', 'sudden_impact', 'cheap_shot', 'shield_bash', 'demolish', 'bone_plating', 'triumph',
]);
export const CombatProcEventSchema = z.strictObject({
  ...event, kind: z.literal('combat_proc'), proc: CombatProcKindSchema, sourceSeat: SeatIdSchema,
  targetId: EntityIdSchema.optional(), origin: MapPointSchema.optional(), amount: CountSchema.optional(),
  damageType: z.enum(['physical', 'magic', 'true', 'heal', 'shield']).optional(),
});
export type HeroStatusEvent = DeepReadonly<z.infer<typeof HeroStatusEventSchema>>;
export type CombatProcKind = z.infer<typeof CombatProcKindSchema>;
export type CombatProcEvent = DeepReadonly<z.infer<typeof CombatProcEventSchema>>;
export const MissileHitEventSchema = z.strictObject({
  ...event, kind: z.literal('missile_hit'), missileId: EntityIdSchema, targetId: EntityIdSchema,
});
export const MissileBlockedEventSchema = z.strictObject({
  ...event, kind: z.literal('missile_blocked'), missileId: EntityIdSchema, blockerId: EntityIdSchema,
});
export const MarkProcEventSchema = z.strictObject({
  // Some effects record the remaining marks after a hit, including the last one being consumed.
  ...event, kind: z.literal('mark_proc'), markId: IdSchema, sourceSeat: SeatIdSchema, targetId: EntityIdSchema, stacks: CountSchema,
});
// The event tick is the first airborne tick. 10,000 heightBps represents the default visual arc.
export const AirborneEventSchema = z.strictObject({
  ...event, kind: z.literal('airborne'), targetId: EntityIdSchema, durationTicks: z.int().positive(), heightBps: z.int().positive(),
});
export const TransformEventSchema = z.strictObject({
  ...event, kind: z.literal('transform'), seatId: SeatIdSchema, formId: IdSchema, active: z.boolean(), gear: TransformGearSchema.optional(), hostId: SeatIdSchema.optional(),
});
export const EmoteEventSchema = z.strictObject({
  ...event, kind: z.literal('emote'), seatId: SeatIdSchema, emote: z.enum(['solo_kill', 'multi_kill', 'recall', 'mastery', 'taunt']),
});
export type MissileHitEvent = DeepReadonly<z.infer<typeof MissileHitEventSchema>>;
export type MissileBlockedEvent = DeepReadonly<z.infer<typeof MissileBlockedEventSchema>>;
export type MarkProcEvent = DeepReadonly<z.infer<typeof MarkProcEventSchema>>;
export type AirborneEvent = DeepReadonly<z.infer<typeof AirborneEventSchema>>;
export type TransformEvent = DeepReadonly<z.infer<typeof TransformEventSchema>>;
export type EmoteEvent = DeepReadonly<z.infer<typeof EmoteEventSchema>>;
const kill = z.strictObject({ ...event, kind: z.literal('kill'), killer: SeatIdSchema.nullable(), victim: SeatIdSchema,
  assists: z.array(SeatIdSchema).max(4).refine(distinct), streak: CountSchema, bountyGold: CountSchema.optional(),
}).refine(k => (!k.killer || sideOf(k.killer) !== sideOf(k.victim)) &&
  k.assists.every(s => s !== k.killer && sideOf(s) !== sideOf(k.victim)), 'Invalid kill participants');
const structureEvent = z.strictObject({ ...event, kind: z.literal('structure_destroyed'), structureId, creditedSide: SideSchema })
  .refine(e => structures.get(e.structureId)?.side !== e.creditedSide, 'Cannot destroy an allied structure');
export const ReplayEventSchema = z.discriminatedUnion('kind', [
  kill, structureEvent, MissileHitEventSchema, MissileBlockedEventSchema, MarkProcEventSchema, AirborneEventSchema, TransformEventSchema, EmoteEventSchema,
  HeroStatusEventSchema, CombatProcEventSchema,
  z.strictObject({ ...event, kind: z.literal('turret_plate'), structureId, platesRemaining: CountSchema.max(4), creditedSide: SideSchema })
    .refine(e => {
      const site = structures.get(e.structureId);
      return site?.kind === 'turret' && site.tier !== 'nexus' && site.side !== e.creditedSide;
    }, 'Only enemy lane turrets grant plates'),
  z.strictObject({ ...event, kind: z.literal('inhibitor_respawn'), structureId })
    .refine(e => structures.get(e.structureId)?.kind === 'inhibitor', 'Only inhibitors respawn'),
  z.strictObject({ ...event, kind: z.literal('epic_objective'), monster: EpicMonsterSchema, monsterId: EntityIdSchema.optional(), creditedSide: SideSchema,
    riftElement: DragonElementSchema.optional(), soulElement: DragonElementSchema.optional(),
    outOfRangeReadySmite: z.array(SeatIdSchema).max(2).refine(distinct).optional(),
    slayer: SeatIdSchema, stolen: z.boolean(), element: DragonElementSchema.optional(),
  }).refine(e => sideOf(e.slayer) === e.creditedSide && (e.monster === 'elemental_dragon') === (e.element !== undefined),
    'Invalid epic objective credit or dragon element'),
  z.strictObject({ ...event, kind: z.literal('contract_locked'), contract: LockedContractSchema })
    .refine(e => e.tick === e.contract.lockedTick, 'Lock event tick mismatch'),
  z.strictObject({ ...event, kind: z.literal('comms'), message: CommsMessageSchema })
    .refine(e => e.message.tick === e.tick, 'Message tick mismatch'),
  z.strictObject({ ...event, kind: z.literal('contract_aborted'), proposalId: IdSchema, side: SideSchema, reason: z.enum(['ALL_REJECTED', 'TIMEOUT']) }),
  z.strictObject({ ...event, kind: z.literal('cast'), seatId: SeatIdSchema, slot: CastSlotSchema,
    targetId: EntityIdSchema.optional(), targetPos: MapPointSchema.optional(), itemId: ItemIdSchema.optional() }),
  z.strictObject({ ...event, kind: z.literal('channel_interrupted'), seatId: SeatIdSchema, slot: SkillSlotSchema,
    startedTick: TickSchema, reason: z.enum(['move', 'cast', 'control', 'death']) }),
  z.strictObject({ ...event, kind: z.literal('intent'), seatId: SeatIdSchema, intentTag: IntentTagSchema }),
  z.strictObject({ ...event, kind: z.literal('hero_stats'), seatId: SeatIdSchema, level: z.int().min(1).max(18),
    earned: CountSchema.optional(), damageDealt: CountSchema.optional(), jungleCs: CountSchema.optional(), visionScore: CountSchema.optional(),
    cs: CountSchema, gold: CountSchema, experience: CountSchema, maxHp: z.int().positive(), maxMana: CountSchema,
    skills: SkillStatesSchema, inventory: InventorySchema, summonerCooldownTicks: z.tuple([TickSchema, TickSchema]),
    respawnTicksRemaining: TickSchema, cpuMs: z.number().nonnegative().optional(), fuelUsed: CountSchema.optional() }),
]);
export type ReplayEvent = DeepReadonly<z.infer<typeof ReplayEventSchema>>;
// Spectator-only receipts. Amount is effective ticks for CC, 1 for an interruption
// or blocked control, and actual health/shield points for the remaining kinds.
export const CombatContributionSchema = z.strictObject({
  ...event, source: SeatIdSchema, target: SeatIdSchema, amount: z.int().positive(),
  kind: z.enum(['damage', 'control', 'heal', 'shield', 'intercept', 'block']),
  hp: CountSchema.optional(), maxHp: z.int().positive().optional(),
}).refine(e => e.source !== e.target &&
  (e.kind === 'damage' ? e.hp !== undefined && e.maxHp !== undefined : e.hp === undefined && e.maxHp === undefined) &&
  (sideOf(e.source) === sideOf(e.target)) === (e.kind === 'heal' || e.kind === 'shield' || e.kind === 'block') &&
  ((e.kind !== 'intercept' && e.kind !== 'block') || e.amount === 1), 'Invalid combat contribution');
export type CombatContribution = z.infer<typeof CombatContributionSchema>;
export const HighlightMarkerSchema = z.strictObject({
  kind: z.enum(['first_blood', 'solo_kill', 'multi_kill', 'teamfight', 'ace', 'tower', 'dragon', 'baron', 'steal', 'contract']),
  startTick: TickSchema, tick: TickSchema, endTick: TickSchema, position: MapPointSchema, focusSeats: z.array(SeatIdSchema).refine(distinct),
}).refine(m => m.startTick <= m.tick && m.tick <= m.endTick, 'Highlight peak outside clip');
export type HighlightMarker = DeepReadonly<z.infer<typeof HighlightMarkerSchema>>;
/** Differences are signed, blue minus red. First sample at 0, then every 200 ticks. */
export const EconomySampleSchema = z.strictObject({ tick: TickSchema, goldDiff: z.int(), experienceDiff: z.int() });
const replayMetadata = {
  header: ReplayHeaderSchema, entities: z.array(ReplayEntitySpecSchema),
  events: z.array(ReplayEventSchema), economySamples: z.array(EconomySampleSchema), highlights: z.array(HighlightMarkerSchema),
  contributions: z.array(CombatContributionSchema).optional(),
};
export const MatchReplayPackageSchema = z.strictObject({
  ...replayMetadata,
  frames: z.strictObject({ encoding: ReplayFrameEncodingSchema, chunks: z.array(ReplayChunkEnvelopeSchema).min(1) }),
}).superRefine((replay, ctx) => {
  const end = replay.header.durationTicks;
  const heroes = replay.entities.flatMap((e, i) => e.kind === 'hero' ? [{ seat: e.seatId, index: i }] : []);
  if (!distinct(replay.entities.map(e => e.id)) || heroes.length !== 10 || !distinct(heroes.map(h => h.seat)))
    ctx.addIssue({ code: 'custom', path: ['entities'], message: 'Expected unique entities and exactly one hero per seat' });
  const heroIndices = new Set(heroes.map(h => h.index));
  let expectedTick = 0;
  for (const [i, chunk] of replay.frames.chunks.entries()) {
    if (chunk.startTick !== expectedTick)
      ctx.addIssue({ code: 'custom', path: ['frames', 'chunks', i], message: 'Gap or overlap between replay chunks' });
    expectedTick += chunk.tickCount;
    try {
      let keyframe = true;
      for (const changes of decodeReplayChunk(chunk, replay.frames.encoding)) {
        if (changes.some(c => c.entity >= replay.entities.length || (c.kind === 'remove' && heroIndices.has(c.entity))))
          throw new RangeError('Unknown entity or removed persistent hero');
        if (keyframe && changes.filter(c => heroIndices.has(c.entity)).length !== heroes.length)
          throw new RangeError('Keyframe missing hero state');
        keyframe = false;
      }
    } catch (error) { ctx.addIssue({ code: 'custom', path: ['frames', 'chunks', i, 'data'], message: String(error) }); }
  }
  if (expectedTick !== end + 1)
    ctx.addIssue({ code: 'custom', path: ['frames'], message: 'Frames must cover tick zero through the final tick' });
  for (const timeline of [replay.events, replay.highlights, replay.contributions ?? []]) {
    if (timeline.some((v, i) => v.tick > end || (i > 0 && v.tick < timeline[i - 1]!.tick)))
      ctx.addIssue({ code: 'custom', message: 'Event or marker outside the ordered match timeline' });
  }
  if (replay.contributions?.some(e => e.kind === 'control' && e.tick + e.amount > end + 1))
    ctx.addIssue({ code: 'custom', path: ['contributions'], message: 'Control extends past end of match' });
  if (replay.highlights.some(h => h.endTick > end)) ctx.addIssue({ code: 'custom', path: ['highlights'], message: 'Clip exceeds match' });
  if (replay.economySamples.length !== Math.floor(end / ECONOMY_SAMPLE_INTERVAL_TICKS) + 1 ||
      replay.economySamples.some((s, i) => s.tick !== i * ECONOMY_SAMPLE_INTERVAL_TICKS))
    ctx.addIssue({ code: 'custom', path: ['economySamples'], message: 'Incomplete ten-second samples' });
});
export type MatchReplayPackage = DeepReadonly<z.infer<typeof MatchReplayPackageSchema>>;

/** Storage/transport boundary: a JSON manifest plus one unmodified binary frame payload.
 * Offsets are byte offsets from the beginning of frameData and permit range reads for seeking. */
export const ReplayManifestSchema = z.strictObject({
  ...replayMetadata,
  frames: z.strictObject({ encoding: ReplayFrameEncodingSchema, chunks: z.array(z.strictObject({
    startTick: TickSchema, tickCount: z.int().positive(), byteOffset: CountSchema, byteLength: z.int().positive(),
  })).min(1) }),
});
export type ReplayManifest = DeepReadonly<z.infer<typeof ReplayManifestSchema>>;
export function packMatchReplay(replay: MatchReplayPackage): { manifest: ReplayManifest; frameData: Uint8Array<ArrayBuffer> } {
  const { frames, ...metadata } = replay;
  const frameData = new Uint8Array(frames.chunks.reduce((total, chunk) => total + chunk.data.length, 0));
  let offset = 0;
  const chunks = frames.chunks.map(({ startTick, tickCount, data }) => {
    const byteOffset = offset;
    frameData.set(data, offset);
    offset += data.length;
    return { startTick, tickCount, byteOffset, byteLength: data.length };
  });
  return { manifest: { ...metadata, frames: { encoding: frames.encoding, chunks } }, frameData };
}
export function unpackMatchReplay(manifest: unknown, frameData: Uint8Array): MatchReplayPackage {
  const { frames, ...metadata } = ReplayManifestSchema.parse(manifest);
  let offset = 0;
  const chunks = frames.chunks.map(({ startTick, tickCount, byteOffset, byteLength }) => {
    if (byteOffset !== offset || byteLength > frameData.length - offset) throw new RangeError('Invalid replay byte range');
    offset += byteLength;
    return { startTick, tickCount, data: frameData.subarray(byteOffset, offset) };
  });
  if (offset !== frameData.length) throw new RangeError('Unreferenced replay bytes');
  return MatchReplayPackageSchema.parse({ ...metadata, frames: { encoding: frames.encoding, chunks } });
}
