import { describe, it, expect } from 'vitest';
import type { CastSlot, Vec2 } from '@arena/protocol';
import { HERO_STATUS_BITS } from '@arena/protocol';
import { advance, controller, statParityArena } from './fixtures.js';
import type { Hero, Unit } from '../src/entities.js';
import type { RiftWorld } from '../src/world.js';
import { distance2 } from '../src/navigation.js';

function cast(w: RiftWorld, h: Hero, slot: CastSlot, u?: Unit, pos?: Vec2) {
  expect(w.skills.cast(h, { slot, targetUnitId: u?.id, targetPos: pos ?? u?.position }), h.spec.slug + ' ' + slot + ' at ' + w.tick).toBe(
    true,
  );
}
function clear(h: Hero, s: 'Q' | 'W' | 'E' | 'R') {
  h.skills[s].cooldownTicks = 0;
  h.mana = h.maxMana;
}
describe('M4 champion field mechanics', () => {
  it('collects stardust only for champions caught by Falling Star', () => {
    const { w, h, e, other } = statParityArena('aurelion_sol', 'garen');
    const health = other.hp;
    cast(w, h, 'R', undefined, e.position);
    advance(w, 35);
    expect(h.stacks.stardust).toBe(5);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect(other.hp).toBe(health);
  });
  it('Aurora recalls the hex applied by the outbound projectile', () => {
    const { w, h, e, other } = statParityArena('aurora', 'garen');
    cast(w, h, 'Q', e);
    advance(w, 14);
    expect(e.marks.twofold_hex?.sourceSeat).toBe(h.seatId);
    expect(other.marks.twofold_hex).toBeUndefined();
    const health = e.hp;
    cast(w, h, 'Q', e);
    advance(w, 6);
    expect(e.hp).toBeLessThan(health);
    expect(e.marks.twofold_hex).toBeUndefined();
  });
  it('Brand stuns an ablaze target but not a fresh target and propagates the three-stack explosion', () => {
    const { w, h, e, other } = statParityArena('brand', 'garen');
    cast(w, h, 'Q', e);
    advance(w, 11);
    expect(e.stunned).toBeLessThanOrEqual(w.tick);
    cast(w, h, 'E', e);
    advance(w, 7);
    clear(h, 'Q');
    cast(w, h, 'Q', e);
    advance(w, 12);
    expect(e.stunned).toBeGreaterThan(w.tick);
    w.place(other, { x: e.position.x + 180, y: e.position.y });
    advance(w, 45);
    expect(other.marks['ablaze_' + h.seatId]).toBeDefined();
  });
  it('Feast adds permanent health only when the bite kills', () => {
    const { w, h, e } = statParityArena('cho_gath', 'garen');
    w.place(e, { x: h.position.x + 100, y: h.position.y });
    w.fog.refresh();
    const hp = h.maxHp;
    cast(w, h, 'R', e);
    advance(w, 15);
    expect(h.maxHp).toBe(hp);
    clear(h, 'R');
    e.hp = 10;
    cast(w, h, 'R', e);
    advance(w, 15);
    expect(e.hp).toBe(0);
    expect(h.maxHp).toBeGreaterThan(hp);
  });
  it('Fiddlesticks terrifies with Q and only drains during W after damage', () => {
    const { w, h, e } = statParityArena('fiddlesticks', 'caitlyn');
    h.hp -= 150;
    const hp = h.hp;
    cast(w, h, 'Q', e);
    advance(w, 15);
    expect(e.tauntMode).toBe('fear');
    const status = w.observation(e.seatId).self;
    expect(status.fearedTicks).toBe(e.taunted - w.tick);
    expect(status.tauntedTicks).toBe(0);
    expect(distance2(e.position, h.position)).toBeLessThan((e.stats.attackRange + h.radius) ** 2);
    expect(w.skills.cast(e, { slot: 'AA', targetUnitId: h.id })).toBe(false);
    const separation = distance2(e.position, h.position);
    advance(
      w,
      2,
      controller((id) => (id === e.seatId ? { move: { mode: 'path_to', target: h.position } } : {})),
    );
    expect(distance2(e.position, h.position)).toBeGreaterThan(separation);
    cast(w, e, 'SUMMONER_2');
    expect(w.observation(e.seatId).self.fearedTicks ?? 0).toBe(0);
    const ally = w.heroes.B2;
    w.place(ally, { x: e.position.x, y: e.position.y + 120 });
    w.fog.refresh();
    expect(w.skills.cast(e, { slot: 'AA', targetUnitId: ally.id })).toBe(true);
    expect(h.hp).toBeLessThan(hp + 8);
    cast(w, h, 'W');
    advance(w, 20);
    expect(h.hp).toBeGreaterThan(hp + 8);
  });
  it('stacked Riftwalk consumes additional mana and deals more damage on the next blink', () => {
    const { w, h, e } = statParityArena('kassadin', 'garen');
    const damage = e.healthDamageTaken;
    cast(w, h, 'R', undefined, e.position);
    advance(w, 20);
    const first = e.healthDamageTaken - damage;
    expect(first).toBeGreaterThan(0);
    clear(h, 'R');
    const mana = h.mana,
      hp = e.healthDamageTaken;
    cast(w, h, 'R', undefined, e.position);
    expect(mana - h.mana).toBeGreaterThanOrEqual(80);
    advance(w, 20);
    expect(e.healthDamageTaken - hp).toBeGreaterThan(first);
  });
  it('Maokai plants a sapling that waits for contact and chases before exploding', () => {
    const { w, h, e } = statParityArena('maokai', 'garen');
    w.place(e, { x: 8800, y: 8000 });
    w.fog.refresh();
    cast(w, h, 'E', undefined, h.position);
    advance(w, 20);
    const d = w.deployables.find((d) => d.owner === h && d.castSlot === 'E')!;
    expect(d.hp).toBeGreaterThan(0);
    const pos = { ...d.position };
    w.place(e, { x: pos.x + 320, y: pos.y });
    advance(w, 4);
    expect(d.position).not.toEqual(pos);
    advance(w, 35);
    expect(d.hp).toBe(0);
    expect(e.slow).toBeGreaterThan(w.tick);
  });
  it('Consume heals Nunu after he bites an enemy, never the bitten enemy', () => {
    const { w, h, e } = statParityArena('nunu', 'garen');
    h.hp = Math.round(h.hp / 3);
    const hp = h.hp;
    w.place(e, { x: h.position.x + 80, y: h.position.y });
    w.fog.refresh();
    cast(w, h, 'Q', e);
    advance(w, 15);
    expect(h.hp).toBeGreaterThan(hp + 25);
    expect(e.hp).toBeLessThan(e.maxHp);
  });
  it('a Singed poison trail remains harmful after he moves away and toggles Q off', () => {
    const { w, h, e, other } = statParityArena('singed', 'garen');
    cast(w, h, 'Q');
    advance(w, 25);
    const old = { ...h.position };
    w.place(h, { x: old.x - 500, y: old.y });
    cast(w, h, 'Q');
    w.place(e, old);
    advance(w, 15);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect(other.hp).toBe(other.maxHp);
  });
  it('Taliyah can keep retreating while Threaded Volley fires from normal and worked ground', () => {
    const { w, h, e } = statParityArena('taliyah', 'garen');
    const retreat = controller((id) => (id === h.seatId ? { move: { mode: 'step_dir', dir: { x: -1, y: 0 } } } : {}));
    for (let i = 0; i < 2; i++) {
      const x = h.position.x, hp = e.hp;
      clear(h, 'Q');
      cast(w, h, 'Q', e);
      advance(w, 8, retreat);
      expect(h.position.x).toBeLessThan(x);
      advance(w, 28, controller((id) => (id === h.seatId ? { move: { mode: 'stop' } } : {})));
      expect(e.hp).toBeLessThan(hp);
    }
    expect(e.slow).toBeGreaterThan(w.tick);
  });
  it('Taliyah consumes worked ground for one boulder with a reduced cooldown', () => {
    const { w, h, e } = statParityArena('taliyah', 'garen');
    cast(w, h, 'Q', e);
    const normal = h.skills.Q.cooldownTicks;
    advance(w, 35);
    clear(h, 'Q');
    cast(w, h, 'Q', e);
    expect(h.skills.Q.cooldownTicks).toBeLessThan(normal);
    advance(w, 15);
    expect(e.slow).toBeGreaterThan(w.tick);
    advance(w, 25);
    clear(h, 'Q');
    cast(w, h, 'Q', e);
    expect(h.skills.Q.cooldownTicks).toBe(normal);
  });
  it('a Teemo mushroom conceals itself after arming and poisons only enemies who enter the blast', () => {
    const { w, h, e, other } = statParityArena('teemo', 'garen');
    const at = { x: h.position.x - 180, y: h.position.y };
    cast(w, h, 'R', undefined, at);
    advance(w, 30);
    const d = w.deployables.find((x) => x.variant === 'toxic_mushroom')!;
    expect(d.hp).toBe(3);
    expect(w.fog.visible(e.side, d)).toBe(false);
    expect(e.hp).toBe(e.maxHp);
    w.place(e, at);
    advance(w, 2);
    expect(d.hp).toBe(0);
    const hp = e.hp;
    advance(w, 25);
    expect(e.hp).toBeLessThan(hp);
    expect(other.hp).toBe(other.maxHp);
  });
  it('Vex fears with the Doom-charged Q but not the next Q', () => {
    const { w, h, e } = statParityArena('vex', 'garen');
    cast(w, h, 'Q', e);
    advance(w, 15);
    expect(e.tauntMode).toBe('fear');
    expect(w.observation(e.seatId).self.fearedTicks).toBeGreaterThan(0);
    const separation = distance2(e.position, h.position);
    advance(w, 2);
    expect(distance2(e.position, h.position)).toBeGreaterThan(separation);
    advance(w, 28);
    expect(w.observation(e.seatId).self.fearedTicks ?? 0).toBe(0);
    clear(h, 'Q');
    const damage = e.healthDamageTaken;
    cast(w, h, 'Q', e);
    advance(w, 18);
    expect(e.healthDamageTaken).toBeGreaterThan(damage);
    expect(w.observation(e.seatId).self.fearedTicks ?? 0).toBe(0);
  });
  it('Vladimir heals on Transfusion, empowers the third cast and pays health for the pool', () => {
    const { w, h, e } = statParityArena('vladimir', 'garen');
    h.hp -= 220;
    const start = h.hp;
    const strikes: number[] = [];
    for (let i = 0; i < 3; i++) {
      clear(h, 'Q');
      const dealt = e.healthDamageTaken;
      cast(w, h, 'Q', e);
      advance(w, 15);
      strikes.push(e.healthDamageTaken - dealt);
    }
    expect(h.hp).toBeGreaterThan(start);
    expect(strikes[2]).toBeGreaterThan(strikes[0]!);
    const hp = h.hp;
    cast(w, h, 'W');
    expect(h.hp).toBeLessThan(hp);
    expect(h.invulnerableUntil).toBeGreaterThan(w.tick);
  });
  it('Yorick summons the Maiden and walkers through R and marks an enemy to command the walkers', () => {
    const { w, h, e } = statParityArena('yorick', 'garen');
    expect(w.deployables.some((d) => d.owner === h)).toBe(false);
    cast(w, h, 'R');
    advance(w, 20);
    expect(w.deployables.filter((d) => d.owner === h && d.variant === 'mist_maiden' && d.castSlot === 'R')).toHaveLength(1);
    const walker = w.deployables.find((d) => d.owner === h && d.variant === 'mist_walker' && d.castSlot === 'Q')!;
    cast(w, h, 'E', e);
    advance(w, 15);
    expect(e.marks.mourning_mist?.sourceSeat).toBe(h.seatId);
    expect(distance2(walker.position, e.position)).toBeLessThan(200 ** 2);
  });
  it('Ziggs leaves an undetonated satchel on first cast and knocks enemies away on recast', () => {
    const { w, h, e } = statParityArena('ziggs', 'garen');
    const before = { ...e.position };
    cast(w, h, 'W', undefined, { x: e.position.x - 70, y: e.position.y });
    advance(w, 10);
    expect(e.hp).toBe(e.maxHp);
    expect(h.skills.W.stage).toBe(1);
    cast(w, h, 'W');
    advance(w, 15);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect(e.position.x).toBeGreaterThan(before.x);
  });
});

describe('returning and independently travelling abilities', () => {
  it('Aurora’s returning hex hits an unmarked enemy in its path, leaving an off-path enemy untouched', () => {
    const { w, h, e, other } = statParityArena('aurora', 'garen');
    const away = w.heroes.R3;
    cast(w, h, 'Q', e);
    advance(w, 17);
    expect(e.marks.twofold_hex).toBeDefined();
    w.place(other, { x: 7750, y: 8000 });
    w.place(away, { x: 7750, y: 8400 });
    w.fog.refresh();
    expect(other.marks.twofold_hex).toBeUndefined();
    cast(w, h, 'Q', e);
    expect(other.healthDamageTaken).toBe(0);
    advance(w, 8);
    expect(other.healthDamageTaken).toBeGreaterThan(0);
    expect(away.healthDamageTaken).toBe(0);
    expect(other.marks.twofold_hex).toBeUndefined();
  });
  it('maintains rank-five Breath of Light beyond 65 ticks and stops damage after cancellation or insufficient mana', () => {
    const { w, h, e } = statParityArena('aurelion_sol', 'garen');
    h.skills.Q.rank = 5;
    h.mana = h.maxMana = 2000;
    e.hp = e.maxHp = 8000;
    cast(w, h, 'Q', e);
    advance(w, 68);
    const dmg = e.healthDamageTaken,
      mass = h.stacks.stardust!;
    advance(w, 20);
    expect(e.healthDamageTaken).toBeGreaterThan(dmg);
    expect(h.stacks.stardust).toBeGreaterThan(mass);
    cast(w, h, 'Q', e);
    const stopped = e.healthDamageTaken;
    advance(w, 30);
    expect(e.healthDamageTaken).toBe(stopped);
    clear(h, 'Q');
    h.mana = 50;
    cast(w, h, 'Q', e);
    advance(w, 21);
    expect(h.skills.Q.stage).toBe(0);
    const empty = e.healthDamageTaken;
    advance(w, 25);
    expect(e.healthDamageTaken).toBe(empty);
  });
  it('keeps signed steering and acceleration while rolling a snowball in every quadrant', () => {
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const { w, h, e } = statParityArena('nunu', 'garen');
      w.place(e, { x: 9500, y: 8000 });
      const start = { ...h.position };
      const steer = controller(id => id === h.seatId ? { move: { mode: 'step_dir', dir: { x, y } } } : {});
      cast(w, h, 'W', undefined, { x: start.x + 700 * x, y: start.y + 700 * y });
      advance(w, 10, steer);
      const dx = (h.position.x - start.x) * x, dy = (h.position.y - start.y) * y;
      expect(dx).toBeGreaterThan(0);
      expect(dy).toBe(dx);
      advance(w, 10, steer);
      expect((h.position.x - start.x) * x).toBeGreaterThan(2 * dx);
      expect((h.position.y - start.y) * y).toBeGreaterThan(2 * dy);
      cast(w, h, 'W');
      advance(w, 1);
      const status = w.events.flatMap(e => e.kind === 'hero_status' && e.seatId === h.seatId
        ? [!!(e.bits & HERO_STATUS_BITS.ROLLING_SNOWBALL)] : []);
      expect(status).toEqual([true, false]);
    }
  });
  it('releasing the snowball leaves Nunu behind and hits an enemy only as the ball reaches it', () => {
    const { w, h, e, other } = statParityArena('nunu', 'garen');
    w.place(e, { x: 9000, y: 8000 });
    w.fog.refresh();
    cast(w, h, 'W', undefined, { x: 9000, y: 8000 });
    advance(w, 4);
    const release = { ...h.position };
    w.place(e, { x: release.x + 285, y: release.y });
    w.place(other, { x: release.x + 250, y: release.y + 400 });
    w.fog.refresh();
    cast(w, h, 'W');
    advance(w, 2);
    expect(e.healthDamageTaken).toBe(0);
    expect(h.position).toEqual(release);
    advance(w, 16);
    expect(e.healthDamageTaken).toBeGreaterThan(0);
    expect(other.healthDamageTaken).toBe(0);
    expect(h.position).toEqual(release);
  });
  it('a wall stops the released snowball before a champion beyond its blast', () => {
    const { w, h, e } = statParityArena('nunu', 'garen');
    w.place(e, { x: 9000, y: 8000 });
    cast(w, h, 'W', undefined, e.position);
    advance(w, 3);
    const origin = { ...h.position };
    w.nav.addWall({ x: origin.x + 100, y: origin.y - 300 }, { x: origin.x + 100, y: origin.y + 300 }, 30);
    w.place(e, { x: origin.x + 300, y: origin.y });
    w.fog.refresh();
    cast(w, h, 'W');
    advance(w, 25);
    expect(e.healthDamageTaken).toBe(0);
  });
  it('releasing the Maiden makes her travel toward the enemy end of her lane, independently of Yorick', () => {
    const { w, h, e } = statParityArena('yorick', 'garen');
    w.place(e, { x: 13000, y: 9000 });
    cast(w, h, 'R');
    advance(w, 22);
    const d = w.deployables.find((d) => d.variant === 'mist_maiden')!;
    const start = { ...d.position };
    cast(w, h, 'R');
    advance(w, 5);
    w.place(h, { x: 3000, y: 3000 });
    advance(w, 100);
    expect(w.deployables.filter((u) => u.variant === 'mist_maiden')).toEqual([d]);
    expect(d.lane).toBe('mid');
    expect(distance2(d.position, h.position)).toBeGreaterThan(1500 ** 2);
    expect(d.position.x + d.position.y).toBeGreaterThan(start.x + start.y + 200);
    expect(h.skills.R.stage).toBe(0);
    w.place(w.heroes.B2, { x: d.position.x, y: d.position.y + 90 });
    w.fog.refresh();
    const seen = w.observation('B2').sense.companions?.find((c) => c.id === d.id);
    expect(seen?.position).toEqual(d.position);
    expect(seen?.variant).toBe('mist_maiden');
  });
  it('movement orders interrupt a rank-five breath without requiring a Q recast', () => {
    const { w, h, e } = statParityArena('aurelion_sol', 'garen');
    h.skills.Q.rank = 5;
    cast(w, h, 'Q', e);
    advance(w, 12);
    const damage = e.healthDamageTaken;
    advance(
      w,
      1,
      controller((id) => (id === h.seatId ? { move: { mode: 'step_dir', dir: { x: 0, y: 1 } } } : {})),
    );
    expect(h.skills.Q.stage).toBe(0);
    advance(w, 15);
    expect(e.healthDamageTaken).toBe(damage);
  });
  it('a released snowball expires at its travel limit without hitting a distant enemy', () => {
    const { w, h, e } = statParityArena('nunu', 'garen');
    w.place(e, { x: 9000, y: 8000 });
    cast(w, h, 'W', undefined, e.position);
    advance(w, 3);
    cast(w, h, 'W');
    expect(w.skills.fields.some((f) => f.owner === h && f.primitiveId === 'P20')).toBe(true);
    advance(w, 35);
    expect(w.skills.fields.some((f) => f.owner === h && f.primitiveId === 'P20')).toBe(false);
    expect(e.healthDamageTaken).toBe(0);
  });
});

describe('Guerrilla Warfare while walking', () => {
  for (const [terrain, origin, brush] of [
    ['open ground', { x: 6200, y: 9070 }, false],
    ['brush', { x: 6200, y: 9610 }, true],
  ] as const)
    it('resolves camouflage on the movement tick in ' + terrain, () => {
      const { w, h } = statParityArena('teemo', 'garen');
      w.place(h, origin);
      expect(w.nav.isBrush(h.position)).toBe(brush);
      advance(w, 35);
      expect(h.stealth).toBeGreaterThan(w.tick);
      const start = { ...h.position };
      const walk = controller((id) => (id === h.seatId ? { move: { mode: 'step_dir', dir: { x: 1, y: 0 } } } : {}));
      for (let i = 0; i < 3; i++) {
        const before = { ...h.position };
        advance(w, 1, walk);
        expect(distance2(h.position, before)).toBeGreaterThan(0);
        expect(w.nav.isBrush(h.position)).toBe(brush);
        expect(h.stealth > w.tick).toBe(brush);
      }
      expect(distance2(start, h.position)).toBeGreaterThan(30 ** 2);
      if (!brush) expect(h.stacks.camoAt).toBe(w.tick + 30);
    });
});
