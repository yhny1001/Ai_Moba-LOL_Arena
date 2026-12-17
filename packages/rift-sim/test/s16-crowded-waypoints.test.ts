import { expect, it } from 'vitest';
import { lolArena } from './fixtures.js';
import { duel, step } from './lol-world-fixture.js';

it('lets allies proceed through a shared bend when their collision spacing prevents exact arrival', () => {
  const { w, h, ally } = lolArena('tryndamere','kindred','diana');
  const bend = { x:8375,y:11875 }, next = { x:12118,y:3797 };
  for (const [hero,x] of [[h,8343],[ally,8403]] as const) {
    w.place(hero,{ x,y:bend.y });
    expect(w.nav.forSide(hero.side).clear(hero.position,next)).toBe(true);
    hero.destination=next; hero.path=[bend,next]; hero.waypoint=0;
    hero.pathRevision=w.nav.forSide(hero.side).revision;
  }
  const start = [h,ally].map(hero=>({...hero.position}));
  for (let i=0;i<60;i++) w.step();
  for (const [i,hero] of [h,ally].entries()) {
    expect(Math.hypot(hero.position.x-start[i]!.x,hero.position.y-start[i]!.y)).toBeGreaterThan(300);
    expect(w.nav.isWalkable(hero.position)).toBe(true);
  }
});

it('settles allies sharing an occupied final destination into idle instead of running in place', () => {
  const { w } = duel('garen');
  const adc = w.heroes.B4, sup = w.heroes.B5;
  const guard = { x: 12507, y: 1350 };
  w.place(adc, { x: 12360, y: 1350 });
  w.place(sup, { x: 12650, y: 1350 });

  const bothToGuard = {
    B4: { move: { mode: 'path_to' as const, target: guard } },
    B5: { move: { mode: 'path_to' as const, target: guard } },
  };
  step(w, 25, bothToGuard);
  const settledAdc = { ...adc.position };
  const settledSup = { ...sup.position };
  expect(Math.hypot(settledAdc.x - settledSup.x, settledAdc.y - settledSup.y)).toBeGreaterThanOrEqual(59);

  // Over the next 40 ticks (2 seconds), neither hero should stay in 'move' pose or jitter in place.
  for (let i = 0; i < 40; i++) {
    step(w, 1, bothToGuard);
    expect(adc.pose).toBe('idle');
    expect(sup.pose).toBe('idle');
    expect(adc.position).toEqual(settledAdc);
    expect(sup.position).toEqual(settledSup);
  }

  // Also test a stationary carry (R4 Ezreal) holding position while support (R5 Morgana) orders path_to right behind him.
  const rAdc = w.heroes.R4, rSup = w.heroes.R5;
  const carrySpot = { x: 13298, y: 2230 };
  const supStand = { x: 13288, y: 2242 };
  w.place(rAdc, carrySpot);
  w.place(rSup, { x: 13210, y: 2330 });
  step(w, 20, {
    R4: { move: { mode: 'stop' } },
    R5: { move: { mode: 'path_to', target: supStand } },
  });
  const supContactPos = { ...rSup.position };
  for (let i = 0; i < 20; i++) {
    step(w, 1, {
      R4: { move: { mode: 'stop' } },
      R5: { move: { mode: 'path_to', target: supStand } },
    });
    expect(rSup.pose).toBe('idle');
    expect(rSup.position).toEqual(supContactPos);
    expect(rAdc.position).toEqual(carrySpot);
  }

  // Once R4 walks away, R5 finishes stepping onto supStand.
  w.place(rAdc, { x: 13600, y: 2230 });
  step(w, 15, { R5: { move: { mode: 'path_to', target: supStand } } });
  expect(rSup.position).toEqual(supStand);
});

it('sidesteps tangentially around a stationary blocking ally when destination lies further ahead', () => {
  const { w, h } = duel('ahri');
  const blocker = w.heroes.B2;
  const holdSpot = { x: 7862, y: 8000 };
  w.place(h, { x: 7800, y: 8000 });
  w.place(blocker, holdSpot);

  const goal = { x: 8250, y: 8000 };
  step(w, 45, {
    B1: { move: { mode: 'path_to', target: goal } },
    B2: { move: { mode: 'path_to', target: holdSpot } },
  });
  expect(Math.hypot(h.position.x - goal.x, h.position.y - goal.y)).toBeLessThanOrEqual(20);
});

