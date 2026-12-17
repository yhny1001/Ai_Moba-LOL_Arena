import { CHAMPION_POWER_BUDGET, MAP_SIZE, RIFT_MAP_SPEC, RunePageSchema, SEAT_IDS, defaultRunePage, roleOf, seatsForSide, sideOf } from '@arena/protocol';
import type {
  ChampionSpec,
  LolChampionSpec,
  CoachPlaybook,
  HeroKitMetadata,
  Lane,
  MatchInitContext,
  MatchRosterEntry,
  PlayerObservation,
  SeatId,
  SelfHeroStateSchema,
  Side,
  Vec2,
} from '@arena/protocol';
import { SeatRuntime } from './runner.js';
import type { SeatStep } from './runner.js';
import { createSdkHelpers } from './sdk.js';
import type { SeatWorkspace, WorkspaceFiles } from './workspace.js';

export function createDefaultPlaybook(side: Side): CoachPlaybook {
  return {
    level1Plan: 'standard_guard',
    strongSide: 'mid',
    weakSide: 'top',
    teamfightStyle: 'front_to_back',
    objectiveFocus: 'dragon_soul_first',
    priorityTargets: [...seatsForSide(side === 'blue' ? 'red' : 'blue')].reverse(),
    seatDirectives: Object.fromEntries(
      seatsForSide(side).map((seat, i) => [
        seat,
        {
          laningPosture: i === 0 ? 'safe_farm' : 'aggressive_trade',
          recommendedCounterStat: i === 2 ? 'zhonya_rush' : 'armor_pen',
        },
      ]),
    ),
  };
}

export type MutableHero = ReturnType<typeof SelfHeroStateSchema.parse>;
export const trainingStats = {
  health: 600,
  mana: 300,
  attackDamage: 60,
  abilityPower: 20,
  armor: 30,
  magicResist: 25,
  moveSpeed: 60,
  attackRange: 550,
  attacksPerThousandTicks: 60,
};
export function createHeroState(
  seatId: SeatId,
  championId: string,
  stats: ChampionSpec['baseStats'] = trainingStats,
): MutableHero {
  const skill = { rank: 1, cooldownTicks: 0 };
  return {
    id: seatId,
    seatId,
    championId,
    position: { ...RIFT_MAP_SPEC.bases[sideOf(seatId)].fountain.center },
    velocity: { x: 0, y: 0 },
    level: 1,
    hp: stats.health,
    maxHp: stats.health,
    mana: stats.mana,
    maxMana: stats.mana,
    stats: { ...stats },
    gold: 500,
    experience: 0,
    cs: 0,
    kills: 0,
    deaths: 0,
    assists: 0,
    shield: 0,
    skills: { Q: { ...skill }, W: { ...skill }, E: { ...skill }, R: { ...skill, rank: 0 } },
    summoners: [
      { spell: 'flash', cooldownTicks: 0 },
      { spell: 'ignite', cooldownTicks: 0 },
    ],
    inventory: Array.from({ length: 6 }, () => null),
    wardCharges: 1,
    wardCooldownTicks: 0,
    attackWindupTicks: 2,
    attackCooldownTicks: 0,
    recallTicksRemaining: 0,
    respawnTicksRemaining: 0,
  };
}
const bolt = {
  id: 'P01',
  kind: 'LINEAR_BLOCKABLE_SHOT',
  range: 900,
  radius: 0,
  width: 60,
  angleDeg: 0,
  projectileSpeed: 100,
  castDelayTicks: 1,
  blockedByMinions: true,
  canPierceTerrain: false,
  damage: { type: 'physical', base: 50, perRank: 10, attackDamageBps: 8000, abilityPowerBps: 0 },
} as const;
const basic = {
  name: 'Bolt',
  description: 'Aimed bolt',
  targeting: 'direction',
  primitives: [bolt],
  cooldownTicksByRank: [80, 75, 70, 65, 60],
  manaCostByRank: [15, 15, 15, 15, 15],
} as const;
const kit: HeroKitMetadata = {
  passive: {
    name: 'Edge',
    description: 'On-hit damage',
    cooldownTicks: 0,
    trigger: 'on_hit',
    effect: { kind: 'damage', damage: bolt.damage },
  },
  Q: basic,
  W: basic,
  E: basic,
  R: { ...basic, cooldownTicksByRank: [300, 240, 200], manaCostByRank: [40, 50, 60] },
};

const trainingArcher: LolChampionSpec = {
  slug: 'training_archer', name: 'Training Archer', title: 'Training Archer', weaponId: 'training_bow',
  class: 'Marksman', archetype: 'poke_adc', powerSpike: 'balanced', resourceType: 'mana',
  powerBudget: CHAMPION_POWER_BUDGET, baseStats: trainingStats, kit,
  growthPerLevel: { health: 0, mana: 0, attackDamage: 0, abilityPower: 0, armor: 0, magicResist: 0,
    moveSpeed: 0, attackRange: 0, attacksPerThousandTicks: 0 },
};

function createS16SelfExtras(seatId: SeatId): Partial<MutableHero> {
  return {
    lolRules: true,
    keystone: 'conqueror',
    keystoneStacks: 0,
    keystoneCooldownTicks: 0,
    runePage: RunePageSchema.parse(defaultRunePage('conqueror', roleOf(seatId))),
    runeStates: { conqueror: { stacks: 0 } },
    ...(seatId[1] === '2' ? { junglePet: 'scorchclaw' as const, smiteDamage: 600 } : {}),
    trinket: 'stealth_ward',
    sweeperTicksRemaining: 0,
    supportQuestGold: 0,
    supportWardCharges: 0,
    skillPoints: 0,
    elixir: null,
    elixirTicksRemaining: 0,
    potionTicksRemaining: 0,
    refillableCharges: 0,
    voidgrubStacks: 0,
    tauntedTicks: 0,
    blindedTicks: 0,
    suppressedTicks: 0,
    polymorphedTicks: 0,
    spellbookSwapCooldownTicks: 0,
  };
}
function createS16SenseExtras(enemySide: Side, championId = 'training_archer'): Partial<PlayerObservation['sense']> {
  return {
    voidgrubs: { blue: 0, red: 0 },
    objectiveBounties: { blueActive: false, redActive: false, turretBonus: 250, epicBonus: 300 },
    enemyScoreboard: seatsForSide(enemySide).map((seat) => ({
      seatId: seat,
      championId,
      level: 1,
      kills: 0,
      deaths: 0,
      assists: 0,
      cs: 0,
      lastKnownInventory: [null, null, null, null, null, null] as const,
      lastSeenTick: 0,
    })),
  };
}
function createSmokeRoster(spec: LolChampionSpec): Record<SeatId, MatchRosterEntry> {
  return Object.fromEntries(
    SEAT_IDS.map((seat) => [
      seat,
      {
        seatId: seat,
        championId: spec.slug,
        class: spec.class,
        attackRange: spec.baseStats.attackRange,
        damageType: spec.class === 'Mage' ? 'magic' : 'physical',
        resourceType: spec.resourceType ?? 'mana',
        powerSpike: spec.powerSpike, ...(spec.archetype && { archetype: spec.archetype }), kit: spec.kit,
        keystone: 'conqueror' as const,
        secondaryTree: defaultRunePage('conqueror', roleOf(seat)).secondaryTree,
        summoners: [seat[1] === '2' ? 'smite' : 'teleport', 'flash'] as const,
        ...(seat[1] === '2' ? { junglePet: 'scorchclaw' as const } : {}),
      },
    ]),
  ) as Record<SeatId, MatchRosterEntry>;
}
export function createSmokeObservation(seatId: SeatId = 'B1', tick = 0, lolRules = false): PlayerObservation {
  const side = sideOf(seatId);
  const enemySide: Side = side === 'blue' ? 'red' : 'blue';
  const baseSelf = createHeroState(seatId, 'training_archer');
  return {
    self: lolRules ? { ...baseSelf, ...createS16SelfExtras(seatId) } : baseSelf,
    tick,
    gameTimeSec: tick / 20,
    myHeroSpec: kit,
    allies: seatsForSide(side)
      .filter((s) => s !== seatId)
      .map((s) => {
        const ally = createHeroState(s, 'training_archer');
        return lolRules ? { ...ally, ...createS16SelfExtras(s) } : ally;
      }),
    playbook: createDefaultPlaybook(side),
    comms: { activeContract: null, activeContracts: [], inbox: [], board: [], nextInitiationTick: 0 },
    sense: {
      minions: [],
      structures: [],
      monsters: [],
      wards: [],
      visibleEnemies: [],
      lastSeenEnemies: {},
      activeSkillshots: [],
      ...(lolRules ? createS16SenseExtras(enemySide) : {}),
    },
  };
}

export function smokeTestWorkspace(
  workspace: SeatWorkspace | WorkspaceFiles,
  ticks = 100,
  options: { lolRules?: boolean } = {},
) {
  const lolRules = options.lolRules ?? false;
  const runtime = new SeatRuntime(workspace);
  const obs = createSmokeObservation('B1', 0, lolRules);
  const init: MatchInitContext = {
    matchId: 'smoke',
    seatId: obs.self.seatId,
    championId: obs.self.championId,
    myHeroSpec: obs.myHeroSpec,
    playbook: obs.playbook,
    ...(lolRules ? { roster: createSmokeRoster(trainingArcher) } : {}),
  };
  try {
    const load = runtime.onMatchStart(init, [trainingArcher]);
    if (load.faultKind) return { ok: false, ticks: 0, fault: load };
    for (let i = 0; i < ticks; i++) {
      const frame = { ...obs, tick: i, gameTimeSec: i / 20 };
      const result = runtime.onTick({ ...frame, ...createSdkHelpers(frame, [trainingArcher]) });
      if (result.faultKind) return { ok: false, ticks: i, fault: result };
    }
    return { ok: true, ticks };
  } finally {
    runtime.close();
  }
}

const mirrorSeat = (seatId: SeatId): SeatId => ((seatId[0] === 'B' ? 'R' : 'B') + seatId[1]) as SeatId;
const laneForSeat = (seatId: SeatId): Lane =>
  seatId[1] === '1' ? 'top' : seatId[1] === '4' || seatId[1] === '5' ? 'bot' : 'mid';
const clampPos = (x: number, y: number): Vec2 => ({
  x: Math.max(200, Math.min(MAP_SIZE - 200, Math.round(x))),
  y: Math.max(200, Math.min(MAP_SIZE - 200, Math.round(y))),
});

export interface ScenarioObservationFrame {
  name: string;
  observation: PlayerObservation;
}

export function createScenarioObservations(spec: LolChampionSpec, seatId: SeatId = 'B1'): ScenarioObservationFrame[] {
  const side = sideOf(seatId);
  const enemySide: Side = side === 'blue' ? 'red' : 'blue';
  const dir = side === 'blue' ? 1 : -1;
  const lane = laneForSeat(seatId);
  const allySeats = seatsForSide(side).filter((s) => s !== seatId);
  const enemySeats = seatsForSide(enemySide);
  const ownFountain = RIFT_MAP_SPEC.bases[side].fountain.center;
  const enemyNexusPos = RIFT_MAP_SPEC.bases[enemySide].fountain.center;
  const dragonCenter = RIFT_MAP_SPEC.pits.dragon.center;
  const laneWaypoints = RIFT_MAP_SPEC.lanes[lane].waypoints;
  const laneMid = laneWaypoints[Math.floor(laneWaypoints.length / 2)]!;
  const ownOuterTurret = RIFT_MAP_SPEC.structures.find(
    (s) => s.kind === 'turret' && s.side === side && s.tier === 'outer' && s.lane === lane,
  )!;
  const enemyOuterTurret = RIFT_MAP_SPEC.structures.find(
    (s) => s.kind === 'turret' && s.side === enemySide && s.tier === 'outer' && s.lane === lane,
  )!;
  const enemyInhib = RIFT_MAP_SPEC.structures.find(
    (s) => s.kind === 'inhibitor' && s.side === enemySide && s.lane === 'mid',
  )!;
  const playbook = createDefaultPlaybook(side);
  const isJungle = seatId[1] === '2';
  const scenarioSkill = (slot: keyof MutableHero['skills'], rank: number) => {
    const cap = spec.kit[slot].charges;
    return { rank, cooldownTicks: 0, ...(cap && { charges: cap, maxCharges: cap, rechargeTicks: 0 }) };
  };
  const makeSelf = (
    pos: Vec2,
    level: number,
    hpFrac: number,
    manaFrac: number,
    gold: number,
    overrides: Partial<MutableHero> = {},
  ): MutableHero => {
    const base = createHeroState(seatId, spec.slug, spec.baseStats);
    const isS16 = Boolean(spec.useLolNonlinearGrowth || spec.lolPatch);
    const maxHp = Math.round(base.maxHp + (level - 1) * 90);
    const type = spec.resourceType;
    const maxMana = type === 'none' ? 0 : type === 'energy' ? 200 : type === 'fury' || type === 'courage' ? 100 :
      type === 'ferocity' ? 4 : type === 'crimson_rush' ? 2 :
      type === 'ammo' ? base.maxMana : Math.round(base.maxMana + (level - 1) * 45);
    const mana = Math.max(0, Math.min(maxMana, Math.round(maxMana * manaFrac)));
    const qRank = Math.min(5, Math.max(1, Math.ceil(level / 3)));
    const wRank = Math.min(5, Math.max(1, Math.ceil((level - 1) / 4)));
    const eRank = Math.min(5, Math.max(1, Math.ceil((level - 2) / 5)));
    const rRank = level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0;
    return {
      ...base,
      ...(isS16 ? createS16SelfExtras(seatId) : {}),
      position: clampPos(pos.x, pos.y),
      level,
      maxHp,
      hp: Math.max(1, Math.min(maxHp, Math.round(maxHp * hpFrac))),
      maxMana,
      mana,
      ...(type && { resourceType: type, resource: mana, maxResource: maxMana, attackWindupTicks: 0 }),
      gold,
      skills: {
        Q: scenarioSkill('Q', qRank),
        W: scenarioSkill('W', wRank),
        E: scenarioSkill('E', eRank),
        R: scenarioSkill('R', rRank),
      },
      summoners: [
        { spell: 'flash', cooldownTicks: 0 },
        { spell: isJungle ? 'smite' : seatId[1] === '5' ? 'heal' : 'ignite', cooldownTicks: 0 },
      ],
      ...overrides,
    };
  };
  const makeAllies = (nearPos: Vec2, level: number, hpFrac = 0.8) =>
    allySeats.map((s, idx) => {
      const a = createHeroState(s, spec.slug, spec.baseStats);
      const maxHp = Math.round(a.maxHp + (level - 1) * 85);
      return {
        ...a,
        level,
        maxHp,
        hp: Math.max(1, Math.round(maxHp * hpFrac)),
        position: clampPos(nearPos.x - dir * (180 + idx * 90), nearPos.y + ((idx % 2) ? 160 : -160)),
      };
    });
  const makeEnemy = (enemySeat: SeatId, pos: Vec2, level: number, hpFrac: number, tick: number, bountyGold?: number) => {
    const maxHp = Math.round(620 + (level - 1) * 90);
    const maxMana = Math.round(320 + (level - 1) * 40);
    return {
      id: enemySeat,
      seatId: enemySeat,
      championId: spec.slug,
      position: clampPos(pos.x, pos.y),
      velocity: { x: -dir * 12, y: 0 },
      level,
      hp: Math.max(1, Math.round(maxHp * hpFrac)),
      maxHp,
      mana: Math.round(maxMana * 0.7),
      maxMana,
      shield: 0,
      ...(bountyGold !== undefined && { bountyGold }),
      observedCasts: [{ slot: 'Q' as const, tick: Math.max(0, tick - 20) }],
    };
  };
  const emptyComms = { activeContract: null, activeContracts: [], inbox: [], board: [], nextInitiationTick: 0 } as PlayerObservation['comms'];

  // 1. Fountain shopping branch (gold + partial inventory)
  const shopObs: PlayerObservation = {
    tick: 20,
    gameTimeSec: 1,
    self: makeSelf(ownFountain, 1, 1, 1, 3400, {
      inventory: [{ itemId: 'long_sword', cooldownTicks: 0 }, null, null, null, null, null],
    }),
    myHeroSpec: spec.kit,
    allies: makeAllies(ownFountain, 1, 1),
    playbook,
    comms: emptyComms,
    sense: {
      visibleEnemies: [],
      lastSeenEnemies: {},
      minions: [],
      structures: [],
      monsters: [],
      activeSkillshots: [],
      wards: [],
    },
  };

  // 2. Early laning + wave last-hit + trade + outer turret branch
  const laneSelfPos = clampPos(laneMid.x - dir * 160, laneMid.y - dir * 120);
  const laneEnemyPos = clampPos(laneMid.x + dir * 240, laneMid.y + dir * 140);
  const laneObs: PlayerObservation = {
    tick: 1200,
    gameTimeSec: 60,
    self: makeSelf(laneSelfPos, 3, 0.76, 0.72, 950, { cs: 12 }),
    myHeroSpec: spec.kit,
    allies: makeAllies(ownFountain, 3, 0.9),
    playbook,
    comms: emptyComms,
    sense: {
      visibleEnemies: [makeEnemy(mirrorSeat(seatId), laneEnemyPos, 3, 0.56, 1200)],
      lastSeenEnemies: {},
      minions: [
        {
          id: 'm-ally-1',
          position: clampPos(laneSelfPos.x + dir * 120, laneSelfPos.y + dir * 40),
          hp: 210,
          maxHp: 320,
          side,
          lane,
          kind: 'melee',
          velocity: { x: 0, y: 0 },
          targetId: 'm-enemy-1',
          incomingTowerDamagePerTick: 0,
          incomingMinionDamagePerTick: 4,
        },
        {
          id: 'm-enemy-1',
          position: clampPos(laneSelfPos.x + dir * 210, laneSelfPos.y + dir * 60),
          hp: 36,
          maxHp: 320,
          side: enemySide,
          lane,
          kind: 'melee',
          velocity: { x: 0, y: 0 },
          targetId: 'm-ally-1',
          incomingTowerDamagePerTick: 0,
          incomingMinionDamagePerTick: 6,
        },
        {
          id: 'm-enemy-2',
          position: clampPos(laneSelfPos.x + dir * 320, laneSelfPos.y + dir * 90),
          hp: 190,
          maxHp: 240,
          side: enemySide,
          lane,
          kind: 'ranged',
          velocity: { x: 0, y: 0 },
          targetId: 'm-ally-1',
          incomingTowerDamagePerTick: 0,
          incomingMinionDamagePerTick: 2,
        },
      ],
      structures: [
        {
          id: ownOuterTurret.id,
          kind: 'turret',
          side,
          tier: 'outer',
          lane,
          position: ownOuterTurret.position,
          hp: 4500,
          maxHp: 5000,
          platesRemaining: 5,
          aggroTargetId: null,
        },
        {
          id: enemyOuterTurret.id,
          kind: 'turret',
          side: enemySide,
          tier: 'outer',
          lane,
          position: enemyOuterTurret.position,
          hp: 4200,
          maxHp: 5000,
          platesRemaining: 5,
          aggroTargetId: null,
        },
      ],
      monsters: [],
      activeSkillshots: [],
      wards: [],
    },
  };

  // 3. Objective skirmish (Dragon + buff + incoming line & zone skillshots + pending PROPOSE)
  const pitSelfPos = clampPos(dragonCenter.x - dir * 240, dragonCenter.y + 120);
  const pitInitiator = allySeats[0]!;
  const pitProposal = {
    kind: 'PROPOSE' as const,
    intent: 'CONTEST_DRAGON' as const,
    targetId: 'dragon-1',
    rallyPos: dragonCenter,
    etaTicks: 40,
    invitedSeats: [seatId],
    needTag: 'BURST_FOLLOW' as const,
  };
  const objObs: PlayerObservation = {
    tick: 6400,
    gameTimeSec: 320,
    self: makeSelf(pitSelfPos, 6, 0.78, 0.68, 1200, {
      cs: 42,
      inventory: [
        { itemId: 'boots', cooldownTicks: 0 },
        { itemId: 'long_sword', cooldownTicks: 0 },
        null,
        null,
        null,
        null,
      ],
    }),
    myHeroSpec: spec.kit,
    allies: makeAllies(pitSelfPos, 6, 0.8),
    playbook,
    comms: (() => {
      const c = {
        proposalId: 'prop-smoke-1',
        initiator: pitInitiator,
        openedTick: 6400,
        request: pitProposal,
        responses: [],
        status: 'PENDING' as const,
      };
      return {
        nextInitiationTick: 6300,
        activeContract: c,
        activeContracts: [c],
        inbox: [{ from: pitInitiator, proposalId: 'prop-smoke-1', tick: 6400, operation: pitProposal }],
        board: [{ from: pitInitiator, proposalId: 'prop-smoke-1', tick: 6400, operation: pitProposal }],
      };
    })(),
    sense: {
      visibleEnemies: [
        makeEnemy(enemySeats[1]!, clampPos(dragonCenter.x + dir * 200, dragonCenter.y - 80), 6, 0.62, 6400),
        makeEnemy(enemySeats[2]!, clampPos(dragonCenter.x + dir * 320, dragonCenter.y + 140), 6, 0.72, 6400),
      ],
      lastSeenEnemies: {
        [enemySeats[0]!]: { position: laneMid, lastSeenTick: 6200, elapsedTicks: 200 },
      },
      minions: [],
      structures: [],
      monsters: [
        {
          id: 'dragon-1',
          kind: 'elemental_dragon',
          homeSide: null,
          position: dragonCenter,
          hp: 950,
          maxHp: 4500,
          respawnTicksRemaining: 0,
          element: 'infernal',
        },
        {
          id: 'buff-1',
          kind: 'blue_buff',
          homeSide: side,
          position: clampPos(pitSelfPos.x - dir * 500, pitSelfPos.y - 300),
          hp: 1200,
          maxHp: 1800,
          respawnTicksRemaining: 0,
        },
      ],
      activeSkillshots: [
        {
          id: 'shot-line-1',
          sourceId: enemySeats[2]!,
          side: enemySide,
          primitiveId: 'P03',
          position: clampPos(pitSelfPos.x + dir * 260, pitSelfPos.y),
          geometry: {
            shape: 'line',
            origin: clampPos(pitSelfPos.x + dir * 340, pitSelfPos.y),
            direction: { x: -dir, y: 0 },
            width: 70,
            range: 900,
          },
          velocity: { x: -dir * 80, y: 0 },
          ticksToImpact: 4,
          ticksToExpire: 10,
        },
        {
          id: 'shot-zone-1',
          sourceId: enemySeats[1]!,
          side: enemySide,
          primitiveId: 'P19',
          position: pitSelfPos,
          geometry: { shape: 'circle', center: pitSelfPos, radius: 180 },
          velocity: { x: 0, y: 0 },
          ticksToImpact: 2,
          ticksToExpire: 20,
        },
      ],
      wards: [
        {
          id: 'ward-1',
          side,
          owner: seatId,
          kind: 'stealth',
          position: dragonCenter,
          visionRadius: 900,
          ticksRemaining: 800,
        },
      ],
    },
  };

  // 4. Mid-game execute / teamfight focus-fire + LOCKED_CONTRACT branch
  const fightCenter = clampPos(7900, 7900);
  const tfProposal = {
    kind: 'PROPOSE' as const,
    intent: 'GANK' as const,
    targetId: enemySeats[3]!,
    rallyPos: fightCenter,
    etaTicks: 30,
    invitedSeats: [seatId],
  };
  const teamfightObs: PlayerObservation = {
    tick: 14000,
    gameTimeSec: 700,
    self: makeSelf(clampPos(fightCenter.x - dir * 180, fightCenter.y), 11, 0.66, 0.62, 1650, {
      cs: 96,
      kills: 2,
      assists: 4,
      inventory: [
        { itemId: 'lucidity_boots', cooldownTicks: 0 },
        { itemId: 'infinity_edge', cooldownTicks: 0 },
        { itemId: 'luden_echo', cooldownTicks: 0 },
        null,
        null,
        null,
      ],
    }),
    myHeroSpec: spec.kit,
    allies: makeAllies(fightCenter, 11, 0.72),
    playbook,
    comms: (() => {
      const c = {
        proposalId: 'prop-smoke-2',
        initiator: pitInitiator,
        openedTick: 13960,
        request: tfProposal,
        responses: [{ kind: 'ACK' as const, seatId, readyInTicks: 10, tick: 13970 }],
        status: 'LOCKED_CONTRACT' as const,
        lockedTick: 13970,
        executeTick: 14000,
      };
      return {
        nextInitiationTick: 13960,
        activeContract: c,
        activeContracts: [c],
        inbox: [],
        board: [],
      };
    })(),
    sense: {
      deadEnemies: 1,
      visibleEnemies: [
        makeEnemy(enemySeats[3]!, clampPos(fightCenter.x + dir * 120, fightCenter.y + 40), 11, 0.14, 14000, 450),
        makeEnemy(enemySeats[2]!, clampPos(fightCenter.x + dir * 260, fightCenter.y - 120), 11, 0.48, 14000),
        makeEnemy(enemySeats[0]!, clampPos(fightCenter.x + dir * 340, fightCenter.y + 180), 11, 0.84, 14000),
      ],
      lastSeenEnemies: {},
      minions: [],
      structures: [],
      monsters: [],
      activeSkillshots: [],
      wards: [],
    },
  };

  // 5. Low-HP turret-aggro survival + cleanse + active item branch
  const dangerPos = clampPos(enemyOuterTurret.position.x - dir * 320, enemyOuterTurret.position.y - dir * 200);
  const dangerObs: PlayerObservation = {
    tick: 18000,
    gameTimeSec: 900,
    self: makeSelf(dangerPos, 13, 0.15, 0.45, 2200, {
      cleanseable: true,
      summoners: [
        { spell: 'flash', cooldownTicks: 0 },
        { spell: 'cleanse', cooldownTicks: 0 },
      ],
      inventory: [
        { itemId: 'mercury_treads', cooldownTicks: 0 },
        { itemId: 'zhonya_hourglass', cooldownTicks: 0 },
        { itemId: 'locket', cooldownTicks: 0 },
        { itemId: 'redemption', cooldownTicks: 0 },
        null,
        null,
      ],
    }),
    myHeroSpec: spec.kit,
    allies: makeAllies(ownFountain, 13, 0.8),
    playbook,
    comms: emptyComms,
    sense: {
      visibleEnemies: [
        makeEnemy(enemySeats[1]!, clampPos(dangerPos.x + dir * 180, dangerPos.y + 60), 13, 0.72, 18000),
        makeEnemy(enemySeats[2]!, clampPos(dangerPos.x + dir * 280, dangerPos.y - 100), 13, 0.65, 18000),
      ],
      lastSeenEnemies: {},
      minions: [],
      structures: [
        {
          id: enemyOuterTurret.id,
          kind: 'turret',
          side: enemySide,
          tier: 'outer',
          lane,
          position: enemyOuterTurret.position,
          hp: 2600,
          maxHp: 5000,
          platesRemaining: 0,
          aggroTargetId: seatId,
        },
      ],
      monsters: [],
      activeSkillshots: [
        {
          id: 'shot-danger-1',
          sourceId: enemySeats[2]!,
          side: enemySide,
          primitiveId: 'P03',
          position: clampPos(dangerPos.x + dir * 160, dangerPos.y),
          geometry: {
            shape: 'line',
            origin: clampPos(dangerPos.x + dir * 260, dangerPos.y),
            direction: { x: -dir, y: 0 },
            width: 65,
            range: 850,
          },
          velocity: { x: -dir * 85, y: 0 },
          ticksToImpact: 2,
          ticksToExpire: 6,
        },
      ],
      wards: [],
    },
  };

  // 6. Late-game Baron siege / Nexus closing branch
  const siegePos = clampPos(enemyNexusPos.x - dir * 680, enemyNexusPos.y - dir * 680);
  const siegeObs: PlayerObservation = {
    tick: 28000,
    gameTimeSec: 1400,
    self: makeSelf(siegePos, 16, 0.86, 0.75, 3800, {
      cs: 185,
      kills: 6,
      assists: 9,
      inventory: [
        { itemId: 'plated_steelcaps', cooldownTicks: 0 },
        { itemId: 'ghostblade', cooldownTicks: 0 },
        { itemId: 'black_cleaver', cooldownTicks: 0 },
        { itemId: 'gargoyle_plate', cooldownTicks: 0 },
        { itemId: 'redemption', cooldownTicks: 0 },
        null,
      ],
    }),
    myHeroSpec: spec.kit,
    allies: makeAllies(siegePos, 16, 0.82),
    playbook,
    comms: emptyComms,
    sense: {
      deadEnemies: 3,
      alliedSiegeBuff: true,
      visibleEnemies: [
        makeEnemy(enemySeats[4]!, clampPos(enemyNexusPos.x - dir * 260, enemyNexusPos.y - dir * 260), 15, 0.52, 28000),
      ],
      lastSeenEnemies: {},
      minions: [
        {
          id: 'm-siege-1',
          position: clampPos(enemyNexusPos.x - dir * 420, enemyNexusPos.y - dir * 420),
          hp: 950,
          maxHp: 1100,
          side,
          lane: 'mid',
          kind: 'super',
          velocity: { x: 0, y: 0 },
          targetId: enemySide + '-nexus',
          incomingTowerDamagePerTick: 0,
          incomingMinionDamagePerTick: 0,
        },
      ],
      structures: [
        {
          id: enemyInhib.id,
          kind: 'inhibitor',
          side: enemySide,
          lane: 'mid',
          position: enemyInhib.position,
          hp: 400,
          maxHp: 4000,
          respawnTicksRemaining: 0,
        },
        {
          id: enemySide + '-nexus',
          kind: 'nexus',
          side: enemySide,
          position: enemyNexusPos,
          hp: 1800,
          maxHp: 5500,
        },
      ],
      monsters: [],
      activeSkillshots: [],
      wards: [],
    },
  };

  const isS16 = Boolean(spec.useLolNonlinearGrowth || spec.lolPatch);
  const attachS16Sense = (obs: PlayerObservation): PlayerObservation =>
    isS16 ? { ...obs, sense: { ...createS16SenseExtras(enemySide, spec.slug), ...obs.sense } } : obs;

  return [
    { name: 'fountain_shop', observation: attachS16Sense(shopObs) },
    { name: 'early_lane', observation: attachS16Sense(laneObs) },
    { name: 'objective_skirmish', observation: attachS16Sense(objObs) },
    { name: 'teamfight_execute', observation: attachS16Sense(teamfightObs) },
    { name: 'low_hp_danger', observation: attachS16Sense(dangerObs) },
    { name: 'late_siege', observation: attachS16Sense(siegeObs) },
  ];
}

export interface MultiHeroSmokeOptions {
  seatId?: SeatId;
  includeSwappedSide?: boolean;
  observe?: (scenario: string, step: SeatStep) => void;
}

export interface MultiHeroSmokeResult {
  ok: boolean;
  testedChampions: number;
  ticks: number;
  championId?: string;
  seatId?: SeatId;
  scenario?: string;
  fault?: SeatStep;
}

export function smokeTestWorkspaceScenarios(
  workspace: SeatWorkspace | WorkspaceFiles,
  champions: readonly LolChampionSpec[],
  options: MultiHeroSmokeOptions = {},
): MultiHeroSmokeResult {
  const baseSeat: SeatId = options.seatId ?? 'B1';
  const includeSwapped = options.includeSwappedSide !== false;
  let totalTicks = 0;
  let testedChampions = 0;

  for (let i = 0; i < champions.length; i++) {
    const spec = champions[i]!;
    const testSeat: SeatId = includeSwapped && i % 2 === 1 ? mirrorSeat(baseSeat) : baseSeat;
    const frames = createScenarioObservations(spec, testSeat);
    const runtime = new SeatRuntime(workspace);
    const firstObs = frames[0]!.observation;
    const init: MatchInitContext = {
      matchId: `smoke-${spec.slug}-${testSeat}`,
      seatId: testSeat,
      championId: spec.slug,
      myHeroSpec: spec.kit,
      playbook: firstObs.playbook,
      roster: createSmokeRoster(spec),
    };
    try {
      const load = runtime.onMatchStart(init, champions);
      if (load.faultKind) {
        return {
          ok: false,
          testedChampions,
          ticks: 0,
          championId: spec.slug,
          seatId: testSeat,
          scenario: 'onMatchStart',
          fault: load,
        };
      }
      for (const frame of frames) {
        const helpers = createSdkHelpers(frame.observation, champions);
        const result = runtime.onTick({ ...frame.observation, ...helpers });
        options.observe?.(frame.name,result);
        totalTicks++;
        if (result.faultKind) {
          return {
            ok: false,
            testedChampions,
            ticks: frame.observation.tick,
            championId: spec.slug,
            seatId: testSeat,
            scenario: frame.name,
            fault: result,
          };
        }
      }
      testedChampions++;
    } finally {
      void runtime.close();
    }
  }
  return { ok: true, testedChampions, ticks: totalTicks };
}
