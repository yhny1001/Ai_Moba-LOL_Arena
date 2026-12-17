import { expect, it, vi } from 'vitest';
import { distance2, RiftNavigation } from '../src/navigation.js';
import { cast, duel, step } from './lol-world-fixture.js';

for (const slug of ['naafiri', 'yorick']) {
  it.each(['raptors', 'scuttle', 'elemental_dragon'] as const)('%s respects owner leash and engagement with ' + slug, kind => {
    const { w, h, e } = duel(slug);
    w.place(e, w.heroes.R2.position);
    if (slug === 'yorick') {
      cast(w, h, 'R');
      step(w, 20);
    }
    const pets = w.deployables.filter(d => d.owner === h && d.variant === (slug === 'naafiri' ? 'packmate' : 'mist_walker'));
    expect(pets.length).toBeGreaterThan(0);
    const m = w.monsters.find(u => u.kind === kind)!;
    m.respawnAt = w.nextMonsterSpawn = w.tick + 1;
    step(w, 2);
    expect(m.hp).toBe(m.maxHp);
    if (kind === 'scuttle') {
      expect(w.activeMonsters.has(m)).toBe(true);
      // Let the crab patrol far enough that home and current leash circles disagree.
      for (let i = 0; i < 500 && distance2(m.home, m.position) < (m.leashRadius + 180) ** 2; i++) step(w, 1);
      expect(distance2(m.home, m.position)).toBeGreaterThan(m.leashRadius ** 2);
    }
    const hit = vi.spyOn(w, 'damage');
    const bites = () => hit.mock.calls.filter(([src, dst], i) =>
      src?.type === 'summon' && pets.includes(src) && dst === m && hit.mock.results[i]!.value > 0).length;
    const outside = kind === 'scuttle' ? m.home : { x: m.home.x + m.leashRadius + 150, y: m.home.y };
    const putPetsAtCamp = () => { for (const d of pets) w.place(d, m.position); };
    const hold = (ticks: number, passing = false) => {
      let resets = 0;
      for (let i = 0; i < ticks; i++) {
        const prev = m.hp;
        const action = passing ? { mode: 'step_dir' as const, dir: { x: 0, y: 1 } } : { mode: 'stop' as const };
        step(w, 1, { B1: { move: action } });
        if (passing) expect(distance2(h.position, kind === 'scuttle' ? m.position : m.home)).toBeGreaterThan(m.leashRadius ** 2);
        if (prev < m.maxHp && m.hp === m.maxHp) resets++;
      }
      expect(resets).toBe(0);
    };
    w.place(h, outside);
    putPetsAtCamp();
    w.fog.refresh();
    expect(w.fog.visible(h.side, m)).toBe(true);
    hold(3, true);
    expect(h.position).not.toEqual(outside);
    expect([bites(), m.hp]).toEqual([0, m.maxHp]);

    w.place(h, m.position);
    putPetsAtCamp();
    hold(8);
    expect([bites(), m.hp]).toEqual([0, m.maxHp]);

    const ally = w.heroes.B2;
    w.place(ally, m.position);
    w.damage(ally, m, 30, 'true');
    expect(m.target).toBe(ally);
    w.place(h, outside);
    putPetsAtCamp();
    const wounded = m.hp;
    hold(3, true);
    expect([bites(), m.hp]).toEqual([0, wounded]);

    w.place(h, m.position);
    w.fog.refresh();
    cast(w, h, 'AA', m);
    putPetsAtCamp();
    const before = m.hp;
    hold(15);
    expect(bites()).toBeGreaterThan(0);
    expect(m.hp).toBeLessThan(before);
    expect(hit.mock.calls.some(([src, dst,, , kind]) => src === h && dst === m && kind === 'attack')).toBe(true);
  });
}

it('resumes an exhausted path on the next order after allies push the hero away', () => {
  const { w, h } = duel('garen');
  const dest = { x: 8000, y: 8000 };
  const orders = { B1: { move: { mode: 'path_to' as const, target: dest } } };
  step(w, 30, orders);
  expect(h.position).toEqual(dest);
  expect(h.waypoint).toBe(h.path.length);
  const allies = [w.heroes.B2, w.heroes.B3];
  for (const ally of allies) w.place(ally, dest);
  step(w, 1, orders);
  const displaced = distance2(h.position, dest);
  expect(displaced).toBeGreaterThan(40 ** 2);
  expect(h.waypoint).toBe(h.path.length);
  for (const ally of allies) w.place(ally, w.heroes.B4.position);
  step(w, 1, orders);
  expect(distance2(h.position, dest)).toBeLessThan(displaced);
  step(w, 10, orders);
  expect(h.position).toEqual(dest);
  expect(h.waypoint).toBe(h.path.length);
});

it('routes around existing terrain when ally displacement blocks the direct return', () => {
  const { w, h } = duel('garen');
  const nav = w.nav.forSide(h.side);
  const dest = { x: 12440, y: 3440 };
  w.place(h, {x: dest.x + 40, y: dest.y});
  const orders = { B1: { move: { mode: 'path_to' as const, target: dest } } };
  step(w, 5, orders);
  expect(h.position).toEqual(dest);
  const allies = w.teams.blue.filter(u => u !== h);
  for (const ally of allies) w.place(ally, dest);
  step(w, 1, orders);
  expect(nav.clear(h.position, dest)).toBe(false);
  expect(h.waypoint).toBe(h.path.length);
  const displaced = { ...h.position };
  for (const ally of allies) w.place(ally, { x: 8000, y: 8000 });
  step(w, 1, orders);
  expect(h.position).not.toEqual(displaced);
  expect(h.path.length).toBeGreaterThan(1);
  step(w, 100, orders);
  expect(h.position).toEqual(dest);
});


it('connects walkable S16 terrain corners to the coarse graph without crossing a team wall', () => {
  const legacy = new RiftNavigation(), nav = new RiftNavigation(true);
  const start = {x:9694,y:2948}, targets = [{x:8696,y:3684},{x:9086,y:3445},{x:14650,y:8600}];
  for (const target of targets) {
    expect(legacy.findPath(start,target)).toEqual([]);
    for (const path of [nav.findPath(start,target),nav.findPath(start,target)]) {
      expect(path.at(-1)).toEqual(target);
      let from=start;
      for (const to of path) {
        expect(nav.clearXY(from.x,from.y,to.x,to.y)).toBe(true);
        from=to;
      }
    }
  }
  const goal=targets[2]!;
  const corners=[[-250,-250],[250,-250],[250,250],[-250,250]].map(([x,y])=>({x:goal.x+x!,y:goal.y+y!}));
  const walls=corners.map((from,i)=>nav.addTeamWall('blue',from,corners[(i+1)%4]!,100));
  expect(nav.forSide('blue').isWalkable(goal)).toBe(true);
  expect(nav.forSide('blue').findPath(start,goal)).toEqual([]);
  expect(nav.forSide('red').findPath(start,goal).at(-1)).toEqual(goal);
  for (const cells of walls) nav.removeTeamWall('blue',cells);
  expect(nav.forSide('blue').findPath(start,goal).at(-1)).toEqual(goal);
});

it('spawns spiderling-variant arachnids for Elise R, leashes them when Elise leaves lane, and cleans them up on Human Form or death', () => {
  const { w, h, e } = duel('elise');
  const ahri = w.heroes.B3;
  w.place(h, { x: 8800, y: 8800 });
  w.place(ahri, { x: 8920, y: 8900 });
  w.place(e, { x: 9040, y: 8960 });
  w.fog.refresh();

  // Human W (Volatile Spiderling) detonates its blast without leaving a persistent 500-HP auto-attacking pet.
  cast(w, h, 'W', undefined, e.position);
  step(w, 25);
  expect(w.deployables.filter(d => d.hp > 0 && d.owner === h && d.companionKind === 'pet')).toHaveLength(0);

  // Enter Spider Form (R): spawns rank-1 spiderlings with 'spiderling' variant and official stats (never 500-HP/50-dmg Tibbers).
  cast(w, h, 'R');
  step(w, 2);
  expect(h.form?.p.formId).toBe('spider');
  const spiderlings = () => w.deployables.filter(d => d.hp > 0 && d.owner === h && d.companionKind === 'pet');
  expect(spiderlings().length).toBeGreaterThanOrEqual(2);
  for (const s of spiderlings()) {
    expect(s.variant).toBe('spiderling');
    expect(s.maxHp).toBeLessThan(350);
    expect(s.damage).toBeLessThan(35);
  }

  // Elise walks 2,500+ units away into blue jungle while wounded enemy stays in mid lane with Ahri.
  e.hp = 120;
  w.place(h, { x: 6450, y: 9030 });
  step(w, 15);
  for (const s of spiderlings()) {
    expect(Math.hypot(s.position.x - h.position.x, s.position.y - h.position.y)).toBeLessThanOrEqual(1150);
  }
  // Wounded mid-lane enemy was NOT killed or damaged across the map by abandoned spiderlings!
  expect(e.hp).toBeGreaterThanOrEqual(120);

  // Toggling R back to Human Form despawns spiderlings and does NOT spawn fresh pets in Human Form.
  h.skills.R.cooldownTicks = 0;
  cast(w, h, 'R');
  step(w, 2);
  expect(h.form).toBeNull();
  expect(spiderlings()).toHaveLength(0);

  // Re-enter Spider Form, then Elise dies -> spiderlings immediately despawn.
  h.skills.R.cooldownTicks = 0;
  cast(w, h, 'R');
  step(w, 2);
  expect(spiderlings().length).toBeGreaterThanOrEqual(2);
  w.damage(e, h, 50_000, 'true');
  expect(h.hp).toBe(0);
  expect(spiderlings()).toHaveLength(0);
});

it('deploys an untargetable wolf_spirit for Kindred W tethered to its territory instead of a wandering 500-HP Tibbers pet', () => {
  const { w, h, e } = duel('kindred');
  w.place(h, { x: 8000, y: 8000 });
  w.place(e, { x: 9100, y: 8000 }); // 1,100 units away, outside W's 560-radius territory
  w.fog.refresh();

  cast(w, h, 'W', undefined, { x: 8100, y: 8000 });
  step(w, 5);
  expect(w.deployables.filter(d => d.hp > 0 && d.owner === h && d.companionKind === 'pet')).toHaveLength(0);
  const wolves = () => w.deployables.filter(d => d.hp > 0 && d.owner === h && d.variant === 'wolf_spirit');
  expect(wolves()).toHaveLength(1);

  const beforeHp = e.hp;
  step(w, 30);
  expect(e.hp).toBe(beforeHp);
  expect(Math.hypot(wolves()[0]!.position.x - 8100, wolves()[0]!.position.y - 8000)).toBeLessThanOrEqual(580);

  // Leaving Wolf's territory (>800 units) ends Wolf early.
  w.place(h, { x: 6500, y: 8000 });
  step(w, 5);
  expect(wolves()).toHaveLength(0);
});

it.each([
  ['annie', 'R', undefined],
  ['ivern', 'R', 'daisy'],
  ['naafiri', 'W', 'packmate'],
  ['malzahar', 'W', 'voidling'],
] as const)('leashes %s pets back to their living owner across long rotations and prevents cross-map orphans after death', (slug, slot, variant) => {
  const { w, h, e } = duel(slug);
  w.place(h, { x: 8500, y: 8500 });
  w.place(e, { x: 8700, y: 8500 });
  w.fog.refresh();
  cast(w, h, slot, slot === 'R' && slug === 'ivern' ? e : undefined, e.position);
  step(w, 15);

  const pets = () => w.deployables.filter(d => d.hp > 0 && d.owner === h && d.companionKind === 'pet' && (variant ? d.variant === variant : !d.variant));
  expect(pets().length).toBeGreaterThan(0);

  // Owner relocates 3,500 units away while living: pets must snap within leash range instead of staying in mid lane.
  w.place(h, { x: 5000, y: 5000 });
  step(w, 5);
  for (const p of pets()) {
    expect(Math.hypot(p.position.x - h.position.x, p.position.y - h.position.y)).toBeLessThanOrEqual(1450);
  }

  // Owner dies and respawns at fountain: zero orphaned pets remain 5,000+ units away across the map.
  w.damage(e, h, 50_000, 'true');
  expect(h.hp).toBe(0);
  step(w, Math.max(1, h.respawnAt - w.tick + 2));
  expect(h.hp).toBeGreaterThan(0);
  for (const p of pets()) {
    expect(Math.hypot(p.position.x - h.position.x, p.position.y - h.position.y)).toBeLessThanOrEqual(1450);
  }
});

