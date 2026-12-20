import { expect, it } from 'vitest';
import { MAP_SIZE, PlayerObservationSchema, RIFT_MAP_SPEC, SkillPrimitiveSpecSchema } from '@arena/protocol';
import type { SkillPrimitiveSpec, Vec2 } from '@arena/protocol';
import { spawnMinion } from '../src/battlefield.js';
import { basicAttack, controlDuration } from '../src/combat.js';
import { distance2 } from '../src/navigation.js';
import { advance, arena, primitives } from './fixtures.js';

function primitive<I extends SkillPrimitiveSpec['id']>(id: I): Extract<SkillPrimitiveSpec, { id: I }> {
  return SkillPrimitiveSpecSchema.parse({ ...primitives.find(p => p.id === id), castDelayTicks: 0 }) as Extract<SkillPrimitiveSpec, { id: I }>;
}
function setup() { const w = arena(); return { w, h: w.heroes.B1, e: w.heroes.R1 }; }

it('P01 stops on the first body and P02 pierces with cumulative falloff or ignores minions', () => {
  for (const mode of ['block','pierce','heroes'] as const) {
    const { w, h, e } = setup();
    const m = spawnMinion(w, 'red', 'mid', 'melee', { x: 7750, y: 8000 });
    const p = mode === 'block' ? primitive('P01') : { ...primitive('P02'), heroesOnly: mode === 'heroes', damageFalloffBps: 5000 };
    w.skills.schedule(h, p, e.position, e, 1, null);
    advance(w, 5);
    expect(m.hp < m.maxHp).toBe(mode !== 'heroes');
    if (mode === 'block') expect(e.hp).toBe(e.maxHp);
    else {
      const taken = e.maxHp - e.hp;
      expect(taken).toBeGreaterThan(0);
      expect(taken).toBe(mode === 'heroes' ? 50 : 25);
    }
  }
});
it.each([
  [MAP_SIZE - 60, 8000, 60, 80, MAP_SIZE, 8080],
  [MAP_SIZE - 250, 8000, 250, 0, MAP_SIZE, 8000],
  [0, MAP_SIZE - 100, 0, 100, 0, MAP_SIZE],
  [60, 8000, -60, 80, 0, 8080],
  [8000, MAP_SIZE - 80, 60, 80, 8060, MAP_SIZE],
  [8000, 80, 60, -80, 8060, 0],
  [MAP_SIZE - 60, MAP_SIZE - 40, 60, 80, MAP_SIZE - 30, MAP_SIZE],
  [MAP_SIZE, 8000, 60, 80, MAP_SIZE, 8000],
] as const)('ends a missile at the first map edge from (%i, %i) along (%i, %i)', (x, y, dx, dy, endX, endY) => {
  const { w, h } = setup();
  const shot = { ...primitive('P02'), projectileSpeed: 250, canPierceTerrain: true };
  const missile = w.skills.launch(h, shot, { x: x + dx, y: y + dy }, 1, { slot: 'Q', hit: false, opening: null },
    MAP_SIZE * 2, undefined, { x, y });
  const ends: Vec2[] = [];
  missile.onRangeEnd = at => ends.push(at);
  w.skills.advance();
  expect(w.skills.missiles).toHaveLength(0);
  expect(missile.position).toEqual({ x: endX, y: endY });
  w.skills.advance();
  expect(ends).toEqual([{ x: endX, y: endY }]);
});

it('clips the last swept segment, keeps in-bounds contacts and allows an inward return', () => {
  const { w, h, e } = setup();
  const origin = { x: MAP_SIZE - 180, y: 8000 }, edge = { x: MAP_SIZE, y: 8240 };
  const shot = { ...primitive('P02'), width: 20, projectileSpeed: 600, canPierceTerrain: true };
  const token = { slot: 'Q' as const, hit: false, opening: null };
  w.place(e, { x: MAP_SIZE - 60, y: 8160 });
  w.place(w.heroes.R2, { x: MAP_SIZE - 10, y: 8460 });
  const outgoing = w.skills.launch(h, shot, edge, 1, token, 1200, undefined, origin);
  const hits: string[] = [];
  outgoing.onContact = u => { hits.push(u.id); return 'pierce'; };
  outgoing.onRangeEnd = at => { w.skills.launch(h, shot, origin, 1, token, 1200, undefined, at); };
  w.skills.advance();
  expect(hits).toEqual([e.id]);
  expect(outgoing.distance).toBe(300);
  expect(w.skills.missiles).toHaveLength(1);
  expect(w.skills.missiles[0]!.position).toEqual(edge);
  w.skills.advance();
  expect(w.skills.missiles[0]!.position).toEqual({ x: MAP_SIZE - 360, y: 7760 });
});

it('lets a barrier intercept the final segment before the edge without triggering a range effect', () => {
  const { w, h, e } = setup();
  w.place(h, { x: MAP_SIZE - 500, y: 8000 });
  w.place(e, { x: MAP_SIZE - 100, y: 8000 });
  w.skills.schedule(e, { ...primitive('P09'), width: 450 }, h.position, null, 1, null);
  const shot = { ...primitive('P02'), width: 20, projectileSpeed: 800, canPierceTerrain: true };
  const m = w.skills.launch(h, shot, e.position, 1, { slot: 'Q', hit: false, opening: null }, 1200);
  let end: Vec2 | undefined;
  m.onRangeEnd = at => { end = at; };
  w.skills.advance();
  expect(w.skills.missiles).toHaveLength(0);
  expect(e.hp).toBe(e.maxHp);
  expect(end).toBeUndefined();
});

it('P03 records threats behind blockers and pulls and stuns a directly hit champion', () => {
  for (const blocked of [true, false]) {
    const { w, h, e } = setup();
    if (blocked) spawnMinion(w, 'red', 'mid', 'melee', { x: 7740, y: 8000 });
    w.skills.schedule(h, primitive('P03'), e.position, e, 1, null); advance(w, 5);
    expect(e.bill.hookExposure).toEqual({ attempts: 1, hits: blocked ? 0 : 1 });
    expect(e.stunned > w.tick).toBe(!blocked);
    expect(e.position.x).toBe(blocked ? 7900 : h.position.x);
  }
});
it('P04 keeps its windup and red-circle warning separate; leaving the circle counts a dodge', () => {
  for (const dodge of [false, true]) {
    const { w,h,e } = setup();
    w.skills.schedule(h, { ...primitive('P04'), castDelayTicks: 3, detonationTicks: 10 }, e.position, e, 1, null);
    advance(w, 2); expect(w.skills.fields).toHaveLength(0);
    advance(w, 1); expect(w.skills.fields).toHaveLength(1);
    if (dodge) w.place(e, { x: 8500, y: 8000 });
    advance(w, 9); expect(e.hp).toBe(e.maxHp);
    advance(w, 1); expect(e.hp < e.maxHp).toBe(!dodge); expect(e.bill.redCircleExposure).toEqual({ attempts: 1, hits: dodge ? 0 : 1 });
  }
});
it('P05 distinguishes inner and outer rings and pays healing only for outer champion hits', () => {
  const { w,h,e } = setup(), inner = w.heroes.R2; h.hp -= 100;
  w.place(inner, { x: 7620, y: 8000 }); w.place(e, { x: 7720, y: 8000 });
  w.skills.schedule(h, primitive('P05'), h.position, null, 1, null);
  expect(e.maxHp - e.hp).toBeGreaterThan(inner.maxHp - inner.hp);
  expect(h.hp).toBe(h.maxHp - 80);
});
it.each(['slow','silence','knockback'] as const)('P06 applies %s only inside the forward cone', kind => {
  const { w,h,e } = setup(), back = w.heroes.R2; w.place(back, { x: 7500, y: 8000 });
  const control = kind === 'slow' ? { kind, durationTicks: 20, slowBps: 4000 } : kind === 'silence' ? { kind, durationTicks: 20 } : { kind, durationTicks: 10, distance: 150 };
  w.skills.schedule(h, { ...primitive('P06'), control }, e.position, e, 1, null);
  expect(back.hp).toBe(back.maxHp); expect(e.hp).toBeLessThan(e.maxHp);
  expect(kind === 'slow' ? e.slowBps : kind === 'silence' ? e.silenced : e.position.x).toBe(kind === 'slow' ? 4000 : kind === 'silence' ? 20 : 8050);
});
it.each([false,true])('P07 terrain crossing=%s lands on walkable ground and sweeps a path or arms an attack', through => {
  const { w,h,e } = setup();
  w.nav.addWall({ x: 7810, y: 7830 }, { x: 7810, y: 8170 }, 85);
  const p = { ...primitive('P07'), dashDistance: 485, dashTicks: 5, canPierceTerrain: through, hitMode: through ? 'path' as const : 'next_attack' as const };
  w.skills.schedule(h,p,e.position,e,1,null); advance(w,5);
  expect(w.nav.isWalkable(h.position)).toBe(true); expect(h.position.x > 7810).toBe(through);
  expect(e.hp < e.maxHp).toBe(through); expect(!!h.nextHit).toBe(!through);
});
it('P08 shoots a nearby enemy and vaults in the opposite direction over several ticks', () => {
  const {w,h,e} = setup(); w.skills.schedule(h, primitive('P08'), e.position, e, 1, null);
  expect(e.hp).toBeLessThan(e.maxHp); advance(w, 1); expect(h.position.x).toBeLessThan(7600);
  advance(w, 4); expect(h.position.x).toBe(7350);
});
it.each(['P01','P02','P03','P11','P16','AA'] as const)('P09 intercepts %s and expires after exactly fifty ticks', id => {
  const { w,h,e } = setup();
  w.skills.schedule(e, { ...primitive('P09'), width: 450 }, h.position, null, 1, null);
  if (id === 'AA') { h.stats.attackRange = 550; w.skills.cast(h,{ slot:'AA', targetUnitId:e.id }); }
  else if (id === 'P16') w.skills.schedule(h,{ ...primitive(id), effect:{kind:'beam', damage:primitive('P01').damage} },e.position,e,1,null);
  else w.skills.schedule(h,primitive(id),e.position,e,1,null);
  advance(w, 49); expect(e.hp).toBe(e.maxHp); expect(w.projectiles).toHaveLength(0); expect(w.skills.barriers).toHaveLength(1);
  advance(w,1); expect(w.skills.barriers).toHaveLength(0);
});
it('P10 creates a destructible autonomous turret and a true-sight beacon', () => {
  const {w,h,e} = setup(); const p = primitive('P10');
  w.skills.schedule(h,p,h.position,null,1,null); const turret = w.summons[0]!;
  advance(w, 2); expect(e.hp).toBeLessThan(e.maxHp);
  w.damage(e,turret,1000,'true'); advance(w,1); expect(w.summons).toHaveLength(0);
  e.stealth = 100; w.fog.refresh(); expect(w.observation(h.seatId).sense.visibleEnemies).toHaveLength(0);
  w.skills.schedule(h,{...p,deployable:{kind:'ward',visionRadius:900,revealsStealth:true}},h.position,null,1,null);
  advance(w,1); expect(w.wards[0]?.hp).toBe(p.hitPoints); expect(w.observation(h.seatId).sense.visibleEnemies.map(a=>a.id)).toContain(e.id);
});
it('P11 release after minimum charge and maximum charge produce different ranges and can be interrupted', () => {
  const lengths: number[] = [];
  for (const charge of [10,30]) {
    const {w,h,e} = setup(); w.skills.schedule(h,primitive('P11'),e.position,e,1,'Q'); advance(w,charge);
    if (charge === 10) w.skills.cast(h,{slot:'Q',targetPos:e.position});
    lengths.push(w.projectiles[0]!.range);
  }
  expect(lengths).toEqual([400,1000]);
  const {w,h,e} = setup(); w.skills.schedule(h,primitive('P11'),e.position,e,1,'Q'); h.stunned = 20; advance(w,31);
  expect(w.projectiles).toHaveLength(0); expect(e.hp).toBe(e.maxHp);
});
it('aims a directional P11 at the release point even if the first cast specified a unit', () => {
  const { w, h, e } = setup();
  w.skills.schedule(h, primitive('P11'), { ...e.position }, e, 1, 'Q');
  advance(w, 10);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: { x: h.position.x, y: h.position.y + 400 } })).toBe(true);
  expect(w.projectiles[0]).toMatchObject({ dx: 0, dy: 1 });
});
it.each([false,true])('P12 breaks on separation=%s, otherwise roots at tick thirty', separate => {
  const {w,h,e} = setup(); w.skills.schedule(h,primitive('P12'),e.position,e,1,null);
  advance(w,15); if (separate) w.place(e,{x:9000,y:8000}); advance(w,14); expect(e.rooted).toBe(0);
  advance(w,1); expect(e.rooted > w.tick).toBe(!separate);
});
it('P13 modifies both collision and pathfinding, then removes only its own cells at tick eighty', () => {
  const {w,h} = setup(), goal = { x: 8500, y: 8000 };
  expect(w.nav.findPath(h.position,goal)).toEqual([goal]);
  const site = {x:8000,y:8000}; w.skills.schedule(h,{...primitive('P13'), length:650,width:110},site,null,1,null);
  expect(w.nav.isWalkable(site)).toBe(false);
  const route = w.nav.findPath(h.position,goal); expect(route.length).toBeGreaterThan(1);
  let prev: Vec2 = h.position; for (const wp of route) { expect(w.nav.clear(prev,wp)).toBe(true); prev=wp; }
  advance(w,80); expect(w.nav.findPath(h.position,goal)).toEqual([goal]);
});
it('P14 hides from ordinary vision, reveals near a tower, and consumes the opening bonus once', () => {
  const {w,h,e} = setup(); w.place(e,{x:7740,y:8000}); w.fog.refresh();
  w.skills.schedule(h,primitive('P14'),h.position,null,1,null); w.fog.refresh(); expect(w.observation(e.seatId).sense.visibleEnemies).toHaveLength(0);
  w.skills.cast(h,{slot:'AA',targetUnitId:e.id}); advance(w,3); expect(h.stealth).toBe(0); expect(e.maxHp - e.hp).toBeGreaterThan(h.stats.attackDamage);
  w.skills.schedule(h,primitive('P14'),h.position,null,1,null); w.place(h,RIFT_MAP_SPEC.bases.red.fountain.center); w.fog.refresh();
  expect(w.observation(e.seatId).sense.visibleEnemies.some(a=>a.id===h.id)).toBe(true);
});
it('P15 resets its designated cooldown only for participation inside forty ticks', () => {
  for (const wait of [39,41]) {
    const {w,h,e}=setup(); e.hp=145; h.skills.E.cooldownTicks=200;
    w.skills.schedule(h,{...primitive('P15'),healthThresholdBps:4000,missingHealthDamageBps:0},e.position,e,1,null);
    advance(w,wait); w.damage(h,e,1000,'true'); expect(h.skills.E.cooldownTicks===0).toBe(wait===39);
  }
});
it('P16 lands on an ally with shield and knockup, and its beam travels through multiple bodies', () => {
  const {w,h,e}=setup(), ally=w.heroes.B2; w.place(ally,{x:7870,y:8000});
  const p=primitive('P16'); w.skills.schedule(h,p,ally.position,ally,1,null);
  expect(h.position).toEqual(ally.position); expect(ally.shield).toBe(100); expect(e.stunned).toBe(8);
  w.place(h,{x:7600,y:8000}); const e2=w.heroes.R2; w.place(e2,{x:8050,y:8000});
  w.skills.schedule(h,{...p,range:24000,effect:{kind:'beam',damage:primitive('P01').damage}},e.position,e,1,null);
  advance(w,10); expect([e,e2].every(a=>a.hp<a.maxHp)).toBe(true);
  expect(distance2(h.position,ally.position)).toBeGreaterThan(0);
  expect(PlayerObservationSchema.safeParse(w.observation(h.seatId)).success).toBe(true);
});


it('resolves capsule contacts in travel order when a fast piercing shot reaches a unit and a shield in one tick', () => {
  const {w,h,e} = setup(), front = w.heroes.R2;
  w.place(e,{x:8230,y:8000}); w.place(front,{x:7800,y:8000});
  w.skills.schedule(e,primitive('P09'),h.position,null,1,null);
  w.skills.schedule(h,{...primitive('P02'),projectileSpeed:1000},e.position,null,1,null);
  advance(w,1);
  expect(front.hp).toBeLessThan(front.maxHp); expect(e.hp).toBe(e.maxHp); expect(w.projectiles).toHaveLength(0);
});

it('counts an opponent who enters a telegraph and exits before detonation', () => {
  const {w,h,e}=setup();
  const center={x:8270,y:8000};
  w.skills.schedule(h,primitive('P04'),center,null,1,null);
  w.place(e,center); advance(w,2);
  w.place(e,{x:8700,y:8000}); advance(w,20);
  expect(e.bill.redCircleExposure).toEqual({hits:0,attempts:1});
});


it('scales tank damage from health and armor and applies P17 healing, shielding and allied Inspire', async () => {
  const {skillPower}=await import('../src/entities.js');
  const {buy}=await import('../src/shop.js');
  const w=arena(), h=w.heroes.B1, ally=w.heroes.B2, distant=w.heroes.B3;
  const d={base:40,perRank:10,type:'magic' as const,attackDamageBps:0,abilityPowerBps:0,maxHealthBps:100,bonusHealthBps:200,armorBps:4000};
  const before=skillPower(h,d,1); h.gold=12000; buy(h,'sunfire_aegis',0);
  expect(skillPower(h,d,1)-before).toBe(34);
  buy(h,'ardent_censer',0); w.place(ally,h.position); h.hp=ally.hp=distant.hp=100;
  const spell={...primitive('P01'), id:'P17' as const, kind:'ALLY_HEAL_SHIELD' as const, radius:600,
    base:100,perRank:0,abilityPowerBps:0,durationTicks:50,castDelayTicks:0};
  w.skills.schedule(h,{...spell,mode:'heal'},h.position,null,1,null);
  expect([h.hp,ally.hp,distant.hp]).toEqual([212,212,100]); expect(ally.inspired).toBe(120);
  ally.hp = ally.maxHp;
  w.skills.schedule(h,{...spell,mode:'shield'},h.position,null,1,null);
  expect(ally.shield).toBe(112); expect(ally.shieldUntil).toBe(50);
});


it('P18 follows the caster, empowers attacks once per hit and expires on the boundary', () => {
  const { w, h, e } = setup(), p = primitive('P18'), base = { ...h.stats };
  h.spec = { ...h.spec, kit: { ...h.spec.kit, Q: { ...h.spec.kit.Q, primitives: [p], targeting: 'self' } } };
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(h.stats.moveSpeed).toBe(Math.round(base.moveSpeed * 1.2));
  expect(h.stats.attacksPerThousandTicks).toBe(Math.round(base.attacksPerThousandTicks * 1.4));
  expect(controlDuration(h, 20)).toBe(14);
  w.place(h, { x: 7800, y: 8050 }); w.fog.refresh();
  expect(w.observation(e.seatId).sense.activeSkillshots).toContainEqual(expect.objectContaining({
    primitiveId: 'P18', position: h.position, geometry: { shape: 'circle', center: h.position, radius: h.radius * 2 },
  }));
  h.hp = 100;
  basicAttack(w, h, e); basicAttack(w, h, e);
  expect(h.hp).toBe(116);
  expect(e.maxHp - e.hp).toBe(2 * (38 + 50));
  expect(h.bill.skillHitRateBySlot.Q).toEqual({ attempts: 1, hits: 1 });
  advance(w, p.durationTicks - 1);
  expect(w.skills.fields).toHaveLength(1);
  advance(w, 1);
  expect(h.stats).toEqual(base); expect(h.steroid).toBeNull(); expect(controlDuration(h, 20)).toBe(20);
  expect(w.skills.fields).toHaveLength(0);
  const hp = e.hp; basicAttack(w, h, e); expect(hp - e.hp).toBe(38);
});

it('P18 hides a stealthed enemy aura while keeping the allied aura visible', () => {
  const { w, h, e } = setup();
  w.skills.schedule(h, primitive('P18'), h.position, null, 1, null);
  h.stealth = 100;
  w.fog.refresh();
  expect(w.observation(e.seatId).sense.activeSkillshots).toHaveLength(0);
  expect(w.observation(h.seatId).sense.activeSkillshots[0]?.primitiveId).toBe('P18');
});

it('P18 applies on-hit damage through a fully shielded AA without lifesteal', () => {
  const { w, h, e } = setup();
  w.skills.schedule(h, primitive('P18'), h.position, null, 1, null);
  h.hp = 100;
  e.shield = 38;
  e.stasis = w.tick + 1;
  basicAttack(w, h, e);
  expect(e.shield).toBe(38);
  e.stasis = 0;
  basicAttack(w, h, e);
  expect(e.shield).toBe(0);
  expect(e.hp).toBe(e.maxHp - 50);
  expect(h.hp).toBe(100);
});

it('P19 checks spell shield on contact before grounding, slowing or dealing pulse damage', () => {
  const { w, h, e } = setup();
  e.passives.add('spell_shield');
  w.skills.schedule(h, primitive('P19'), e.position, null, 1, null);
  expect(w.observation(e.seatId).self.grounded).toBe(false);
  expect(w.observation(e.seatId).self.groundedTicks).toBe(0);
  expect(e.spellShieldReady).toBe(0);
  expect(w.skills.grounded(e)).toBe(false);
  expect(e.spellShieldReady).toBeGreaterThan(w.tick);
  expect(w.skills.slowBps(e)).toBe(0);
  w.skills.advance();
  expect(e.hp).toBe(e.maxHp);
  expect(w.skills.grounded(e)).toBe(false);
});

it('P19 pulses on schedule, slows occupants and rejects grounded mobility before spending resources', () => {
  const { w, h, e } = setup();
  const zone = { ...primitive('P19'), durationTicks: 12, pulseIntervalTicks: 4 };
  h.spec = { ...h.spec, kit: { ...h.spec.kit, Q: { ...h.spec.kit.Q, primitives: [zone], targeting: 'point' } } };
  e.spec = { ...e.spec, kit: { ...e.spec.kit, Q: { ...e.spec.kit.Q, primitives: [primitive('P07')] },
    E: { ...e.spec.kit.E, primitives: [primitive('P08')], targeting: 'unit' } } };
  e.skills.E.rank = 1;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  w.skills.advance();
  expect(w.skills.fields[0]).toMatchObject({ primitiveId: 'P19', geometry: { shape: 'circle', center: e.position } });
  expect(w.observation(e.seatId).self.grounded).toBe(true);
  expect(w.observation(e.seatId).self.groundedTicks).toBe(12);
  const center = { ...e.position }, hp = e.hp, mana = e.mana;
  expect(e.maxHp - hp).toBe(50); expect(w.skills.slowBps(e)).toBe(zone.slowBps);
  expect(w.skills.slowBps(h)).toBe(0);
  for (const slot of ['Q','E','SUMMONER_1'] as const)
    expect(w.skills.cast(e, { slot, targetUnitId: h.id, targetPos: h.position })).toBe(false);
  expect([e.mana, e.skills.Q.cooldownTicks, e.skills.E.cooldownTicks, e.summoners[0].cooldownTicks]).toEqual([mana, 0, 0, 0]);
  advance(w, 3); expect(e.hp).toBe(hp); advance(w, 1); expect(e.hp).toBe(hp - 50);
  w.place(e, { x: center.x + zone.radius + 1, y: center.y });
  expect(w.skills.slowBps(e)).toBe(0); expect(w.skills.grounded(e)).toBe(false);
  advance(w, 4); expect(e.hp).toBe(hp - 50);
  w.place(e, center); advance(w, 3);
  expect(w.observation(e.seatId).self).toMatchObject({ grounded: true, groundedTicks: 1 });
  advance(w, 1);
  expect(e.hp).toBe(hp - 50); expect(w.skills.fields).toHaveLength(0);
  expect(h.bill.skillHitRateBySlot.Q).toEqual({ attempts: 1, hits: 1 });
  expect(w.skills.cast(e, { slot: 'SUMMONER_1', targetPos: h.position })).toBe(true);
});
