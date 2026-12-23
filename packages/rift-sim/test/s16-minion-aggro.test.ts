import { RIFT_MAP_SPEC, mirrorPoint, projectPointToPolyline } from '@arena/protocol';
import { expect, it } from 'vitest';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { spawnMinion } from '../src/battlefield.js';
import { estimate, mitigated, shield } from '../src/combat.js';
import { skillPower } from '../src/entities.js';
import { canMinionTargetHero, updateMinionsLol } from '../src/minion-aggro.js';
import { buy } from '../src/shop.js';
import { advance, statParityArena } from './fixtures.js';

it.each(['blue', 'red'] as const)('clears a crowded %s lane bend instead of pushing each step back to its starting point', side => {
  const { w } = statParityArena('caitlyn', 'thresh');
  const blue = side === 'blue', lane = blue ? 'top' : 'bot';
  const bend = RIFT_MAP_SPEC.lanes.top.waypoints[4]!;
  const group = ([[-40, 16, 75], [-103, 22, 80], [-80, -31, 80]] as const).map(([x, y, offset], i) => {
    const p = { x: bend.x + x, y: bend.y + y };
    const m = spawnMinion(w, side, lane, i ? 'ranged' : 'melee', blue ? p : mirrorPoint(p), 0, undefined, offset);
    m.waypoint = blue ? 4 : m.waypoints.length - 5;
    return m;
  });
  advance(w, 60);
  for (const m of group) {
    const pos = blue ? m.position : mirrorPoint(m.position);
    expect(pos.y).toBeGreaterThan(bend.y + 500);
    expect(w.nav.isWalkable(m.position)).toBe(true);
  }
});

it('lets a super minion already past a bend march with its escort instead of walking back into it', () => {
  const { w } = statParityArena('caitlyn', 'thresh');
  const escort = spawnMinion(w, 'blue', 'top', 'ranged', { x: 1370, y: 12568 });
  const superMinion = spawnMinion(w, 'blue', 'top', 'super', { x: 1391, y: 12615 });
  escort.waypoint = 6;
  superMinion.waypoint = 5;
  advance(w, 40);
  for (const unit of [escort, superMinion]) expect(unit.position.y).toBeGreaterThan(13000);
});

it('does not cut a crowded corner through a temporary wall', () => {
  const { w } = statParityArena('caitlyn', 'thresh');
  const m = spawnMinion(w, 'blue', 'top', 'siege', { x: 1180, y: 11210 });
  const ally = spawnMinion(w, 'blue', 'top', 'melee', { x: 1180, y: 11250 });
  m.waypoint = ally.waypoint = 4;
  const cells = w.nav.addWall({ x: 900, y: 11500 }, { x: 1500, y: 11500 }, 80);
  updateMinionsLol(w);
  expect(m.waypoint).toBe(4);
  w.nav.removeWall(cells);
  advance(w, 60);
  expect(m.position.y).toBeGreaterThan(11800);
});

it('calls the victim’s soldiers only when a unit-targeted active P22 mark takes HP', () => {
  const vi = LOL_CATALOG.find((hero) => hero.slug === 'vi')!;
  const mark = vi.kit.W.primitives[0];
  if (mark?.id !== 'P22') throw new Error('Expected a mark primitive in the fixture');
  const activeMark = { ...mark, markId: 'test_active_mark', maxStacks: 1, attackTrigger: undefined, spellStacks: undefined };
  const kit = { ...vi.kit, W: { ...vi.kit.W, primitives: [activeMark] } };
  const { w, h, e } = statParityArena('vi', 'lux', undefined, { kit });
  w.tick = 100;
  w.place(h, { x: 7600, y: 8000 });
  w.place(e, { x: 7680, y: 8000 });
  const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 }); // 600 from caster, 520 from victim.
  responder.stunned = w.tick + 100;
  w.fog.refresh();
  const cast = () => {
    h.skills.W.cooldownTicks = 0;
    expect(w.skills.cast(h, { slot: 'W', targetUnitId: e.id })).toBe(true);
  };
  const hp = e.hp;
  e.passives.add('spell_shield');
  cast();
  expect(e.spellShieldReady).toBe(w.tick + 800);
  expect(e.hp).toBe(hp);
  expect(responder.helpUntil).toBe(0);
  shield(w, e, e, 300, 20);
  cast();
  expect(e.shield).toBeLessThan(300);
  expect(e.hp).toBe(hp);
  expect(responder.helpUntil).toBe(0);
  advance(w, 21);
  const before = e.hp;
  cast();
  expect(e.hp).toBeLessThan(before);
  expect(responder.target?.id).toBe(h.id);
  expect(responder.helpUntil).toBe(w.tick + 40);
});

it.each([
  ['vi', 'W', 'denting_blows', 3],
  ['twisted_fate', 'E', 'stacked_deck', 4],
] as const)('%s %s procs %s on attack %i and calls soldiers only for damage beyond the shield', (slug, slot, id, count) => {
  for (const absorbProc of [false, true]) {
    const { w, h, e } = statParityArena(slug, 'lux');
    w.tick = 101;
    w.place(e, { x: 7680, y: 8000 });
    w.fog.refresh();
    const skill = h.spec.kit[slot].primitives[0];
    if (skill?.id !== 'P22' || skill.effect.kind !== 'damage') throw new Error('Expected an on-hit damage mark');
    expect(w.skills.cast(h, { slot, targetUnitId: e.id })).toBe(false);
    const swing = () => {
      expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
      advance(w, h.nextAttack - w.tick);
    };
    const base = mitigated(h, e, h.stats.attackDamage, 'physical', w.tick);
    for (let i = 1; i < count; i++) {
      const taken = e.healthDamageTaken;
      swing();
      expect(e.healthDamageTaken - taken).toBe(base);
      expect(slug === 'vi' ? e.marks[id]?.stacks : h.stacks[id]).toBe(i);
    }
    const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
    responder.stunned = w.tick + 100;
    w.fog.refresh();
    const { damage } = skill.effect;
    const bonus = mitigated(h, e, skillPower(h, damage, h.skills[slot].rank, e), damage.type, w.tick);
    expect(bonus).toBeGreaterThan(0);
    shield(w, e, e, base + (absorbProc ? bonus : 0), 80);
    const taken = e.healthDamageTaken;
    swing();
    expect(e.shield).toBe(0);
    expect(e.healthDamageTaken - taken).toBe(absorbProc ? 0 : bonus);
    expect(w.events.filter((event) => event.kind === 'mark_proc' && event.markId === id)).toHaveLength(1);
    expect(responder.helpUntil > w.tick).toBe(!absorbProc);
    expect(responder.target === h).toBe(!absorbProc);
  }
});

it('settles Tristana’s targeted delayed mark once and calls defending minions on the explosion', () => {
  const {w,h,e}=statParityArena('tristana','lux');
  w.place(h,{x:7600,y:8000}); w.place(e,{x:7680,y:8000});
  const responder=spawnMinion(w,'red','mid','ranged',{x:8200,y:8000});
  responder.stunned=1000;
  w.fog.refresh();
  expect(w.skills.cast(h,{slot:'E',targetUnitId:e.id})).toBe(true);
  const expires=e.marks.explosive_charge!.expiresTick, hp=e.hp;
  e.passives.add('spell_shield'); // A shield gained after application is available for the next spell.
  advance(w,expires-w.tick-1);
  expect([e.hp,responder.helpUntil]).toEqual([hp,0]);
  advance(w,1);
  expect(e.hp).toBeLessThan(hp);
  expect(e.spellShieldReady).toBe(0);
  expect(responder.target?.id).toBe(h.id);
  expect(responder.helpUntil).toBe(w.tick+40);
});

it('calls on the targeted wall slam when a shield absorbed the initial Condemn hit', () => {
  const {w,h,e}=statParityArena('vayne','lux');
  w.place(h,{x:7600,y:8000}); w.place(e,{x:7820,y:8000});
  w.nav.addWall({x:8050,y:7700},{x:8050,y:8300},65);
  const responder=spawnMinion(w,'red','mid','ranged',{x:7200,y:8000}); responder.stunned=1000;
  w.fog.refresh();
  shield(w,e,e,estimate(w,h,'E',e),80);
  const hp=e.hp;
  expect(w.skills.cast(h,{slot:'E',targetUnitId:e.id})).toBe(true);
  expect([e.hp,e.shield,responder.helpUntil]).toEqual([hp,0,0]);
  advance(w,6);
  expect(e.hp).toBeLessThan(hp);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(responder.target?.id).toBe(h.id);
  expect(responder.helpUntil).toBeGreaterThan(w.tick);
});

it.each(['minion', 'summon'] as const)('breaks a live %s lock when the defender moves from in front of T1 toward T2', kind => {
  const { w, h } = statParityArena('caitlyn', 'thresh');
  const outer = w.turrets.find(s => s.id === 'blue-bot-outer')!;
  const at = (offset: number) => ({ x: outer.position.x + offset, y: outer.position.y });
  const m = spawnMinion(w, 'red', 'bot', 'melee', at(150));
  const defender = kind === 'minion' ? spawnMinion(w, 'blue', 'bot', 'melee', at(120)) : w.deploy(h, 'pet', at(120), 500, 500);
  defender.stunned = 500;
  updateMinionsLol(w);
  expect(m.target).toBe(defender);
  w.place(defender, at(-220));
  for (let i = 0; i < 45; i++) {
    w.tick++; updateMinionsLol(w);
    expect(m.target).toBe(outer);
    expect(m.position.x).toBeGreaterThanOrEqual(outer.position.x);
  }
  expect(outer.hp).toBeLessThan(outer.maxHp);
});

it('returns to a living T1 after displacement more than 1200 behind it, even with a fresh wave beside T2', () => {
  const { w } = statParityArena('caitlyn', 'thresh');
  const outer = w.turrets.find(s => s.id === 'blue-bot-outer')!;
  const inner = w.turrets.find(s => s.id === 'blue-bot-inner')!;
  const m = spawnMinion(w, 'red', 'bot', 'melee', { x: 11450, y: 1180 });
  updateMinionsLol(w);
  expect(m.target).toBe(outer);
  w.place(m, { x: inner.position.x + 280, y: inner.position.y });
  const defender = spawnMinion(w, 'blue', 'bot', 'melee', inner.position);
  defender.stunned = 500;
  const start = m.position.x;
  for (let i = 0; i < 200; i++) {
    w.tick++; updateMinionsLol(w);
    expect(m.target).toBe(outer);
  }
  expect(m.position.x).toBeGreaterThan(start + 3000);
  expect(inner.hp).toBe(inner.maxHp);
  expect(outer.hp).toBeLessThan(outer.maxHp);
});

it.each(['top', 'mid', 'bot'] as const)('ends the %s approach at the living inhibitor before the deeper base waypoint', lane => {
  const { w } = statParityArena('caitlyn', 'thresh');
  for (const s of w.turrets) if (s.side === 'red' && s.lane === lane) s.hp = 0;
  const crystal = w.structures.find(s => s.id === 'red-' + lane + '-crystal')!;
  const road = RIFT_MAP_SPEC.lanes[lane].waypoints;
  const origin = road[road.length - 3]!, from = projectPointToPolyline(crystal.position, road);
  const wave = [spawnMinion(w, 'blue', lane, 'melee', origin), spawnMinion(w, 'blue', lane, 'melee', origin)];
  wave[0]!.waypoint = road.length - 2; // The other soldier arrives by displacement with its original waypoint.
  for (const m of wave) m.nextScan = w.tick + 60;
  for (let i = 0; i < 115; i++) {
    w.tick++; updateMinionsLol(w);
    for (const m of wave) {
      const p = projectPointToPolyline(m.position, road);
      expect(p.segmentIndex + p.t).toBeGreaterThanOrEqual(road.length - 3);
      expect(p.segmentIndex + p.t).toBeLessThanOrEqual(from.segmentIndex + from.t);
    }
  }
  for (const m of wave) expect(m.target).toBe(crystal);
  expect(crystal.hp).toBeLessThan(crystal.maxHp);
});

it('continues an existing base siege across inhibitor respawn only while the base stays vulnerable', () => {
  const { w } = statParityArena('caitlyn', 'thresh');
  const crystal = w.structures.find(s => s.id === 'red-mid-crystal')!;
  const other = w.structures.find(s => s.id === 'red-top-crystal')!;
  const gate = w.turrets.find(s => s.id === 'red-gate-1')!;
  for (const s of w.turrets) if (s.side === 'red' && s.lane === 'mid') s.hp = 0;
  crystal.hp = other.hp = 0;
  const m = spawnMinion(w, 'blue', 'mid', 'melee', gate.position);
  updateMinionsLol(w);
  expect(m.target).toBe(gate);
  crystal.hp = crystal.maxHp;
  w.tick++; updateMinionsLol(w);
  expect(m.target).toBe(gate);
  other.hp = other.maxHp;
  w.tick++; updateMinionsLol(w);
  expect(m.target).toBe(crystal);
});

it.each(['top', 'bot'] as const)('uses signed lane progress for heroes beside the %s outer and rejects off-lane pursuit', lane => {
  const { w, h, e } = statParityArena('caitlyn', 'thresh');
  const blue = lane === 'top', side = blue ? 'blue' : 'red', hero = blue ? e : h;
  const at = (y: number) => blue ? { x: 4750, y } : mirrorPoint({ x: 4750, y });
  const m = spawnMinion(w, side, lane, 'melee', at(14205));
  w.place(hero, at(14200)); w.fog.refresh();
  expect(canMinionTargetHero(w, m, hero, 500)).toBe(true);
  w.place(hero, at(13700)); w.fog.refresh();
  expect(canMinionTargetHero(w, m, hero, 700)).toBe(false);
  const pet = w.deploy(hero, 'pet', at(13700), 500, 300);
  w.tick++; updateMinionsLol(w);
  expect(m.target).not.toBe(pet);
});

it('requires actual HP loss for AA calls, accepts the victim-side 550 radius and keeps that lock up to 700', () => {
  const { w, h, e } = statParityArena('caitlyn', 'thresh');
  w.tick = 100;
  w.place(h, { x: 7675, y: 8000 }); w.place(e, { x: 8325, y: 8000 });
  const responder = spawnMinion(w, 'red', 'mid', 'melee', e.position);
  const far = spawnMinion(w, 'red', 'mid', 'melee', { x: 8376, y: 8000 });
  w.fog.refresh();
  shield(w, e, e, 10, 80);
  expect(w.damage(h, e, 10, 'true', 'attack')).toBe(0);
  expect(responder.helpUntil).toBe(0);
  expect(w.damage(h, e, 1, 'true', 'attack')).toBe(1);
  expect(responder.target).toBe(h);
  expect(responder.helpUntil).toBe(140);
  expect(far.helpUntil).toBe(0);
  w.place(responder, { x: 8375, y: 8000 });
  w.tick++; updateMinionsLol(w);
  expect(responder.target).toBe(h);
  w.place(responder, { x: 8376, y: 8000 });
  w.tick++; updateMinionsLol(w);
  expect(responder.helpUntil).toBe(0);
  expect(responder.target).not.toBe(h);
});


it.each(['hit','shield','area'] as const)('applies minion calls to actual unit-targeted hook damage (%s)', mode => {
  const {w,h,e}=statParityArena(mode==='area'?'pyke':'darius','lux');
  const outer=w.turrets.find(t=>t.id==='red-mid-outer')!;
  w.place(h,{x:outer.position.x-530,y:outer.position.y-530});
  w.place(e,{x:outer.position.x-375,y:outer.position.y-375});
  e.hp=e.maxHp=3000;
  const responder=spawnMinion(w,'red','mid','ranged',e.position);
  w.fog.refresh();
  if (mode==='shield') shield(w,e,e,3000,80);
  const prev=e.hp;
  expect(w.skills.cast(h,{slot:'R',targetUnitId:e.id,targetPos:e.position})).toBe(true);
  advance(w,15);
  expect(e.hp).toBeGreaterThan(0);
  expect(e.hp<prev).toBe(mode!=='shield');
  expect(responder.helpUntil>w.tick).toBe(mode==='hit');
  if (mode==='hit') expect(responder.target?.id).toBe(h.id);
});

it.each(['primary absorbed', 'all absorbed', 'spell shield'] as const)('uses the full Vayne Condemn impact including Silver Bolts (%s)', mode => {
  const { w, h, e } = statParityArena('vayne', 'lux');
  w.tick = 101;
  for (let i = 0; i < 2; i++) {
    expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
    advance(w, h.nextAttack - w.tick);
  }
  expect(e.marks.silver_bolts?.stacks).toBe(2);
  const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
  responder.stunned = w.tick + 100;
  w.fog.refresh();
  const primary = estimate(w, h, 'E', e);
  expect(primary).toBe(41);
  if (mode === 'spell shield') e.passives.add('spell_shield');
  else shield(w, e, e, primary + (mode === 'all absorbed' ? 40 : 0), 80);
  const hp = e.hp;
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: e.id })).toBe(true);
  advance(w, h.spec.kit.E.primitives[0]!.castDelayTicks);
  const damage = mode === 'primary absorbed' ? 40 : 0;
  expect(hp - e.hp).toBe(damage);
  expect(responder.helpUntil).toBe(damage ? w.tick + 40 : 0);
  expect(responder.target === h).toBe(Boolean(damage));
});

it.each([['nasus', 24], ['garen', 52]] as const)('%s calls soldiers on empowered AA damage beyond the shield', (slug, bonus) => {
  for (const absorbAll of [false, true]) {
    const { w, h, e } = statParityArena(slug, 'lux');
    w.tick = 101;
    w.place(e, { x: h.position.x + 100, y: h.position.y });
    const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
    responder.stunned = 1000;
    w.fog.refresh();
    const base = estimate(w, h, 'AA', e);
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
    shield(w, e, e, base + (absorbAll ? bonus : 0), 80);
    const hp = e.hp;
    expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
    advance(w, h.attackAt - w.tick);
    expect(e.shield).toBe(0);
    expect(hp - e.hp).toBe(absorbAll ? 0 : bonus);
    expect(responder.helpUntil).toBe(absorbAll ? 0 : w.tick + 40);
    expect(responder.target === h).toBe(!absorbAll);
  }
});

it('keeps collateral splash from a unit-targeted Jhin grenade out of the minion call', () => {
  const { w, h, e } = statParityArena('jhin', 'lux');
  w.tick = 101;
  const soldier = spawnMinion(w, 'red', 'mid', 'melee', { x: e.position.x - 60, y: e.position.y });
  const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
  soldier.stunned = responder.stunned = 1000;
  w.fog.refresh();
  const hp = e.hp;
  expect(w.skills.cast(h, { slot: 'Q', targetUnitId: soldier.id })).toBe(true);
  advance(w, 1);
  expect(e.hp).toBeLessThan(hp);
  expect(responder.helpUntil).toBe(0);
});

it.each([['darius', 'R'], ['malphite', 'Q'], ['garen', 'Q']] as const)(
  '%s %s calls on the lethal 12 HP even when Guardian Angel revives the defender in the same tick', (slug, slot) => {
    const { w, h, e } = statParityArena(slug, 'lux');
    w.tick = 101;
    w.place(e, { x: 7680, y: 8000 });
    const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
    responder.stunned = 1000;
    w.fog.refresh();
    e.gold = 5000;
    expect(buy(e, 'guardian_angel', w.tick)).toBe(true);
    e.hp = 12;
    if (slug === 'garen') {
      shield(w, e, e, estimate(w, h, 'AA', e), 80);
      expect(w.skills.cast(h, { slot })).toBe(true);
      expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
    } else expect(w.skills.cast(h, { slot, targetUnitId: e.id })).toBe(true);
    while (!e.reviveReady && w.tick < 119) advance(w, 1);
    expect([h.damageDealt, e.hp, e.shield, e.stasis, e.reviveReady]).toEqual([12, 232, 0, w.tick + 60, w.tick + 6000]);
    expect(responder.helpUntil).toBe(w.tick + 40);
    expect(responder.target?.id).toBe(h.id);
  }
);

it('keeps Lee Sin’s directional Q and its automatic dash to the marked target outside unit-spell calls', () => {
  const { w, h, e } = statParityArena('lee_sin', 'lux');
  w.tick = 101;
  const responder = spawnMinion(w, 'red', 'mid', 'ranged', { x: 8200, y: 8000 });
  responder.stunned = 1000;
  w.fog.refresh();
  expect(h.spec.kit.Q.targeting).toBe('direction');
  let hp = e.hp;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 8);
  expect(e.hp).toBeLessThan(hp);
  expect(responder.helpUntil).toBe(0);
  hp = e.hp;
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  advance(w, 6);
  expect(e.hp).toBeLessThan(hp);
  expect(responder.helpUntil).toBe(0);
});
