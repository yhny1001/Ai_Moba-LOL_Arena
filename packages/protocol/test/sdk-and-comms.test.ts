import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ActiveContractSchema, COMMS_COOLDOWN_TICKS, COMMS_RESPONSE_WINDOW_TICKS, CommsOperationSchema,
  consumesInitiationCooldown, ContractStateSchema, ITEM_CATALOG, MatchRosterEntrySchema, MatchInitContextSchema, MinionStateSchema, MonsterCampStateSchema,
  PlayerObservationSchema, SEAT_CPU_BUDGET_MS, SelfHeroStateSchema, SkillshotEntitySchema, StructureStateSchema,
  TickActionSchema, TickContextSchema, TICK_DURATION_MS, TICK_RATE_HZ, VisibleEnemyStateSchema, WardStateSchema,
} from '../src/index.js';
import type { CommsOperation, ItemId, TickContext } from '../src/index.js';
import { kit, observation, playbook, selfHero } from './fixtures.js';

const position = { x: 6000, y: 5000 };
const propose = { kind: 'PROPOSE', intent: 'GANK', rallyPos: position, etaTicks: 40, invitedSeats: ['B2', 'B3'], needTag: 'HARD_CC' } as const;
const sos = { kind: 'SOS', threatId: 'red-assassin' } as const;
const ack = { kind: 'ACK', proposalId: 'p1', readyInTicks: 0 } as const;
const reject = { kind: 'REJECT', proposalId: 'p1', reason: 'LOW_HP_MP' } as const;
const pending = { status: 'PENDING', proposalId: 'p1', initiator: 'B1', openedTick: 100, request: propose, responses: [] } as const;
const accepted = { kind: 'ACK', seatId: 'B2', tick: 130, readyInTicks: 7 } as const;
const refusal = { kind: 'REJECT', seatId: 'B3', tick: 110, reason: 'WAVE_TRAPPED' } as const;

const counter = { kind: 'COUNTER', proposalId: 'p1', intent: 'CONTEST_HERALD', rallyPos: position, etaTicks: 20, targetId: 'herald' } as const;
const pings = [
  { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: 'R3' },
  { kind: 'PING', pingKind: 'SUMMONER_DOWN', seatId: 'R4', spell: 'flash', estReadyTick: 6000 },
  { kind: 'PING', pingKind: 'DANGER', pos: position },
  { kind: 'PING', pingKind: 'ON_MY_WAY', pos: position, etaTicks: 30 },
  { kind: 'PING', pingKind: 'RETREAT', pos: position },
  { kind: 'PING', pingKind: 'RETREAT' },
  { kind: 'PING', pingKind: 'VISION_HERE', pos: position },
  { kind: 'PING', pingKind: 'PLAN', intent: 'SPLIT_PUSH', targetPos: position, targetId: 'red-top-outer', etaTicks: 50 },
  { kind: 'PING', pingKind: 'ASSIST_ME', targetId: 'blue-mid-outer' },
] as const;

describe('team signalling contracts', () => {
  it('charges initiation only, supports all four operations and the exact timing budget', () => {
    expect([TICK_RATE_HZ, TICK_DURATION_MS, SEAT_CPU_BUDGET_MS]).toEqual([20, 50, 8]);
    expect([COMMS_COOLDOWN_TICKS, COMMS_RESPONSE_WINDOW_TICKS]).toEqual([60, 30]);
    const ops: CommsOperation[] = [propose, sos, ack, reject, counter, ...pings];
    expect(ops.map(consumesInitiationCooldown)).toEqual([true, true, false, false, true, ...pings.map(() => false)]);
    for (const op of ops) expect(CommsOperationSchema.parse(op)).toEqual(op);
    for (const invalid of [
      { ...propose, invitedSeats: [] }, { ...propose, invitedSeats: ['B2', 'B2'] }, { ...propose, invitedSeats: ['R1', 'B2'] },
      { ...propose, invitedSeats: ['B1', 'B2', 'B3', 'B4', 'B5'] }, { ...propose, etaTicks: -1 },
      { ...ack, readyInTicks: 0.5 }, { ...reject, reason: 'MAYBE' }, { ...sos, threatId: '' },
      { ...counter, proposalId: '' }, { ...counter, etaTicks: -1 },
      { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: 'R3', extra: 1 },
      { kind: 'PING', pingKind: 'DANGER', pos: { x: -1, y: 0 } },
    ]) expect(CommsOperationSchema.safeParse(invalid).success).toBe(false);
  });
  it.each([
    ['CROSS_MAP_SYNC', 'GLOBAL_ARRIVAL'], ['WOMBO_ENGAGE', 'KNOCKUP_CHAIN'],
    ['PEEL_CARRY', 'BALL_OR_BUFF_DELIVERY'], ['BAIT_TRAP', 'STACK_MARK'],
  ])('accepts tactic %s and requires a friendly anchor', (tactic, needTag) => {
    const request = { ...propose, tactic, needTag, anchorSeat: 'B4' };
    expect(CommsOperationSchema.parse(request)).toEqual(request);
    expect(ActiveContractSchema.parse({ ...pending, request }).request).toEqual(request);
    const hostile = { ...request, anchorSeat: 'R4' };
    expect(CommsOperationSchema.safeParse(hostile).success).toBe(false);
    expect(ContractStateSchema.safeParse({ ...pending, request: hostile }).success).toBe(false);
  });
  it('locks at the first invited ACK, including at tick +30 and in a rescue contract', () => {
    const locked = { ...pending, status: 'LOCKED_CONTRACT', responses: [refusal, accepted], lockedTick: 130, executeTick: 140 };
    expect(ContractStateSchema.safeParse(pending).success).toBe(true);
    expect(ActiveContractSchema.safeParse(locked).success).toBe(true);
    expect(ActiveContractSchema.safeParse({ ...locked, request: { ...sos, invitedSeats: ['B2', 'B3'] } }).success).toBe(true);
    for (const invalid of [
      { ...locked, lockedTick: 131 }, { ...locked, responses: [] }, { ...locked, executeTick: 129 }, { ...locked, executeTick: 136 },
      { ...locked, responses: [{ ...accepted, tick: 100 }] }, { ...locked, responses: [{ ...accepted, tick: 131 }] },
      { ...locked, responses: [{ ...accepted, seatId: 'B4' }] }, { ...locked, responses: [accepted, accepted] },
      { ...pending, responses: [accepted] }, { ...pending, initiator: 'R1' }, { ...pending, initiator: 'B3' },
    ]) expect(ContractStateSchema.safeParse(invalid).success).toBe(false);
  });
  it('aborts on unanimous rejection or an unanswered deadline', () => {
    const aborted = { ...pending, status: 'ABORTED', abortedTick: 115, reason: 'ALL_REJECTED',
      responses: [refusal, { ...refusal, seatId: 'B2', tick: 115 }] };
    const expired = { ...pending, status: 'ABORTED', reason: 'TIMEOUT', abortedTick: 130, responses: [refusal] };
    expect(ContractStateSchema.safeParse(aborted).success).toBe(true);
    expect(ContractStateSchema.safeParse(expired).success).toBe(true);
    for (const invalid of [{ ...aborted, responses: [refusal] }, { ...expired, abortedTick: 129 }, { ...expired, responses: [accepted] }])
      expect(ContractStateSchema.safeParse(invalid).success).toBe(false);
    expect(ActiveContractSchema.safeParse(aborted).success).toBe(false);
  });
});

describe('seat-facing SDK', () => {
  it('accepts simultaneous action domains and the idle empty operation', () => {
    const action = { move: { mode: 'path_to', target: position, kiteKeepDistance: 125 },
      cast: { slot: 'Q', targetPos: position }, shopOp: { op: 'sell', slotIndex: 5 }, commsOp: propose, intentTag: '绕兵线出钩' };
    expect(TickActionSchema.parse(action)).toEqual(action);
    for (const valid of [{}, { move: { mode: 'stop' } }, { move: { mode: 'recall' } }, { move: { mode: 'step_dir', dir: { x: -20, y: 0 } } },
      { shopOp: { op: 'buy', itemId: 'boots' } }, { intentTag: '弦'.repeat(32) }]) expect(TickActionSchema.safeParse(valid).success).toBe(true);
    for (const invalid of [
      { ...action, shopOp: { op: 'sell', slotIndex: 6 } }, { ...action, intentTag: 'x'.repeat(33) }, { ...action, intentTag: 'a\nb' },
      { ...action, move: { mode: 'recall', target: position } }, { cast: { slot: 'COACH' } }, { shopOp: { op: 'buy', itemId: 'missing' } },
      { ...action, move: { mode: 'path_to', target: { x: -1, y: 1 } } }, { coachCommand: 'focus_mid' },
    ]) expect(TickActionSchema.safeParse(invalid).success).toBe(false);
  });
  it('distinguishes own cooldowns, inventory and windups from visible enemy observations', () => {
    const self = selfHero('B1');
    expect(SelfHeroStateSchema.safeParse(self).success).toBe(true);
    for (const invalid of [{ ...self, inventory: [] }, { ...self, mana: 251 }, { ...self, skills: { ...self.skills, R: { rank: 4, cooldownTicks: 0 } } }])
      expect(SelfHeroStateSchema.safeParse(invalid).success).toBe(false);
    const enemy = { id: 'hero-r1', seatId: 'R1', championId: 'enemy', level: 3, hp: 10, maxHp: 50, mana: 20, maxMana: 20,
      shield: 0, position, velocity: { x: -4, y: 0 }, observedCasts: [{ slot: 'R', tick: 1 }] };
    expect(VisibleEnemyStateSchema.safeParse(enemy).success).toBe(true);
    const status = { stunnedTicks: 0, rootedTicks: 2, silencedTicks: 3, suppressedTicks: 4, tauntedTicks: 5,
      charmedTicks: 6, fearedTicks: 7, polymorphedTicks: 8, stasisTicks: 9, nearsightedTicks: 10, grounded: true };
    expect(VisibleEnemyStateSchema.parse({ ...enemy, ...status })).toEqual({ ...enemy, ...status });
    for (const field of Object.keys(status))
      expect(VisibleEnemyStateSchema.safeParse({ ...enemy, [field]: -1 }).success).toBe(false);
    expect(VisibleEnemyStateSchema.safeParse({ ...enemy, skills: self.skills }).success).toBe(false);
    const obs = observation();
    expect(PlayerObservationSchema.safeParse({ ...obs, sense: { ...obs.sense, visibleEnemies: [enemy] } }).success).toBe(true);
    expect(PlayerObservationSchema.safeParse({ ...obs, sense: { ...obs.sense, visibleEnemies: [{ ...enemy, seatId: 'R2' }] } }).success).toBe(false);
  });
  it('accepts public kit metadata alongside legacy roster entries', () => {
    const entry = { seatId: 'B1', championId: 'test', class: 'Mage', attackRange: 525, damageType: 'magic', resourceType: 'mana' };
    const detailed = { ...entry, powerSpike: 'mid', archetype: 'control_orb', kit };
    expect(MatchRosterEntrySchema.parse(entry)).toEqual(entry);
    expect(MatchRosterEntrySchema.parse(detailed)).toEqual(detailed);
    expect(MatchRosterEntrySchema.parse({ ...detailed, summoners: ['flash', 'teleport'] })).toEqual({ ...detailed, summoners: ['flash', 'teleport'] });
    expect(MatchRosterEntrySchema.safeParse({ ...detailed, summoners: ['flash', 'flash'] }).success).toBe(false);
    expect(MatchRosterEntrySchema.safeParse({ ...detailed, kit: {} }).success).toBe(false);
  });
  it('round-trips Baron duration, witnessed summoner casts and turret heat alongside legacy observations', () => {
    const self = { ...selfHero('B1'), baronBuffTicksRemaining: 80 };
    expect(SelfHeroStateSchema.parse(self)).toEqual(self);
    expect(SelfHeroStateSchema.safeParse({ ...self, baronBuffTicksRemaining: -1 }).success).toBe(false);
    const enemy = { id: 'hero-r1', seatId: 'R1', championId: 'enemy', level: 3, hp: 10, maxHp: 50,
      mana: 20, maxMana: 20, shield: 0, position, velocity: { x: 0, y: 0 } };
    const casts = [{ slot: 'R', tick: 1 }, { slot: 'SUMMONER_2', tick: 2, summonerSpell: 'flash' }];
    expect(VisibleEnemyStateSchema.parse({ ...enemy, observedCasts: casts }).observedCasts).toEqual(casts);
    expect(VisibleEnemyStateSchema.safeParse({ ...enemy, observedCasts: [{ ...casts[1], summonerSpell: 'unknown' }] }).success).toBe(false);
    const tower = { id: 'red-mid-outer', kind: 'turret', tier: 'outer', lane: 'mid', side: 'red',
      position, hp: 1500, maxHp: 3000, aggroTargetId: 'hero-b1', platesRemaining: 2 };
    expect(StructureStateSchema.parse({ ...tower, towerHeatStacks: 3 })).toEqual({ ...tower, towerHeatStacks: 3 });
    for (const towerHeatStacks of [-1, 4]) expect(StructureStateSchema.safeParse({ ...tower, towerHeatStacks }).success).toBe(false);
  });
  it('validates the filtered team, clock, last sighting, bootstrap context and callable helpers', () => {
    const obs = observation();
    const helpers: Pick<TickContext, 'nav' | 'math' | 'shop'> = {
      nav: { findPath: (from, to) => [from, to], isWalkable: () => true, isBrush: () => false },
      math: { predictIntercept: () => null, isBlockedByMinion: () => false, estimateDamage: () => 0 },
      shop: { getItem: (id: ItemId) => ITEM_CATALOG[id], goldNeeded: () => 0, buildPath: id => ITEM_CATALOG[id].recipe },
    };
    expectTypeOf(TickContextSchema.parse({ ...obs, ...helpers })).toMatchTypeOf<TickContext>();
    expect(TickContextSchema.safeParse({ ...obs, ...helpers, shop: { ...helpers.shop, getItem: 1 } }).success).toBe(false);
    const tactics = { heroSpec: () => null, ccLockTicks: () => 0, stasisTicks: () => 0,
      alliedMarksOn: () => [] } satisfies NonNullable<TickContext['tactics']>;
    expect(TickContextSchema.safeParse({ ...obs, ...helpers, tactics }).success).toBe(true);
    for (const invalid of [
      { ...tactics, heroSpec: 1 },
      { ...tactics, synergyWith: () => null },
      { ...tactics, waveStatus: () => null },
      { ...tactics, privateState: () => obs },
      {},
    ])
      expect(TickContextSchema.safeParse({ ...obs, ...helpers, tactics: invalid }).success).toBe(false);
    expect(PlayerObservationSchema.parse(obs)).toEqual(obs);
    expect(MatchInitContextSchema.safeParse({ matchId: 'm', seatId: 'B1', championId: 'test', myHeroSpec: kit, playbook: playbook('blue') }).success).toBe(true);
    for (const invalid of [{ ...obs, tick: 3 }, { ...obs, allies: Array(4).fill(selfHero('B2')) }, { ...obs, allies: [...obs.allies.slice(1), selfHero('R1')] },
      { ...obs, playbook: playbook('red') }, { ...obs, sense: { ...obs.sense, lastSeenEnemies: { R2: { position, lastSeenTick: 2, elapsedTicks: 1 } } } },
      { ...obs, comms: { ...obs.comms, activeContract: pending } },
      { ...obs, comms: { ...obs.comms, activeContracts: [pending] } },
      { ...obs, comms: { ...obs.comms, inbox: [{ from: 'R4', proposalId: 'p1', tick: 2, operation: sos }] } },
      { ...obs, comms: { ...obs.comms, board: [{ from: 'R4', proposalId: 'p1', tick: 2, operation: sos }] } },
      { ...obs, tick: 250, gameTimeSec: 12.5, comms: { ...obs.comms, board: [{ from: 'B2', proposalId: 'ping-1', tick: 1, operation: pings[0] }] } },
    ]) expect(PlayerObservationSchema.safeParse(invalid).success).toBe(false);
    expect(PlayerObservationSchema.safeParse({
      ...obs, tick: 1000, gameTimeSec: 50,
      sense: { ...obs.sense, lastSeenEnemies: {} },
      comms: { ...obs.comms, board: [{ from: 'B2', proposalId: 'ping-plan', tick: 1, operation: pings[7] }] },
    }).success).toBe(true);
    expect(PlayerObservationSchema.safeParse({
      ...obs, tick: 1202, gameTimeSec: 60.1,
      sense: { ...obs.sense, lastSeenEnemies: {} },
      comms: { ...obs.comms, board: [{ from: 'B2', proposalId: 'ping-plan', tick: 1, operation: pings[7] }] },
    }).success).toBe(false);
  });
  it('checks minion focus, lane turret plates, objective clocks, skillshot geometry and ward ownership', () => {
    const minion = { id: 'm1', kind: 'siege', side: 'blue', lane: 'mid', position, hp: 200, maxHp: 250,
      velocity: { x: 1, y: 0 }, targetId: 'r1', incomingTowerDamagePerTick: 15, incomingMinionDamagePerTick: 3 };
    const tower = { id: 'blue-mid-outer', kind: 'turret', side: 'blue', tier: 'outer', lane: 'mid',
      position, hp: 3000, maxHp: 3000, platesRemaining: 5, aggroTargetId: 'm1' };
    const shot = { id: 's1', sourceId: 'B1', side: 'blue', primitiveId: 'P04', position,
      geometry: { shape: 'circle', center: position, radius: 300 }, velocity: { x: 0, y: 0 }, ticksToImpact: 10, ticksToExpire: 10 };
    const ward = { id: 'w', side: 'red', owner: 'R1', kind: 'control', position, visionRadius: 1500, ticksRemaining: null };
    const camp = { id: 'baron-pit', position, kind: 'herald', homeSide: null, hp: null, maxHp: null, respawnTicksRemaining: 100 };
    for (const [schema, good, bad] of [
      [MinionStateSchema, minion, { ...minion, incomingTowerDamagePerTick: -3 }],
      [StructureStateSchema, tower, { ...tower, tier: 'nexus', lane: null }],
      [StructureStateSchema, { ...tower, tier: 'inner' }, { ...tower, tier: 'inner', lane: null }],
      [StructureStateSchema, { ...tower, tier: 'inhibitor' }, { ...tower, platesRemaining: 6 }],
      [SkillshotEntitySchema, shot, { ...shot, ticksToExpire: 9 }],
      [WardStateSchema, ward, { ...ward, owner: 'B1' }], [MonsterCampStateSchema, camp, { ...camp, respawnTicksRemaining: -1 }],
      [MonsterCampStateSchema, camp, { ...camp, hp: 10, maxHp: 5 }], [MonsterCampStateSchema, camp, { ...camp, kind: 'wolves' }],
    ] as const) {
      expect(schema.safeParse(good).success).toBe(true); expect(schema.safeParse(bad).success).toBe(false);
    }
  });
});
