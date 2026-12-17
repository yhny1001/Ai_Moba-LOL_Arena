import {
  CompanionKindSchema,
  CompanionVariantSchema,
  type CompanionVariant,
  CountSchema,
  EntityIdSchema,
  IdSchema,
  ResourceTypeSchema,
  SeatIdSchema,
  UnitMarkSchema,
  unpackMatchReplay,
  type CompanionKind,
  type MatchReplayPackage,
  type ResourceType,
  type SeatId,
  type UnitMark,
} from '@arena/protocol';

export interface CompanionEntity {
  id: string;
  owner: SeatId;
  companionKind: CompanionKind;
  variant?: CompanionVariant;
  radius?: number;
}
export interface HeroStatus {
  marks?: Readonly<Record<string, UnitMark>>;
  resourceType?: ResourceType;
  resource?: number;
  maxResource?: number;
}
export type StageReplay = MatchReplayPackage & { companions?: readonly CompanionEntity[] };
const companionKinds: ReadonlySet<string> = new Set(CompanionKindSchema.options);
// Recorder keeps the legacy summon envelope. RiftWorld.id(kind) writes "<kind>-<serial>".
export function recordedCompanion(entity: MatchReplayPackage['entities'][number], modernOwner: boolean): CompanionEntity | undefined {
  if (entity.kind !== 'summon') return;
  const prefix = /^([a-z]+)-[1-9]\d*$/.exec(entity.id)?.[1];
  if (!prefix || !companionKinds.has(prefix)) return;
  const heavy = prefix === 'turret' || prefix === 'pet';
  if (entity.summonKind !== (heavy ? 'turret' : 'beacon')) return;
  // S2 used the same turret IDs for its original deployable model.
  if (prefix === 'turret' && !modernOwner) return;
  return { id: entity.id, owner: entity.owner, companionKind: CompanionKindSchema.parse(prefix),
    ...(entity.variant && { variant: entity.variant }), ...(entity.radius && { radius: entity.radius }) };
}
const object = (row: unknown): row is Record<string, unknown> =>
  !!row && typeof row === 'object' && !Array.isArray(row);

/** The shared frame codec validates index order, membership, keyframes and byte ranges. Carry the
 * additional spectator metadata alongside those same indices, including across the export worker. */
export function unpackStageReplay(manifest: Record<string, unknown>, bytes: Uint8Array): StageReplay {
  const companions: CompanionEntity[] = [],
    status = new Map<number, HeroStatus>();
  const entities = Array.isArray(manifest.entities)
    ? manifest.entities.map((row: unknown) => {
        if (!object(row) || typeof row.kind !== 'string') return row;
        const direct = companionKinds.has(row.kind);
        const extended = row.kind === 'summon' && typeof row.summonKind === 'string' &&
          row.summonKind !== 'turret' && companionKinds.has(row.summonKind);
        if (!direct && row.kind !== 'companion' && !(row.kind === 'summon' && 'companionKind' in row) && !extended) return row;
        const id = EntityIdSchema.parse(row.id),
          owner = SeatIdSchema.parse(row.owner);
        const variant = row.variant === undefined ? undefined : CompanionVariantSchema.parse(row.variant);
        const radius = row.radius === undefined ? undefined : CountSchema.parse(row.radius);
        companions.push({ id, owner, companionKind: CompanionKindSchema.parse(direct ? row.kind : row.companionKind ?? row.summonKind),
          ...(variant && { variant }), ...(radius !== undefined && { radius }) });
        // Use the codec's existing owned, transient entity envelope. The renderer resolves the model by ID.
        return { id, owner, kind: 'summon', summonKind: 'beacon' };
      })
    : manifest.entities;
  const events = Array.isArray(manifest.events)
    ? manifest.events.map((row: unknown, i: number) => {
        if (
          !object(row) ||
          row.kind !== 'hero_stats' ||
          !('marks' in row || 'resource' in row || 'resourceType' in row || 'maxResource' in row)
        )
          return row;
        const { marks, resourceType, resource, maxResource, ...base } = row;
        const details: HeroStatus = {};
        if (marks !== undefined) {
          if (!object(marks)) throw Error('Invalid replay marks');
          details.marks = Object.fromEntries(
            Object.entries(marks).map(([key, value]) => [IdSchema.parse(key), UnitMarkSchema.parse(value)]),
          );
        }
        if (resourceType !== undefined) details.resourceType = ResourceTypeSchema.parse(resourceType);
        if (resource !== undefined) details.resource = CountSchema.parse(resource);
        if (maxResource !== undefined) details.maxResource = CountSchema.parse(maxResource);
        status.set(i, details);
        return base;
      })
    : manifest.events;
  const replay = unpackMatchReplay({ ...manifest, entities, events }, bytes);
  if (!companions.length && !status.size) return replay;
  return {
    ...replay,
    companions,
    events: status.size
      ? replay.events.map((row, i) => (status.has(i) ? { ...row, ...status.get(i) } : row))
      : replay.events,
  };
}
