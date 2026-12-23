import { MatchScrimTelemetrySchema } from '@arena/protocol';
import { basicAttack, mitigated } from '../src/combat.js';
import { refresh } from '../src/entities.js';
import { expect, it } from 'vitest';
import { cast, duel, place, step, windup, world } from './lol-world-fixture.js';

it('Karthus pays for each second of Defile, toggles off even with no mana and defiles freely in death', () => {
  const { w, h, e } = duel('karthus');
  const start = h.mana,
    cost = h.spec.kit.E.manaCostByRank[0]!;
  cast(w, h, 'E');
  step(w, windup(h, 'E') + 21);
  expect(h.mana).toBeLessThanOrEqual(start - 2 * cost + 3);
  expect(e.hp).toBeLessThan(e.maxHp);
  h.mana = 0;
  cast(w, h, 'E');
  step(w, windup(h, 'E') + 2);
  const hp = e.hp;
  step(w, 12);
  expect(e.hp).toBeGreaterThanOrEqual(hp);
  w.damage(e, h, 20000, 'true');
  const spiritHp = e.hp,
    mana = h.mana;
  step(w, 16);
  expect(e.hp).toBeLessThan(spiritHp);
  expect(h.mana).toBe(mana);
});
it('silence during Requiem interrupts its channel and never damages a remote target', () => {
  const { w, h } = duel('karthus'),
    far = w.heroes.R2;
  const hp = far.hp;
  cast(w, h, 'R');
  step(w, 20);
  h.silenced = w.tick + 2;
  step(w, 45);
  expect(far.hp).toBe(hp);
  expect(h.skills.R.activeUntil).toBeUndefined();
});
it('Azir pushes enemies beyond the hostile wall; his sun disc takes damage from ordinary enemy attacks', () => {
  const { w, h, e } = duel('azir');
  place(w, e, 7840);
  cast(w, h, 'R', undefined, { x: 8100, y: 8000 });
  step(w, windup(h, 'R') + 10);
  expect(e.position.x).toBeGreaterThan(8000);
  expect(w.nav.forSide(e.side).isWalkable({ x: 7920, y: 8000 })).toBe(false);
  const ruin = w.turrets.find((t) => t.side === h.side && t.tier === 'outer')!;
  ruin.hp = 0;
  w.place(h, ruin.position);
  step(w, 12);
  const disc = w.deployables.find((d) => d.variant === 'sun_disc')!;
  w.place(e, { x: ruin.position.x + 120, y: ruin.position.y });
  w.fog.refresh();
  const hp = disc.hp;
  cast(w, e, 'AA', disc);
  step(w, 15);
  expect(hp - disc.hp).toBeGreaterThan(30);
});
it('Zoe exposes the held spell in seat observations and can attack, but cannot walk, while away from her portal', () => {
  const { w, h, e } = duel('zoe');
  cast(w, e, 'SUMMONER_2', e);
  step(w, 3);
  expect(w.observation('B1').self.stacks?.spellShard_heal).toBe(1);
  const origin = { ...h.position };
  cast(w, h, 'R', undefined, { x: 7850, y: 8000 });
  step(w, windup(h, 'R') + 1);
  const portal = { ...h.position };
  expect(portal).not.toEqual(origin);
  cast(w, h, 'AA', e);
  const hp = e.hp;
  step(w, 12, { B1: { move: { mode: 'step_dir', dir: { x: 0, y: 1 } } } });
  expect(h.position).toEqual(portal);
  expect(e.hp).toBeLessThan(hp);
  step(w, 10, { B1: { move: { mode: 'stop' } } });
  expect(h.position).toEqual(origin);
  cast(w, h, 'W', h);
  step(w, windup(h, 'W') + 1);
  expect(w.observation('B1').self.stacks?.spellShard_heal).toBeUndefined();
});
it('Akshan charges first, resolves flying shots against intervening units and allows Mel to reflect a bullet', () => {
  const { w, h, e } = duel('akshan', 'mel'),
    protectedAlly = w.heroes.R2;
  place(w, protectedAlly, 8250);
  place(w, e, 7970);
  e.skills.W.rank = 1;
  const hp = e.hp,
    protectedHp = protectedAlly.hp;
  cast(w, h, 'R', protectedAlly);
  step(w, 49);
  expect(e.hp).toBe(hp);
  cast(w, e, 'W');
  step(w, 4);
  expect(e.hp).toBe(hp);
  const casterHp = h.hp;
  step(w, 11);
  expect(h.hp).toBeLessThan(casterHp);
  expect(protectedAlly.hp).toBe(protectedHp);
});

it('Zoe observes a balloon on a living enemy minion and its death drops a shard at the same point', () => {
  const { w, h } = duel('zoe');
  step(w, 1210);
  const carrier = w.minions.find((m) => m.side !== h.side && m.spellShardCarrier)!;
  expect(carrier).toBeDefined();
  w.place(h, { x: carrier.position.x + 250, y: carrier.position.y });
  w.fog.refresh();
  expect(w.observation(h.seatId).sense.minions.find((m) => m.id === carrier.id)?.spellShardCarrier).toBe(true);
  const pos = { ...carrier.position };
  w.damage(h, carrier, 10000, 'true');
  expect(w.deployables.some((d) => d.variant === 'spell_shard' && d.position.x === pos.x && d.position.y === pos.y)).toBe(true);
});
it('Akshan releases one rank-three bullet after the minimum charge; its damage uses the BIN AD and missing-health curves', () => {
  const { w, h, e } = duel('akshan', 'ezreal', 'unsealed_spellbook');
  h.skills.R.rank = 3;
  e.hp = Math.round(e.maxHp * 0.5);
  place(w, e, 8150);
  cast(w, h, 'R', e);
  const mana = h.mana;
  step(w, 9);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(false);
  step(w, 1);
  cast(w, h, 'R', e);
  expect(h.mana).toBe(mana);
  const prior = e.hp;
  const expected = mitigated(h, e, (45 + Math.floor(0.15 * h.stats.attackDamage)) * (1 + 2 * (1 - prior / e.maxHp)), 'physical', w.tick);
  step(w, 3);
  expect(e.hp).toBe(prior);
  step(w, 5);
  expect(prior - e.hp).toBe(expected);
  expect(w.events.filter((ev) => ev.kind === 'missile_hit' && ev.targetId === e.id)).toHaveLength(1);
});

it('Akshan’s E rounds travel to the target and scale with the rank curve, total AD and bonus attack speed', () => {
  const { w, h, e } = duel('akshan', 'ezreal', 'unsealed_spellbook');
  h.skills.E.rank = 4;
  h.items = { ...h.items, attackDamage: 80, attackSpeedBps: 4000 };
  refresh(h, w.tick);
  place(w, h, 7400);
  place(w, e, 7050, 7900);
  w.nav.addWall({ x: 7800, y: 7550 }, { x: 7800, y: 8450 }, 100);
  e.hp = e.maxHp;
  const hp = e.hp;
  const bonus =
    (h.stats.attacksPerThousandTicks - h.spec.baseStats.attacksPerThousandTicks) /
    (h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks);
  const raw = Math.round((32 + Math.floor(0.25 * h.stats.attackDamage)) * (1 + 0.3 * bonus));
  cast(w, h, 'E', undefined, { x: 7800, y: 8000 });
  expect(e.hp).toBe(hp);
  for (let i = 0; i < 15 && e.hp === hp; i++) step(w, 1);
  expect(hp - e.hp).toBe(mitigated(h, e, raw, 'physical', w.tick));
});
it('Akshan shots can be intercepted by a turret or a lane minion during flight', () => {
  for (const kind of ['turret', 'minion'] as const) {
    const { w, h, e } = duel('akshan', 'ezreal', 'unsealed_spellbook');
    if (kind === 'minion') step(w, 620);
    const blocker =
      kind === 'turret' ? w.turrets.find((t) => t.side === 'red' && t.tier === 'outer')! : w.minions.find((m) => m.side === 'red')!;
    const p = kind === 'turret' ? { ...blocker.position } : { x: 7950, y: 8000 };
    w.place(h, { x: p.x - 240, y: p.y });
    w.place(e, { x: p.x + 320, y: p.y });
    w.fog.refresh();
    const hp = e.hp;
    cast(w, h, 'R', e);
    step(w, 10);
    cast(w, h, 'R', e);
    if (kind === 'minion') {
      w.place(blocker, p);
      blocker.stunned = w.tick + 20;
    }
    step(w, 9);
    expect(
      w.events.some((evt) => evt.kind === 'missile_hit' && evt.targetId === blocker.id),
      kind
    ).toBe(true);
    expect(e.hp, kind).toBe(hp);
  }
});
it('Kalista binds the opposite bot-lane role in either seat, even when a different ally is closer', () => {
  for (const role of ['bot', 'support'] as const) {
    const lineup = ['darius', 'lee_sin', 'lux', 'kalista', 'thresh', 'garen', 'vi', 'veigar', 'ashe', 'leona'];
    if (role === 'support') [lineup[3], lineup[4]] = ['thresh', 'kalista'];
    const w = world(lineup),
      h = role === 'bot' ? w.heroes.B4 : w.heroes.B5,
      paired = role === 'bot' ? w.heroes.B5 : w.heroes.B4;
    h.skills.R.rank = 1;
    place(w, h, 7550);
    place(w, w.heroes.B3, 7570);
    place(w, paired, 8000);
    cast(w, h, 'R', undefined, { x: 7900, y: 8000 });
    step(w, 3);
    expect(paired.carriedBy).toBe(h);
    expect(w.heroes.B3.carriedBy).toBeFalsy();
  }
});

it('Daisy’s third strike damages and knocks up the enemy behind her primary target', () => {
  const { w, h, e } = duel('ivern'),
    behind = w.heroes.R2;
  place(w, e, 7870);
  place(w, behind, 8150);
  cast(w, h, 'R', e);
  const hp = behind.hp;
  for (let i = 0; i < 90 && e.airborneUntil <= w.tick; i++) step(w, 1);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
  expect(behind.airborneUntil).toBe(e.airborneUntil);
  expect(behind.hp).toBeLessThan(hp);
});

it('Gangplank’s rank-five barrel applies the 80 percent slow and the BIN champion damage bonus', () => {
  const { w, h, e } = duel('gangplank', 'ezreal', 'unsealed_spellbook');
  h.skills.E.rank = 5;
  cast(w, h, 'E', undefined, e.position);
  step(w, 82);
  const barrel = w.deployables.find((d) => d.variant === 'powder_keg')!;
  expect(barrel.hp).toBe(1);
  const before = e.hp;
  cast(w, h, 'Q', barrel);
  expect(e.slowBps).toBe(8000);
  const armor = e.stats.armor;
  const raw = ((h.stats.attackDamage + 10 + 155) * (100 + armor)) / (100 + armor * 0.6);
  expect(before - e.hp).toBe(mitigated(h, e, raw, 'physical', w.tick));
});

it('Defile restores its rank-three mana reward exactly once on a last hit', () => {
  const rewards = [0, 3].map((rank) => {
    const { w, h, e } = duel('karthus', 'ezreal', 'unsealed_spellbook');
    h.skills.E.rank = rank;
    h.mana = 0;
    w.damage(h, e, 30000, 'true');
    return h.mana;
  });
  expect(rewards[1]! - rewards[0]!).toBe(30);
});
it('Kled remounts with the level-six share of Skaarl maximum health after earning courage', () => {
  const { w, h, e } = duel('kled', 'ezreal', 'unsealed_spellbook');
  h.level = 6;
  refresh(h, w.tick);
  const mounted = h.maxHp;
  w.damage(e, h, 20000, 'true');
  step(w, 11);
  e.hp = e.maxHp;
  const rider = h.hp;
  for (let i = 0; i < 7; i++) basicAttack(w, h, e);
  expect(h.maxHp).toBe(mounted);
  expect(h.hp).toBe(rider + Math.round((mounted - rider) * 0.5));
});

it('Illaoi W primes her next attack, leaps on attack release and deals target-maximum-health damage at landing', () => {
  const { w, h, e } = duel('illaoi', 'ezreal', 'unsealed_spellbook');
  place(w, e, 7950);
  e.hp = e.maxHp;
  const hp = e.hp;
  cast(w, h, 'W');
  step(w, windup(h, 'W') + 2);
  expect(h.position.x).toBe(7600);
  cast(w, h, 'AA', e);
  step(w, 1);
  expect(e.hp).toBe(hp);
  step(w, 18);
  expect(h.position.x).toBeGreaterThan(7800);
  const scaled = (e.maxHp * (3 + 0.035 * h.stats.attackDamage)) / 100;
  expect(hp - e.hp).toBeGreaterThanOrEqual(
    mitigated(h, e, scaled, 'physical', w.tick) + mitigated(h, e, h.stats.attackDamage, 'physical', w.tick)
  );
});

it('exports one credited hit per real cast across Akshan volleys and repeated Mel reflections', () => {
  const { w, h, e } = duel('akshan', 'mel', 'unsealed_spellbook');
  e.hp = e.maxHp;
  place(w, h, 7400);
  place(w, e, 7200, 7950);
  w.nav.addWall({ x: 7800, y: 7550 }, { x: 7800, y: 8450 }, 100);
  cast(w, h, 'E', undefined, { x: 7800, y: 8000 });
  let decrements = 0;
  for (let tick = 0; tick < 40; tick++) {
    const before = e.hp;
    step(w, 1);
    if (e.hp < before) decrements++;
  }
  expect(decrements).toBeGreaterThan(1);
  expect(w.output().telemetry.seats.B1.skillHitRateBySlot.E).toEqual({ attempts: 1, hits: 1 });
  step(w, 30);
  place(w, h, 7400);
  place(w, e, 7750);
  e.skills.W.rank = 1;
  cast(w, h, 'R', e);
  step(w, 50);
  cast(w, e, 'W');
  step(w, windup(e, 'W') + 2);
  let reflectedHits = 0;
  for (let tick = 0; tick < 35; tick++) {
    const before = h.hp;
    step(w, 1);
    if (h.hp < before) reflectedHits++;
  }
  expect(reflectedHits).toBeGreaterThan(1);
  const exported = MatchScrimTelemetrySchema.parse(w.output().telemetry);
  expect(exported.seats.R1.skillHitRateBySlot.W).toEqual({ attempts: 1, hits: 1 });
  expect(exported.seats.B1.skillHitRateBySlot.R.attempts).toBe(1);
});
it('exports three Zoe W bolts as one hit and passive Karthus death pulses as zero manual casts', () => {
  const { w, h, e } = duel('zoe');
  cast(w, e, 'SUMMONER_2', e);
  step(w, 2);
  cast(w, h, 'W', h);
  step(w, windup(h, 'W') + 22);
  expect(w.events.filter((event) => event.kind === 'missile_hit' && event.targetId === e.id)).toHaveLength(3);
  expect(w.output().telemetry.seats.B1.skillHitRateBySlot.W).toEqual({ attempts: 1, hits: 1 });
  const ghost = duel('karthus');
  ghost.h.hp = 1;
  ghost.w.damage(ghost.e, ghost.h, 1000, 'true');
  const hp = ghost.e.hp;
  step(ghost.w, 12);
  expect(ghost.e.hp).toBeLessThan(hp);
  expect(ghost.w.output().telemetry.seats.B1.skillHitRateBySlot.E).toEqual({ attempts: 0, hits: 0 });
});

it('keeps summoner-triggered Zoe bolts out of manual W accuracy across repeated volleys', () => {
  const { w, h, e } = duel('zoe');
  for (const [index, slot] of (['SUMMONER_2', 'W', 'SUMMONER_2'] as const).entries()) {
    if (slot === 'W') {
      cast(w, e, 'SUMMONER_2', e);
      step(w, 2);
    } else {
      h.summoners[1].cooldownTicks = 0;
    }
    const hp = e.hp;
    cast(w, h, slot, h);
    step(w, windup(h, 'W') + 22);
    expect(e.hp).toBeLessThan(hp);
    expect(w.events.filter(event => event.kind === 'missile_hit' && event.targetId === e.id)).toHaveLength(3 * (index + 1));
    const manualCasts = index === 0 ? 0 : 1;
    expect(w.output().telemetry.seats.B1.skillHitRateBySlot.W).toEqual({ attempts: manualCasts, hits: manualCasts });
  }
});

it('exports a full five-shot Akshan R volley as one attempted and one landed spell', () => {
  const { w, h, e } = duel('akshan', 'ezreal', 'unsealed_spellbook');
  e.hp = e.maxHp;
  cast(w, h, 'R', e);
  let impacts = 0;
  for (let tick = 0; tick < 72; tick++) {
    const before = e.hp;
    step(w, 1);
    if (e.hp < before) impacts++;
  }
  expect(impacts).toBe(5);
  expect(w.output().telemetry.seats.B1.skillHitRateBySlot.R).toEqual({ attempts: 1, hits: 1 });
});
