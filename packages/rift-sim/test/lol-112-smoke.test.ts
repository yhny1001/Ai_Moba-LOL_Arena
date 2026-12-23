import { describe, expect, it } from 'vitest';
import { LOL_XP_CUMULATIVE_BY_LEVEL, PlayerObservationSchema, SEAT_IDS, SKILL_SLOTS } from '@arena/protocol';
import type { SkillSlot, TickAction } from '@arena/protocol';
import { cast, duel, place, slugs, step, windup, world } from './lol-world-fixture.js';
import { airborne } from '../src/displacement.js';
import { basicAttack, mitigated, rollCrit } from '../src/combat.js';
import { experience, lolCritMultiplierBps, refresh } from '../src/entities.js';
import type { Hero } from '../src/entities.js';
import { RiftWorld, createBenchmarkSeatController } from '../src/index.js';

const allStars = ['garen', 'renekton', 'ahri', 'jinx', 'braum', 'nasus', 'yone', 'veigar', 'jhin', 'annie'];
const groups = Array.from({ length: Math.ceil(slugs.length / 10) }, (_, i) => Array.from({ length: 10 }, (_, j) => slugs[(10 * i + j) % slugs.length]!));
function assist(w: RiftWorld, h: Hero, e: Hero) {
  w.damage(h, e, 10, 'true');
  w.damage(w.heroes.B2, e, e.maxHp * 2, 'true');
  expect(h.assists).toBeGreaterThan(0);
}

describe('all 166 entries in seventeen real 5v5 worlds', () => {
  it('fields every frozen slug once before filling the last four exhibition seats', () => {
    expect(groups.flat().slice(0, 166)).toEqual(slugs);
    expect(groups.every((group) => new Set(group).size === 10)).toBe(true);
  });
  it.each(groups.map((lineup, i) => ({ lineup, game: i + 1 })))(
    'game $game levels and exercises every seat through real orders',
    ({ lineup }) => {
      function play() {
        const w = world(lineup);
        for (const h of w.heroList) {
          expect(h.level).toBe(1);
          experience(h, LOL_XP_CUMULATIVE_BY_LEVEL[5]!, w.tick);
          expect(h.level).toBe(6);
          // Give both sides durable sparring targets for all four spells, including low-health executions.
          h.items = { ...h.items, health: 8000 };
          refresh(h, w.tick);
        }
        for (const [i, h] of w.heroList.entries()) {
          const opponent = w.heroList[(i + 5) % 10]!;
          // A stationary Teemo can remain invisible throughout a partner's drill.
          const target = opponent.spec.slug === 'teemo'
            ? w.teams[opponent.side].find(enemy => enemy !== opponent && enemy.hp > 0 && enemy.stealth <= w.tick)!
            : opponent;
          if (!h.hp || !target.hp) step(w, Math.max(!h.hp ? h.respawnAt : 0, !target.hp ? target.respawnAt : 0) - w.tick + 1);
          step(w, Math.max(0, h.stasis - w.tick, target.stasis - w.tick, h.stunned - w.tick, h.suppressed - w.tick));
          place(w, h, 7600);
          place(w, target, 7700);
          const start = { ...h.position };
          const walk: TickAction['move'] = { mode: 'step_dir', dir: { x: 0, y: 1 } };
          step(w, 5, { [h.seatId]: { move: walk, cast: { slot: 'AA', targetUnitId: target.id } } });
          expect(h.lastAttack, h.spec.slug + ' attack').toBeGreaterThanOrEqual(w.tick - 5);
          step(w, 12, { [h.seatId]: { move: walk } });
          const poison = target.marks['toxic_shot_' + h.seatId];
          expect(h.position, h.spec.slug + ' orb-walk').not.toEqual(start);
          step(w, 1, { [h.seatId]: { move: { mode: 'stop' } } });
          for (const slot of h.spec.slug === 'azir' ? ['W','Q','E','R'] as const : h.spec.slug === 'yunara' ? ['R','Q','W','E'] as const : SKILL_SLOTS) {
            const mark = h.attackMarks?.find(m => m.slot === slot)?.primitive;
            if (mark?.attackTrigger === 'always' || mark?.attackTrigger === 'counter') {
              expect(w.skills.cast(h,{slot,targetUnitId:target.id})).toBe(false);
              expect(h.skills[slot].rank).toBeGreaterThan(0);
              continue;
            }
            if (h.spec.slug === 'kled' && slot === 'W') {
              expect(h.spec.kit.W.passiveOnly).toBe(true);
              expect(h.skills.W.cooldownTicks).toBeGreaterThan(0);
              expect(w.skills.cast(h, {slot})).toBe(false);
              continue;
            }
            if (h.spec.slug === 'vayne' && slot === 'W') {
              expect(target.marks.silver_bolts?.stacks).toBeGreaterThan(0);
              continue;
            }
            if (h.spec.slug === 'teemo' && slot === 'E') {
              expect(poison?.sourceSeat).toEqual(h.seatId);
              expect(w.skills.cast(h, { slot })).toBe(false);
              continue;
            }
            place(w, h, 7600);
            place(w, target, 7700);
            const skill = h.spec.kit[slot],
              first = skill.primitives[0]!;
            if (first.id === 'P26') airborne(w, target, 20);
            const allyCast =
              (first.id === 'P16' && first.effect.kind === 'ally_arrival') ||
              first.id === 'P17' || (skill.targeting === 'unit' && skill.primitives.some(p => p.id === 'P17')) ||
              (first.id === 'P27' && first.command.kind === 'attach' && first.command.target === 'ally') ||
              (slot === 'W' && (h.spec.slug === 'lee_sin' || h.spec.slug === 'braum'));
            const partner = w.teams[h.side].find(a => a !== h && a.seatId.endsWith(h.seatId.endsWith('5') ? '4' : '5'))!;
            const allyAbility = skill.targetTeam === 'ally' || (slot === 'R' && ['kalista','tahm_kench'].includes(h.spec.slug));
            if (allyAbility) place(w, partner, 7650);
            if (slot === 'W' && h.spec.slug === 'zoe') {
              cast(w, target, 'SUMMONER_2', target);
              step(w, 2);
            }
            if (slot === 'R' && h.spec.slug === 'belveth') {
              const victim = w.teams[target.side].find(enemy => enemy !== target && enemy.hp && !enemy.preventDeath)!;
              place(w, victim, 7650);
              w.damage(h, victim, 2 * victim.maxHp, 'true');
              expect(w.deployables.some(d => d.owner === h && d.variant === 'void_coral' && d.hp > 0)).toBe(true);
            }
            if (slot === 'E' && h.spec.slug === 'sejuani') {
              basicAttack(w, h, target);
            }
            if (slot === 'E' && h.spec.slug === 'tahm_kench') {
              step(w, 40);
              w.damage(target, h, 80, 'true', 'attack');
              expect(h.stacks.grey).toBeGreaterThan(0);
            }
            if (slot === 'Q' && h.spec.slug === 'ashe') {
              const limit = w.tick + 180;
              while (!w.observation(h.seatId).self.skills.Q.charges && w.tick < limit)
                step(w, 1, { [h.seatId]: { cast: { slot: 'AA', targetUnitId: target.id } } });
              expect(h.stacks.asheFocus).toBe(4);
            }
            if ((slot === 'W' || slot === 'E') && h.spec.slug === 'samira') {
              basicAttack(w, h, target);
            }
            const aid = allyAbility ? partner : h;
            const u = skill.targetTeam !== 'enemy' && (allyAbility || allyCast) &&
              h.hooks?.canCast?.(w, h, slot, aid, aid.position) !== false ? aid : target;
            const action = { slot, targetPos: { ...u.position }, ...(skill.targeting === 'unit' && { targetUnitId: u.id }) };
            const attempts = h.bill.skillHitRateBySlot[slot].attempts;
            // Energy regenerates between casts; hostile fields and crowd control can delay an otherwise legal order.
            const deadline = w.tick + (slot === 'R' && h.hooks?.managesFury ? 2400 : 360);
            do {
              step(w, 1, { [h.seatId]: { cast: action } });
            } while (h.bill.skillHitRateBySlot[slot].attempts === attempts && w.tick < deadline);
            expect(h.bill.skillHitRateBySlot[slot].attempts, h.spec.slug + ' ' + slot).toBe(attempts + 1);
            step(w, Math.max(16, windup(h, slot) + 8));
          }
          place(w, h, h.side === 'blue' ? 3000 : 13000);
          place(w, target, target.side === 'blue' ? 3000 : 13000);
        }
        step(w, 120);
        expect(w.tick).toBeGreaterThan(800);
        for (const id of SEAT_IDS) {
          const h = w.heroes[id];
          expect(h.bill.faults).toEqual([]);
          PlayerObservationSchema.parse(w.observation(id));
          for (const n of [...Object.values(h.stats), h.position.x, h.position.y, h.hp, h.mana, ...Object.values(h.stacks)])
            expect(Number.isFinite(n)).toBe(true);
        }
        for (const u of w.units.values()) for (const n of [u.hp, u.position.x, u.position.y]) expect(Number.isFinite(n)).toBe(true);
        return w.output().finalStateHash;
      }
      expect(play()).toBe(play());
    }, 30000
  );
});

it.each(SKILL_SLOTS)('Udyr can open with %s and spend its sixth rank only from level sixteen', slot => {
  const w = world(['udyr', ...allStars.slice(1)]), h = w.heroes.B1;
  const order = { B1: { levelUpSkill: slot } };
  step(w, 1, order);
  expect(h.level).toBe(1);
  expect(SKILL_SLOTS.map(s => h.skills[s].rank)).toEqual(SKILL_SLOTS.map(s => Number(s === slot)));
  experience(h, LOL_XP_CUMULATIVE_BY_LEVEL[14]!, w.tick);
  expect(h.level).toBe(15);
  step(w, 4, order);
  expect(h.skills[slot].rank).toBe(5);
  const unspent = h.skillPoints;
  step(w, 1, order);
  expect(h.skills[slot].rank).toBe(5);
  expect(h.skillPoints).toBe(unspent);
  experience(h, LOL_XP_CUMULATIVE_BY_LEVEL[15]! - h.experience, w.tick);
  expect(h.level).toBe(16);
  step(w, 1, order);
  expect(h.skills[slot].rank).toBe(6);
  expect(h.skillPoints).toBe(unspent);
  expect(w.observation(h.seatId).self.skills[slot].rank).toBe(6);
});

describe('M2/M3 signature mechanics', () => {
  it('Garen regenerates out of combat, follows targets with Judgment, and deals missing-health true damage without a reset', () => {
    const { w, h, e } = duel('garen');
    h.hp -= 400;
    w.damage(e, h, 10, 'true');
    const hp = h.hp;
    step(w, 140);
    expect(h.hp).toBe(hp + 11);
    const before = h.hp;
    step(w, 40);
    expect(h.hp - before).toBeGreaterThan(4);
    cast(w, h, 'E');
    place(w, h, 8100);
    place(w, e, 8200);
    step(w, 62);
    expect(e.armorStacks).toBe(5);
    expect(e.shredUntil).toBeGreaterThan(w.tick);
    e.hp = 600;
    const missing = e.maxHp - e.hp;
    expect(
      w.skills.executePower(
        h,
        e,
        h.spec.kit.R.primitives.find((p) => p.id === 'P15')!,
        1
      )
    ).toBe(125 + Math.floor(missing / 4));
    cast(w, h, 'R', e);
    step(w, windup(h, 'R') + 1);
    expect(e.hp).toBe(0);
    expect(h.skills.R.cooldownTicks).toBeGreaterThan(0);
  });
  it('Nasus grants stacks only to Q last hits and adds them to the next empowered attack', () => {
    const { w, h, e } = duel('nasus');
    const ordinary = w.heroes.R2;
    place(w, ordinary, 7700);
    ordinary.hp = 1;
    basicAttack(w, h, ordinary);
    expect(h.stacks.siphoning_strike ?? 0).toBe(0);
    cast(w, h, 'Q');
    step(w, windup(h, 'Q'));
    e.hp = 1;
    cast(w, h, 'AA', e);
    step(w, Math.max(5, h.attackAt - w.tick + 1));
    expect(h.stacks.siphoning_strike).toBe(10);
    h.skills.Q.cooldownTicks = 0;
    cast(w, h, 'Q');
    step(w, windup(h, 'Q'));
    expect(h.empower?.p.onHitDamage?.base).toBe(40);
  });
  it('Veigar earns permanent AP from Q last hits, champion spell hits and assists', () => {
    const { w, h, e } = duel('veigar', 'ezreal', 'unsealed_spellbook');
    const before = h.stats.abilityPower;
    const minion = w.minions.find((u) => u.side === 'red');
    if (!minion) step(w, 620);
    const creep = minion ?? w.minions.find((u) => u.side === 'red')!;
    place(w, creep, 7680);
    creep.hp = 1;
    cast(w, h, 'Q', e);
    step(w, 24);
    const stack = creep.kind === 'siege' || creep.kind === 'super' ? 3 : 1;
    expect(h.stacks.phenomenal_evil).toBe(stack + 1);
    assist(w, h, e);
    expect(h.stats.abilityPower).toBe(before + stack + 1 + 5);
    refresh(h, w.tick);
    expect(h.stacks.phenomenal_evil).toBe(h.stats.abilityPower - before);
  });
  it('Renekton spends fifty fury on a stronger Q and Dominus increases health, size and fury', () => {
    const { w, h, e } = duel('renekton');
    h.mana = 49;
    const hp = e.hp;
    cast(w, h, 'Q');
    step(w, windup(h, 'Q') + 1);
    const normal = hp - e.hp;
    expect(h.mana).toBeGreaterThan(49);
    h.skills.Q.cooldownTicks = 0;
    h.mana = 50;
    const before = e.hp;
    cast(w, h, 'Q');
    step(w, windup(h, 'Q') + 1);
    expect(before - e.hp).toBeGreaterThan(normal);
    expect(h.mana).toBe(0);
    const max = h.maxHp;
    cast(w, h, 'R');
    step(w, windup(h, 'R'));
    expect(h.maxHp).toBe(max + 300);
    expect(h.form?.p.transformGear?.scaleBps).toBeGreaterThan(10000);
    expect(h.mana).toBe(20);
    step(w, 20);
    expect(h.mana).toBe(25);
  });
  it('Jhin releases exactly four shots and guarantees the fourth crit with missing-health damage, while Graves reloads after two', () => {
    const { w, h, e } = duel('jhin', 'ezreal', 'unsealed_spellbook');
    h.items = {};
    refresh(h, w.tick);
    expect(h.maxMana).toBe(4);
    const hits: number[] = [];
    for (let i = 0; i < 4; i++) {
      step(w, Math.max(0, h.nextAttack - w.tick));
      if (w.tick % 20 >= 14) step(w, 20 - (w.tick % 20));
      e.hp = e.maxHp - 1000;
      const before = e.hp;
      cast(w, h, 'AA', e);
      step(w, 5);
      hits.push(before - e.hp);
      expect(h.mana).toBe(3 - i);
    }
    expect(hits[0]).toBe(mitigated(h, e, h.stats.attackDamage, 'physical', w.tick));
    const fourth = mitigated(h, e, ((h.stats.attackDamage + 150) * lolCritMultiplierBps(h)) / 10000, 'physical', w.tick);
    expect(hits[3]).toBe(fourth);
    expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(false);
    step(w, h.reloadUntil - w.tick);
    expect(h.mana).toBe(4);
    const graves = duel('graves');
    expect(graves.h.maxMana).toBe(2);
    for (let i = 0; i < 2; i++) {
      step(graves.w, Math.max(0, graves.h.nextAttack - graves.w.tick));
      cast(graves.w, graves.h, 'AA', graves.e);
      step(graves.w, 5);
    }
    expect(graves.h.mana).toBe(0);
    expect(graves.h.reloadUntil).toBeGreaterThan(graves.w.tick);
  });
  it('Ahri dashes three times on one mana cost, gains a fourth dash, time and healing on an assist', () => {
    const { w, h, e } = duel('ahri');
    const cost = h.spec.kit.R.manaCostByRank[0],
      mana = h.mana;
    cast(w, h, 'R', undefined, { x: 7750, y: 8000 });
    expect(h.mana).toBe(mana - cost);
    const end = h.skills.R.activeUntil!;
    for (let i = 0; i < 2; i++) {
      expect(w.tickContext(h.seatId).self.skills.R.recastReadyAt).toBe(w.tick + 20);
      step(w, 19);
      expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
      step(w, 1);
      const available = h.mana;
      cast(w, h, 'R', undefined, { x: 7700, y: 8000 });
      expect(h.mana).toBe(available);
    }
    step(w, 20);
    expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
    h.hp -= 300;
    const before = h.hp;
    assist(w, h, e);
    expect([h.level, h.stats.abilityPower, h.hp - before]).toEqual([1, 0, 75]);
    expect(h.marks.spirit_rush?.stacks).toBe(1);
    expect(h.skills.R.activeUntil).toBe(end + 200);
    cast(w, h, 'R', undefined, { x: 7600, y: 8000 });
    expect(h.marks.spirit_rush?.stacks).toBe(0);
    expect(h.skills.R.recastReadyAt).toBeUndefined();
  });
  it('Annie spawns and respawns primed, builds four stacks and consumes them on a damaging cast that summons Tibbers', () => {
    const { w, h, e } = duel('annie');
    expect(h.stacks.pyromania).toBe(4);
    cast(w, h, 'Q', e);
    step(w, 12);
    expect(e.stunned).toBeGreaterThan(w.tick);
    expect(h.stacks.pyromania).toBe(0);
    for (let i = 0; i < 4; i++) {
      h.skills.E.cooldownTicks = 0;
      cast(w, h, 'E', h);
      step(w, 1);
    }
    expect(h.stacks.pyromania).toBe(4);
    h.mana = h.maxMana;
    e.stunned = 0;
    cast(w, h, 'R', undefined, e.position);
    step(w, windup(h, 'R') + 2);
    expect(h.stacks.pyromania).toBe(0);
    expect(e.stunned).toBeGreaterThan(w.tick);
    expect(w.deployables.find((d) => d.owner === h && d.companionKind === 'pet')).toMatchObject({
      kind: 'pet',
      damageType: 'magic',
      hp: expect.any(Number),
    });
    w.damage(e, h, 10000, 'true');
    step(w, h.respawnAt - w.tick);
    expect(h.stacks.pyromania).toBe(4);
  });
  it('Jinx switches between minigun and rockets and accelerates then recovers on an assisted kill', () => {
    const { w, h, e } = duel('jinx');
    const base = h.stats.attackRange;
    cast(w, h, 'Q');
    step(w, windup(h, 'Q'));
    expect(h.stats.attackRange).toBe(base + 100);
    step(w, h.skills.Q.cooldownTicks);
    cast(w, h, 'Q');
    step(w, windup(h, 'Q'));
    expect(h.stats.attackRange).toBe(base);
    const rate = h.stats.attacksPerThousandTicks;
    assist(w, h, e);
    expect(h.fastBps).toBe(17500);
    expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(rate);
    step(w, 120);
    expect(h.stacks.get_excited).toBeUndefined();
  });
  it('Katarina throws repeated Death Lotus volleys, cancels on control and refreshes Q/W/E on an assist', () => {
    const { w, h, e } = duel('katarina');
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 1);
    const hp = e.hp;
    step(w, 10);
    expect(e.hp).toBeLessThan(hp);
    expect(e.grievous).toBeGreaterThan(w.tick);
    h.stunned = w.tick + 20;
    step(w, 10);
    expect(h.skills.R.activeUntil).toBeUndefined();
    for (const slot of ['Q', 'W', 'E'] as const) h.skills[slot].cooldownTicks = 100;
    assist(w, h, e);
    expect(['Q', 'W', 'E'].map((s) => h.skills[s as SkillSlot].cooldownTicks)).toEqual([0, 0, 0]);
  });
  it('Yone doubles crit, earns Q3 only by hitting, and echoes recorded spirit damage on returning', () => {
    const { w, h, e } = duel('yone');
    h.items = { critChanceBps: 5000 };
    expect(Array.from({ length: 12 }, () => rollCrit(w, h))).toEqual(Array(12).fill(true));
    cast(w, h, 'Q', undefined, { x: 7400, y: 8000 });
    step(w, windup(h, 'Q'));
    expect(h.skills.Q.stage ?? 0).toBe(0);
    for (let i = 0; i < 3; i++) {
      step(w, h.skills.Q.cooldownTicks);
      cast(w, h, 'Q', e);
      step(w, windup(h, 'Q'));
    }
    expect(e.airborneUntil).toBeGreaterThan(w.tick);
    step(w, 20);
    place(w, h, 7600);
    const origin = { ...h.position };
    cast(w, h, 'E', undefined, { x: 7900, y: 8000 });
    step(w, 12);
    expect(h.position).not.toEqual(origin);
    w.damage(h, e, 120, 'true', 'attack');
    step(w, 1);
    expect(e.marks.soul_unbound?.payload).toBe(120);
    const hp = e.hp;
    cast(w, h, 'E');
    step(w, windup(h, 'E'));
    expect(h.position).toEqual(origin);
    expect(e.hp).toBe(hp - 30);
    expect(w.recordingMarks.size).toBe(0);
  });
  it('Braum Q and allied autos build exactly four stacks and respect target immunity', () => {
    const { w, h, e } = duel('braum');
    const ally = w.heroes.B2;
    basicAttack(w, ally, e);
    expect(e.marks.concussive_blows).toBeUndefined();
    cast(w, h, 'Q', e);
    step(w, 12);
    expect(e.marks.concussive_blows?.stacks).toBe(1);
    basicAttack(w, h, e);
    basicAttack(w, ally, e);
    expect(e.marks.concussive_blows?.stacks).toBe(3);
    expect(e.stunned).toBeLessThanOrEqual(w.tick);
    basicAttack(w, h, e);
    expect(e.stunned).toBeGreaterThan(w.tick);
    expect(e.marks.concussive_blows).toBeUndefined();
    basicAttack(w, h, e);
    expect(e.marks.concussive_blows).toBeUndefined();
  });
  it('Kennen procs his third spell mark, while the first four autos do not mark', () => {
    const { w, h, e } = duel('kennen');
    for (let i = 0; i < 4; i++) basicAttack(w, h, e);
    expect(e.marks.mark_of_the_storm).toBeUndefined();
    basicAttack(w, h, e);
    expect(e.marks.mark_of_the_storm?.stacks).toBe(1);
    cast(w, h, 'Q', e);
    step(w, 12);
    expect(e.marks.mark_of_the_storm?.stacks).toBe(2);
    cast(w, h, 'W');
    step(w, windup(h, 'W') + 2);
    expect(e.stunned).toBeGreaterThan(w.tick);
    expect(e.marks.mark_of_the_storm).toBeUndefined();
  });
  it('Vel’Koz refreshes existing deconstruction with an auto and procs it on the third spell', () => {
    const { w, h, e } = duel('vel_koz');
    basicAttack(w, h, e);
    expect(e.marks.organic_deconstruction).toBeUndefined();
    cast(w, h, 'Q', e);
    step(w, 15);
    const first = e.marks.organic_deconstruction!;
    expect(first.stacks).toBe(1);
    basicAttack(w, h, e);
    expect(e.marks.organic_deconstruction?.expiresTick).toBeGreaterThan(first.expiresTick);
    cast(w, h, 'W', e);
    step(w, 30);
    expect(e.marks.organic_deconstruction).toBeUndefined();
  });
  it('Tryndamere survives lethal damage until Undying Rage expires and spends fury on Bloodlust', () => {
    const { w, h, e } = duel('tryndamere');
    cast(w, h, 'R');
    step(w, windup(h, 'R') + 1);
    expect(h.mana).toBeGreaterThanOrEqual(50);
    w.damage(e, h, h.maxHp * 3, 'true');
    expect(h.hp).toBe(30);
    cast(w, h, 'Q');
    step(w, windup(h, 'Q') + 1);
    expect(h.mana).toBe(0);
    expect(h.hp).toBeGreaterThan(60);
    step(w, 100);
    w.damage(e, h, h.maxHp * 3, 'true');
    expect(h.hp).toBe(0);
  });
});
it('replays a complete seeded M2/M3 star match twice to the same nexus, tick and finalStateHash', () => {
  function play() {
    const w = world(allStars, 1125023),
      seats = createBenchmarkSeatController();
    while (w.step(seats)) {
      /* simulation stops on nexus destruction */
    }
    expect(w.structures.some((s) => s.kind === 'nexus' && !s.hp)).toBe(true);
    const output = w.output();
    return { winner: output.winner, ticks: output.durationTicks, hash: output.finalStateHash };
  }
  const first = play();
  expect(play()).toEqual(first);
  process.stdout.write(`M2/M3 5v5: ${first.winner}, ${first.ticks} ticks, ${first.hash}\n`);
}, 60000);
