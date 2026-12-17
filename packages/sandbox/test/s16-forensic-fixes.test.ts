import { CoachPlaybookSchema, RIFT_MAP_SPEC, SKILL_SLOTS } from '@arena/protocol';
import type { SkillSlot, TickAction } from '@arena/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { RiftWorld } from '../../rift-sim/src/world.js';
import { spawnMinion, updateBattlefield } from '../../rift-sim/src/battlefield.js';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { createLolBaselineWorkspace, SeatRuntime, SeatWorkspace, specialistManifest } from '../src/index.js';

const workspace = createLolBaselineWorkspace(LOL_CATALOG);
const runtimes: SeatRuntime[] = [];
afterEach(async () => { for (const vm of runtimes.splice(0)) await vm.close(); });

function scene(slug: string, slot: SkillSlot, distance = 300, jungle = false, mid = false) {
  const arena = jungle ? lolArena('lux', 'garen', slug) : lolArena(slug, 'garen', 'lux');
  const req = arena.w.request, draft = req.draft;
  const w = mid ? new RiftWorld({
    ...req, draft: {
      ...draft, assignments: {
        ...draft.assignments,
        B1: draft.assignments.B3, B3: draft.assignments.B1
      }
    }
  }) : arena.w;
  const e = w.heroes.R1, h = mid ? w.heroes.B3 : jungle ? w.heroes.B2 : w.heroes.B1;
  w.tick = 2000;
  h.gold = 0;
  for (const s of SKILL_SLOTS) h.skills[s].rank = Number(s === slot);
  w.place(h, { x: 7600, y: 8000 });
  w.place(e, { x: 7600 + distance, y: 8000 });
  for (const ally of w.teams.blue.filter(a => a !== h)) w.place(ally, { x: 7450, y: 7900 });
  w.fog.refresh();
  const vm = new SeatRuntime(workspace);
  runtimes.push(vm);
  const ctx = w.tickContext(h.seatId);
  expect(vm.onMatchStart({ matchId: 'forensics', seatId: h.seatId, championId: slug, myHeroSpec: ctx.myHeroSpec, playbook: ctx.playbook }).error).toBeUndefined();
  const casts: { tick: number; cast: NonNullable<TickAction['cast']> }[] = [];
  function turn() {
    let action: TickAction = {};
    w.step({
      onTick(id, obs) {
        if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
        const result = vm.onTick(obs);
        expect(result.error).toBeUndefined();
        action = result.action;
        return result;
      }
    });
    const accepted = w.observation(h.seatId).acceptedCasts ?? [];
    for (const cast of [action.cast, action.instantCast]) if (cast?.slot === slot && accepted.includes(slot)) casts.push({ tick: w.tick, cast });
    return action;
  }
  return { w, h, e, turn, casts };
}

it('keeps the attack available when Glory in Death disables Sion spells', () => {
  const { w, h, turn } = scene('sion', 'E', 140);
  h.stacks.sion_zombie = 1;
  h.stacks.sion_zombie_start = w.tick;
  h.silenced = w.tick + 170;
  w.tick++;
  w.fog.refresh();
  expect(w.tickContext(h.seatId).self.stacks?.sion_zombie).toBe(1);
  expect(turn().cast?.slot).toBe('AA');
  expect(w.observation(h.seatId).acceptedCasts).toContain('AA');
});

it('respects the target cooldown when the generic combo retries Sweeping Blade', () => {
  const { w, h, e, turn } = scene('yasuo', 'E', 300);
  e.marks.sweeping_blade = { sourceSeat: h.seatId, stacks: 1, maxStacks: 1, expiresTick: w.tick + 40 };
  w.tick++;
  w.fog.refresh();
  const target = w.tickContext(h.seatId).sense.visibleEnemies.find(u => u.id === e.id);
  expect(target?.marks?.sweeping_blade?.expiresTick).toBeGreaterThan(w.tick);
  expect(turn().cast?.slot).not.toBe('E');
  w.tick += 41;
  w.fog.refresh();
  expect(turn().cast).toMatchObject({ slot: 'E', targetUnitId: e.id });
  expect(w.observation(h.seatId).acceptedCasts).toContain('E');
});

it.each([['ksante', 'W', 13], ['sion', 'Q', 20], ['zoe', 'Q', 11], ['irelia', 'E', 3]] as const)(
  '%s waits for the second %s cast', (slug, slot, min) => {
    const { w, h, e, turn, casts } = scene(slug, slot, 240);
    let stunned = false;
    for (let i = 0; i < 70; i++) {
      turn();
      stunned ||= e.stunned > w.tick;
    }
    expect(casts.length).toBeGreaterThanOrEqual(2);
    expect(casts[1]!.tick - casts[0]!.tick).toBeGreaterThanOrEqual(min);
    if (slug === 'irelia') {
      const a = casts[0]!.cast.targetPos!, b = casts[1]!.cast.targetPos!;
      expect(a).not.toEqual(b);
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = ((e.position.x - a.x) * dx + (e.position.y - a.y) * dy) / (dx * dx + dy * dy);
      expect(t).toBeGreaterThan(0);
      expect(t).toBeLessThan(1);
      expect(Math.hypot(a.x + t * dx - e.position.x, a.y + t * dy - e.position.y)).toBeLessThan(e.radius);
      expect(stunned).toBe(true);
      expect(h.damageDealt).toBeGreaterThan(0);
    }
  });

it('holds Chilling Scream in melee range until the release hits', () => {
  const { w, h, e, turn, casts } = scene('briar', 'E', 65);
  let start = 0, end = 0, hit = false;
  for (let i = 0; i < 65; i++) {
    const hp = e.hp;
    turn();
    if (!start && h.stacks.scream) start = w.tick;
    if (start && !end && !h.stacks.scream) {
      end = w.tick;
      hit = e.hp < hp;
    }
  }
  expect(casts.length).toBeGreaterThanOrEqual(1);
  expect(start).toBeGreaterThan(0);
  expect(end - start).toBeGreaterThanOrEqual(15);
  expect(hit).toBe(true);
});

it('rolls the snowball into an enemy after more than ten ticks', () => {
  const { w, h, e, turn, casts } = scene('nunu', 'W', 650);
  let rolling = 0, hit = false;
  for (let i = 0; i < 55; i++) {
    turn();
    if (h.skills.W.stage) rolling++;
    hit ||= e.airborneUntil > w.tick;
  }
  expect(casts).toHaveLength(1);
  expect(rolling).toBeGreaterThan(10);
  expect(hit).toBe(true);
});

it.each([['karthus', 'E'], ['singed', 'Q']] as const)('%s turns off %s after clearing the target', (slug, slot) => {
  const { w, h, e, turn, casts } = scene(slug, slot, 65);
  e.hp = 60;
  const active = () => slug === 'singed' ? !!h.stacks.poisonTrail : !!h.skills.E.stage;
  for (let i = 0; i < 210 && (e.hp || casts.length < 2 || active()); i++) turn();
  expect(e.hp).toBe(0);
  expect(casts.length).toBeGreaterThanOrEqual(2);
  if (slug === 'singed') expect(casts[1]!.tick - casts[0]!.tick).toBeGreaterThanOrEqual(30);
  expect(active()).toBe(false);
  const mana = h.mana;
  for (let i = 0; i < 30; i++) turn();
  expect(h.mana).toBeGreaterThanOrEqual(mana);
  expect(w.tick).toBeGreaterThan(casts[1]!.tick);
});

it.each([960, 740])('evaluates an idle enemy at distance %i during recall', distance => {
  const { w, h, turn } = scene('ashe', 'W', distance);
  h.recallAt = w.tick + 100;
  w.fog.refresh();
  const action = turn();
  if (distance > 950) {
    expect(h.recallAt).toBeGreaterThan(w.tick);
    expect(action.move).toBeUndefined();
  } else {
    expect(action.move?.mode).toBe('path_to');
    expect(h.recallAt).toBe(0);
  }
});

it('moves out of the path of a hostile spell during recall', () => {
  const { w, h, e, turn } = scene('ashe', 'W', 1000);
  const bolt = LOL_CATALOG.find(c => c.slug === 'ezreal')!.kit.Q.primitives.find(p => p.id === 'P01')!;
  const missile = w.skills.launch(e, bolt, h.position, 1, { slot: 'Q', hit: false, opening: null }, undefined, undefined,
    { x: h.position.x + 280, y: h.position.y });
  h.recallAt = w.tick + 100;
  w.fog.refresh();
  expect(w.observation(h.seatId).sense.activeSkillshots.some(s => s.id === missile.id)).toBe(true);
  expect(turn().move?.mode).toBe('step_dir');
  expect(h.recallAt).toBe(0);
});

it('uses Triggerseed on its caster when fighting a nearby camp', () => {
  const { w, h, turn } = scene('ivern', 'E', 5000, true);
  w.tick = 6200;
  h.level = 5; h.skills.E.rank = 3;
  updateBattlefield(w);
  const camp = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  w.place(h, { x: camp.home.x + 65, y: camp.home.y });
  w.fog.refresh();
  expect(w.skills.cast(h, {slot:'AA',targetUnitId:camp.id})).toBe(true);
  for (let i = 0; i < 24; i++) w.step();
  expect(camp.target).toBe(h);
  expect(camp.hp).toBeLessThan(camp.maxHp);
  expect(h.hp).toBeLessThan(h.maxHp);
  h.nextAttack = w.tick + 120;
  h.summoners.forEach(s => { s.cooldownTicks = 1000; });
  w.fog.refresh();
  const damage = vi.spyOn(w, 'damage');
  let selfShield = false, rejected = 0;
  for (let i = 0; i < 75; i++) {
    const action = turn();
    if (action.cast?.slot === 'E') {
      const accepted = w.observation(h.seatId).acceptedCasts?.includes('E');
      if (action.cast.targetUnitId === camp.id && !accepted) rejected++;
      selfShield ||= !!accepted && action.cast.targetUnitId === h.id && h.shield > 0;
    }
  }
  expect(rejected).toBe(0);
  expect(selfShield).toBe(true);
  const blast = damage.mock.calls.findIndex(([source, victim, , , kind, , token]) =>
    source === h && victim === camp && kind === 'spell' && token?.slot === 'E');
  expect(blast).toBeGreaterThanOrEqual(0);
  expect(damage.mock.results[blast]?.value).toBeGreaterThan(0);
});

it('keeps Triggerseed available at a normal camp and deals no blast damage there', () => {
  const { w, h, turn } = scene('ivern', 'E', 5000, true);
  w.tick = 6200;
  h.level = 5; h.skills.E.rank = 3;
  updateBattlefield(w);
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.place(h, {x:camp.home.x+65,y:camp.home.y});
  h.nextAttack = w.tick+120;
  w.fog.refresh();
  const hp = camp.hp;
  expect(hp).toBeGreaterThan(0);
  expect(turn().cast?.slot).not.toBe('E');
  expect(w.skills.cast(h,{slot:'E',targetUnitId:h.id})).toBe(true);
  w.step();
  expect(h.shield).toBeGreaterThan(0);
  for (let i=0; i<60; i++) w.step();
  expect(camp.hp).toBe(hp);
  expect(camp.target).toBeNull();
});

it('pursues a patrolling scuttle far from its spawn and kills it', () => {
  const { w, h, turn } = scene('lee_sin', 'Q', 5000, true);
  const crab = w.monsters.find(m => m.kind === 'scuttle')!;
  const far = crab.patrol[crab.patrol.length - 1]!;
  w.place(crab, far); crab.hp = 150; crab.respawnAt = 0; crab.waypoint = 1;
  w.activeMonsters.add(crab);
  w.place(h, { x: far.x + 820, y: far.y });
  w.fog.refresh();
  expect(Math.hypot(far.x - crab.home.x, far.y - crab.home.y)).toBeGreaterThan(750);
  const first = turn().move;
  expect(first?.mode).toBe('path_to');
  if (first?.mode === 'path_to') expect(Math.hypot(first.target.x - far.x, first.target.y - far.y)).toBeLessThan(100);
  for (let i = 0; i < 120 && crab.hp; i++) turn();
  expect(crab.hp).toBe(0);
  expect(crab.zoneSide).toBe('blue');
});

it.each([false, true])('checks for a solid anchor before swinging (wall present %s)', wall => {
  const { w, h, e, turn, casts } = scene('akshan', 'E', 400);
  w.place(h, { x: 7400, y: 8000 }); w.place(e, { x: 7050, y: 7900 });
  if (wall) w.nav.addWall({ x: 7800, y: 7550 }, { x: 7800, y: 8450 }, 100);
  w.fog.refresh();
  let swingSteps = 0, attempted = 0;
  for (let i = 0; i < 22; i++) {
    const before = { ...h.position }, action = turn();
    if (action.cast?.slot === 'E') attempted++;
    if (Math.hypot(h.position.x - before.x, h.position.y - before.y) > 25) swingSteps++;
  }
  expect(attempted).toBe(Number(wall));
  expect(casts).toHaveLength(Number(wall));
  if (wall) expect(swingSteps).toBeGreaterThan(15);
});

it('enters and leaves a locked GANK rally at distinct distances', () => {
  const { w, h, turn } = scene('lee_sin', 'Q', 5000, true);
  const rallyPos = { x: 8200, y: 8000 };
  w.bus.deliver(h, { kind: 'PROPOSE', intent: 'GANK', targetId: 'R1', rallyPos, etaTicks: 20, invitedSeats: ['B1'] });
  const proposalId = w.bus.contracts.blue!.proposalId;
  w.tick++;
  w.bus.deliver(w.heroes.B1, { kind: 'ACK', proposalId, readyInTicks: 0 });
  expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  for (const [distance, rally] of [[560, true], [480, true], [350, false], [480, false], [550, true]] as const) {
    w.place(h, { x: rallyPos.x - distance, y: rallyPos.y });
    w.fog.refresh();
    const action = turn();
    expect(action.intentTag === '响应抓人', String(distance)).toBe(rally);
    if (rally) expect(action.move).toEqual({ mode: 'path_to', target: rallyPos });
  }
});

it('continues retreat through a small recovery and releases after healing', () => {
  const { w, h, turn } = scene('ashe', 'W', 620);
  for (const [fraction, retreat] of [[0.17, true], [0.34, true], [0.70, false]] as const) {
    h.hp = Math.floor(h.maxHp * fraction);
    w.fog.refresh();
    expect(turn().intentTag === '脱战补给', String(fraction)).toBe(retreat);
  }
});

it('chases only the last visible position for a short time when a target enters brush', () => {
  const { w, h, e, turn } = scene('ashe', 'W', 500);
  turn();
  const last = { ...e.position };
  const hidden = { x: last.x + 75, y: last.y };
  w.nav.addBrush('forensic-hide', hidden, 70);
  w.place(e, hidden); w.fog.refresh();
  const sense = w.observation(h.seatId).sense;
  expect(sense.visibleEnemies.some(u => u.id === e.id)).toBe(false);
  expect(sense.lastSeenEnemies.R1?.position).toEqual(last);
  const chase = turn();
  expect(chase.move).toEqual({ mode: 'path_to', target: last });
  expect(chase.intentTag).toBe('追击消失目标');
  for (let i = 0; i < 15; i++) turn();
  expect(turn().intentTag).not.toBe('追击消失目标');
});

it('keeps Azir outside the abandoned siege until the tower has minion cover again', () => {
  const { w, h, turn } = scene('azir', 'W', 5000, false, true);
  w.tick = 27096;
  const tower = w.structures.find(t => t.id === 'red-mid-outer')!;
  const approach = (distance: number) => ({
    x: tower.position.x - Math.round(distance / Math.SQRT2),
    y: tower.position.y - Math.round(distance / Math.SQRT2)
  });
  const gap = () => Math.hypot(h.position.x - tower.position.x, h.position.y - tower.position.y);
  w.place(h, approach(690));
  const siege = spawnMinion(w, 'blue', 'mid', 'siege', approach(180));
  tower.target = siege; tower.nextAttack = w.tick + 15;
  w.fog.refresh();
  turn();
  w.damage(tower, siege, siege.maxHp * 2, 'true', 'attack');
  w.fog.refresh();
  expect(turn().intentTag).toBe('脱离防御塔');
  for (let i = 0; i < 35 && gap() < 900; i++) turn();
  expect(gap()).toBeGreaterThanOrEqual(900);
  for (let i = 0; i < 40; i++) {
    const action = turn();
    expect(action.intentTag).not.toBe('集中拆建筑');
    expect(gap()).toBeGreaterThan(860);
  }
  const frontline = spawnMinion(w, 'blue', 'mid', 'siege', approach(220));
  spawnMinion(w, 'blue', 'mid', 'melee', approach(200));
  w.fog.refresh();
  let attacks = false, tanked = false;
  for (let i = 0; i < 100 && !attacks; i++) {
    const action = turn();
    tanked ||= tower.target === frontline;
    attacks ||= action.cast?.slot === 'AA' && action.cast.targetUnitId === tower.id &&
      !!w.observation(h.seatId).acceptedCasts?.includes('AA');
  }
  expect(tanked).toBe(true);
  expect(attacks).toBe(true);
});

it('anchors Heroic Swing on the native blue ridge', () => {
  const { w, h, e, casts, turn } = scene('akshan', 'E');
  w.place(h, { x: 4200, y: 7850 });
  w.place(e, { x: 4600, y: 7800 });
  for (const ally of w.teams.blue.filter(a => a !== h)) w.place(ally, { x: 4320, y: 7740 });
  w.fog.refresh();
  let swingSteps = 0;
  for (let i = 0; i < 25; i++) {
    const before = { ...h.position };
    turn();
    if (Math.hypot(h.position.x - before.x, h.position.y - before.y) > 25) swingSteps++;
  }
  expect(casts).toHaveLength(1);
  const anchor = casts[0]!.cast.targetPos!;
  const dx = anchor.x - 4200, dy = anchor.y - 7850, length = Math.hypot(dx, dy);
  expect(Array.from({ length: 32 }, (_, i) => (i + 1) * 25).some(r =>
    w.nav.hitsSolidWall(Math.round(4200 + dx * r / length), Math.round(7850 + dy * r / length)))).toBe(true);
  expect(swingSteps).toBeGreaterThan(15);
});

it('switches Defile off near an untouched camp while alive', () => {
  const { w, h, e, turn } = scene('karthus', 'E', 100);
  for (let i = 0; i < 18 && !h.skills.E.stage; i++) turn();
  expect(h.skills.E.stage).toBe(1);
  for (let i = 0; i < 12; i++) turn();
  w.place(e, { x: 13000, y: 8000 });
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  camp.hp = camp.maxHp;
  camp.respawnAt = 0;
  w.place(camp, camp.home);
  w.place(h, { x: camp.home.x + 615, y: camp.home.y });
  w.fog.refresh();
  expect(w.observation(h.seatId).sense.monsters.find(m => m.id === camp.id)?.hp).toBe(camp.maxHp);
  h.rooted = w.tick + 50;
  expect(turn().cast?.slot).toBe('E');
  expect(w.observation(h.seatId).acceptedCasts).toContain('E');
  for (let i = 0; i < 15 && h.skills.E.stage; i++) turn();
  expect(Math.hypot(h.position.x - camp.position.x, h.position.y - camp.position.y)).toBeLessThan(620);
  expect(h.skills.E.stage).toBe(0);
});

it('leaves Defile running throughout the unoccupied Death Defied channel', () => {
  const { w, h, e, turn } = scene('karthus', 'E', 1100);
  w.damage(e, h, 5 * h.maxHp, 'true', 'attack');
  expect(h.hp).toBe(0);
  expect(h.deathCastUntil).toBeGreaterThan(w.tick + 30);
  for (let i = 0; i < 30; i++) {
    expect(turn().cast?.slot).not.toBe('E');
    expect(h.deathCastUntil).toBeGreaterThan(w.tick);
  }
  w.place(e, { x: h.position.x + 90, y: h.position.y });
  const prior = e.hp;
  for (let i = 0; i < 18; i++) {
    expect(turn().cast?.slot).not.toBe('E');
  }
  expect(e.hp).toBeLessThan(prior);
});

it('keeps Azir off the mid inner turret while two wounded minions die to consecutive shots', () => {
  const { w, h, turn } = scene('azir', 'W', 5000, false, true);
  w.tick = 27096;
  const tower = w.turrets.find(t => t.id === 'red-mid-inner')!;
  const outer = w.turrets.find(t => t.id === 'red-mid-outer')!;
  outer.hp = 0;
  const approach = (r: number) => ({
    x: tower.position.x - Math.round(r / Math.SQRT2), y: tower.position.y - Math.round(r / Math.SQRT2)
  });
  h.hp = h.maxHp = 1728;
  w.place(h, approach(775));
  const first = spawnMinion(w, 'blue', 'mid', 'melee', approach(140));
  first.maxHp = 724;
  first.hp = 141;
  tower.target = first;
  tower.nextAttack = 27117;
  w.fog.refresh();
  expect(turn().intentTag).toBe('脱离防御塔');
  while (w.tick < 27103) turn();
  const second = spawnMinion(w, 'blue', 'mid', 'melee', approach(165));
  second.maxHp = 724;
  second.hp = 141;
  w.fog.refresh();
  while (w.tick < 27137) {
    const action = turn();
    expect(action.intentTag, 'tick ' + w.tick).not.toBe('集中拆建筑');
    expect(action.cast?.targetUnitId).not.toBe(tower.id);
  }
  expect(first.hp).toBe(0);
  const cover = spawnMinion(w, 'blue', 'mid', 'melee', approach(185));
  cover.hp = cover.maxHp = 724;
  w.fog.refresh();
  let tanked = false, attacked = false;
  for (let i = 0; i < 100 && !(attacked && tanked); i++) {
    const action = turn();
    tanked ||= tower.target === cover;
    attacked ||= action.cast?.slot === 'AA' && action.cast.targetUnitId === tower.id &&
      !!w.observation(h.seatId).acceptedCasts?.includes('AA');
  }
  expect(tanked).toBe(true);
  expect(attacked).toBe(true);
});

it.each([['karthus', 'E', 12, true], ['singed', 'Q', 32, true], ['singed', 'Q', 12, false]] as const)(
  '%s handles %s before beginning a safe recall after %i active ticks', (slug, slot, age, shouldStop) => {
    const { w, h, e, turn } = scene(slug, slot, 65);
    const active = () => slug === 'singed' ? !!h.stacks.poisonTrail : !!h.skills.E.stage;
    for (let i = 0; i < 18 && !active(); i++) turn();
    expect(active()).toBe(true);
    for (let i = 0; i < age; i++) turn();
    expect(active()).toBe(true);
    if (slug === 'karthus') expect(h.stacks.defileLockUntil).toBeLessThanOrEqual(w.tick);
    w.place(e, { x: 9350, y: 8000 });
    w.place(w.heroes.B2, { x: 9250, y: 8000 });
    h.hp = Math.floor(h.maxHp * 0.15);
    w.fog.refresh();

    const action = turn();
    if (shouldStop) {
      expect(action.cast?.slot, JSON.stringify(action)).toBe(slot);
      expect(w.observation(h.seatId).acceptedCasts).toContain(slot);
      expect(action.move?.mode).toBe('stop');
      expect(h.recallAt).toBe(0);
    } else {
      expect(action.move?.mode, JSON.stringify(action)).toBe('recall');
      expect(action.cast?.slot).not.toBe(slot);
    }
    for (let i = 0; i < 20 && !h.recallAt; i++) turn();
    const arrival = h.recallAt;
    expect(arrival - w.tick).toBe(160);
    let mana = h.mana;
    while (w.tick < arrival) {
      expect(turn().cast?.slot).not.toBe(slot);
      if (shouldStop) expect(h.mana).toBeGreaterThanOrEqual(mana);
      mana = h.mana;
      if (w.tick < arrival) expect(h.recallAt).toBe(arrival);
    }
    expect(h.lastRecall).toBe(arrival);
    expect(w.inFountain(h)).toBe(true);
  });

it.each([false, true])('balances an engaged raptor camp against a locked gank (nearby fight %s)', nearby => {
  const { w, h, e, turn } = scene('lillia', 'Q', 5000, true);
  const camp = w.monsters.find(m => m.id === 'blue-raptors')!;
  w.place(h, {x: camp.home.x + 70, y: camp.home.y});
  w.place(camp, camp.home);
  camp.respawnAt = 0;
  camp.hp = Math.round(camp.maxHp * 0.72);
  w.activeMonsters.add(camp);
  const rallyPos = {x: h.position.x + 400, y: h.position.y + (nearby ? 850 : 3000)};
  w.place(e, rallyPos);
  const ally = w.heroes.B3;
  w.place(ally, {x: rallyPos.x + 100, y: rallyPos.y});
  if (nearby) ally.hp = Math.round(ally.maxHp * 0.45);
  w.bus.deliver(ally, {kind:'PROPOSE', intent:'GANK', targetId:e.id, rallyPos, etaTicks:20, invitedSeats:['B2']});
  w.tick++;
  w.bus.deliver(h, {kind:'ACK', proposalId:w.bus.contracts.blue!.proposalId, readyInTicks:0});
  w.fog.refresh();
  expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  const tags = Array.from({length:10}, () => turn().intentTag);
  if (nearby) expect(tags).toContain('支援交战队友');
  else {
    expect(tags).toContain('清野');
    expect(tags).not.toContain('支援交战队友');
    expect(tags).not.toContain('响应抓人');
  }
});

it.each(['safe fountain','threatened fountain','incoming missile','field rescue'] as const)(
  'uses Thresh lantern appropriately for a wounded ally in %s', (scenario) => {
    const {w,h,e}=scene('thresh','W'), ally=w.heroes.B2;
    const home=RIFT_MAP_SPEC.bases.blue.fountain.center;
    const target=scenario==='field rescue' ? {x:6500,y:6500} : home;
    w.place(h,{x:target.x+450,y:target.y}); w.place(ally,target);
    w.place(e,scenario==='threatened fountain' ? {x:target.x+180,y:target.y} : {x:9000,y:9000});
    ally.hp=Math.floor(ally.maxHp*0.26);
    if (scenario==='incoming missile') {
      const bolt=LOL_CATALOG.find(c=>c.slug==='ezreal')!.kit.Q.primitives.find(p=>p.id==='P01')!;
      w.skills.launch(e,bolt,target,1,{slot:'Q',hit:false,opening:null},undefined,undefined,{x:target.x+200,y:target.y});
    }
    w.fog.refresh();
    const decision=runtimes.at(-1)!.onTick(w.tickContext(h.seatId));
    expect(decision.error).toBeUndefined();
    const cast=decision.action.cast;
    expect(cast?.slot==='W' && cast.targetUnitId===ally.id).toBe(scenario!=='safe fountain');
  });

it.each(['owned', 'foreign', 'far', 'unsafe'] as const)('devours only safely reachable own coral (%s)', mode => {
  const { w, h, turn } = scene('belveth', 'R', 6000, true);
  const site = mode === 'unsafe'
    ? w.turrets.find(s => s.id === 'red-mid-outer')!.position
    : RIFT_MAP_SPEC.pits.dragon.center;
  const distance = mode === 'far' ? 650 : 300;
  w.place(h, { x: site.x - distance, y: site.y });
  const coral = w.deploy(mode === 'foreign' ? w.heroes.B3 : h, 'orb', site, 1, 300, 'void_coral', 500);
  w.fog.refresh();
  const action = turn();
  if (mode === 'owned') {
    expect(action.cast).toMatchObject({ slot: 'R', targetPos: site });
    expect(coral.hp).toBe(0);
    expect(h.stacks.trueForm).toBeGreaterThan(w.tick);
  } else {
    expect(action.cast?.slot).not.toBe('R');
    expect(coral.hp).toBe(1);
  }
});

it.each([
  [745, 9, false], [650, 9, true], [745, 40, true],
] as const)('compares a closing attacker at %iu with %i recall ticks left', (gap, ticks, leave) => {
  const { w, h, e, turn } = scene('ashe', 'W', -gap);
  e.stats.attackRange = 500;
  e.velocity = { x: 18, y: 0 };
  h.recallAt = w.tick + ticks;
  w.fog.refresh();
  expect(turn().move?.mode === 'path_to').toBe(leave);
  expect(h.recallAt === 0).toBe(leave);
});

it('commits to a supplied departure across the base, while critical damage can still force a return', () => {
  const { w, h, e, turn } = scene('ashe', 'W');
  const f = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const at = (distance: number) => {
    w.place(h, { x: f.x + distance, y: f.y });
    w.fog.refresh();
  };
  w.place(e, { x: 9000, y: 9000 });
  h.gold = 0; h.mana = h.maxMana;
  at(100); h.hp = Math.floor(h.maxHp * 0.8);
  expect(turn().move?.mode).toBe('stop');
  h.hp = h.maxHp;
  let departure = turn();
  for (let i = 0; i < 20 && departure.move?.mode !== 'path_to'; i++) departure = turn();
  expect(departure.move?.mode).toBe('path_to');
  at(640); turn();
  at(170); h.gold = 600; h.hp = Math.floor(h.maxHp * 0.79);
  expect(turn().intentTag).not.toBe('泉水补给');
  at(170); h.hp = Math.floor(h.maxHp * 0.2);
  expect(turn()).toMatchObject({ move: { mode: 'path_to', target: f }, intentTag: '泉水补给' });
});

it('builds six non-boot AP items including Rylai on Cassiopeia with zero rejected shop ops', () => {
  const arena = lolArena('cassiopeia', 'garen', 'lux');
  const { w } = arena;
  const h = w.heroes.B1;
  const f = RIFT_MAP_SPEC.bases.blue.fountain.center;
  w.place(h, f);
  w.place(w.heroes.R1, { x: 12000, y: 12000 });
  h.level = 16;
  h.gold = 25000;
  h.hp = h.maxHp;
  h.mana = h.maxMana;
  w.fog.refresh();
  const vm = new SeatRuntime(workspace);
  runtimes.push(vm);
  const ctx = w.tickContext(h.seatId);
  const playbook = CoachPlaybookSchema.parse(ctx.playbook);
  const directive = playbook.seatDirectives[h.seatId];
  if (!directive) throw new Error('Missing Cassiopeia shop directive');
  directive.recommendedCounterStat = 'qss_tenacity';
  expect(vm.onMatchStart({ matchId: 'cass-shop', seatId: h.seatId, championId: 'cassiopeia', myHeroSpec: ctx.myHeroSpec, playbook }).error).toBeUndefined();
  for (let i = 0; i < 30; i++) {
    w.place(h, f);
    w.step({
      onTick(id, obs) {
        if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
        const res = vm.onTick({ ...obs, playbook });
        expect(res.error).toBeUndefined();
        return res;
      },
    });
  }
  const built = h.inventory.map(s => s?.itemId).filter(Boolean);
  expect(built).toHaveLength(6);
  expect(built).toContain('rylai_scepter');
  expect(built).not.toContain('boots');
  expect(built).not.toContain('sorcerer_shoes');
  expect(built).not.toContain('mercury_treads');
  expect(h.bill.rejectedShopOps ?? []).toEqual([]);
});

it('casts Karma Mantra R, Ashe Hawkshot E, Annie Molten Shield E at mage range, and VelKoz R in repaired specialists', () => {
  const cases: Array<{ slug: string; slot: SkillSlot; distance: number; specialist: string; hurtSelf?: number }> = [
    {
      slug: 'karma',
      slot: 'R',
      distance: 620,
      hurtSelf: 0.5,
      specialist: `module.exports = (f, flow) => {
        const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
        const mantraReady = f.ready('R') && !(h.transformedUntil > f.tick);
        if (mantraReady && e && d <= (f.reach('Q') || 950) && f.ready('Q') && f.cast('R')) return;
        return flow(f, ['R', 'Q', 'E', 'W']);
      };`,
    },
    {
      slug: 'ashe',
      slot: 'E',
      distance: 700,
      specialist: `module.exports = (f, flow) => {
        const h = f.h, e = f.enemy;
        if (!e) return;
        const d = f.dist(f.here, e.position), range = h.stats.attackRange;
        if (f.aa(e)) return;
        if (f.ready('E') && (h.attackCooldownTicks > 2 || d > range + 43) && f.cast('E', undefined, e.position)) return;
        return flow(f, ['W', 'Q', 'E']);
      };`,
    },
    {
      slug: 'annie',
      slot: 'E',
      distance: 680,
      hurtSelf: 0.65,
      specialist: `module.exports = (f, flow) => {
        const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
        if (!e) return;
        if (f.ready('E') && d <= 760 && h.hp < h.maxHp * 0.72 && f.cast('E', h)) return;
        return flow(f, ['Q', 'W', 'E']);
      };`,
    },
    {
      slug: 'vel_koz',
      slot: 'R',
      distance: 1100,
      specialist: `module.exports = (f, flow) => {
        const e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
        if (!e) return;
        if (f.ready('R') && d <= f.reach('R') && e.hp < e.maxHp * 0.52 && f.shot('R', e)) return;
        return flow(f, ['W', 'Q', 'R']);
      };`,
    },
  ];

  for (const c of cases) {
    const arena = lolArena(c.slug, 'garen', 'lux');
    const { w } = arena;
    const h = w.heroes.B1, e = w.heroes.R1;
    w.tick = 5000;
    h.level = 11;
    for (const s of SKILL_SLOTS) h.skills[s].rank = 2;
    h.mana = h.maxMana;
    if (c.hurtSelf) h.hp = Math.floor(h.maxHp * c.hurtSelf);
    e.hp = Math.floor(e.maxHp * 0.45);
    w.place(h, { x: 7600, y: 8000 });
    w.place(e, { x: 7600 + c.distance, y: 8000 });
    w.fog.refresh();
    const customWs = SeatWorkspace.fromFiles({
      ...workspace.files,
      [`heroes/${c.slug}.js`]: c.specialist,
      'specialists.js': specialistManifest([c.slug]),
    });
    const vm = new SeatRuntime(customWs);
    runtimes.push(vm);
    const ctx = w.tickContext(h.seatId);
    expect(vm.onMatchStart({ matchId: 'spec-' + c.slug, seatId: h.seatId, championId: c.slug, myHeroSpec: ctx.myHeroSpec, playbook: ctx.playbook }).error).toBeUndefined();
    let fired = false;
    for (let i = 0; i < 8 && !fired; i++) {
      w.step({
        onTick(id, obs) {
          if (id !== h.seatId) return { action: {}, elapsedMs: 0 };
          const res = vm.onTick(obs);
          expect(res.error).toBeUndefined();
          return res;
        },
      });
      if ((w.observation(h.seatId).acceptedCasts ?? []).includes(c.slot)) fired = true;
    }
    expect(fired, `${c.slug} should cast ${c.slot}`).toBe(true);
  }
});
