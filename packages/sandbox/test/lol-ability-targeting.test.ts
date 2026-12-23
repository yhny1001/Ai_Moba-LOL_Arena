import { RIFT_MAP_SPEC, SKILL_SLOTS } from '@arena/protocol';
import type { SkillSlot, TickAction } from '@arena/protocol';
import { describe, expect, it } from 'vitest';
import { requireLolChampion } from '../../hero-catalog/src/index.js';
import { advance, lolArena } from '../../rift-sim/test/fixtures.js';
import { createLolBaselineWorkspace, createSdkHelpers, SeatRuntime, SeatWorkspace } from '../src/index.js';

const workspace = createLolBaselineWorkspace();

interface Encounter {
  enemyDistance?: number;
  opponent?: string;
  allyDistance?: number;
  injuredAlly?: boolean;
  ownHealth?: number;
  legacyObservation?: boolean;
}

function encounter(champion: string, ranks: Partial<Record<SkillSlot, number>>, options: Encounter = {}) {
  const { w, h, e, ally } = lolArena(champion, options.opponent ?? 'lux', 'maokai');
  w.tick = 2000;
  h.gold = 0;
  for (const slot of SKILL_SLOTS) h.skills[slot].rank = ranks[slot] ?? 0;
  w.place(e, { x: h.position.x + (options.enemyDistance ?? 300), y: h.position.y });
  w.place(ally, { x: h.position.x - (options.allyDistance ?? 180), y: h.position.y });
  w.place(w.heroes.B3, { x: e.position.x - 60, y: e.position.y });
  w.place(w.heroes.B4, { x: e.position.x - 100, y: e.position.y });
  w.place(w.heroes.B5, { x: h.position.x + 70, y: h.position.y });
  h.hp = Math.floor(h.maxHp * (options.ownHealth ?? 1));
  e.hp = Math.floor(e.maxHp * 0.45);
  if (options.injuredAlly) ally.hp = Math.floor(ally.maxHp * 0.3);
  w.fog.refresh();
  const vm = new SeatRuntime(workspace);
  const init = w.observation(h.seatId);
  expect(vm.onMatchStart({ matchId: 'targeting', seatId: h.seatId, championId: h.spec.slug,
    myHeroSpec: init.myHeroSpec, playbook: init.playbook }).error).toBeUndefined();
  function turn() {
    let action: TickAction = {};
    w.step({ onTick(seat, ctx) {
      if (seat !== h.seatId) return { action: {}, elapsedMs: 0 };
      if (options.legacyObservation) {
        const legacy = { ...w.observation(seat) };
        delete legacy.acceptedCasts;
        const withoutTeam = <T extends { targetTeam?: unknown }>(skill: T) => {
          const copy = { ...skill };
          delete copy.targetTeam;
          return copy;
        };
        const { Q, W, E, R } = legacy.myHeroSpec;
        const obs = { ...legacy, myHeroSpec: { ...legacy.myHeroSpec,
          Q: withoutTeam(Q), W: withoutTeam(W), E: withoutTeam(E), R: withoutTeam(R) } };
        ctx = { ...obs, ...createSdkHelpers(obs) };
      }
      const result = vm.onTick(ctx);
      action = result.action;
      return result;
    } });
    expect(h.bill.faults).toEqual([]);
    return { action, accepted: w.observation(h.seatId).acceptedCasts };
  }
  return { w, h, e, ally, turn, close: () => vm.close() };
}

describe('generated S16 ability decisions in a live match', () => {
  it('sends the enemy unit for Realm of Death and accepts the cast', async () => {
    const { h, e, turn, close } = encounter('mordekaiser', { R: 1 }, { enemyDistance: 610 });
    try {
      const { action, accepted } = turn();
      expect(action.cast).toMatchObject({ slot: 'R', targetUnitId: e.id });
      expect(accepted).toContain('R');
      expect(h.skills.R.cooldownTicks).toBeGreaterThan(0);
    } finally { await close(); }
  });

  it('aims Formless Blade at a target beyond the empowered auto range', async () => {
    const { w, e, turn, close } = encounter('nilah', { Q: 1 }, { enemyDistance: 520 });
    try {
      const before = e.hp;
      const { action, accepted } = turn();
      expect(action.cast).toMatchObject({slot:'Q',targetUnitId:e.id,targetPos:e.position});
      expect(accepted).toContain('Q');
      advance(w,15);
      expect(e.hp).toBeLessThan(before);
    } finally { await close(); }
  });

  it('spawns a voidling within 150 units and lets it pursue a visible opponent', async () => {
    const { w,h,e,turn,close } = encounter('malzahar', { W: 1 }, { enemyDistance: 660 });
    try {
      const origin = { ...h.position }, hp = e.hp;
      const { action,accepted } = turn();
      expect(accepted).toContain('W');
      const position = action.cast!.targetPos!;
      expect(Math.hypot(position.x-origin.x,position.y-origin.y)).toBeLessThanOrEqual(150);
      expect(position.x).toBeGreaterThan(origin.x);
      expect(w.deployables.some(d => d.owner === h && d.variant === 'voidling')).toBe(true);
      advance(w,55);
      expect(e.hp).toBeLessThan(hp);
    } finally { await close(); }
  });

  it.each([[381,389,true],[593,0,true],[594,0,false]] as const)(
    'keeps Death Lotus while an enemy hitbox intersects it (%i, %i)', async (dx,dy,inside) => {
      const { w,h,e,turn,close } = encounter('katarina',{R:1},{enemyDistance:300});
      try {
        expect(turn().accepted).toContain('R');
        const end = h.skills.R.activeUntil;
        w.place(e,{x:h.position.x+dx,y:h.position.y+dy});
        w.fog.refresh();
        const {action} = turn();
        expect(action.move?.mode === 'stop').toBe(inside);
        expect(h.skills.R.activeUntil === end).toBe(inside);
        expect(w.events.some(x => x.kind === 'channel_interrupted' && x.seatId === h.seatId && x.reason === 'move')).toBe(!inside);
      } finally { await close(); }
    }
  );

  it('deploys a soldier before trying to move or dash to it', async () => {
    const { w, h, e, turn, close } = encounter('azir', { Q: 1, W: 1, E: 1 }, { enemyDistance: 390 });
    try {
      expect(w.deployables.some(d => d.owner === h && d.variant === 'sand_soldier')).toBe(false);
      const hp = e.hp;
      expect(turn().accepted).toContain('W');
      const later = Array.from({ length: 15 }, () => turn().accepted ?? []).flat();
      expect(w.deployables.some(d => d.owner === h && d.variant === 'sand_soldier')).toBe(true);
      expect(later).toEqual(expect.arrayContaining(['AA', 'Q', 'E']));
      expect(e.hp).toBeLessThan(hp);
    } finally { await close(); }
  });

  it.each([
    ['tahm_kench', 300, true], ['tahm_kench', 300, false],
    ['vladimir', 300, true], ['nunu', 120, true],
  ] as const)('%s Q hits the foe and heals its caster at distance %i (injured ally %s)', async (slug, enemyDistance, injuredAlly) => {
    const { w, h, e, ally, turn, close } = encounter(slug, { Q: 1 }, { enemyDistance, injuredAlly, ownHealth: 0.8 });
    try {
      const before = [h.hp, e.hp, ally.hp] as const;
      const { action, accepted } = turn();
      expect(action.cast).toMatchObject({ slot: 'Q', targetUnitId: e.id });
      expect(accepted).toContain('Q');
      advance(w, 10);
      expect(h.hp).toBeGreaterThan(before[0]);
      expect(e.hp).toBeLessThan(before[1]);
      expect(ally.hp).toBe(before[2]);
    } finally { await close(); }
  });

  it('self-casts Remove Scurvy while every teammate is healthy', async () => {
    const { h, turn, close } = encounter('gangplank', { W: 1 }, { ownHealth: 0.55 });
    try {
      const before = h.hp;
      const { action, accepted } = turn();
      expect(action.cast).toEqual({ slot: 'W' });
      expect(accepted).toContain('W');
      expect(h.hp).toBeGreaterThan(before);
    } finally { await close(); }
  });

  it('shields the wounded teammate with Triggerseed', async () => {
    const { e, ally, turn, close } = encounter('ivern', { E: 1 }, { injuredAlly: true });
    try {
      expect(turn().action.cast).toMatchObject({ slot: 'E', targetUnitId: ally.id });
      expect(ally.shield).toBeGreaterThan(0);
      expect(e.shield).toBe(0);
    } finally { await close(); }
  });

  it('casts Chronoshift on a teammate at 680 and installs lethal damage protection', async () => {
    const { h, e, ally, turn, close } = encounter('zilean', { R: 1 }, { allyDistance: 680, enemyDistance: 160, injuredAlly: true });
    try {
      expect(turn().action.cast).toMatchObject({ slot: 'R', targetUnitId: ally.id });
      expect(ally.preventDeath).toBeTypeOf('function');
      expect(h.preventDeath).toBeUndefined();
      expect(e.preventDeath).toBeUndefined();
    } finally { await close(); }
  });

  it.each([true, false])('uses Time Warp on either team according to allied health (%s)', async injuredAlly => {
    const { w, e, ally, turn, close } = encounter('zilean', { E: 1 }, { enemyDistance: 520, allyDistance: 200, injuredAlly });
    try {
      expect(turn().action.cast).toMatchObject({ slot: 'E', targetUnitId: injuredAlly ? ally.id : e.id });
      if (injuredAlly) expect(ally.fast).toBeGreaterThan(w.tick);
      else expect(e.slow).toBeGreaterThan(w.tick);
    } finally { await close(); }
  });

  it('places Time Bomb on an enemy at 700 and the fuse damages that enemy', async () => {
    const { w, e, turn, close } = encounter('zilean', { Q: 1 }, { enemyDistance: 700, allyDistance: 100, injuredAlly: true });
    try {
      const before = e.hp;
      expect(turn().action.cast).toMatchObject({ slot: 'Q', targetUnitId: e.id });
      advance(w, 62);
      expect(e.hp).toBeLessThan(before);
    } finally { await close(); }
  });

  it.each([1, 2])('respects learned Living Artillery range at rank %i against a foe at 1450', async rank => {
    const { w, e, turn, close } = encounter('kog_maw', { R: rank }, { enemyDistance: 1450 });
    try {
      const before = e.hp;
      const { accepted } = turn();
      advance(w, 40);
      if (rank === 1) {
        expect(accepted).not.toContain('R');
        expect(e.hp).toBeGreaterThanOrEqual(before);
      } else {
        expect(accepted).toContain('R');
        expect(e.hp).toBeLessThan(before);
      }
    } finally { await close(); }
  });

  it.each([['vi', 'W'], ['gnar', 'W'], ['twisted_fate', 'E'], ['teemo', 'E'], ['vayne', 'W']] as const)('%s gives its attack opportunity to an AA with only passive %s learned', async (slug, slot) => {
    const { w, e, turn, close } = encounter(slug, { [slot]: 1 }, { enemyDistance: 100 });
    try {
      const before = e.hp;
      const { action, accepted } = turn();
      expect(action.cast).toMatchObject({ slot: 'AA', targetUnitId: e.id });
      expect(accepted).toContain('AA');
      advance(w, 12);
      expect(e.hp).toBeLessThan(before);
      if (slug==='teemo') expect(e.marks.toxic_shot_B1?.stacks).toBe(1);
    } finally { await close(); }
  });

  it('casts an active attack mark on the enemy', async () => {
    const { e, turn, close } = encounter('kindred', { E: 1 }, { enemyDistance: 100 });
    try {
      const { action, accepted } = turn();
      expect(action.cast).toMatchObject({ slot: 'E', targetUnitId: e.id });
      expect(accepted).toContain('E');
    } finally { await close(); }
  });

  it('gives a legal dash the next decision after Endless Banquet was rejected without coral', async () => {
    const { turn, close } = encounter('belveth', { R: 1, Q: 1 });
    try {
      const first = turn();
      expect(first.action.cast?.slot).toBe('R');
      expect(first.accepted).not.toContain('R');
      const second = turn();
      expect(second.action.cast?.slot).toBe('Q');
      expect(second.accepted).toContain('Q');
      expect(turn().action.cast?.slot).toBe('R');
    } finally { await close(); }
  });

  it('waits for Paddle Star to travel before redirecting it', async () => {
    const { turn, close } = encounter('zoe', { Q: 1 });
    try {
      expect(turn().accepted).toContain('Q');
      for (let i = 1; i < 11; i++) expect(turn().accepted).not.toContain('Q');
      const redirects = Array.from({ length: 12 }, () => turn().accepted ?? []).flat();
      expect(redirects).toContain('Q');
    } finally { await close(); }
  });

  it.each([80, 200, 530])('respects local Devour range and releases allies next to the moving carrier (%i offset)', async (offset) => {
    const { w, h, e, ally, turn, close } = encounter('tahm_kench', { R: 1 }, { injuredAlly: true });
    try {
      const home = RIFT_MAP_SPEC.bases.blue.fountain.center;
      w.place(h, home); w.place(ally, { x: home.x + offset, y: home.y + 85 });
      w.place(e, { x: home.x + 220, y: home.y + 230 }); w.fog.refresh();
      if (offset === 530) {
        expect(turn().accepted).not.toContain('R');
        expect(h.carrying).toBeUndefined();
        return;
      }
      expect(turn().accepted).toContain('R');
      expect(h.carrying).toBe(ally);
      for (let i = 0; i < 19; i++) turn();
      expect(h.carrying).toBe(ally);
      for (let i = 0; i < 46 && h.carrying; i++) turn();
      expect(h.carrying).toBeUndefined();
      expect(Math.hypot(h.position.x - ally.position.x, h.position.y - ally.position.y)).toBeLessThanOrEqual(300 + ally.radius);
      expect(ally.shield).toBeGreaterThan(0);
    } finally { await close(); }
  });

  it('can rescue a different target one tick after an enemy Devour lacked three stacks', async () => {
    const { w, h, e, ally, turn, close } = encounter('tahm_kench', { R: 1 }, { enemyDistance: 120 });
    try {
      const first = turn();
      expect(first.action.cast).toMatchObject({ slot: 'R', targetUnitId: e.id });
      expect(first.accepted).not.toContain('R');
      ally.hp = Math.floor(ally.maxHp * 0.3);
      w.fog.refresh();
      const second = turn();
      expect(second.action.cast).toMatchObject({ slot: 'R', targetUnitId: ally.id });
      expect(second.accepted).toContain('R');
      expect(h.carrying).toBe(ally);
    } finally { await close(); }
  });

  it.each([['tahm_kench', 'Q', 'enemy'], ['nami', 'W', 'ally']] as const)('resolves %s %s from legacy primitive geometry', async (slug, slot, team) => {
    const { w, e, h, ally, turn, close } = encounter(slug, { [slot]: 1 }, { ownHealth: 0.8, injuredAlly: true, legacyObservation: true });
    try {
      const before = team === 'ally' ? ally.hp : h.hp;
      const first = turn();
      expect(first.action.cast).toMatchObject({ slot, targetUnitId: team === 'ally' ? ally.id : e.id });
      expect(first.accepted).toContain(slot);
      advance(w, 12);
      expect(team === 'ally' ? ally.hp : h.hp).toBeGreaterThan(before);
    } finally { await close(); }
  });

  it.each([
    ['milio', 'Q', 650, false], ['milio', 'Q', 850, true], ['gragas', 'R', 750, false],
  ] as const)('%s %s uses its primary damage geometry in open terrain at %i', async (slug, slot, distance, legacyObservation) => {
    const { w, h, e, turn, close } = encounter(slug, { [slot]: 1 }, { enemyDistance: distance, legacyObservation });
    try {
      const before = h.damageDealt;
      const frame = turn();
      expect(frame.action.cast).toMatchObject({ slot, targetUnitId: e.id });
      expect(frame.accepted).toContain(slot);
      advance(w, 45);
      expect(h.damageDealt).toBeGreaterThan(before);
    } finally { await close(); }
  });

  it.each(['poppy', 'vayne'])('%s reserves a wall stun in open ground and fires when terrain is behind the enemy', async slug => {
    const { w, h, e, turn, close } = encounter(slug, { E: 1 }, { enemyDistance: 400 });
    try {
      h.nextAttack = w.tick + 60;
      expect(turn().accepted).not.toContain('E');
      const x = e.position.x + 180;
      w.nav.addWall({ x, y: e.position.y - 300 }, { x, y: e.position.y + 300 }, 65);
      const pinned = turn();
      expect(pinned.action.cast).toMatchObject({ slot: 'E', targetUnitId: e.id });
      expect(pinned.accepted).toContain('E');
      advance(w, 12);
      expect(e.stunned).toBeGreaterThan(w.tick);
    } finally { await close(); }
  });
});

it.each([
  ['braum','W',false,false,false],
  ['braum','W',true,false,true],
  ['braum','W',false,true,true],
  ['ivern','E',false,false,true],
] as const)('handles %s %s aid with a near-fountain ally (threat %s, forward %s)', async (champion,slot,threat,forward,shouldCast) => {
  const {w,h,e,ally,turn,close}=encounter(champion,{[slot]:1},{injuredAlly:true});
  const home={x:1620,y:1620};
  w.place(h,{x:2180,y:1620});
  w.place(ally,forward ? {x:2350,y:1620} : home);
  w.place(e,threat ? {x:1920,y:1620} : {x:8500,y:8100});
  w.fog.refresh();
  try {
    const {action}=turn();
    expect(action.cast?.slot===slot && action.cast.targetUnitId===ally.id).toBe(shouldCast);
  } finally { await close(); }
});

it.each([['rengar','Q'],['nidalee','R']] as const)('uses %s %s against the live first blue sentinel', async (id, slot) => {
  const {w,ally:h} = lolArena('lux','garen',id);
  advance(w,601);
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.place(h,camp.position);
  h.gold = 0;
  h.nextAttack = w.tick+12;
  camp.hp -= 150;
  w.fog.refresh();
  const vm = new SeatRuntime(workspace);
  try {
    const obs = w.observation(h.seatId);
    vm.onMatchStart({matchId:'first-camp',seatId:h.seatId,championId:id,myHeroSpec:obs.myHeroSpec,playbook:obs.playbook});
    w.step({onTick(seat,ctx) {
      return seat === h.seatId ? vm.onTick(ctx) : {action:{},elapsedMs:0};
    }});
    expect(w.observation(h.seatId).acceptedCasts).toContain(slot);
  } finally { await vm.close(); }
});

it('activates Move Quick between attacks instead of proposing the engine-rejected Toxic Shot', async () => {
  const {w,h,e,turn,close}=encounter('teemo',{E:1,W:1},{enemyDistance:260});
  try {
    h.nextAttack=w.tick+18;
    advance(w,1);
    expect(w.skills.cast(h,{slot:'E',targetUnitId:e.id})).toBe(false);
    const {action,accepted}=turn();
    expect(action.instantCast?.slot).not.toBe('E');
    expect(accepted).toContain('W');
  } finally { await close(); }
});

it('offers Silver Bolts to attacks and keeps an unflagged custom mark with identical geometry castable', async () => {
  const probe=SeatWorkspace.fromFiles({...workspace.files,'index.js':`
    const fight=require('./teamfight');
    exports.createAgent=()=>({onTick(ctx){
      const action={}, order={side:'blue',safeLanding:()=>true};
      const f=fight(ctx,action,order,{});
      if (!f.use('W')) f.aa();
      return action;
    }});
  `});
  const mark={...requireLolChampion('vayne').kit.W};
  delete mark.passiveOnly;
  for (const custom of [false,true]) {
    const {w,h,e}=custom ? lolArena('lux','zed',undefined,{kit:{...requireLolChampion('lux').kit,W:mark}}) : lolArena('vayne','zed');
    const vm=new SeatRuntime(probe);
    try {
      w.place(e,{x:h.position.x+100,y:h.position.y}); w.fog.refresh();
      if (!custom) expect(w.skills.cast(h,{slot:'W',targetUnitId:e.id})).toBe(false);
      let action: TickAction={};
      w.step({onTick(seat,ctx){
        if(seat!==h.seatId) return {action:{},elapsedMs:0};
        const result=vm.onTick(ctx);
        action=result.action;
        return result;
      }});
      const expected=custom ? 'W' : 'AA';
      expect(h.bill.faults).toEqual([]);
      expect(action.cast).toMatchObject({slot:expected,targetUnitId:e.id});
      expect(w.observation(h.seatId).acceptedCasts).toContain(expected);
      if (!custom) {
        advance(w,15);
        expect(e.marks.silver_bolts?.stacks).toBe(1);
      }
    } finally { await vm.close(); }
  }
});

it('uses Wallop from the current Mega Gnar kit after Hyper becomes an active skill', async () => {
  const {w,h,turn,close}=encounter('gnar',{W:1},{enemyDistance:100});
  try {
    h.mana=h.maxMana;
    advance(w,1);
    expect(w.observation(h.seatId).myHeroSpec.W.targeting).toBe('direction');
    expect(turn().accepted).toContain('W');
  } finally { await close(); }
});

it('uses cougar form for a close fight and keeps human range against an unmarked distant enemy', async () => {
  for (const [distance,expected] of [[310,true],[620,false]] as const) {
    const {turn,close} = encounter('nidalee',{W:1,R:1},{enemyDistance:distance});
    try { expect(turn().accepted?.includes('R')).toBe(expected); } finally { await close(); }
  }
});

it.each([[100,360,true],[99,360,false],[100,530,false]] as const)(
  'aims GNAR! at a wall with rage %i and enemy distance %i', async (rage,distance,expected) => {
    const {w,h,e,turn,close} = encounter('gnar',{R:1},{enemyDistance:distance});
    try {
      w.nav.addWall({x:e.position.x+190,y:e.position.y-180},{x:e.position.x+190,y:e.position.y+180},60);
      h.mana = rage;
      advance(w,1);
      const {action,accepted} = turn();
      expect(accepted?.includes('R')).toBe(expected);
      if (expected) expect(action.cast?.targetPos?.x).toBeGreaterThan(h.position.x);
    } finally {await close();}
  });

describe('Crescent Guard and Condemn defensive decisions', () => {
  it('sweeps two nearby champions without a missile', async () => {
    const {w,h,turn,close} = encounter('xin_zhao',{R:1});
    try {
      w.place(w.heroes.R2,{x:h.position.x-180,y:h.position.y});
      w.fog.refresh();
      expect(turn().accepted).toContain('R');
    } finally { await close(); }
  });
  it.each([[130,true],[450,false]])('peels a melee attacker at %i units', async (gap,peel) => {
    const {e,turn,close} = encounter('vayne',{E:1},{enemyDistance:Number(gap),opponent:'camille'});
    try {
      expect(e.stats.attackRange).toBeLessThan(200);
      expect(turn().accepted?.includes('E')).toBe(peel);
    } finally { await close(); }
  });
});
