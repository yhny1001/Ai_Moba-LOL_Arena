import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC, TICK_RATE_HZ } from '@arena/protocol';
import { setMark } from '../src/advanced.js';
import { basicAttack, estimate, smiteDamage } from '../src/combat.js';
import { experience } from '../src/entities.js';
import { buy } from '../src/shop.js';
import { advance, controller, statParityArena } from './fixtures.js';

function jungleTarget(slug: string) {
  const {w,ally:h}=statParityArena('lux','darius',slug);
  w.tick=599; advance(w,1);
  const camp=w.monsters.find(m=>m.id==='blue-blue_buff')!;
  w.place(h,{x:camp.position.x-80,y:camp.position.y}); w.fog.refresh();
  return {w,h,camp};
}

it.each([['vi','W',3],['twisted_fate','E',4]] as const)('%s %s procs on the required auto and spends one pet strike', (slug,slot,autos) => {
  const {w,h,camp}=jungleTarget(slug);
  expect(estimate(w,h,slot,camp)).toBe(0);
  expect(w.skills.cast(h,{slot,targetUnitId:camp.id})).toBe(false);
  const normal = estimate(w,h,'AA',camp);
  for (let i=0;i<autos-1;i++) basicAttack(w,h,camp);
  h.junglePetReady=w.tick;
  const before=camp.hp, predicted=estimate(w,h,'AA',camp);
  expect(predicted).toBeGreaterThan(normal);
  expect(h.junglePetReady).toBe(w.tick);
  basicAttack(w,h,camp);
  expect(before-camp.hp).toBe(predicted);
  expect(h.junglePetReady).toBe(w.tick+20);
  expect(estimate(w,h,'AA',camp)).toBeLessThan(predicted);
});

it.each([['gnar','W','hyper'],['kindred','E','mounting_dread']] as const)('%s detonates on the third attack and consumes the pet once', (slug,slot,mark) => {
  const {w,h,camp}=jungleTarget(slug);
  const before=camp.hp;
  expect(estimate(w,h,slot,camp)).toBe(0);
  expect(w.skills.cast(h,{slot,targetUnitId:camp.id})).toBe(slug==='kindred');
  expect(camp.hp).toBe(before);
  basicAttack(w,h,camp); basicAttack(w,h,camp);
  expect(camp.marks[mark]?.stacks).toBe(2);
  const hp=camp.hp, baseline=estimate(w,h,'AA',camp);
  h.junglePetReady=w.tick;
  const predicted=estimate(w,h,'AA',camp);
  expect(predicted).toBeGreaterThanOrEqual(baseline+28);
  basicAttack(w,h,camp);
  expect(hp-camp.hp).toBe(predicted);
  expect(camp.marks[mark]).toBeUndefined();
  expect(h.junglePetReady).toBe(w.tick+20);
});

it('keeps Silver Bolts and single-target attack empowers out of the spell pet estimate', () => {
  for (const slug of ['vayne','nasus']) {
    const {w,h,camp}=jungleTarget(slug), slot=slug==='vayne'?'W':'Q';
    if (slot==='W') setMark(w,h,camp,'silver_bolts',2,3,70);
    h.junglePetReady=w.tick+20;
    const base=estimate(w,h,slot,camp);
    h.junglePetReady=w.tick;
    expect(estimate(w,h,slot,camp)).toBe(base);
    expect(base).toBeGreaterThan(0);
    const hp=camp.hp;
    if (slot==='W') {
      expect(w.skills.cast(h,{slot,targetUnitId:camp.id})).toBe(false);
      h.hooks!.attack!(w,h,camp);
      expect(hp-camp.hp).toBe(base);
    } else {
      expect(w.skills.cast(h,{slot})).toBe(true);
      expect(camp.hp).toBe(hp);
    }
    expect(h.junglePetReady).toBe(w.tick);
  }
});

it.each([false,true])('predicts Hyper at the AA impact tick with mark expiry at impact (%s)', (expiresAtImpact) => {
  const {w,h,camp}=jungleTarget('gnar');
  experience(h,4060,w.tick);
  h.gold=5000;
  expect(buy(h,'blighting_jewel',w.tick)).toBe(true);
  const interval=Math.floor(1000/h.stats.attacksPerThousandTicks);
  const windup=Math.max(1,Math.round(interval*h.spec.attackWindupBps!/10000));
  // At this distance the ranged missile contacts the monster on its first advance.
  setMark(w,h,camp,'hyper',2,3,windup+(expiresAtImpact ? 1 : 2));
  const hp=camp.hp;
  let forecast=0;
  w.step(controller((seat,ctx)=>{
    if (seat!==h.seatId) return {};
    forecast=ctx.math.estimateDamage('AA',camp.id);
    return {cast:{slot:'AA',targetUnitId:camp.id}};
  }));
  advance(w,windup+2);
  expect(hp-camp.hp).toBe(forecast);
  expect(camp.marks.hyper?.stacks ?? 0).toBe(expiresAtImpact ? 1 : 0);
});

it.each([['tristana','E'],['leblanc','Q']] as const)('%s estimates delayed mark and projectile pet procs at their own impact times', (slug,slot) => {
  const {w,h,camp}=jungleTarget(slug);
  h.junglePetReady=w.tick+20;
  const before=camp.hp, damage=estimate(w,h,slot,camp);
  expect(w.skills.cast(h,{slot,targetUnitId:camp.id})).toBe(true);
  advance(w,85);
  expect(before-camp.hp).toBe(damage);
  expect(h.junglePetReady).toBeGreaterThan(w.tick);
});

it.each([['ashe','R'],['yasuo','R'],['zed','R']] as const)('excludes the monster from %s’s champion-only spell estimate', (slug,slot) => {
  const {w,h,camp}=jungleTarget(slug), hp=camp.hp, ready=h.junglePetReady;
  expect(estimate(w,h,slot,camp)).toBe(0);
  w.skills.cast(h,{slot,targetUnitId:camp.id,targetPos:camp.position});
  advance(w,20);
  expect(camp.hp).toBe(hp);
  expect(h.junglePetReady).toBe(ready);
});

it('applies one S16 pet strike across attack and spell targets and leaves Smite independent', () => {
  const { w, ally: jungler, h: laner, e: enemy } = statParityArena('lux', 'zed', 'lee_sin');
  w.tick = 599;
  advance(w, 1);
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  const wolves = w.monsters.find(m => m.id === 'blue-wolves')!;
  w.place(jungler, camp.home);
  w.fog.refresh();
  expect(w.skills.cast(jungler, {slot:'SUMMONER_2', targetUnitId:camp.id})).toBe(true);
  expect(camp.maxHp - camp.hp).toBe(600);
  expect(w.damage(laner, camp, 100, 'true', 'attack')).toBe(100);
  expect(w.damage(jungler, enemy, 100, 'true', 'spell')).toBe(100);
  expect(w.damage(jungler, camp, 100, 'true', 'attack')).toBe(128);
  expect(w.damage(jungler, wolves, 100, 'true', 'spell')).toBe(100);
  w.tick += TICK_RATE_HZ;
  expect(w.damage(jungler, camp, 0, 'true', 'spell')).toBe(0);
  expect(w.damage(jungler, camp, 100, 'true', 'effect')).toBe(100);
  expect(w.damage(jungler, camp, 100, 'true', 'spell')).toBe(128);
  const baron = w.monsters.find(m => m.kind === 'baron')!;
  baron.hp = baron.maxHp = 10000;
  jungler.stats.abilityPower = 900;
  w.tick += TICK_RATE_HZ;
  expect(w.damage(jungler, baron, 100, 'true', 'attack')).toBe(155);
});

it.each(['lee_sin', 'pyke'])('%s walks a full first clear with autos and Smite within 190 seconds', slug => {
  const { w, ally: h } = statParityArena('lux', 'darius', slug);
  for (const hero of w.heroList) w.place(hero, RIFT_MAP_SPEC.bases[hero.side].fountain.center);
  const route = ['blue_buff','gromp','wolves','raptors','red_buff','krugs'].map(kind =>
    w.monsters.find(m => m.homeSide === h.side && m.kind === kind)!);
  expect(buy(h, 'dorans_blade', 0)).toBe(true);
  w.place(h, route[0]!.home);
  w.tick = 599;
  advance(w, 1);
  const start = w.tick;
  let cleared = 0;
  const clear = controller(id => {
    if (id !== h.id) return {};
    const m = route[cleared]!;
    const inRange = Math.hypot(h.position.x - m.position.x, h.position.y - m.position.y) <= h.stats.attackRange + m.radius;
    return {move: inRange ? {mode:'stop'} : {mode:'path_to',target:m.home}, cast:{slot:'AA',targetUnitId:m.id},
      ...(!h.summoners[1].cooldownTicks && m.hp <= smiteDamage(h,w.tick) && {instantCast:{slot:'SUMMONER_2',targetUnitId:m.id}})};
  });
  while (cleared < route.length && w.tick - start < 190 * TICK_RATE_HZ && h.hp) {
    w.step(clear);
    if (!route[cleared]!.hp) {
      cleared++;
      expect(h.experience).toBe(280 + (cleared - 1) * 195);
      if (cleared === 1) expect(h.level).toBe(2);
    }
  }
  expect([cleared, h.jungleCs, h.deaths, h.level]).toEqual([6, 24, 0, 4]);
});


it('includes the jungle pet cooldown in the S16 state hash', () => {
  const {w,ally}=statParityArena('lux','darius','lee_sin');
  const hash=w.finalStateHash, ready=ally.junglePetReady;
  ally.junglePetReady=ready+1;
  expect(w.finalStateHash).not.toBe(hash);
  ally.junglePetReady=ready;
  expect(w.finalStateHash).toBe(hash);
});

it('estimates one ready pet strike for a damaging spell and its recast without consuming it', () => {
  const {w,ally:h}=statParityArena('lux','darius','lee_sin');
  w.tick=599; advance(w,1);
  const m=w.monsters.find(c=>c.id==='blue-blue_buff')!;
  w.place(h,{x:m.position.x-150,y:m.position.y}); w.fog.refresh();
  for (const cast of [1,2]) {
    h.junglePetReady=w.tick+20;
    const base=estimate(w,h,'Q',m);
    h.junglePetReady=w.tick;
    expect(estimate(w,h,'W',m)).toBe(0);
    const damage=estimate(w,h,'Q',m), before=m.hp;
    expect(damage).toBe(base+28);
    expect(h.junglePetReady).toBe(w.tick);
    expect(w.skills.cast(h,{slot:'Q',targetUnitId:m.id})).toBe(true);
    advance(w,cast===1 ? 5 : 6);
    expect(before-m.hp).toBe(damage);
    expect(h.junglePetReady).toBeGreaterThan(w.tick);
    if (cast===1) expect(h.skills.Q.recastUntil).toBeGreaterThan(w.tick);
  }
});

it.each([
  ['malphite', 'Q', 620, 88], ['leblanc', 'Q', 622, 168], ['lucian', 'Q', 614, 109],
] as const)('%s %s estimates the pet at the actual SDK order and projectile impact ticks', (slug, slot, observation, expected) => {
  const { w, h, camp } = jungleTarget(slug);
  const wolves = w.monsters.find(m => m.id === 'blue-wolves')!;
  w.place(h, wolves.home); w.fog.refresh();
  // First obtain a real pet cooldown. Each champion releases its first AA at tick 607.
  const interval = Math.floor(1000 / h.stats.attacksPerThousandTicks);
  w.tick = 607 - Math.round(interval * h.spec.attackWindupBps! / 10000);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: wolves.id })).toBe(true);
  advance(w, 607 - w.tick);
  expect(h.junglePetReady).toBe(627);
  const distance = 550;
  w.place(h, { x: camp.home.x - distance, y: camp.home.y });
  advance(w, observation - 1 - w.tick);
  expect(w.tickContext(h.seatId).math.estimateDamage(slot, camp.id)).toBe(expected - 28);
  advance(w, 1);
  let predicted = 0;
  const before = camp.hp;
  w.step(controller((id, ctx) => {
    if (id !== h.id) return {};
    expect(ctx.tick).toBe(observation);
    predicted = ctx.math.estimateDamage(slot, camp.id);
    return { cast: { slot, targetUnitId: camp.id } };
  }));
  advance(w, 627 - w.tick);
  expect(h.junglePetReady).toBe(647);
  if (slug === 'leblanc') advance(w, 70);
  expect(before - camp.hp).toBe(expected);
  expect(predicted).toBe(before - camp.hp);
});

it.each([['vi','W',3],['twisted_fate','E',4]] as const)('%s attack-triggered mark does not consume Luden or repeat the pet proc', (slug, slot, count) => {
  const {w,h,camp}=jungleTarget(slug), defender=w.heroes.R1;
  h.gold=5000;
  expect(buy(h,'luden_echo',w.tick)).toBe(true);
  expect(h.passives.has('echo')).toBe(true);
  h.junglePetReady=w.tick+20;
  for (const target of [camp,defender]) {
    expect(w.skills.cast(h,{slot,targetUnitId:target.id})).toBe(false);
    for (let i=1;i<count;i++) basicAttack(w,h,target);
    const predicted=estimate(w,h,'AA',target), before=target.hp, ready=h.echoReady;
    basicAttack(w,h,target);
    expect(before-target.hp).toBe(predicted);
    expect(h.echoReady).toBe(ready);
    expect(h.junglePetReady).toBe(w.tick+20);
  }
});

it('calibrates S16 regular camp gold/scaling, 2:15 small-camp respawn, jungle pet treat gold, and scuttle rewards', () => {
  const { w, h: laner, ally: jungler } = statParityArena('orianna', 'darius', 'lee_sin');
  w.tick = 2400; // 2:00: camps and scuttles live, before scaling steps
  for (const m of w.monsters) {
    if (m.homeSide === 'blue' || m.kind === 'scuttle') {
      m.respawnAt = 2400;
      w.nextMonsterSpawn = Math.min(w.nextMonsterSpawn, 2400);
    }
  }
  advance(w, 1);
  const gromp = w.monsters.find(m => m.id === 'blue-gromp')!;
  const krugs = w.monsters.find(m => m.id === 'blue-krugs')!;
  const blueBuff = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  const crab = w.crabs[0]!;
  // Laner without jungle pet gets base S16 camp gold (krugs 100g) and 2:15 (2700-tick) small camp respawn.
  const lanerGold0 = laner.gold;
  w.damage(laner, krugs, 99999, 'true');
  expect(laner.gold - lanerGold0).toBe(100);
  expect(krugs.respawnAt - w.tick).toBe(2700);
  // Jungler with pet gets base gold + 15g pet treat bonus (gromp 80+15=95g, blue buff 90+15=105g, buff respawn 6000 ticks).
  const jngGold0 = jungler.gold;
  w.damage(jungler, gromp, 99999, 'true');
  expect(jungler.gold - jngGold0).toBe(95);
  expect(gromp.respawnAt - w.tick).toBe(2700);
  const jngGold1 = jungler.gold;
  w.damage(jungler, blueBuff, 99999, 'true');
  expect(jungler.gold - jngGold1).toBe(105);
  expect(blueBuff.respawnAt - w.tick).toBe(6000);
  // Early scuttle pays 65g + 15g pet bonus (80g) and 130 XP instead of epic 160g / 340 XP.
  const jngGold2 = jungler.gold, jngXp2 = jungler.experience;
  w.damage(jungler, crab, 99999, 'true');
  expect(jungler.gold - jngGold2).toBe(80);
  expect(jungler.experience - jngXp2).toBe(130);
  expect(crab.respawnAt - w.tick).toBe(3000);
  // Late-game (27:00, tick 32400, 8 scaling steps -> capped +24g camp / +30g & +120 XP scuttle).
  w.tick = 32400;
  gromp.respawnAt = crab.respawnAt = w.nextMonsterSpawn = 32400;
  advance(w, 1);
  const lanerGoldLate = laner.gold;
  w.damage(laner, gromp, 99999, 'true');
  expect(laner.gold - lanerGoldLate).toBe(104); // 80 + 24
  const jngGoldLate = jungler.gold, jngXpLate = jungler.experience;
  w.damage(jungler, crab, 99999, 'true');
  expect(jungler.gold - jngGoldLate).toBe(110); // 65 + 30 + 15 pet
  expect(jungler.experience - jngXpLate).toBe(250); // 130 + 120
});

it('deals exactly the displayed Smite on monsters through item and soul amplification', () => {
  const {w,h,camp} = jungleTarget('diana');
  h.jungleCs=24; h.gold=10000;
  expect(buy(h,'shadowflame',w.tick)).toBe(true);
  w.soul[h.side]='chemtech'; h.hp=Math.floor(h.maxHp/4);
  camp.maxHp=6000; camp.hp=1550; camp.gazeTarget=h; camp.gazeUntil=w.tick+100;
  h.exhaust=w.tick+100;
  expect(w.tickContext(h.seatId).self.smiteDamage).toBe(900);
  expect(w.skills.cast(h,{slot:'SUMMONER_2',targetUnitId:camp.id})).toBe(true);
  expect(camp.hp).toBe(650);
  expect(w.damage(h,camp,100,'true','effect')).toBeGreaterThan(100);
  h.summoners[1].cooldownTicks=0;
  const enemy=w.teams.red[0]!;
  w.place(enemy,camp.position); w.fog.refresh();
  expect(w.skills.cast(h,{slot:'SUMMONER_2',targetUnitId:enemy.id})).toBe(false);
});

it('gives elemental dragon, regular jungle camps, and scuttle crab 3s patience before gradual 8%/s recovery', () => {
  const { w, ally: jungler } = statParityArena('lux', 'zed', 'lee_sin');
  w.tick = 5999;
  advance(w, 1);
  const dragon = w.monsters.find(m => m.id === 'elemental-dragon')!;
  const redBuff = w.monsters.find(m => m.id === 'blue-red_buff')!;
  const crab = w.monsters.find(m => m.id === 'lower-scuttle')!;

  for (const m of [dragon, redBuff, crab]) {
    const crabMode = m.kind === 'scuttle';
    const engagePos = () => (crabMode ? { ...m.position } : { x: m.home.x + 110, y: m.home.y });
    w.place(jungler, engagePos());
    w.fog.refresh();
    w.damage(jungler, m, crabMode ? 600 : 1200, 'true', 'attack');
    advance(w, 5);
    const wounded = m.hp;
    expect(wounded).toBeLessThan(m.maxHp);

    // Step outside 650 leash for 45 ticks (< 60 patienceTicks): zero instant snap-heal!
    w.place(jungler, { x: (crabMode ? m.position.x : m.home.x) + 950, y: crabMode ? m.position.y : m.home.y });
    advance(w, 45);
    expect(m.hp, m.id).toBe(wounded);
    expect(m.disengagedAt, m.id).toBeGreaterThanOrEqual(0);

    // Re-enter leash before patience expires: cancels reset and keeps wounded HP!
    w.place(jungler, engagePos());
    advance(w, 2);
    expect(m.hp, m.id).toBe(wounded);
    expect(m.disengagedAt, m.id).toBe(-1);

    // Leave permanently: holds through tick 59, starts gradual 8% ticks at 60+, eventually full-resets.
    w.place(jungler, RIFT_MAP_SPEC.bases.blue.fountain.center);
    advance(w, 58);
    expect(m.hp, m.id).toBe(wounded);
    advance(w, 5);
    expect(m.hp, m.id).toBeGreaterThan(wounded);
    expect(m.hp, m.id).toBeLessThan(m.maxHp);

    advance(w, 300);
    expect(m.hp, m.id).toBe(m.maxHp);
    expect(m.disengagedAt, m.id).toBe(-1);
    expect(m.damageBy.blue, m.id).toBe(0);
    if (!crabMode) {
      expect(m.position, m.id).toEqual(m.home);
      expect(w.activeMonsters.has(m), m.id).toBe(false);
    }
  }
});

it('heals wounded Smite junglers on jungle companion strikes so tank junglers sustain first-dragon solos', () => {
  const { w, ally: jungler } = statParityArena('lux', 'zed', 'sejuani');
  experience(jungler, 1800, 0); // level 5
  w.tick = 5999;
  advance(w, 1);
  const dragon = w.monsters.find(m => m.id === 'elemental-dragon')!;
  w.place(jungler, { x: dragon.home.x - 120, y: dragon.home.y });
  jungler.hp = 400;
  jungler.junglePetReady = w.tick;
  w.damage(jungler, dragon, 50, 'physical', 'attack');
  expect(jungler.hp).toBeGreaterThanOrEqual(400 + 27);
});
