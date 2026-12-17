import { describe, expect, it } from 'vitest';
import { ITEM_CATALOG, PlayerObservationSchema, RIFT_MAP_SPEC, SKILL_SLOTS, sideOf } from '@arena/protocol';
import { arena } from '../../rift-sim/test/fixtures.js';
import type { ItemId, SeatId } from '@arena/protocol';
import { SeatRuntime, WORKSPACE_TEMPLATES, createSdkHelpers, createSmokeObservation } from '../src/index.js';

function fixture(seat: SeatId = 'B1') {
  const obs = PlayerObservationSchema.parse(createSmokeObservation(seat));
  delete obs.playbook.seatDirectives[seat]!.recommendedCounterStat;
  obs.self.attackWindupTicks = 0;
  return obs;
}
type Fixture = ReturnType<typeof fixture>;
const run = (vm: SeatRuntime, obs: Fixture) => {
  const step = vm.onTick({...obs,...createSdkHelpers(obs)});
  expect(step.error).toBeUndefined();
  return step.action;
};
function fight(seat: SeatId = 'B1') {
  const obs = fixture(seat);
  obs.tick = 18000;
  obs.self.position = { x: 8000, y: 8000 };
  obs.allies[0]!.position = { x: 8200, y: 8000 };
  obs.sense.visibleEnemies = [{ ...obs.self, id: 'R3', seatId: 'R3', observedCasts: [],
    position: { x: 8900, y: 8000 }, velocity: { x: 0, y: 10 } }];
  obs.sense.minions = [{ id: 'wave', side: 'red', lane: 'top', kind: 'ranged', hp: 350, maxHp: 350,
    position: { x: 8100, y: 8200 }, velocity: { x: 0, y: 0 }, targetId: null,
    incomingTowerDamagePerTick: 2, incomingMinionDamagePerTick: 1 }];
  return obs;
}

const paths: { seat: SeatId; range: number; ad: boolean; assassin?: boolean; starter: ItemId; build: ItemId[] }[] = [
  { seat: 'R5', range: 140, ad: false, starter: 'ruby_crystal',
    build: ['mercury_treads','locket','redemption','thornmail','force_of_nature','gargoyle_plate'] },
  { seat: 'B5', range: 510, ad: true, starter: 'ruby_crystal',
    build: ['lucidity_boots','redemption','locket','ardent_censer','chemtech_putrifier','rylai_scepter'] },
  { seat: 'R3', range: 500, ad: false, starter: 'amp_tome',
    build: ['luden_echo','sorcerer_shoes','zhonya_hourglass','deathcap','void_staff','liandry_mask'] },
  { seat: 'B1', range: 160, ad: false, starter: 'ruby_crystal',
    build: ['sunfire_aegis','plated_steelcaps','thornmail','force_of_nature','randuin_omen','gargoyle_plate'] },
  { seat: 'B4', range: 550, ad: true, starter: 'long_sword',
    build: ['ruined_blade','berserker_greaves','infinity_edge','lord_dominiks_regards','bloodthirster','guardian_angel'] },
  { seat: 'R2', range: 150, ad: true, assassin: true, starter: 'long_sword',
    build: ['ghostblade','lucidity_boots','axiom_arc','serylda_grudge','edge_of_night','guardian_angel'] },
  { seat: 'B1', range: 175, ad: true, starter: 'long_sword',
    build: ['trinity_force','plated_steelcaps','black_cleaver','sterak_gage','death_dance','guardian_angel'] },
];
describe.each(['v0_starter', 'pro_tactician'] as const)('%s', template => {
  it('holds a tower freeze for a last hit, zones with a stacked wave and breaks heavy minion aggro', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight();
    obs.tick = 4000; obs.sense.monsters = [];
    const wave = obs.sense.minions[0]!, enemy = obs.sense.visibleEnemies[0]!;
    const turret = {x: 7100, y: 8000};
    obs.sense.structures = [{id:'blue-top-outer', kind:'turret', side:'blue', lane:'top', tier:'outer',
      position:turret, hp:9000, maxHp:12000, aggroTargetId:null, platesRemaining:5}];
    for (let i = 0; i < 5; i++) obs.sense.minions.push({...wave, id:'ally-'+i, side:'blue'});
    try {
      for (const posture of ['freeze_near_tower','safe_farm'] as const) {
        obs.playbook.seatDirectives.B1!.laningPosture = posture;
        expect(run(vm,obs)).toMatchObject({intentTag:'塔前控线',move:{mode:'stop'}});
        expect(run(vm,obs).cast).toBeUndefined();
      }
      wave.hp = 1;
      expect(run(vm,obs).cast).toEqual({slot:'AA',targetUnitId:wave.id});
      wave.hp = wave.maxHp;
      obs.playbook.seatDirectives.B1!.laningPosture = 'aggressive_trade';
      enemy.position.x = 8750;
      expect(run(vm,obs).move).toEqual({mode:'path_to',target:enemy.position});
      enemy.position.x = 8300;
      expect(run(vm,obs).cast).toEqual({slot:'AA',targetUnitId:enemy.id});
      wave.targetId = obs.self.id;
      obs.sense.minions.push({...wave,id:'aggro-2'}, {...wave,id:'aggro-3'});
      expect(run(vm,obs).move).toEqual({mode:'path_to',target:turret});
    } finally { void vm.close(); }
  });

  it('slow-pushes a lead, clears the last defenders at the outer turret, then attacks the plates', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight();
    obs.tick = 1200; obs.sense.monsters = []; obs.sense.visibleEnemies = []; obs.sense.structures = [];
    const wave = obs.sense.minions[0]!;
    const tower = RIFT_MAP_SPEC.structures.find(s => s.id === 'red-top-outer')!;
    for (let i = 0; i < 4; i++) obs.sense.minions.push({...wave, id:'ally-'+i, side:'blue'});
    try {
      expect(run(vm,obs).intentTag).toBe('囤积兵线');
      const pos = {x:tower.position.x-480, y:tower.position.y};
      obs.self.position = pos;
      for (const m of obs.sense.minions) m.position = pos;
      obs.sense.structures = [{id:tower.id, kind:'turret', side:'red', lane:'top', tier:'outer',
        position:tower.position, hp:10000, maxHp:12000, aggroTargetId:'ally-0', platesRemaining:5}];
      expect(run(vm,obs).intentTag).toBe('推兵进塔');
      obs.sense.minions.shift();
      expect(run(vm,obs)).toMatchObject({intentTag:'压制塔皮',cast:{slot:'AA',targetUnitId:tower.id}});
    } finally { void vm.close(); }
  });

  it('leaves the fountain and stays on the map with six slots and an unaffordable last upgrade', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight('B3');
    obs.sense.visibleEnemies = []; obs.sense.minions = []; obs.sense.monsters = [];
    obs.self.hp = obs.self.maxHp; obs.self.mana = obs.self.maxMana; obs.self.gold = 1600;
    obs.self.stats.attackRange = 550;
    for (const slot of SKILL_SLOTS) {
      const p = obs.myHeroSpec[slot].primitives[0]!;
      if (p.id === 'P01') p.damage.attackDamageBps = 0;
    }
    obs.self.inventory = ['luden_echo','sorcerer_shoes','zhonya_hourglass','deathcap','void_staff','blasting_wand']
      .map(id => ({itemId:id,cooldownTicks:0})) as typeof obs.self.inventory;
    try {
      obs.self.position = { ...RIFT_MAP_SPEC.bases.blue.fountain.center };
      expect(run(vm,obs).shopOp).toBeUndefined();
      obs.self.position = { x: 6000, y: 6000 };
      expect(run(vm,obs).move?.mode).not.toBe('recall');
    } finally { void vm.close(); }
  });
  it('keeps attacking in an even teamfight and resumes after recovering from a disengage', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight('B4');
    obs.sense.minions = []; obs.sense.structures = []; obs.sense.monsters = [];
    for (const a of obs.allies) a.position = { x: 1400, y: 1400 };
    obs.allies[0]!.position = { x: 8090, y: 8000 };
    const enemy = obs.sense.visibleEnemies[0]!;
    enemy.position = { x: 8240, y: 8000 };
    obs.sense.visibleEnemies.push({ ...enemy, id: 'R4', seatId: 'R4', position: { x: 8400, y: 8000 } });
    const setHealth = (ratio: number) => { obs.self.hp = Math.floor(obs.self.maxHp * ratio); };
    try {
      setHealth(0.65);
      expect(run(vm, obs).intentTag).toBe('集火英雄');
      obs.tick++; obs.self.attackCooldownTicks = 12;
      expect(run(vm, obs).intentTag).toBe('集火英雄');
      setHealth(0.18); obs.tick++;
      expect(run(vm, obs).intentTag).toBe('脱战补给');
      setHealth(0.43); obs.tick++;
      expect(run(vm, obs).intentTag).toBe('集火英雄');
      setHealth(0.18); enemy.hp = Math.floor(enemy.maxHp * 0.24); obs.tick++;
      expect(run(vm, obs).intentTag).toBe('集火英雄');
      obs.sense.structures.push({ id: 'red-mid-outer', kind: 'turret', side: 'red', tier: 'outer', lane: 'mid',
        position: { x: 7250, y: 8000 }, hp: 4000, maxHp: 4000, platesRemaining: 2, aggroTargetId: obs.self.id });
      obs.tick++;
      const retreat = run(vm, obs);
      expect(retreat.intentTag).toBe('脱战补给');
      expect(retreat.cast?.targetUnitId).not.toBe(enemy.id);
    } finally { void vm.close(); }
  });
  it('retreats to its lane turret while threatened and recalls after breaking contact', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight('B4');
    obs.tick = 5000;
    const position = { x: 6400, y: 6500 };
    obs.sense.structures = [{ id: 'blue-bot-outer', kind: 'turret', side: 'blue', tier: 'outer', lane: 'bot',
      position, hp: 8000, maxHp: 12000, platesRemaining: 4, aggroTargetId: null }];
    obs.self.hp = Math.floor(obs.self.maxHp * 0.24);
    obs.self.inventory[0] = { itemId: 'locket', cooldownTicks: 0 };
    try {
      expect(run(vm, obs)).toMatchObject({ move: { mode: 'path_to', target: position },
        cast: { slot: 'ITEM_ACTIVE', targetUnitId: 'locket' } });
      obs.sense.visibleEnemies = [];
      const minion = obs.sense.minions[0]!;
      minion.lane = 'mid'; minion.targetId = obs.self.id;
      expect(run(vm, obs).move).toEqual({ mode: 'path_to', target: position });
      minion.targetId = null;
      expect(run(vm, obs).move).toEqual({ mode: 'recall' });
    } finally { void vm.close(); }
  });

  it('uses heal on a nearby wounded ally, cleanse on CC and stasis or barrier against a delayed blast', () => {
    const obs = fight('B4'), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    const h = obs.self;
    try {
      h.summoners[1].spell = 'heal';
      obs.allies[0]!.hp = Math.floor(obs.allies[0]!.maxHp * 0.37);
      expect(run(vm, obs).cast).toEqual({ slot: 'SUMMONER_2' });
      obs.allies[0]!.position = { x: 8851, y: 8000 };
      expect(run(vm, obs).cast?.slot).not.toBe('SUMMONER_2');
      h.cleanseable = true; h.summoners[1].spell = 'cleanse';
      expect(run(vm, obs).cast).toEqual({ slot: 'SUMMONER_2' });
      h.cleanseable = false; h.summoners[1].spell = 'barrier';
      obs.sense.activeSkillshots = [{ id: 'blast', side: 'red', sourceId: 'R3', primitiveId: 'P04',
        geometry: { shape: 'circle', center: h.position, radius: 220 }, position: h.position,
        velocity: { x: 0, y: 0 }, ticksToImpact: 2, ticksToExpire: 2 }];
      expect(run(vm, obs).cast).toEqual({ slot: 'SUMMONER_2' });
      h.hp = Math.floor(h.maxHp * 0.34); h.inventory[0] = { itemId: 'zhonya_hourglass', cooldownTicks: 0 };
      expect(run(vm, obs).cast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' });
    } finally { void vm.close(); }
  });

  it('holds a healthy lone seat out of a 1v3 and last-hits through its attack cooldown', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight();
    obs.tick = 4000;
    for (const ally of obs.allies) ally.position = { x: 1300, y: 1300 };
    const enemy = obs.sense.visibleEnemies[0]!;
    obs.sense.visibleEnemies = (['R1','R2','R3'] as const).map(seatId => ({ ...enemy, seatId, id: seatId }));
    try {
      expect(run(vm, obs)).toMatchObject({ intentTag: '等待队友' });
      obs.tick += 200;
      obs.sense.visibleEnemies = [enemy];
      obs.sense.minions[0]!.hp = 1;
      obs.self.attackCooldownTicks = 8;
      expect(run(vm, obs)).toMatchObject({ intentTag: '补刀', move: { mode: 'stop' } });
    } finally { void vm.close(); }
  });

  it('uses a won fight or allied siege buff to press a wave instead of recalling with gold', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight('B3');
    obs.self.gold = 5000;
    obs.sense.visibleEnemies = [];
    const position = { ...RIFT_MAP_SPEC.structures.find(s => s.id === 'red-mid-outer')!.position };
    obs.sense.structures = [{ id: 'red-mid-outer', kind: 'turret', side: 'red', tier: 'outer', lane: 'mid',
      position, hp: 2000, maxHp: 12000, platesRemaining: 0, aggroTargetId: null }];
    obs.self.position = { x: position.x-450, y: position.y };
    obs.sense.minions[0] = { ...obs.sense.minions[0]!, side: 'blue', lane: 'mid', position: obs.self.position };
    try {
      obs.sense.deadEnemies = 2;
      expect(run(vm, obs).intentTag).toBe('集中拆建筑');
      obs.sense.deadEnemies = 0; obs.sense.alliedSiegeBuff = true;
      expect(run(vm, obs).intentTag).toBe('集中拆建筑');
      obs.sense.alliedSiegeBuff = false;
      expect(run(vm, obs).move).toEqual({ mode: 'recall' });
    } finally { void vm.close(); }
  });

  it('shops all six goals by role and skill scaling, including component upgrades at full inventory', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    try {
      for (const { seat, range, ad, assassin, starter, build } of paths) {
        const obs = fixture(seat);
        obs.self.stats.abilityPower = 0;
        obs.self.stats.attackRange = range;
        for (const slot of SKILL_SLOTS) {
          const p = obs.myHeroSpec[slot].primitives[0]!;
          if (p.id !== 'P01') throw new Error('Expected a damage primitive');
          p.damage.attackDamageBps = ad ? 8000 : 0;
          p.damage.abilityPowerBps = ad ? 0 : 8000;
          if (assassin && slot === 'E') obs.myHeroSpec.E.primitives[0] = { ...p, id: 'P14', kind: 'STEALTH_AMBUSH',
            openingDamage: p.damage, moveSpeedBonusBps: 2000, durationTicks: 60 };
        }
        expect(vm.onMatchStart({ matchId: 'shop', seatId: seat, championId: obs.self.championId,
          myHeroSpec: obs.myHeroSpec, playbook: obs.playbook }).error).toBeUndefined();
        expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId: starter });
        obs.self.gold = 4000;
        for (const [i, itemId] of build.entries()) {
          if (i === 5 && itemId === 'guardian_angel') {
            obs.self.inventory[5] = { itemId: 'long_sword', cooldownTicks: 0 };
            obs.self.gold = 400;
            expect(run(vm, obs).shopOp).toBeUndefined();
            obs.self.gold = 950;
            expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId: 'bf_sword' });
            obs.self.inventory[5]!.itemId = 'bf_sword';
            obs.self.gold = ITEM_CATALOG.guardian_angel.gold - ITEM_CATALOG.bf_sword.gold;
          }
          // The shop requires an opening component before it starts the six-item plan.
          if (!i) obs.self.inventory[0] = { itemId: starter, cooldownTicks: 0 };
          expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId });
          obs.self.inventory[i] = { itemId, cooldownTicks: 0 };
        }
        expect(run(vm, obs).shopOp).toBeUndefined();
      }
    } finally { void vm.close(); }
  });

  it('engages past a healthy wave, kites in close quarters, and checks every turret covering the enemy', () => {
    const vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]), obs = fight();
    try {
      const enemy = obs.sense.visibleEnemies[0]!;
      expect(run(vm, obs)).toMatchObject({ move: { mode: 'path_to', target: enemy.position },
        cast: { slot: 'Q', targetUnitId: enemy.id, targetPos: { x: 8900, y: 8090 } } });
      const minion = obs.sense.minions[0]!;
      minion.position = { x: 8450, y: 8045 };
      expect(run(vm, obs).cast?.slot).not.toBe('Q');
      enemy.attackRange = 180;
      enemy.position.x = 8120;
      obs.self.attackCooldownTicks = 10;
      expect(run(vm, obs).move).toEqual({ mode: 'step_dir', dir: { x: -120, y: 0 } });
      obs.self.attackCooldownTicks = 0;
      expect(run(vm, obs).cast).toEqual({ slot: 'AA', targetUnitId: enemy.id });
      enemy.position.x = 9000;
      const turret = { kind: 'turret' as const, side: 'red' as const, tier: 'outer' as const, lane: 'top' as const,
        hp: 3000, maxHp: 4200, platesRemaining: 2, aggroTargetId: null };
      obs.sense.structures = [
        { ...turret, id: 'red-top-outer', position: { x: 8000, y: 8900 } },
        { ...turret, id: 'red-mid-outer', position: { x: 9400, y: 8000 } },
      ];
      expect(run(vm, obs).cast?.targetUnitId).not.toBe(enemy.id);
    } finally { void vm.close(); }
  });

  it('uses zero-range combat spells, gap closers and allied arrival on their intended targets', () => {
    const obs = fight(), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    const bolt = obs.myHeroSpec.Q.primitives[0]!;
    if (bolt.id !== 'P01') throw new Error('Expected a bolt');
    const geometry = { range: 0, radius: 0, width: 0, angleDeg: 0, projectileSpeed: 0,
      castDelayTicks: 0, blockedByMinions: false, canPierceTerrain: false };
    obs.self.stats.attackRange = 150;
    obs.self.attackCooldownTicks = 12;
    for (const slot of ['W','E','R'] as const) obs.self.skills[slot].cooldownTicks = 50;
    const enemy = obs.sense.visibleEnemies[0]!;
    try {
      enemy.position.x = 8830;
      obs.myHeroSpec.Q.primitives = [{ ...geometry, id: 'P14', kind: 'STEALTH_AMBUSH', durationTicks: 100,
        moveSpeedBonusBps: 2000, openingDamage: bolt.damage }];
      expect(run(vm, obs).cast).toMatchObject({ slot: 'Q', targetUnitId: enemy.id });
      obs.myHeroSpec.Q.primitives = [{ ...geometry, id: 'P09', kind: 'PROJECTILE_SHIELD_WALL', width: 150, durationTicks: 50 }];
      enemy.position.x = 8730;
      expect(run(vm, obs).cast).toMatchObject({ slot: 'Q', targetUnitId: enemy.id });
      obs.myHeroSpec.Q.primitives = [{ ...geometry, range: 290, id: 'P07', kind: 'DASH_STRIKE',
        dashDistance: 290, dashTicks: 3, hitMode: 'path', damage: bolt.damage }];
      enemy.position.x = 8500;
      expect(run(vm, obs).cast).toMatchObject({ slot: 'Q', targetUnitId: enemy.id });
      obs.myHeroSpec.Q.primitives = [{ ...geometry, id: 'P18', kind: 'SELF_EMPOWER_STEROID',
        durationTicks: 60, moveSpeedBps: 1000, attackSpeedBps: 3000, lifestealBps: 800, tenacityBps: 0 }];
      expect(run(vm, obs).cast).toBeUndefined();
      enemy.position.x = 8220;
      expect(run(vm, obs).cast).toEqual({ slot: 'Q' });
      obs.myHeroSpec.Q.primitives = [{ ...geometry, id: 'P19', kind: 'ZONE_CONTROL_FIELD', range: 600, radius: 150,
        durationTicks: 60, pulseIntervalTicks: 10, slowBps: 2000, grounding: true, damage: bolt.damage }];
      obs.sense.visibleEnemies.push({ ...enemy, id: 'R4', seatId: 'R4', position: { x: 8360, y: 8000 } });
      expect(run(vm, obs).cast).toEqual({ slot: 'Q', targetPos: { x: 8290, y: 8000 } });
      obs.sense.visibleEnemies.pop();
      obs.myHeroSpec.Q.primitives = [{ ...geometry, range: 5000, id: 'P16', kind: 'GLOBAL_OR_SEMI_GLOBAL_ULT',
        effect: { kind: 'ally_arrival', shield: 200, knockupTicks: 12 } }];
      enemy.position.x = 11100;
      const ally = obs.allies[0]!;
      ally.position = { x: 11200, y: 8000 };
      ally.hp = Math.floor(ally.maxHp / 2);
      expect(run(vm, obs).cast).toEqual({ slot: 'Q', targetUnitId: ally.id });
      obs.sense.visibleEnemies = [];
      obs.myHeroSpec.Q.primitives = [{ ...geometry, range: 650, id: 'P10', kind: 'DEPLOY_TURRET_OR_WARD',
        hitPoints: 50, durationTicks: 300, deployable: { kind: 'ward', visionRadius: 550, revealsStealth: true } }];
      expect(run(vm, obs).cast).toBeUndefined();
    } finally { void vm.close(); }
  });

  it('stops attacking the Nexus when a crystal respawns outside vision', () => {
    const obs = fixture(), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    obs.tick = 24000;
    const nexus = { id: 'red-nexus', kind: 'nexus' as const, side: 'red' as const,
      position: { ...RIFT_MAP_SPEC.bases.red.fountain.center }, hp: 5000, maxHp: 5000 };
    obs.self.position = { x: nexus.position.x - 400, y: nexus.position.y };
    obs.sense.structures = [nexus, { ...nexus, id: 'red-top-crystal', kind: 'inhibitor', lane: 'top',
      hp: 0, respawnTicksRemaining: 10 }];
    for (const id of ['red-gate-1','red-gate-2'])
      obs.sense.structures.push({ ...nexus, id, kind: 'turret', hp: 0, lane: null, tier: 'nexus', aggroTargetId: null, platesRemaining: 0 });
    try {
      expect(run(vm, obs).cast?.targetUnitId).toBe(nexus.id);
      obs.sense.structures = [nexus];
      obs.tick += 9;
      expect(run(vm, obs).cast?.targetUnitId).toBe(nexus.id);
      obs.tick++;
      expect(run(vm, obs).cast?.targetUnitId).not.toBe(nexus.id);
    } finally { void vm.close(); }
  });

  it('rallies an invited off-role player to the pit when the first ally locks a position-only proposal', () => {
    const obs = fight('B1'), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    const pit = { ...RIFT_MAP_SPEC.pits.dragon.center };
    obs.sense.visibleEnemies = [];
    obs.comms.activeContract = { status: 'LOCKED_CONTRACT', initiator: 'B2', proposalId: 'dragon', openedTick: 17990,
      lockedTick: 17991, executeTick: 18000, request: { kind: 'PROPOSE', intent: 'CONTEST_DRAGON',
        invitedSeats: ['B3','B1'], rallyPos: pit, etaTicks: 10 },
      responses: [{ kind: 'ACK', seatId: 'B3', tick: 17991, readyInTicks: 8 }] };
    obs.sense.monsters = [{ id: 'elemental-dragon', kind: 'elemental_dragon', homeSide: null, position: pit,
      hp: 2300, maxHp: 2700, respawnTicksRemaining: null }];
    try {
      expect(run(vm, obs).move).toEqual({ mode: 'path_to', target: pit });
    } finally { void vm.close(); }
  });

  it('secures contested epics ahead of champion combat, from either jungle seat', () => {
    for (const seat of ['B2','R2'] as const) {
      const obs = fixture(seat), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
      const pit = RIFT_MAP_SPEC.pits.dragon.center, side = sideOf(seat), other = side === 'blue' ? 'R1' : 'B1';
      obs.tick = 15000;
      obs.self.position = { ...pit };
      obs.self.summoners[1] = { spell: 'smite', cooldownTicks: 0 };
      const boss = { id: 'elemental-dragon', kind: 'elemental_dragon' as const, homeSide: null, position: { ...pit },
        hp: 2000, maxHp: 2700, respawnTicksRemaining: null };
      obs.sense.monsters = [boss];
      obs.sense.visibleEnemies = [{ ...obs.self, id: other, seatId: other, observedCasts: [] }];
      try {
        expect(run(vm, obs).cast).toEqual({ slot: 'AA', targetUnitId: other });
        boss.hp = 490 + obs.self.level * 28;
        expect(run(vm, obs).cast).toEqual({ slot: 'SUMMONER_2', targetUnitId: boss.id });
      } finally { void vm.close(); }
    }
  });

  it.each(['baron', 'elder_dragon'] as const)('fights contesting heroes before a healthy %s and converts the pick', kind => {
    const obs = fight('B2'), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
    const pit = { ...RIFT_MAP_SPEC.pits[kind === 'baron' ? 'baron' : 'dragon'].center };
    obs.tick = 26000; obs.self.position = pit; obs.sense.minions = []; obs.sense.structures = [];
    const boss = { id: kind, kind, homeSide: null, position: pit, hp: 5000, maxHp: 6000, respawnTicksRemaining: null };
    obs.sense.monsters = [boss]; obs.sense.deadEnemies = 0;
    const enemy = { ...obs.sense.visibleEnemies[0]!, position: { x: pit.x + 60, y: pit.y } };
    obs.sense.visibleEnemies = [enemy, { ...enemy, id: 'R4', seatId: 'R4', position: { x: pit.x + 90, y: pit.y } }];
    for (const ally of obs.allies) ally.position = { ...pit };
    try {
      expect(run(vm, obs)).toMatchObject({ intentTag: '集火英雄', cast: { targetUnitId: enemy.id } });
      obs.sense.deadEnemies = 1; obs.sense.visibleEnemies.pop();
      expect(run(vm, obs)).toMatchObject({ intentTag: '争夺史诗资源', cast: { targetUnitId: boss.id } });
    } finally { void vm.close(); }
  });
});

it('adapts the pro build to counter advice without adding a second pair of boots', () => {
  const obs = fixture('B4'), vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  obs.playbook.seatDirectives.B4!.recommendedCounterStat = 'qss_tenacity';
  obs.self.gold = 4000;
  obs.self.inventory[0] = { itemId: 'ruined_blade', cooldownTicks: 0 };
  try {
    expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId: 'mercury_treads' });
    obs.self.inventory[1] = { itemId: 'mercury_treads', cooldownTicks: 0 };
    expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId: 'infinity_edge' });
  } finally { void vm.close(); }
});

it.each(['v0_starter', 'pro_tactician'] as const)('%s sells a spare basic item to finish a six-slot support build', template => {
  const obs = fixture('B5'), vm = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
  const inventory: ItemId[] = ['lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'chemtech_putrifier', 'long_sword'];
  obs.self.stats.attackRange = 510;
  obs.self.inventory = inventory.map(itemId => ({ itemId, cooldownTicks: 0 }));
  obs.self.gold = ITEM_CATALOG.amp_tome.gold - 1;
  try {
    expect(run(vm, obs).shopOp).toBeUndefined();
    obs.self.gold++;
    expect(run(vm, obs).shopOp).toEqual({ op: 'sell', slotIndex: 5 });
    obs.self.inventory[5] = null; obs.self.gold = ITEM_CATALOG.rylai_scepter.gold;
    expect(run(vm, obs).shopOp).toEqual({ op: 'buy', itemId: 'rylai_scepter' });
  } finally { void vm.close(); }
});

it.each(['dorans_blade','null_mantle'] as const)('frees a slot for a core component with %s in a full bag', spare => {
  const obs = fixture('B4'), vm = new SeatRuntime(WORKSPACE_TEMPLATES.lol_baseline);
  const ids: ItemId[] = ['vampiric_scepter','long_sword','cloth_armor',spare,'ruby_crystal','sapphire_crystal'];
  Object.assign(obs.self,{lolRules:true,championId:'varus',gold:300});
  obs.self.stats.attackRange = 550;
  obs.self.inventory = ids.map(itemId => ({itemId,cooldownTicks:0}));
  try {
    const slotIndex = spare === 'dorans_blade' ? 3 : 2;
    const { shop } = createSdkHelpers(obs);
    expect(shop.goldNeeded('ruined_blade')).toBeLessThan(ITEM_CATALOG.ruined_blade.gold);
    obs.self.gold = shop.getItem('dagger').gold - 1;
    expect(run(vm,obs).shopOp).toBeUndefined();
    obs.self.gold++;
    expect(run(vm,obs).shopOp).toEqual({op:'sell',slotIndex});
    obs.self.inventory[slotIndex] = null;
    expect(run(vm,obs).shopOp).toEqual({op:'buy',itemId:'dagger'});
  } finally { void vm.close(); }
});

it.each(['elemental_dragon','baron'] as const)('invites the four teammates to %s and rallies from across the map', kind => {
  const jungle = fixture('B2'), top = fixture('B1'), vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  const teammate = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  const pit = {...RIFT_MAP_SPEC.pits[kind === 'baron' ? 'baron' : 'dragon'].center};
  const boss = {id:kind,kind,position:pit,homeSide:null,hp:2200,maxHp:3000,respawnTicksRemaining:0};
  for (const obs of [jungle,top]) {
    obs.tick = 26000; obs.sense.monsters = [boss]; obs.sense.structures = [];
    obs.self.inventory[0] = {itemId:'boots',cooldownTicks:0};
  }
  jungle.self.position = pit;
  try {
    const proposal = run(vm,jungle).commsOp;
    expect(proposal?.kind).toBe('PROPOSE');
    if (proposal?.kind !== 'PROPOSE') throw Error('Expected objective proposal');
    expect([...proposal.invitedSeats].sort()).toEqual(['B1','B3','B4','B5']);
    top.comms.activeContract = {status:'PENDING',proposalId:'pit',initiator:'B2',openedTick:26000,
      request:{...proposal,invitedSeats:[...proposal.invitedSeats]},responses:[]};
    expect(run(teammate,top)).toMatchObject({commsOp:{kind:'ACK'},move:{mode:'path_to',target:pit}});
  } finally { void vm.close(); void teammate.close(); }
});

it('walks to safety before recalling when a visible enemy is 1350 units away', () => {
  const obs = fight(), vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  obs.self.hp = Math.floor(obs.self.maxHp*0.15);
  obs.sense.visibleEnemies[0]!.position = {x:obs.self.position.x+1350,y:obs.self.position.y};
  try {
    expect(run(vm,obs).move?.mode).toBe('path_to');
    obs.sense.visibleEnemies[0]!.position.x++;
    expect(run(vm,obs).move?.mode).toBe('recall');
  } finally { void vm.close(); }
});

it('holds an execute until its health threshold, then uses it ahead of another auto attack', () => {
  const vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician), obs = fight();
  const bolt = obs.myHeroSpec.Q.primitives[0]!;
  if (bolt.id !== 'P01') throw new Error('Expected a bolt');
  obs.myHeroSpec.R.primitives = [{ ...bolt, id: 'P15', kind: 'EXECUTE_RESET', range: 370, damage: bolt.damage,
    healthThresholdBps: 3000, missingHealthDamageBps: 1600, assistWindowTicks: 40, resetSlot: 'R' }];
  obs.self.skills.R.rank = 1;
  for (const k of ['Q','W','E'] as const) obs.self.skills[k].cooldownTicks = 100;
  const enemy = obs.sense.visibleEnemies[0]!;
  enemy.position.x = 8240;
  try {
    obs.self.attackCooldownTicks = 4;
    expect(run(vm, obs).cast).toBeUndefined();
    enemy.hp = Math.floor(enemy.maxHp * 0.3);
    obs.self.attackCooldownTicks = 0;
    expect(run(vm, obs).cast).toEqual({ slot: 'R', targetUnitId: enemy.id });
  } finally { void vm.close(); }
});

it('keeps pressure when allies can defend, otherwise recalls and clears a wave attacking its own gate', () => {
  const vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician), obs = fight();
  const gate = RIFT_MAP_SPEC.structures.find(s => s.id === 'blue-gate-1')!;
  obs.sense.visibleEnemies = [];
  const wave = obs.sense.minions[0]!;
  wave.position = { ...gate.position }; wave.targetId = gate.id;
  try {
    for (const ally of obs.allies) ally.position = { ...gate.position };
    expect(run(vm, obs).move?.mode).not.toBe('recall');
    for (const ally of obs.allies) ally.position = { x: 13000, y: 13000 };
    expect(run(vm, obs).move).toEqual({ mode: 'recall' });
    obs.self.position = { x: gate.position.x + 100, y: gate.position.y };
    expect(run(vm, obs).cast).toEqual({ slot: 'AA', targetUnitId: wave.id });
  } finally { void vm.close(); }
});

it('spends a shutdown won near its own base before joining a distant siege', () => {
  const vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician), obs = fight('B3');
  obs.self.position = { x: 3500, y: 2300 };
  obs.self.gold = 1274;
  obs.self.inventory = ['zhonya_hourglass','luden_echo','sorcerer_shoes','needlessly_large_rod',null,null]
    .map(id => id ? { itemId:id, cooldownTicks:0 } : null) as typeof obs.self.inventory;
  obs.sense.visibleEnemies = [];
  obs.sense.alliedSiegeBuff = true;
  try {
    expect(run(vm, obs).move).toEqual({mode:'recall'});
  } finally { void vm.close(); }
});

it('selects each pro combat active by item ID even with ready Zhonya in the first slot', () => {
  const vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician), obs = fight();
  obs.self.hp = Math.floor(obs.self.maxHp * 0.7);
  obs.self.inventory[0] = { itemId: 'zhonya_hourglass', cooldownTicks: 0 };
  try {
    for (const itemId of ['locket','redemption','gargoyle_plate','ghostblade'] as const) {
      obs.self.inventory[1] = { itemId, cooldownTicks: 0 };
      expect(run(vm, obs).cast).toMatchObject({ slot: 'ITEM_ACTIVE', targetUnitId: itemId });
    }
  } finally { void vm.close(); }
});

it.each(['v0_starter','pro_tactician'] as const)('%s spends a full-health 3400G respawn over successive fountain ticks', template => {
  const w = arena(), h = w.heroes.B1, seat = new SeatRuntime(WORKSPACE_TEMPLATES[template]);
  const center = RIFT_MAP_SPEC.bases.blue.fountain.center;
  w.place(h,center); h.gold = 3400; h.hp = h.maxHp;
  const purchases: ItemId[] = [];
  let departed = false;
  try {
    for (let i=0; i<16 && !departed; i++) w.step({onTick(id,ctx) {
      if (id !== h.seatId) return {action:{},elapsedMs:0};
      const reply = seat.onTick(ctx);
      expect(reply.error).toBeUndefined();
      if (reply.action.shopOp?.op === 'buy') {
        purchases.push(reply.action.shopOp.itemId);
        expect(reply.action.move?.mode).toBe('stop'); expect(h.position).toEqual(center);
      } else departed = reply.action.move?.mode === 'path_to';
      return reply;
    }});
    expect(purchases.length).toBeGreaterThan(1); expect(departed).toBe(true);
    expect(h.gold).toBeLessThan(350);
  } finally { void seat.close(); }
});

it('uses comms v2 PINGs (ENEMY_MISSING, PLAN, RETREAT) and reads activeContracts/board in sandbox', () => {
  const vm = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  try {
    const obs = fight('B1');
    obs.tick = 400;
    obs.gameTimeSec = 20;
    obs.sense.visibleEnemies = [];
    obs.sense.minions = [];
    obs.sense.monsters = [];
    obs.sense.lastSeenEnemies = { R1: { position: { x: 8000, y: 8000 }, lastSeenTick: 220, elapsedTicks: 180 } };
    expect(run(vm, obs).commsOp).toEqual({ kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: 'R1' });

    obs.tick = 600;
    obs.gameTimeSec = 30;
    obs.sense.lastSeenEnemies = {};
    const planOp = run(vm, obs).commsOp;
    expect(planOp?.kind).toBe('PING');
    if (planOp?.kind === 'PING') expect(planOp.pingKind).toBe('PLAN');

    obs.tick = 700;
    obs.gameTimeSec = 35;
    obs.self.hp = Math.floor(obs.self.maxHp * 0.25);
    obs.sense.visibleEnemies = [{ ...obs.self, id: 'R1', seatId: 'R1', observedCasts: [], position: { x: 8300, y: 8000 }, velocity: { x: 0, y: 0 } }];
    obs.comms.nextInitiationTick = 800; // SOS blocked on initiation cooldown, RETREAT ping still fires!
    expect(run(vm, obs).commsOp).toMatchObject({ kind: 'PING', pingKind: 'RETREAT' });
  } finally { void vm.close(); }
});
