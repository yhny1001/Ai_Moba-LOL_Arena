import { expect, it } from 'vitest';
import { basicAttack, heal } from '../src/combat.js';
import { spawnMinion } from '../src/battlefield.js';
import { setStasis } from '../src/entities.js';
import { cast, duel, place, step } from './lol-world-fixture.js';

it('Bel’Veth consumes local champion coral and rejects an empty or already harvested site', () => {
  const { w, h, e } = duel('belveth');
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
  w.damage(h, e, 100000, 'true');
  expect(h.counter).toBe(2);
  cast(w, h, 'R', undefined, e.position);
  step(w, 22);
  expect(h.form?.p.formId).toBe('void_empress_mantle');
  h.skills.R.cooldownTicks = 0;
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
});
it('Evelynn only enters camouflage at six while out of combat and outside detection range', () => {
  const { w, h, e } = duel('evelynn');
  place(w, e, 10000);
  h.level = 5;
  step(w, 81);
  expect(h.stealth).toBeLessThanOrEqual(w.tick);
  h.level = 6;
  step(w, 2);
  expect(h.stealth).toBeGreaterThan(w.tick);
  w.damage(e, h, 10, 'true', 'attack');
  step(w, 3);
  expect(h.stealth).toBeLessThanOrEqual(w.tick);
});
it('Irelia refunds Q on a kill or a blade mark and pays the cooldown on an unmarked survivor', () => {
  const { w, h, e } = duel('irelia');
  cast(w, h, 'Q', e);
  step(w, 6);
  expect(h.skills.Q.cooldownTicks).toBeGreaterThan(0);
  const m = spawnMinion(w, 'red', 'mid', 'ranged', { x: h.position.x + 70, y: h.position.y });
  m.hp = 1;
  h.skills.Q.cooldownTicks = 0;
  cast(w, h, 'Q', m);
  step(w, 6);
  expect(m.hp).toBe(0);
  expect(h.skills.Q.cooldownTicks).toBe(0);
  cast(w, h, 'E', undefined, { x: e.position.x - 100, y: e.position.y });
  step(w, 7);
  cast(w, h, 'E', undefined, { x: e.position.x + 100, y: e.position.y });
  step(w, 8);
  expect(e.marks['unsteady_' + h.seatId]).toBeDefined();
  cast(w, h, 'Q', e);
  step(w, 6);
  expect(h.skills.Q.cooldownTicks).toBe(0);
  expect(e.marks['unsteady_' + h.seatId]).toBeUndefined();
});
it('Alpha Strike evades retaliation during its sequence, hits nearby units, then restores targetability', () => {
  const { w, h, e } = duel('master_yi');
  const other = w.heroes.R2;
  place(w, other, e.position.x + 100);
  const hp = e.hp,
    otherHp = other.hp;
  cast(w, h, 'Q', e);
  expect(w.damage(e, h, 123, 'true')).toBe(0);
  step(w, 20);
  expect(e.hp).toBeLessThan(hp);
  expect(other.hp).toBeLessThan(otherHp);
  expect(w.damage(e, h, 123, 'true')).toBeGreaterThan(0);
});
it('Naafiri consumes a first dagger wound on the second hit and heals only on a champion', () => {
  const { w, h, e } = duel('naafiri');
  h.hp -= 200;
  cast(w, h, 'Q', e);
  step(w, 17);
  expect(e.marks['pack_bleed_' + h.seatId]).toBeDefined();
  const afterFirst = h.hp;
  cast(w, h, 'Q', e);
  step(w, 15);
  expect(h.hp).toBeGreaterThan(afterFirst + 30);
  expect(e.marks['pack_bleed_' + h.seatId]).toBeUndefined();
});
it('Nilah compensates shared last-hit XP, but a partner last hit awards ordinary XP', () => {
  const { w, h } = duel('nilah');
  const partner = w.heroes.B2;
  place(w, partner, h.position.x + 50);
  const kill = (by: typeof h) => {
    const before = h.experience;
    const m = spawnMinion(w, 'red', 'mid', 'melee', h.position);
    w.damage(by, m, 10000, 'true');
    return h.experience - before;
  };
  const ordinary = kill(partner);
  expect(ordinary).toBeGreaterThan(0);
  expect(kill(h)).toBeGreaterThan(ordinary);
  expect(h.experience).toBe(partner.experience);
});
it('Nocturne darkens enemies first, then dashes only on a second cast', () => {
  const { w, h, e } = duel('nocturne');
  const hp = e.hp;
  cast(w, h, 'R', undefined, h.position);
  step(w, 4);
  expect(e.hp).toBe(hp);
  expect(e.nearsightUntil).toBeGreaterThan(w.tick);
  expect(h.nearsightUntil ?? 0).toBe(0);
  cast(w, h, 'R', e);
  step(w, 10);
  expect(e.hp).toBeLessThan(hp);
});
it('Olaf extends Ragnarok by attacking a champion but not by attacking a minion', () => {
  const { w, h, e } = duel('olaf');
  h.stunned = w.tick + 50;
  cast(w, h, 'R');
  expect(h.stunned).toBe(0);
  const end = h.stacks.ragnarok!;
  step(w, 20);
  const m = spawnMinion(w, 'red', 'mid', 'melee', h.position);
  basicAttack(w, h, m);
  expect(h.stacks.ragnarok).toBe(end);
  basicAttack(w, h, e);
  expect(h.stacks.ragnarok).toBeGreaterThan(end);
});
it('Quinn consumes Harrier once and activates the W attack-speed reward', () => {
  const { w, h, e } = duel('quinn');
  step(w, 1);
  expect(e.marks['harrier_' + h.seatId]).toBeDefined();
  const as = h.stats.attacksPerThousandTicks;
  basicAttack(w, h, e);
  expect(e.marks['harrier_' + h.seatId]).toBeUndefined();
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(as);
  step(w, 42);
  expect(h.stats.attacksPerThousandTicks).toBe(as);
});
it('Rammus reflects basic attacks during curl but leaves a spell attacker untouched', () => {
  const { w, h, e } = duel('rammus');
  const armor = h.stats.armor;
  cast(w, h, 'W');
  expect(h.stats.armor).toBeGreaterThan(armor);
  const hp = e.hp;
  w.damage(e, h, 40, 'magic', 'spell');
  expect(e.hp).toBe(hp);
  w.damage(e, h, 40, 'physical', 'attack');
  expect(e.hp).toBeLessThan(hp);
});
it('Shyvana requires full fury, drains it in dragon form and regenerates after returning to human form', () => {
  const { w, h } = duel('shyvana');
  h.mana = 99;
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  h.mana = 100;
  cast(w, h, 'R', undefined, h.position);
  step(w, 20);
  expect(h.form?.p.formId).toBe('dragon_flame_crest');
  expect(h.mana).toBeLessThan(100);
  h.mana = 1;
  step(w, 10);
  expect(h.form).toBeNull();
  step(w, 40);
  expect(h.mana).toBeGreaterThan(0);
});
it('Trundle steals defenses from the selected enemy and returns them after the drain', () => {
  const { w, h, e } = duel('trundle');
  const source = h.stats.armor,
    target = e.stats.armor,
    other = w.heroes.R2,
    untouched = other.stats.armor;
  cast(w, h, 'R', e);
  expect(h.stats.armor).toBeGreaterThan(source);
  expect(e.stats.armor).toBeLessThan(target);
  expect(other.stats.armor).toBe(untouched);
  step(w, 162);
  expect(h.stats.armor).toBe(source);
  expect(e.stats.armor).toBe(target);
});
it('Udyr can awaken each stance and spending awakening prevents an immediate second awakening', () => {
  for (const s of ['Q', 'W', 'E', 'R'] as const) {
    const { w, h, e } = duel('udyr');
    h.mana = 1000;
    cast(w, h, s);
    expect(h.stacks.awakened).toBe(0);
    step(w, 5);
    cast(w, h, s);
    expect(h.stacks.awakened).toBe(1);
    const ready = h.stacks.awakenReady!;
    if (s === 'W') expect(h.shield).toBeGreaterThan(50);
    if (s === 'E') expect(h.hooks?.controlImmune?.(w, h)).toBe(true);
    if (s === 'Q' || s === 'R') {
      const hp = e.hp;
      if (s === 'Q') basicAttack(w, h, e);
      step(w, 11);
      expect(e.hp).toBeLessThan(hp);
    }
    expect(ready).toBeGreaterThan(w.tick);
    expect(w.skills.cast(h, { slot: s })).toBe(false);
  }
});
it('Urgot reels a low-health marked champion into execution but a healthy marked champion survives', () => {
  const { w, h, e } = duel('urgot');
  cast(w, h, 'R', e);
  step(w, 12);
  expect(e.suppressed).toBe(0);
  const hp = e.hp;
  e.hp = Math.floor(e.maxHp * 0.2);
  cast(w, h, 'R', e);
  expect(e.suppressed).toBeGreaterThan(w.tick);
  step(w, 22);
  expect(e.hp).toBe(0);
  expect(hp).toBeGreaterThan(e.maxHp * 0.25);
});
it('Warwick heals from attacks below half health and does not heal above that threshold', () => {
  const { w, h, e } = duel('warwick');
  h.hp = Math.round(h.maxHp * 0.8);
  const high = h.hp;
  basicAttack(w, h, e);
  expect(h.hp).toBe(high);
  h.hp = Math.round(h.maxHp * 0.2);
  const low = h.hp;
  basicAttack(w, h, e);
  expect(h.hp).toBeGreaterThan(low);
});
it('Bel’Veth spends each dash direction independently', () => {
  const { w, h } = duel('belveth');
  const east = () => ({ x: h.position.x + 350, y: h.position.y });
  cast(w, h, 'Q', undefined, east());
  step(w, 14);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: east() })).toBe(false);
  cast(w, h, 'Q', undefined, { x: h.position.x - 350, y: h.position.y });
  step(w, 14);
  expect(h.position.x).toBeLessThan(7800);
});
it('Naafiri has persistent packmates and her W adds two temporary hounds', () => {
  const { w, h } = duel('naafiri');
  const pack = () => w.deployables.filter((d) => d.owner === h && d.variant === 'packmate' && d.hp);
  expect(pack()).toHaveLength(2);
  cast(w, h, 'W');
  expect(pack()).toHaveLength(4);
  step(w, 102);
  expect(pack()).toHaveLength(2);
});
it('Nilah shares her veil by contact and returns healing to a nearby provider', () => {
  const { w, h, e } = duel('nilah'),
    ally = w.heroes.B2,
    far = w.heroes.B3;
  place(w, ally, h.position.x + 60);
  place(w, far, 12000);
  cast(w, h, 'W');
  step(w, 1);
  expect(ally.dodgeAttackUntil).toBeGreaterThan(w.tick);
  expect(far.dodgeAttackUntil ?? 0).toBe(0);
  const untouched = ally.hp;
  basicAttack(w, e, ally);
  expect(ally.hp).toBe(untouched);
  h.hp -= 150;
  ally.hp -= 100;
  const prior = ally.hp;
  heal(w, ally, h, 100);
  expect(ally.hp).toBeGreaterThan(prior);
  expect(h.hp).toBeGreaterThan(h.maxHp - 50);
});
it('Nocturne shroud ignores basic attacks and cancels a single spell across its impacts', () => {
  const { w, h, e } = duel('nocturne', 'garen');
  cast(w, h, 'W');
  const start = h.hp;
  basicAttack(w, e, h);
  expect(h.hp).toBeLessThan(start);
  const first = { slot: 'Q' as const, hit: false, opening: null },
    second = { ...first };
  expect(w.skills.resisted(h, first, true)).toBe(true);
  expect(w.skills.resisted(h, first)).toBe(true);
  expect(w.skills.resisted(h, first)).toBe(true);
  expect(w.skills.resisted(h, second)).toBe(false);
  expect(h.stacks.shroudHaste).toBeGreaterThan(w.tick);
});
it('Olaf must physically collect the thrown axe for Q to reset', () => {
  const { w, h } = duel('olaf');
  cast(w, h, 'Q', undefined, { x: 8500, y: 8000 });
  step(w, 12);
  expect(h.skills.Q.cooldownTicks).toBeGreaterThan(0);
  place(w, h, 8500);
  step(w, 1);
  expect(h.skills.Q.cooldownTicks).toBe(0);
});
it('Trundle only gains Frozen Domain stats while standing within the placed area', () => {
  const { w, h } = duel('trundle');
  const speed = h.stats.moveSpeed;
  cast(w, h, 'W', undefined, { x: h.position.x + 120, y: h.position.y });
  step(w, 1);
  expect(h.stats.moveSpeed).toBeGreaterThan(speed);
  place(w, h, 6000);
  step(w, 1);
  expect(h.stats.moveSpeed).toBe(speed);
});

it('Warwick heals on successive suppression hits and a missed leap cannot heal him', () => {
  const { w, h, e } = duel('warwick');
  h.hp = Math.floor(h.maxHp / 2);
  const hp = h.hp;
  cast(w, h, 'R', undefined, { x: h.position.x - 750, y: h.position.y });
  step(w, 35);
  expect(e.suppressed).toBe(0);
  expect(h.hp - hp).toBeLessThan(20);
  place(w, h, 7600);
  place(w, e, 7750);
  h.skills.R.cooldownTicks = 0;
  h.mana = h.maxMana;
  const before = h.hp,
    target = e.hp;
  cast(w, h, 'R', e);
  step(w, 35);
  expect(e.hp).toBeLessThan(target);
  expect(h.hp).toBeGreaterThan(before + 35);
});

it('Nocturne fear requires an unbroken tether', () => {
  const { w, h, e } = duel('nocturne');
  cast(w, h, 'E', e);
  step(w, 6);
  place(w, e, 9500);
  step(w, 35);
  expect(e.tauntMode).not.toBe('fear');
  place(w, e, h.position.x + 100);
  h.skills.E.cooldownTicks = 0;
  h.mana = h.maxMana;
  cast(w, h, 'E', e);
  step(w, 41);
  expect(e.tauntMode).toBe('fear');
});

it('Alpha Strike uses the crit stream and Wuju or item on-hits with reduced repeat effectiveness', () => {
  function damage(crit: number, wuju: boolean, item: boolean, dodge = false) {
    const { w, h, e } = duel('master_yi', 'ezreal', 'unsealed_spellbook');
    e.stats.armor = 0;
    h.items = { ...h.items, critChanceBps: crit };
    if (item) h.passives.add('mist_edge');
    if (wuju) cast(w, h, 'E');
    if (dodge) e.dodgeAttackUntil = 100;
    cast(w, h, 'Q', e);
    const initialCd = h.skills.Q.cooldownTicks;
    step(w, 20);
    expect(h.skills.Q.cooldownTicks).toBe(initialCd - 20);
    return e.healthDamageTaken;
  }
  const base = damage(0, false, false),
    critical = damage(10000, false, false),
    empowered = damage(0, true, false);
  expect(base).toBeGreaterThan(40);
  expect(critical).toBeGreaterThan(base * 1.75);
  // Rank-one Wuju Style grants 20 true damage. The three repeat hits apply 18.75% each.
  expect(empowered - base).toBe(15 + 3 * Math.floor(20 * 0.1875));
  expect(damage(0, false, true)).toBeGreaterThan(base);
  expect(damage(0, true, true, true)).toBe(base);
});
it('Alpha Strike selects previously untouched targets before dealing reduced repeat strikes', () => {
  const { w, h, e } = duel('master_yi', 'ezreal', 'unsealed_spellbook');
  const foes = [e, w.heroes.R2, w.heroes.R3, w.heroes.R4];
  foes.forEach((u, i) => {
    place(w, u, 7700 + i * 100);
    u.stats.armor = 0;
  });
  cast(w, h, 'Q', e);
  step(w, 12);
  expect(foes.map((u) => u.healthDamageTaken)).toEqual([0, 0, 0, 0]);
  step(w, 8);
  expect(new Set(foes.map((u) => u.healthDamageTaken)).size).toBe(1);
  expect(e.healthDamageTaken).toBeGreaterThan(20);
});
it('Shyvana Q switches from a facing cone to a circular second strike; humans cannot use the third bite', () => {
  const { w, h, e } = duel('shyvana', 'ezreal', 'unsealed_spellbook');
  const front = w.heroes.R2,
    back = w.heroes.R3;
  place(w, front, 7900, 8030);
  place(w, back, 7520, 8010);
  const outsideCone = w.heroes.R4;
  place(w, outsideCone, 7850, 8220);
  cast(w, h, 'Q');
  cast(w, h, 'AA', e);
  step(w, 12);
  expect(front.healthDamageTaken).toBeGreaterThan(0);
  expect(back.healthDamageTaken).toBe(0);
  expect(outsideCone.healthDamageTaken).toBe(0);
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
  step(w, 30);
  cast(w, h, 'Q');
  cast(w, h, 'AA', e);
  step(w, 12);
  expect(back.healthDamageTaken).toBeGreaterThan(0);
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
});
it('Dragon Shyvana Q3 deals single-target true damage irrespective of armor or crit chance', () => {
  function bite(armor: number, crit: number) {
    const { w, h, e } = duel('shyvana', 'ezreal', 'unsealed_spellbook');
    h.mana = 100;
    cast(w, h, 'R', undefined, h.position);
    step(w, 30);
    place(w, h, 7600);
    place(w, e, 7700);
    const other = w.heroes.R2;
    place(w, other, 7750, 8070);
    for (let i = 0; i < 2; i++) {
      cast(w, h, 'Q');
      cast(w, h, 'AA', e);
      step(w, 42);
    }
    e.stats.armor = armor;
    h.items = { ...h.items, critChanceBps: crit };
    const initial = e.healthDamageTaken,
      untargeted = other.healthDamageTaken;
    cast(w, h, 'Q');
    cast(w, h, 'AA', e);
    step(w, 12);
    expect(other.healthDamageTaken).toBe(untargeted);
    return e.healthDamageTaken - initial;
  }
  expect(bite(0, 0)).toBe(bite(400, 10000));
});
it('Human Molten Burst stops on its first contact and has no damaging fire trail', () => {
  const { w, h, e } = duel('shyvana', 'ezreal', 'unsealed_spellbook');
  const near = w.heroes.R2,
    far = w.heroes.R3;
  place(w, e, 7900);
  place(w, near, 7850, 8130);
  place(w, far, 8300);
  cast(w, h, 'E', undefined, { x: 8600, y: 8000 });
  step(w, 20);
  expect(e.healthDamageTaken).toBeGreaterThan(0);
  expect(near.healthDamageTaken).toBeGreaterThan(0);
  expect(far.healthDamageTaken).toBe(0);
  const once = e.healthDamageTaken;
  step(w, 45);
  expect(e.healthDamageTaken).toBe(once);
});
it('Dragon Molten Burst explodes at the terminal point, burns late entrants to the traversed path, and expires', () => {
  const { w, h, e } = duel('shyvana', 'ezreal', 'unsealed_spellbook');
  h.mana = 100;
  cast(w, h, 'R', undefined, h.position);
  step(w, 22);
  place(w, h, 7300);
  place(w, e, 8300, 8240);
  const walker = w.heroes.R2,
    offPath = w.heroes.R3;
  place(w, walker, 7700, 8440);
  place(w, offPath, 7750, 8450);
  cast(w, h, 'E', undefined, { x: 8450, y: 8000 });
  step(w, 22);
  expect(e.healthDamageTaken).toBeGreaterThan(100);
  expect(walker.healthDamageTaken).toBe(0);
  place(w, walker, 7700, 8030);
  step(w, 12);
  expect(walker.healthDamageTaken).toBeGreaterThan(0);
  expect(offPath.healthDamageTaken).toBe(0);
  step(w, 50);
  const final = walker.healthDamageTaken;
  step(w, 20);
  expect(walker.healthDamageTaken).toBe(final);
});
it('A matured Allure charms toward Evelynn, whereas an early detonation only slows', () => {
  for (const mature of [false, true]) {
    const { w, h, e } = duel('evelynn', 'ezreal', 'unsealed_spellbook');
    place(w, e, 8010);
    cast(w, h, 'W', e);
    step(w, mature ? 51 : 2);
    basicAttack(w, h, e);
    const before = e.position.x;
    if (mature) {
      expect(e.tauntMode).toBe('charm');
      expect(w.skills.cast(e, { slot: 'AA', targetUnitId: h.id })).toBe(false);
      step(w, 4);
      expect(e.position.x).toBeLessThan(before);
    } else {
      expect(e.tauntMode).toBeUndefined();
      expect(e.slow).toBeGreaterThan(w.tick);
    }
  }
});
it('Warwick’s howl and Urgot’s execution make nearby enemies flee without attacking the caster', () => {
  const ww = duel('warwick');
  cast(ww.w, ww.h, 'E');
  step(ww.w, 20);
  cast(ww.w, ww.h, 'E');
  expect(ww.e.tauntMode).toBe('fear');
  expect(ww.w.skills.cast(ww.e, { slot: 'AA', targetUnitId: ww.h.id })).toBe(false);
  const start = ww.e.position.x;
  step(ww.w, 3);
  expect(ww.e.position.x).toBeGreaterThan(start);
  const { w, h, e } = duel('urgot');
  const bystander = w.heroes.R2;
  place(w, bystander, 7700, 8120);
  cast(w, h, 'R', e);
  step(w, 12);
  e.hp = Math.round(e.maxHp * 0.15);
  cast(w, h, 'R', e);
  step(w, 22);
  expect(e.hp).toBe(0);
  expect(bystander.tauntMode).toBe('fear');
});

it('Overlapping dragon explosions deal 40% on repeat, and overlapping scorch patches burn only once per pulse', () => {
  const { w, h, e } = duel('shyvana', 'ezreal', 'unsealed_spellbook');
  place(w, e, 11500);
  h.mana = 100;
  cast(w, h, 'R', undefined, h.position);
  step(w, 22);
  const first = w.heroes.R2,
    second = w.heroes.R3;
  place(w, h, 7100);
  place(w, first, 7450);
  place(w, second, 7660);
  place(w, e, 7550, 8230);
  e.stats.magicResist = 0;
  const hits: { tick: number; n: number; kind: string }[] = [];
  e.afterHit = (world, src, n, kind) => {
    if (src === h) hits.push({ tick: world.tick, n, kind });
  };
  cast(w, h, 'E', undefined, { x: 8100, y: 8000 });
  step(w, 26);
  const explosions = hits.filter((a) => a.kind === 'spell');
  expect(explosions).toHaveLength(2);
  expect(Math.abs(explosions[1]!.n - explosions[0]!.n * 0.4)).toBeLessThan(1);
  const burns = hits.filter((a) => a.kind === 'effect');
  expect(burns.length).toBeGreaterThan(0);
  expect(new Set(burns.map((b) => b.tick)).size).toBe(burns.length);
  place(w, e, 7550, 8580);
  const before = e.healthDamageTaken;
  step(w, 12);
  expect(e.healthDamageTaken).toBe(before);
});

it('Alpha Strike permits Wuju Style and Highlander in either order while blocking attacks and Meditate', () => {
  function strike(order: readonly ('E' | 'R')[]) {
    const { w, h, e } = duel('master_yi', 'ezreal', 'unsealed_spellbook');
    const speed = h.stats.moveSpeed;
    const attacks = h.stats.attacksPerThousandTicks;
    cast(w, h, 'Q', e);
    step(w, 1);
    expect(w.skills.cast(h, { slot: 'W' })).toBe(false);
    expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(false);
    for (const slot of order) cast(w, h, slot);
    if (order.includes('R')) {
      expect(h.stats.moveSpeed).toBeGreaterThan(speed);
      expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(attacks);
    }
    step(w, 20);
    expect(h.stasisWindow).toBeUndefined();
    return e.healthDamageTaken;
  }
  const base = strike([]);
  expect(strike(['E', 'R']) - base).toBe(24);
  expect(strike(['R', 'E']) - base).toBe(24);
});

it('ordinary stasis denies Wuju Style and Highlander, including when it supersedes Alpha Strike at the same expiry', () => {
  for (const alpha of [false, true]) {
    const { w, h, e } = duel('master_yi');
    if (alpha) cast(w, h, 'Q', e);
    setStasis(w, h, alpha ? h.stasis : w.tick + 40);
    for (const slot of ['E', 'R'] as const) {
      expect(w.skills.cast(h, { slot })).toBe(false);
      expect(h.skills[slot].cooldownTicks).toBe(0);
    }
    expect(h.stasisWindow).toBeUndefined();
  }
});
