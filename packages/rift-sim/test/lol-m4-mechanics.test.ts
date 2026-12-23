import { expect, it } from 'vitest';
import { cast, duel, place, step, windup } from './lol-world-fixture.js';
import { basicAttack } from '../src/combat.js';
import { refresh } from '../src/entities.js';

it('Azir soldiers pierce two targets, reposition on Q, and divide the field for enemies only', () => {
  const { w, h, e } = duel('azir'),
    back = w.heroes.R2;
  place(w, back, 7850);
  cast(w, h, 'W', undefined, { x: 7650, y: 8000 });
  step(w, windup(h, 'W') + 2);
  const soldier = w.deployables.find((d) => d.variant === 'sand_soldier')!;
  const before = [e.hp, back.hp];
  cast(w, h, 'AA', e);
  step(w, 12);
  expect(e.hp).toBeLessThan(before[0]!);
  expect(back.hp).toBeLessThan(before[1]!);
  cast(w, h, 'Q', undefined, { x: 8050, y: 8000 });
  step(w, windup(h, 'Q') + 12);
  expect(soldier.position.x).toBe(8050);
  const mid = { x: h.position.x + 320, y: h.position.y };
  cast(w, h, 'R', undefined, mid);
  step(w, windup(h, 'R') + 2);
  expect(w.nav.forSide('red').isWalkable(mid)).toBe(false);
  expect(w.nav.forSide('blue').isWalkable(mid)).toBe(true);
  step(w, 101);
  expect(w.nav.forSide('red').isWalkable(mid)).toBe(true);
  const ruin = w.turrets.find((u) => u.tier === 'outer')!;
  ruin.hp = 0;
  w.place(h, ruin.position);
  step(w, 11);
  expect(w.deployables.find((d) => d.variant === 'sun_disc')?.position).toEqual(ruin.position);
});

it('Ivern conceals a champion in brush and Daisy knocks up on her third attack', () => {
  const { w, h, e } = duel('ivern');
  place(w, e, 8100);
  expect(w.fog.visible('red', h)).toBe(true);
  cast(w, h, 'W', undefined, h.position);
  step(w, windup(h, 'W') + 25);
  w.fog.refresh();
  expect(w.fog.visible('red', h)).toBe(false);
  cast(w, h, 'R', e);
  step(w, windup(h, 'R') + 35);
  expect(e.airborneUntil).toBeLessThanOrEqual(w.tick);
  const hp = e.hp;
  for (let i = 0; i < 40 && e.airborneUntil <= w.tick; i++) step(w, 1);
  expect(e.hp).toBeLessThan(hp);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
});

it('Karthus channels Requiem after death, damaging even a remote enemy during his seven-second spirit', () => {
  const { w, h, e } = duel('karthus');
  h.level = 18;
  refresh(h, w.tick);
  const far = w.heroes.R2;
  const hp = far.hp;
  w.damage(e, h, h.maxHp * 10, 'true');
  expect(h.hp).toBe(0);
  expect(h.deathCastUntil).toBe(w.tick + 140);
  cast(w, h, 'R');
  step(w, windup(h, 'R') + 61);
  expect(far.hp).toBeLessThan(hp);
  step(w, 140 - w.tick);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
});

it('Zilean double bombs stun before the fuse and Chronoshift restores health after lethal damage', () => {
  const { w, h, e } = duel('zilean');
  cast(w, h, 'Q', e);
  step(w, 5);
  cast(w, h, 'W');
  step(w, windup(h, 'W') + 2);
  const hp = e.hp;
  cast(w, h, 'Q', e);
  step(w, 2);
  expect(e.hp).toBeLessThan(hp);
  expect(e.stunned).toBeGreaterThan(w.tick);
  cast(w, h, 'R', h);
  step(w, windup(h, 'R') + 1);
  w.damage(e, h, h.maxHp * 5, 'true');
  expect(h.hp).toBe(1);
  step(w, 60);
  expect(h.hp).toBeGreaterThan(500);
  expect(h.deaths).toBe(0);
});

it('Taric stuns from both partners and delays damage immunity until the radiance lands', () => {
  const { w, h, e } = duel('taric'),
    a = w.heroes.B2,
    other = w.heroes.R2;
  place(w, a, 7600, 8450);
  place(w, other, 7800, 8450);
  cast(w, h, 'W', a);
  step(w, windup(h, 'W') + 2);
  cast(w, h, 'E', e);
  step(w, 22);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(other.stunned).toBeGreaterThan(w.tick);
  cast(w, h, 'R');
  step(w, 48);
  expect(w.damage(e, a, 80, 'true')).toBeGreaterThan(0);
  step(w, 3);
  expect(w.damage(e, a, 80, 'true')).toBe(0);
  step(w, 51);
  expect(w.damage(e, a, 80, 'true')).toBeGreaterThan(0);
});

it('Gangplank chains distant barrels and hits a target beyond the first blast', () => {
  const { w, h, e } = duel('gangplank');
  place(w, e, 8300);
  cast(w, h, 'E', undefined, { x: 7650, y: 8000 });
  step(w, 20);
  h.skills.E.cooldownTicks = 0;
  cast(w, h, 'E', undefined, { x: 8200, y: 8000 });
  step(w, 85);
  const kegs = w.deployables.filter((d) => d.variant === 'powder_keg');
  expect(kegs).toHaveLength(2);
  const hp = e.hp;
  cast(w, h, 'Q', kegs[0]);
  step(w, 10);
  expect(kegs.map((k) => k.hp)).toEqual([0, 0]);
  expect(e.hp).toBeLessThan(hp);
});

it('Zaahen earns his lethal-damage recovery by repeatedly hitting a champion', () => {
  const { w, h, e } = duel('zaahen');
  e.hp = e.maxHp;
  for (let i = 0; i < 12; i++) basicAttack(w, h, e);
  expect(h.counter).toBe(12);
  w.damage(e, h, h.maxHp * 4, 'true');
  expect(h.hp).toBe(1);
  step(w, 81);
  expect(h.hp).toBeGreaterThanOrEqual(Math.round(h.maxHp * 0.3));
  w.damage(e, h, h.maxHp * 4, 'true');
  expect(h.hp).toBe(0);
});

it('Locke drives three nails, consumes them with an attack, and executes a wounded enemy', () => {
  const { w, h, e } = duel('locke');
  cast(w, h, 'Q', e);
  step(w, 12);
  expect(e.marks.silver_nail_B1?.stacks).toBe(3);
  const hp = e.hp;
  basicAttack(w, h, e);
  expect(e.hp).toBeLessThan(hp - 60);
  expect(e.marks.silver_nail_B1).toBeUndefined();
  e.hp = 20;
  cast(w, h, 'R', e);
  step(w, 40);
  expect(e.hp).toBe(0);
});

it('projects Yunara Q readiness from her attack resource and transcendence without spending a charge', () => {
  const { w, h } = duel('yunara');
  const observe = () => {
    w.fog.refresh();
    return w.fog.self(h);
  };
  h.counter = 7;
  const partial = observe();
  expect(partial.stacks?.yunaraQResource).toBe(7);
  expect(partial.skills.Q).toMatchObject({ charges: 0, maxCharges: 1, cooldownTicks: 0 });
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
  h.counter++;
  expect(observe().skills.Q.charges).toBe(1);
  expect(h.counter).toBe(8);
  expect(h.skills.Q.charges).toBeUndefined();
  cast(w, h, 'Q');
  expect(observe().skills.Q.charges).toBe(0);
  expect(partial.stacks?.yunaraQResource).toBe(7);
  expect(h.counter).toBe(0);
  h.stacks.transcend = w.tick + 2;
  expect(observe().skills.Q.charges).toBe(1);
  step(w, 2);
  expect(observe().skills.Q.charges).toBe(0);
});

it('Yunara changes both W range and E movement during transcendence', () => {
  const { w, h, e } = duel('yunara');
  place(w, e, 8900);
  cast(w, h, 'R');
  step(w, 10);
  const hp = e.hp;
  cast(w, h, 'W', undefined, e.position);
  step(w, 15);
  expect(e.hp).toBeLessThan(hp);
  const before = h.position.x;
  cast(w, h, 'E', undefined, { x: before + 400, y: h.position.y });
  step(w, 7);
  expect(h.position.x).toBeGreaterThan(before + 350);
});

it.each([['malzahar','W','voidling'],['ivern','R','daisy']] as const)(
  '%s pets stop attacking a target that disappears from team vision', (slug,slot,variant) => {
    const { w,h,e } = duel(slug);
    cast(w,h,slot,e);
    step(w,windup(h,slot)+2);
    const pet = w.deployables.find(d => d.variant === variant)!;
    w.place(e,{ ...pet.position });
    e.stealth = w.tick+50; e.exposed = -1000; e.revealedUntil = 0;
    w.fog.refresh();
    expect(w.fog.visible(h.side,e)).toBe(false);
    const hp = e.hp;
    pet.nextAttack = w.tick;
    h.hooks!.companion!(w,pet);
    expect(e.hp).toBe(hp);
    e.stealth = 0;
    w.fog.refresh();
    h.hooks!.companion!(w,pet);
    expect(e.hp).toBeLessThan(hp);
  }
);

it('Malzahar recruits extra voidlings after inflicting visions and Heimerdinger upgrades the turret that fires', () => {
  const mal = duel('malzahar');
  cast(mal.w, mal.h, 'E', mal.e);
  step(mal.w, 12);
  const hp = mal.e.hp;
  cast(mal.w, mal.h, 'W', mal.e);
  step(mal.w, 30);
  expect(mal.w.deployables.filter((d) => d.variant === 'voidling')).toHaveLength(2);
  expect(mal.e.hp).toBeLessThan(hp);
  const { w, h, e } = duel('heimerdinger');
  cast(w, h, 'R');
  step(w, 12);
  cast(w, h, 'Q', e);
  const before = e.hp;
  step(w, 40);
  expect(w.deployables.find((d) => d.variant === 'hex_turret')?.castSlot).toBe('R');
  expect(e.hp).toBeLessThan(before);
});

it('Kayle graduates to range, gains waves at 11 and permanent waves at 16, and shields an ally under sword rain', () => {
  const { w, h, e } = duel('kayle'),
    back = w.heroes.R2,
    ally = w.heroes.B2;
  place(w, back, 7850);
  e.hp = e.maxHp;
  for (const level of [6, 11, 16]) {
    h.level = level;
    refresh(h, w.tick);
    step(w, 1);
    expect(h.stats.attackRange).toBe(level === 16 ? 625 : 525);
    h.stacks.zeal = 0;
    const hp = back.hp;
    for (let i = 0; i < (level === 11 ? 5 : 1); i++) basicAttack(w, h, e);
    if (level === 6) expect(back.hp).toBe(hp);
    else expect(back.hp).toBeLessThan(hp);
  }
  place(w, ally, 7700);
  cast(w, h, 'R', ally);
  step(w, 1);
  expect(w.damage(e, ally, 100, 'true')).toBe(0);
  const hp = e.hp;
  step(w, 30);
  expect(e.hp).toBeLessThan(hp);
});

it('Kalista hops on attack, refunds Rend on a kill, and throws the oathsworn to knock up an enemy', () => {
  const { w, h, e } = duel('kalista'),
    ally = w.heroes.B5,
    foe = w.heroes.R2;
  const start = h.position.y;
  step(w, 18, { B1: { cast: { slot: 'AA', targetUnitId: e.id }, move: { mode: 'step_dir', dir: { x: 0, y: 1 } } } });
  expect(h.position.y).toBeGreaterThan(start + 180);
  expect(e.marks.rend_B1?.stacks).toBeGreaterThan(0);
  e.hp = 1;
  const mana = h.mana;
  cast(w, h, 'E');
  expect(e.hp).toBe(0);
  expect(h.skills.E.cooldownTicks).toBe(0);
  expect(h.mana).toBeGreaterThan(mana - h.spec.kit.E.manaCostByRank[0]!);
  place(w, h, 7600);
  place(w, ally, 7800);
  place(w, foe, 8300);
  cast(w, h, 'R', undefined, foe.position);
  step(w, 3);
  expect(ally.stasis).toBeGreaterThan(w.tick);
  cast(w, h, 'R', undefined, foe.position);
  step(w, 8);
  expect(ally.position.x).toBeGreaterThan(8100);
  expect(foe.airborneUntil).toBeGreaterThan(w.tick);
});

it('Illaoi damages the vessel through its spirit and commands tentacles to strike', () => {
  const { w, h, e } = duel('illaoi');
  e.hp = e.maxHp;
  cast(w, h, 'E', e);
  const spirit = w.deployables.find((d) => d.variant === 'spirit')!;
  const hp = e.hp;
  w.damage(h, spirit, 150, 'true');
  expect(e.hp).toBeLessThan(hp);
  cast(w, h, 'R', e);
  expect(w.deployables.some((d) => d.variant === 'tentacle')).toBe(true);
  step(w, 20);
  cast(w, h, 'W');
  basicAttack(w, h, e);
  const after = e.hp;
  step(w, 7);
  expect(e.hp).toBeLessThan(after);
});

it('Kled preserves the combined health cap across dismount and the two phases of remounting', () => {
  const { w, h, e } = duel('kled');
  e.hp = e.maxHp;
  const mounted = h.maxHp;
  w.damage(e, h, h.maxHp * 5, 'true');
  expect(h.hp).toBe(h.spec.baseStats.health);
  expect(h.maxHp).toBe(mounted);
  expect(h.deaths).toBe(0);
  step(w, 11);
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
  for (let i = 0; i < 7; i++) basicAttack(w, h, e);
  expect(h.maxHp).toBe(mounted);
  expect(h.hp).toBeGreaterThan(h.spec.baseStats.health);
  expect(h.stacks.dismounted).toBe(1);
  step(w,5);
  expect(h.stacks.dismounted).toBe(0);
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
  step(w,5);
  cast(w, h, 'R', undefined, e.position);
});

it('Tahm requires three enemy marks, whereas an ally can be swallowed immediately', () => {
  for (const friendly of [false, true]) {
    const { w, h, e } = duel('tahm_kench'),
      passenger = friendly ? w.heroes.B2 : e;
    place(w, passenger, 7720);
    passenger.hp = passenger.maxHp;
    if (!friendly) {
      expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(false);
      for (let i = 0; i < 3; i++) basicAttack(w, h, e);
      expect(e.marks.taste_B1?.stacks).toBe(3);
    }
    const observer = friendly ? e : w.heroes.B3;
    place(w, observer, 7750);
    expect(w.observation(observer.seatId).sense.visibleEnemies.some((u) => u.id === passenger.id)).toBe(true);
    cast(w, h, 'R', passenger);
    step(w, 3);
    expect(passenger.stasis).toBeGreaterThan(w.tick);
    expect(w.observation(observer.seatId).sense.visibleEnemies.some((u) => u.id === passenger.id)).toBe(false);
    expect(w.skills.cast(observer, { slot: 'AA', targetUnitId: passenger.id })).toBe(false);
    expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
    step(w, 17);
    const hp = passenger.hp;
    cast(w, h, 'R', undefined, { x: 8010, y: 8000 });
    step(w, 8);
    expect(passenger.position.x).toBeGreaterThan(7750);
    if (friendly) expect(passenger.shield).toBeGreaterThan(0);
    else expect(passenger.hp).toBeLessThan(hp);
  }
});

it('Briar pursues despite contrary movement and attack orders and can break frenzy to channel a healing scream', () => {
  const { w, h, e } = duel('briar');
  place(w, e, 8300);
  h.hp = Math.round(h.maxHp / 2);
  cast(w, h, 'W', undefined, { x: 7650, y: 8000 });
  const decoy = w.deploy(e, 'pet', { x: 7580, y: 8000 }, 1000, 100);
  const decoyHp = decoy.hp;
  step(w, 25, { B1: { move: { mode: 'step_dir', dir: { x: -1, y: 0 } }, cast: { slot: 'AA', targetUnitId: decoy.id } } });
  expect(decoy.hp).toBe(decoyHp);
  expect(h.position.x).toBeGreaterThan(7750);
  expect(h.target).toBe(e);
  cast(w, h, 'E', undefined, e.position);
  const hp = h.hp;
  step(w, 18);
  expect(h.hp).toBeGreaterThan(hp);
  expect(h.stacks.frenzy).toBe(0);
});

it('Ambessa dashes on a spell then recovers energy from the empowered attack', () => {
  const { w, h, e } = duel('ambessa');
  step(w, 6, { B1: { move: { mode: 'step_dir', dir: { x: 1, y: 0 } }, cast: { slot: 'W' } } });
  expect(h.position.x).toBeGreaterThan(7820);
  const mana = h.mana;
  basicAttack(w, h, e);
  expect(h.mana).toBeGreaterThan(mana);
});

it('Akshan bullets hit the intervening champion and killing the scoundrel revives its victim', () => {
  const { w, h, e } = duel('akshan'),
    blocker = w.heroes.R2,
    ally = w.heroes.B2;
  place(w, e, 8200);
  place(w, blocker, 7900);
  const victimHp = e.hp,
    blockerHp = blocker.hp;
  cast(w, h, 'R', e);
  step(w, 70);
  expect(blocker.hp).toBeLessThan(blockerHp);
  expect(e.hp).toBe(victimHp);
  w.damage(e, ally, 8000, 'true');
  expect(ally.hp).toBe(0);
  const respawn = ally.respawnAt;
  w.damage(h, e, 10000, 'true');
  step(w, 2);
  expect(w.tick).toBeLessThan(respawn);
  expect(ally.hp).toBeGreaterThan(0);
});

it('Zoe collects a cast summoner spell, heals with W and puts a distant target to sleep across a wall', () => {
  const { w, h, e } = duel('zoe');
  expect(w.skills.cast(h, { slot: 'W' })).toBe(false);
  place(w, e, 8000);
  cast(w, e, 'SUMMONER_2', e);
  const shard = w.deployables.find((d) => d.variant === 'spell_shard')!;
  expect(shard.hp).toBeGreaterThan(0);
  w.place(h, shard.position);
  step(w, 2);
  expect(shard.hp).toBe(0);
  h.hp = Math.floor(h.maxHp / 2);
  const before = h.hp;
  cast(w, h, 'W', h);
  step(w, windup(h, 'W') + 2);
  expect(h.hp).toBeGreaterThan(before + 20);
  const p = h.spec.kit.E.primitives.find((p) => p.id === 'P01')!;
  place(w, h, 7300);
  place(w, e, 7300 + p.range + 110);
  w.nav.addWall({ x: 7750, y: 7650 }, { x: 7750, y: 8350 }, 260);
  expect(w.nav.clear(h.position, e.position)).toBe(false);
  cast(w, h, 'E', undefined, e.position);
  for (let i = 0; i < 80 && e.stunned <= w.tick; i++) step(w, 1);
  expect(e.stunned).toBeGreaterThan(w.tick);
  const asleep = e.hp;
  w.damage(h, e, 40, 'true', 'attack');
  expect(asleep - e.hp).toBeGreaterThan(40);
  expect(e.stunned).toBeLessThanOrEqual(w.tick);
});

it('Mel reflects an enemy missile and detonates its mark after the attacker leaves vision', () => {
  const { w, h, e } = duel('mel', 'ezreal'),
    untouched = w.heroes.R2;
  e.skills.Q.rank = 1;
  place(w, e, 8050);
  cast(w, h, 'W');
  step(w, windup(h, 'W') + 1);
  const original = h.hp,
    hp = e.hp;
  cast(w, e, 'Q', undefined, h.position);
  step(w, 22);
  expect(h.hp).toBe(original);
  expect(e.hp).toBeLessThan(hp);
  expect(e.marks.overwhelm_B1?.stacks).toBeGreaterThan(0);
  place(w, e, 13000, 13000);
  expect(w.fog.visible('blue', e)).toBe(false);
  const marked = e.hp,
    unmarked = untouched.hp;
  cast(w, h, 'R');
  step(w, windup(h, 'R') + 2);
  expect(e.hp).toBeLessThan(marked);
  expect(untouched.hp).toBe(unmarked);
});

it('Qiyana imbues river roots, brush stealth and empowered rock damage, then detonates a wall impact', () => {
  const { w, h, e } = duel('qiyana');
  e.hp = e.maxHp;
  const wall = { x: 9375, y: 2625 };
  const samples = [{ x: 10475, y: 4625 }, { x: 6700, y: 5075 }, wall];
  const damage: number[] = [];
  for (const [i, p] of samples.entries()) {
    place(w, h, p.x - 200, p.y);
    h.skills.W.cooldownTicks = 0;
    h.mana = h.maxMana;
    cast(w, h, 'W', undefined, p);
    step(w, 8);
    expect(h.stacks.element).toBe(i + 1);
    place(w, h, 7600);
    place(w, e, 7700);
    e.hp = Math.floor(e.maxHp * 0.4);
    const hp = e.hp;
    cast(w, h, 'Q', undefined, e.position);
    step(w, 2);
    expect(e.hp).toBeLessThan(hp);
    damage.push(hp - e.hp);
    if (i === 0) expect(e.rooted).toBeGreaterThan(w.tick);
    if (i === 1) expect(h.stealth).toBeGreaterThan(w.tick);
  }
  expect(damage[2]!).toBeGreaterThan(damage[0]! * 1.4);
  place(w, h, 8950, 2625);
  place(w, e, 9125, 2625);
  h.mana = h.maxMana;
  const hp = e.hp;
  cast(w, h, 'R', undefined, e.position);
  step(w, 8);
  expect(e.hp).toBeLessThan(hp);
  expect(e.stunned).toBeGreaterThan(w.tick);
});

it('Rengar leaps from brush to attack outside his natural range', () => {
  const { w, h, e } = duel('rengar');
  place(w, h, 6700, 5075);
  place(w, e, 7225, 5075);
  expect(w.nav.isBrush(h.position)).toBe(true);
  const hp = e.hp;
  cast(w, h, 'AA', e);
  step(w, 16);
  expect(h.position.x).toBeGreaterThan(7060);
  expect(e.hp).toBeLessThan(hp);
});

it('K’Sante carries his victim through a wall and gains All Out attack speed', () => {
  const { w, h, e } = duel('ksante');
  place(w, h, 7400);
  place(w, e, 7500);
  w.nav.addWall({ x: 7750, y: 7750 }, { x: 7750, y: 8250 }, 180);
  const rate = h.stats.attacksPerThousandTicks;
  cast(w, h, 'R', e);
  step(w, 12);
  expect(e.position.x).toBeGreaterThan(7750);
  expect(h.position.x).toBeGreaterThan(7750);
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(rate);
});

it('Akshan swings around the grapple point, opening fire while following the arc', () => {
  const { w, h, e } = duel('akshan');
  place(w, h, 7400);
  place(w, e, 7200, 7950);
  w.nav.addWall({ x: 7800, y: 7550 }, { x: 7800, y: 8450 }, 100);
  const initial = { ...h.position },
    hp = e.hp;
  cast(w, h, 'E', undefined, { x: 7800, y: 8000 });
  step(w, 2);
  const mid = { ...h.position };
  step(w, 4);
  const end = h.position;
  expect(Math.abs((mid.x - initial.x) * (end.y - mid.y) - (mid.y - initial.y) * (end.x - mid.x))).toBeGreaterThan(100);
  expect(e.hp).toBeLessThan(hp);
});
