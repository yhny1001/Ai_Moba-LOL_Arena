// Short spectator fixture. The movements and combat events are authored for presentation tests.
import {
  CompanionKindSchema,
  encodeReplayChunk,
  packMatchReplay,
  SEAT_IDS,
  type AnimStyle,
  type LolChampionSpec,
  type MatchReplayPackage,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type SeatId,
  type Vec2,
  type VfxTheme,
  type WeaponStance,
  type ResourceType,
} from '@arena/protocol';
import { bySeat, CATALOG, seatFamily } from '../src/data/catalog.js';
import { fullDraft, playbooks } from '../src/data/draft.js';
import { unpackStageReplay } from '../src/services/stageReplay.js';

const roster = [
  [
    'darius',
    '德莱厄斯',
    'darius_axe',
    'heavy_twohand',
    'heavy_blood',
    'mana',
    'spin_360',
    'leap_slam',
    '诺克萨斯断头台',
  ],
  ['pyke', '派克', 'pyke_harpoon', 'dual_agile', 'deep_hook', 'mana', 'hook_throw_pull', 'cross_x_slash', '涌泉之恨'],
  [
    'orianna',
    '奥莉安娜',
    'orianna_scepter',
    'staff_orb',
    'clockwork_tech',
    'mana',
    'rapid_cast',
    'summon_raise',
    '指令：冲击波',
  ],
  ['vayne', '薇恩', 'vayne_crossbow', 'dual_agile', 'holy_bloom', 'mana', 'tumble_roll', 'stealth_crouch', '终极时刻'],
  ['lux', '拉克丝', 'lux_staff', 'staff_orb', 'arcane_beam', 'mana', 'rapid_cast', 'beam_brace', '终极闪光'],
  [
    'aatrox',
    '亚托克斯',
    'aatrox_greatsword',
    'heavy_twohand',
    'heavy_blood',
    'none',
    'combo_slash_1',
    'summon_raise',
    '大灭',
  ],
  [
    'lee_sin',
    '李青',
    'lee_sin_wraps',
    'martial_brawler',
    'martial_ki',
    'energy',
    'flying_kick',
    'roundhouse_kick',
    '猛龙摆尾',
  ],
  [
    'zed',
    '劫',
    'zed_armblades',
    'dual_agile',
    'shadow_blade',
    'energy',
    'card_flick',
    'dash_lean',
    '禁奥义！瞬狱影杀阵',
  ],
  [
    'caitlyn',
    '凯特琳',
    'caitlyn_rifle',
    'long_rifle',
    'gunpowder_shot',
    'mana',
    'aa_shoot_recoil',
    'beam_brace',
    '让子弹飞',
  ],
  [
    'thresh',
    '锤石',
    'thresh_chain_scythe',
    'heavy_twohand',
    'deep_hook',
    'mana',
    'hook_throw_pull',
    'summon_raise',
    '幽冥监牢',
  ],
  ['yasuo', '亚索', 'yasuo_katana', 'katana_side', 'wind_steel', 'none', 'combo_slash_1', 'spin_360', '狂风绝息斩'],
  [
    'malphite',
    '墨菲特',
    'malphite_gauntlets',
    'martial_brawler',
    'stone_quake',
    'mana',
    'rapid_cast',
    'unstoppable_ram',
    '势不可挡',
  ],
] as const satisfies readonly (readonly [
  string,
  string,
  string,
  WeaponStance,
  VfxTheme,
  ResourceType,
  AnimStyle,
  AnimStyle,
  string,
])[];
const base = CATALOG[0]!,
  geom = {
    range: 2400,
    radius: 500,
    width: 80,
    angleDeg: 0,
    projectileSpeed: 100,
    castDelayTicks: 2,
    blockedByMinions: false,
    canPierceTerrain: false,
  };
const damage = { type: 'physical' as const, base: 200, perRank: 40, attackDamageBps: 8000, abilityPowerBps: 0 };
export const m1Catalog: LolChampionSpec[] = roster.map(
  ([slug, name, weaponId, weaponStance, vfxTheme, resourceType, q, r, rName]) => {
    const Q = {
      ...base.kit.Q,
      anim: { style: q },
      castWhileMoving: slug === 'darius' || slug === 'orianna',
      primitives: base.kit.Q.primitives,
    };
    const R = { ...base.kit.R, name: rName, anim: { style: r }, primitives: base.kit.R.primitives };
    const hero: LolChampionSpec = {
      ...base,
      slug,
      name,
      weaponId,
      weaponStance,
      vfxTheme,
      resourceType,
      prototype: undefined,
      kit: { ...base.kit, Q, R },
    };
    if (slug === 'pyke')
      return {
        ...hero,
        kit: {
          ...hero.kit,
          R: {
            ...R,
            primitives: [
              {
                ...geom,
                id: 'P15',
                kind: 'EXECUTE_RESET',
                healthThresholdBps: 2500,
                missingHealthDamageBps: 1000,
                assistWindowTicks: 20,
                resetSlot: 'R',
                damage,
              },
            ],
          },
        },
      };
    if (slug === 'yasuo' || slug === 'aatrox')
      return {
        ...hero,
        kit: {
          ...hero.kit,
          Q: {
            ...Q,
            primitives: [
              {
                ...geom,
                id: 'P24',
                kind: 'MULTI_STAGE_CYCLE',
                resetTicks: 80,
                stages: (
                  ['combo_slash_1', 'combo_slash_2', slug === 'yasuo' ? 'sweep_wide' : 'combo_slash_3_flip'] as const
                ).map((anim) => ({ anim, geometry: { shape: 'line', range: 600, width: 120 }, damage })),
              },
            ],
          },
        },
      };
    if (slug === 'lux')
      return {
        ...hero,
        kit: {
          ...hero.kit,
          Q: {
            ...Q,
            primitives: [{ ...geom, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', blockedByMinions: true, damage }],
          },
        },
      };
    return hero;
  },
);
export const lineup = bySeat((_, i) => m1Catalog[i]!);
export const center = { x: 8000, y: 8000 },
  collision = { x: 8320, y: 7910 },
  orb = { x: 8540, y: 8230 };
export const cast = (
  tick: number,
  seatId: SeatId,
  slot: Extract<ReplayEvent, { kind: 'cast' }>['slot'],
  targetId = 'R1',
) => ({ kind: 'cast' as const, tick, seatId, slot, targetId, position: center, targetPos: collision });
export function makeM1Fixture() {
  const draft = fullDraft(1),
    oldToNew = new Map(SEAT_IDS.map((id) => [draft.assignments[id].championId, lineup[id].slug]));
  const owned = CompanionKindSchema.options.map((companionKind, i) => ({
    kind: 'companion' as const,
    id: 'prop-' + companionKind,
    owner: companionKind === 'orb' ? ('B3' as const) : companionKind === 'shadow' ? ('R3' as const) : SEAT_IDS[i]!,
    companionKind,
  }));
  const missiles = ['stopped', 'hit'].map((id) => ({
    kind: 'skillshot' as const,
    id,
    owner: 'B5' as const,
    primitiveId: 'P01' as const,
    geometry: { shape: 'line' as const, origin: center, direction: { x: 1, y: 0 }, width: 80, range: 2000 },
  }));
  const entities: MatchReplayPackage['entities'] = [
    ...SEAT_IDS.map((seatId) => ({ kind: 'hero' as const, id: seatId, seatId })),
    ...owned.map((c) => ({ id: c.id, kind: 'summon' as const, summonKind: 'beacon' as const, owner: c.owner })),
    ...missiles,
  ];
  const state = (p: Vec2): ReplayFrameState => ({ ...p, hp: 850, mana: 140, shield: 0, pose: 'idle', headingDeg: 0 });
  const frames: ReplayFrameChange[][] = Array.from({ length: 101 }, () => []);
  frames[0] = entities
    .slice(0, 17)
    .map((e, i) => ({
      kind: 'spawn',
      entity: i,
      state: state(e.id === 'prop-orb' ? orb : { x: 6940 + (i % 5) * 505, y: 7330 + Math.floor(i / 5) * 570 }),
    }));
  for (let t = 1; t <= 100; t++)
    frames[t]!.push({ kind: 'update', entity: 0, state: { x: 6940 + t * 9, pose: 'move' } });
  frames[10]!.push({ kind: 'spawn', entity: 17, state: state(center) });
  frames[40]!.push({ kind: 'spawn', entity: 18, state: state(center) });
  frames[18]!.push({ kind: 'remove', entity: 17 });
  frames[48]!.push({ kind: 'remove', entity: 18 });
  const stats = (seatId: SeatId): Extract<ReplayEvent, { kind: 'hero_stats' }> => ({
    kind: 'hero_stats',
    tick: 0,
    position: center,
    seatId,
    level: 12,
    cs: 105,
    gold: 1800,
    experience: 1000,
    maxHp: 1000,
    maxMana: 200,
    respawnTicksRemaining: 0,
    skills: {
      Q: { rank: 3, cooldownTicks: 0 },
      W: { rank: 2, cooldownTicks: 0, ...(seatId === 'R4' && { charges: 2, maxCharges: 3 }) },
      E: { rank: 3, cooldownTicks: 0 },
      R: { rank: 2, cooldownTicks: 0 },
    },
    summonerCooldownTicks: [0, 0],
    inventory: [null, null, null, null, null, null],
  });
  const events: ReplayEvent[] = [
    ...SEAT_IDS.map(stats),
    cast(8, 'B1', 'Q'),
    cast(10, 'B5', 'Q'),
    { kind: 'missile_blocked', missileId: 'stopped', blockerId: 'prop-pillar', tick: 16, position: collision },
    { kind: 'transform', seatId: 'R1', formId: 'world_ender', active: true, tick: 18, position: center },
    cast(20, 'B3', 'R'),
    ...(['R1', 'R2', 'R3'] as const).map((targetId) => ({
      kind: 'airborne' as const,
      targetId,
      tick: 22,
      position: orb,
      durationTicks: 16,
      heightBps: 10000,
    })),
    cast(23, 'B2', 'R'),
    { kind: 'emote', emote: 'mastery', seatId: 'B2', tick: 25, position: center },
    {
      kind: 'mark_proc',
      sourceSeat: 'B1',
      markId: 'hemorrhage',
      targetId: 'R4',
      stacks: 5,
      tick: 26,
      position: collision,
    },
    cast(30, 'R3', 'R', 'B1'),
    cast(40, 'B5', 'Q'),
    { kind: 'missile_hit', missileId: 'hit', targetId: 'R1', tick: 46, position: collision },
    {
      kind: 'mark_proc',
      sourceSeat: 'B4',
      markId: 'silver_bolts',
      targetId: 'R4',
      stacks: 3,
      tick: 55,
      position: collision,
    },
    { kind: 'transform', seatId: 'R1', formId: 'world_ender', active: false, tick: 75, position: center },
  ];
  const replay: MatchReplayPackage = {
    header: {
      version: 1,
      mapId: 'rift-v1',
      tickRateHz: 20,
      matchId: 'm1-presentation',
      winner: 'blue',
      durationTicks: 100,
      catalogVersion: 'm1-fixture',
      seed: '3',
      roster: bySeat((id) => ({
        family: seatFamily[id],
        modelId: 'test/' + seatFamily[id],
        championId: lineup[id].slug,
        workspaceVersion: 'm1',
      })),
      draft: {
        ...draft,
        selections: draft.selections.map((s) => ({ ...s, championId: oldToNew.get(s.championId) ?? s.championId })),
        assignments: bySeat((id) => ({ ...draft.assignments[id], championId: lineup[id].slug })),
      },
      playbooks,
    },
    entities,
    events,
    frames: { encoding: 'arena-delta-varint-v1', chunks: [encodeReplayChunk(0, frames)] },
    highlights: [],
    economySamples: [{ tick: 0, experienceDiff: 0, goldDiff: 0 }],
  };
  const packed = packMatchReplay(replay);
  const manifest = {
    ...packed.manifest,
    entities: [...entities.slice(0, 10), ...owned, ...missiles],
    events: events.map((e) =>
      e.kind === 'hero_stats' && e.seatId === 'R4'
        ? {
            ...e,
            marks: {
              silver_bolts: { stacks: 2, maxStacks: 3, expiresTick: 54, sourceSeat: 'B4' },
              hemorrhage: { stacks: 4, maxStacks: 5, expiresTick: 25, sourceSeat: 'B1' },
            },
          }
        : e,
    ),
  };
  return { manifest, bytes: packed.frameData, replay: unpackStageReplay(manifest, packed.frameData) };
}
