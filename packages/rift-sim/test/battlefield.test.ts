import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC, SEAT_IDS } from '@arena/protocol';
import { baronEmpowered, spawnMinion, spawnWave, summonHerald, towerTarget, updateBattlefield, vulnerable } from '../src/battlefield.js';
import { basicAttack, estimate, mitigated } from '../src/combat.js';
import { advance, arena, lolArena } from './fixtures.js';

it('uses the stronger offensive stat for an escorted basic attack on a structure', () => {
  const w = arena(), h = w.heroes.B1, outer = w.turrets.find(s => s.id === 'red-mid-outer')!;
  w.tick = 16800; outer.platesRemaining = 0; h.passiveAt = w.tick + 100;
  w.place(h, outer.position);
  spawnMinion(w, 'blue', 'mid', 'melee', outer.position);
  h.items = { ...h.items, magicPen: 20 };
  h.stats.abilityPower = 250;
  const baseAD = h.spec.baseStats.attackDamage + (h.level - 1) * h.spec.growthPerLevel.attackDamage;
  for (const [bonus, type, power] of [[25, 'magic', baseAD+150], [200, 'physical', baseAD+200]] as const) {
    h.stats.attackDamage = baseAD + bonus;
    const expected = mitigated(h, outer, power, type, w.tick), before = outer.hp;
    expect(estimate(w, h, 'AA', outer)).toBe(expected);
    basicAttack(w, h, outer);
    expect(before - outer.hp).toBe(expected);
    expect(estimate(w, h, 'AA', w.heroes.R1)).toBe(mitigated(h, w.heroes.R1, h.stats.attackDamage, 'physical', w.tick));
  }
});

it('spawns at 00:30, aligns all lanes and changes the siege cadence at 15:00 and 25:00', () => {
  const w=arena(); advance(w,599); expect(w.minions).toHaveLength(0); advance(w,1);
  expect(w.minions).toHaveLength(36);
  for (const side of ['blue','red']) for (const lane of ['top','mid','bot']) {
    const wave=w.minions.filter(m=>m.side===side && m.lane===lane);
    expect(wave.map(m=>m.kind)).toEqual(['melee','melee','melee','ranged','ranged','ranged']);
  }
  for (const [tick,count] of [[1800,6],[18000,6],[18600,0],[30000,6],[30600,6]] as const) {
    const start=w.minions.length; w.tick=tick; spawnWave(w);
    expect(w.minions.slice(start).filter(m=>m.kind==='siege')).toHaveLength(count);
  }
});
it.each(['melee','ranged','siege','super'] as const)('gives the last hitter gold and CS for %s; nearby allies earn XP', kind => {
  const w=arena(), h=w.heroes.B3, ally=w.heroes.B4; w.place(ally,h.position);
  const m=spawnMinion(w,'red','mid',kind,h.position), gold=h.gold, nearby=ally.gold;
  w.damage(h,m,5000,'true');
  expect(h.cs).toBe(1); expect(h.gold-gold).toBe(kind==='melee'?21:kind==='ranged'?14:60);
  expect(ally.gold).toBe(nearby); expect(ally.experience).toBeGreaterThan(0);
});
it.each(['deadOrRecalled','outOfRange','mistimedAttack','contested','tower','alliedMinion'] as const)('attributes exactly one %s miss to the assigned mid', reason => {
  const w=arena(), h=w.heroes.B3; const m=spawnMinion(w,'red','mid','melee',{x:8000,y:8000});
  w.place(w.heroes.R1,{x:9500,y:8000}); w.place(h,m.position);
  if(reason==='outOfRange') w.place(h,{x:6000,y:8000});
  if(reason==='deadOrRecalled') h.recallAt=80;
  if(reason==='mistimedAttack') { h.attackTarget=m; h.attackAt=3; h.lastAttack=w.tick; }
  if(reason==='contested') w.place(w.heroes.R3,m.position);
  const killer=reason==='tower'?w.structures.find(s=>s.tier==='outer' && s.side==='blue')!:spawnMinion(w,'blue','mid','ranged',h.position);
  const gold=h.gold; w.damage(killer,m,5000,'true');
  expect(h.bill.missedCs[reason]).toBe(1); expect(Object.values(h.bill.missedCs).reduce((a,b)=>a+b,0)).toBe(1);
  expect([h.cs,h.gold]).toEqual([0,gold]);
});
it('follows all five turret priorities and publishes incoming damage from active attackers', () => {
  const w=arena(), tower=w.structures.find(s=>s.id==='blue-mid-outer')!, red=w.heroes.R1, blue=w.heroes.B1, p=tower.position;
  w.place(red,p); w.place(blue,p); w.fog.refresh();
  const ranged=spawnMinion(w,'red','mid','ranged',p), melee=spawnMinion(w,'red','mid','melee',p), siege=spawnMinion(w,'red','mid','siege',p);
  w.damage(red,blue,1,'true'); expect(towerTarget(w,tower)).toBe(red);
  red.aggression=0; expect(towerTarget(w,tower)).toBe(siege);
  w.tick=1; updateBattlefield(w); expect(siege.incomingTowerDamagePerTick).toBeGreaterThan(0);
  siege.hp=0; expect(towerTarget(w,tower)).toBe(melee); melee.hp=0;
  expect(towerTarget(w,tower)).toBe(ranged); ranged.hp=0; expect(towerTarget(w,tower)).toBe(red);
  const turret=w.deploy(red,'turret',p,150,100); expect(towerTarget(w,tower)).toBe(turret);
  const other=arena(), a=spawnMinion(other,'red','mid','melee',{x:8100,y:8300}), b=spawnMinion(other,'blue','mid','melee',{x:8100,y:8300});
  advance(other,13); expect(a.incomingMinionDamagePerTick+b.incomingMinionDamagePerTick).toBeGreaterThan(0);
});
it('fires an idle inner turret within three ticks of a hero entering range while its outer turret stands', () => {
  const w = arena(), hero = w.heroes.R1;
  const inner = w.turrets.find(s => s.id === 'blue-mid-inner')!;
  const outer = w.turrets.find(s => s.id === 'blue-mid-outer')!;
  const { x, y } = inner.position;
  w.place(hero, { x: x + 801, y });
  advance(w, 1);
  expect(inner.target).toBeNull();
  expect(inner.pose).toBe('idle');

  const hp = hero.hp;
  w.place(hero, { x: x + 800, y });
  advance(w, 3);
  expect(outer.hp).toBe(outer.maxHp);
  expect(inner.target).toBe(hero);
  expect(inner.heroShots).toBe(1);
  expect(hero.hp).toBeLessThan(hp);
});
it('finishes its wounded minion before acquiring a closer minion or a newly arrived siege minion', () => {
  const w = arena(), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!, p = tower.position;
  const first = spawnMinion(w, 'red', 'mid', 'melee', { x: p.x + 300, y: p.y });
  w.tick = 1; updateBattlefield(w);
  expect(first.hp).toBeGreaterThan(0);
  expect(first.hp).toBeLessThanOrEqual(first.maxHp / 2);
  const closer = spawnMinion(w, 'red', 'mid', 'melee', p);
  const siege = spawnMinion(w, 'red', 'mid', 'siege', p);
  w.tick = 21; updateBattlefield(w);
  expect(first.hp).toBe(0);
  expect([closer.hp, siege.hp]).toEqual([closer.maxHp, siege.maxHp]);
  expect(towerTarget(w, tower)).toBe(siege);
});
it('acquires a super minion before closer melee and ranged minions', () => {
  const w = arena(), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!, p = tower.position;
  spawnMinion(w, 'red', 'mid', 'melee', p);
  spawnMinion(w, 'red', 'mid', 'ranged', p);
  const heavy = spawnMinion(w, 'red', 'mid', 'super', { x: p.x + 800, y: p.y });
  expect(towerTarget(w, tower)).toBe(heavy);
});
it.each(['exit', 'death', 'stasis'] as const)('holds the closest diver through expired aggression until %s', reason => {
  const w = arena(), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!, p = tower.position;
  const first = w.heroes.R1, other = w.heroes.R2, defender = w.heroes.B1;
  const wave = spawnMinion(w, 'red', 'mid', 'siege', p);
  w.tick = 1; updateBattlefield(w);
  expect(tower.target).toBe(wave);
  w.place(defender, p);
  w.place(first, { x: p.x + 500, y: p.y });
  w.place(other, { x: p.x + 700, y: p.y });
  w.fog.refresh();
  w.damage(first, defender, 1, 'true');
  w.damage(other, defender, 1, 'true');
  w.tick = 21; updateBattlefield(w);
  expect(tower.target).toBe(first);
  expect(wave.incomingTowerDamagePerTick).toBe(0);
  w.tick = first.aggression;
  w.place(first, { x: p.x + 800, y: p.y });
  w.place(other, p);
  w.damage(other, defender, 1, 'true');
  w.fog.refresh(); updateBattlefield(w);
  expect(tower.target).toBe(first);
  expect(tower.pose).toBe('attack');
  expect(tower.heroShots).toBe(2);
  if (reason === 'exit') w.place(first, { x: p.x + 801, y: p.y });
  if (reason === 'death') w.damage(tower, first, first.hp, 'true');
  if (reason === 'stasis') first.stasis = w.tick + 10;
  w.tick++; updateBattlefield(w);
  expect(tower.target).toBeNull();
  expect(tower.pose).toBe('idle');
  expect(tower.heroShots).toBe(0);
});
it('starts the next hero at 160 damage after ramping up on the first', () => {
  const w = arena(), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!, p = tower.position;
  const first = w.heroes.R1, next = w.heroes.R2;
  w.place(first, p); w.fog.refresh();
  first.stats.armor = next.stats.armor = 0;
  expect(tower.pose).toBe('idle');
  w.tick = 1; updateBattlefield(w);
  const hp = first.hp;
  w.tick = 21; updateBattlefield(w);
  expect(hp - first.hp).toBe(224);
  w.place(first, { x: p.x + 801, y: p.y });
  w.place(next, p); w.fog.refresh();
  const nextHp = next.hp;
  w.tick = 41; updateBattlefield(w);
  expect(tower.target).toBe(next);
  expect(nextHp - next.hp).toBe(160);
  expect(tower.heroShots).toBe(1);
});
it('requires prior structures, splits 165 gold per plate, mitigates a group siege and drops plates at 14:00', () => {
  const w=arena(), h=w.heroes.B1, outer=w.structures.find(s=>s.id==='red-mid-outer')!, inner=w.structures.find(s=>s.id==='red-mid-inner')!;
  w.place(h,outer.position); w.place(w.heroes.B2,outer.position);
  const before=h.gold+w.heroes.B2.gold, group=w.damage(h,outer,500,'physical');
  w.place(w.heroes.B2,RIFT_MAP_SPEC.bases.blue.fountain.center); const solo=w.damage(h,outer,500,'physical'); expect(group).toBeLessThan(solo);
  spawnMinion(w,'blue','mid','melee',outer.position);
  const backed=w.damage(h,outer,500,'physical'); expect(backed).toBeGreaterThan(solo);
  w.place(w.heroes.B2,outer.position); w.damage(h,outer,outer.maxHp/5,'true');
  expect(outer.platesRemaining).toBe(4); expect(h.gold+w.heroes.B2.gold-before).toBe(165);
  w.place(w.heroes.B2,RIFT_MAP_SPEC.bases.blue.fountain.center); expect(w.damage(h,outer,500,'physical')).toBeLessThan(backed);
  expect(w.damage(h,inner,9000,'true')).toBe(0); w.damage(h,outer,50000,'true'); expect(vulnerable(inner)).toBe(true);
  expect(w.events.filter(e=>e.kind==='turret_plate')).toHaveLength(5);
  w.tick=16799; advance(w,1); expect(w.structures.every(s=>s.platesRemaining===0)).toBe(true);
});
it('opens gates through a destroyed inhibitor, spawns supers for that lane and respawns the crystal after 6,000 ticks', () => {
  const w=arena(), h=w.heroes.B1, chain=['red-mid-outer','red-mid-inner','red-mid-inhibitor','red-mid-crystal'];
  const gate=w.structures.find(s=>s.id==='red-gate-1')!, nexus=w.structures.find(s=>s.id==='red-nexus')!;
  expect(vulnerable(gate)).toBe(false);
  for(const id of chain) w.damage(h,w.units.get(id)!,50000,'true');
  expect(vulnerable(gate)).toBe(true); expect(vulnerable(nexus)).toBe(false);
  w.tick=600; spawnWave(w);
  expect(w.minions.filter(m=>m.kind==='super').map(m=>[m.side,m.lane])).toEqual([['blue','mid']]);
  w.tick=5999; advance(w,1); expect(w.units.get(chain[3]!)!.hp).toBe(w.units.get(chain[3]!)!.maxHp);
  expect(w.events.some(e=>e.kind==='inhibitor_respawn')).toBe(true); expect(vulnerable(gate)).toBe(false);
});
it('leashes neutral camps, applies red/blue buffs, and grants the crab shrine to the slayer', () => {
  const w=arena(), h=w.heroes.B2; w.tick=600; updateBattlefield(w);
  expect(w.monsters.filter(m=>m.homeSide!==null)).toHaveLength(12);
  const blue=w.monsters.find(m=>m.id==='blue-blue_buff')!, red=w.monsters.find(m=>m.id==='blue-red_buff')!;
  w.place(h,blue.home); w.damage(h,blue,100,'true'); w.place(h,{x:8000,y:8000}); updateBattlefield(w);
  expect([blue.hp,blue.target]).toEqual([blue.maxHp,null]); expect(blue.position).toEqual(blue.home);
  w.damage(h,blue,9999,'true'); w.damage(h,red,9999,'true'); expect([h.redBuff,h.blueBuff]).toEqual([3000,3000]);
  h.mana=0; w.tick=619; advance(w,1); expect(h.mana).toBeGreaterThan(3);
  const enemy=w.heroes.R1; w.place(enemy,{x:8100,y:8000}); w.fog.refresh(); w.skills.cast(h,{slot:'AA', targetUnitId:enemy.id}); advance(w,3);
  expect(enemy.burns).toHaveLength(1); expect(enemy.slow).toBeGreaterThan(w.tick);
  w.tick=2400; updateBattlefield(w); const crab=w.crabs[0]!, p={...crab.position}; advance(w,2); expect(crab.position).not.toEqual(p);
  w.damage(h,crab,9999,'true'); expect(crab.zoneSide).toBe('blue'); w.place(enemy,crab.home); w.fog.refresh();
  expect(w.observation('B1').sense.visibleEnemies.some(a=>a.id===enemy.id)).toBe(true);
});
it('settles steals, four dragons, elder execute, herald charge and Baron minion empowerment', () => {
  const w=arena(), h=w.heroes.B2, foe=w.heroes.R2;
  const dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!, elder=w.monsters.find(m=>m.kind==='elder_dragon')!;
  for(let n=1;n<=4;n++) {
    w.tick=n*6000; updateBattlefield(w); expect(dragon.hp).toBeGreaterThan(0);
    w.damage(foe,dragon,dragon.maxHp-10,'true'); w.damage(h,dragon,500,'true');
  }
  expect(w.dragons.blue).toBe(4); expect(w.soul.blue).toBe(dragon.element); expect(elder.respawnAt).toBe(31200);
  expect(w.events.filter(e=>e.kind==='epic_objective' && e.stolen)).toHaveLength(4);
  const baron=w.monsters.find(m=>m.kind==='baron')!; w.damage(h,baron,99999,'true');
  const m=spawnMinion(w,'blue','mid','melee',h.position); expect(baronEmpowered(w,m)).toBe(true);
  expect(w.heroes.B4.baronBuff).toBe(w.tick+3600);
  w.tick=31200; updateBattlefield(w); w.damage(h,elder,99999,'true');
  foe.hp=Math.floor(foe.maxHp*0.2); w.damage(h,foe,1,'true'); expect(foe.hp).toBe(0);
  const fresh=arena(), j=fresh.heroes.B2; fresh.tick=9600; updateBattlefield(fresh);
  fresh.damage(j,fresh.monsters.find(m=>m.kind==='herald')!,99999,'true'); expect(j.heraldEye).toBe(true);
  const tower=fresh.structures.find(s=>s.id==='red-mid-outer')!;
  const herald=summonHerald(fresh,j,tower.position); updateBattlefield(fresh);
  expect(herald.charged).toBe(true); expect(tower.maxHp-tower.hp).toBeGreaterThan(1400); expect(j.heraldEye).toBe(false);
  expect(RIFT_MAP_SPEC.structures.filter(s=>s.kind==='turret')).toHaveLength(22);
});
it('breaks a time-limit tie in the specified order', () => {
  const w=arena({maxTicks:100}); w.tick=w.maxTicks;
  const tie=w.output().winner; expect(['blue','red']).toContain(tie);
  w.heroes.R1.kills++; expect(w.output().winner).toBe('red');
  w.heroes.B2.earned++; expect(w.output().winner).toBe('blue');
  w.destroyed.red++; expect(w.output().winner).toBe('red');
  expect(SEAT_IDS).toHaveLength(10);
});


it('sums concurrent incoming damage before rounding and removes the rate of a fallen attacker', () => {
  const w=arena(), p={x:8200,y:8000};
  const target=spawnMinion(w,'red','mid','super',p);
  const sources=Array.from({length:3},()=>spawnMinion(w,'blue','mid','ranged',p));
  for(const m of sources) m.target=target;
  w.tick=1; updateBattlefield(w);
  // Three 19-damage bolts lose two points to armor; each fires every 30 ticks.
  expect(target.incomingMinionDamagePerTick).toBe(Math.ceil(3*17/30));
  w.damage(w.heroes.R1,sources[0]!,1000,'true'); w.damage(w.heroes.R1,sources[1]!,1000,'true');
  expect(target.incomingMinionDamagePerTick).toBe(1);
  w.damage(w.heroes.R1,sources[2]!,1000,'true'); expect(target.incomingMinionDamagePerTick).toBe(0);
});

it('requires a fallen inhibitor even if both nexus turrets fell before it respawned', () => {
  const w=arena(), h=w.heroes.B1, nexus=w.structures.find(s=>s.id==='red-nexus')!;
  for(const id of ['red-mid-outer','red-mid-inner','red-mid-inhibitor','red-mid-crystal','red-gate-1','red-gate-2'])
    w.damage(h,w.units.get(id)!,100000,'true');
  expect(vulnerable(nexus)).toBe(true); w.tick=6000; updateBattlefield(w);
  expect(w.damage(h,nexus,100,'true')).toBe(0);
});

it('draws two distinct dragons, locks a third element, stacks each buff and spawns Elder six minutes after soul', () => {
  const types = new Set<string>();
  for (let seed=0; seed<24; seed++) {
    const w=arena({seed}), h=w.heroes.B1, dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
    const elements = [];
    for (let n=1;n<=4;n++) {
      w.tick=n*6000; updateBattlefield(w); elements.push(dragon.element!); w.damage(h,dragon,100000,'true');
      if (n===2) expect(w.fog.sense('red').riftElement).toEqual(w.riftElement);
    }
    const [first,second,third,fourth]=elements;
    expect(new Set([first,second,third]).size).toBe(3); expect(third).toBe(fourth);
    expect(w.soul.blue).toBe(third); types.add(third!);
    expect(w.heroes.B3.dragonBuffs).toMatchObject({[first!]:1,[second!]:1,[third!]:2});
    const epic = w.events.filter(e=>e.kind==='epic_objective');
    expect(epic.map(e=>e.riftElement)).toEqual([undefined,third,undefined,undefined]);
    expect(epic[3]?.soulElement).toBe(third);
    expect(w.monsters.find(m=>m.kind==='elder_dragon')!.respawnAt).toBe(w.tick+7200);
  }
  expect(types.size).toBe(4);
});


it('applies mirrored brush, projectile cover and wind zones locally to one match', () => {
  for (const element of ['ocean','infernal','mountain','cloud'] as const) {
    const w=arena(), untouched=arena();
    const occupants = [w.heroes.B1, w.heroes.R1];
    if (element === 'mountain') {
      RIFT_MAP_SPEC.elementalSites.forEach(({wall}, i) =>
        w.place(occupants[i]!, {x:(wall.a.x+wall.b.x)/2, y:(wall.a.y+wall.b.y)/2}));
    }
    w.transformRift(element);
    if (element === 'mountain') {
      expect(occupants.every(h => w.nav.isWalkable(h.position))).toBe(true);
      const [blue, red] = occupants;
      expect(blue!.position.x + red!.position.x).toBe(RIFT_MAP_SPEC.center.x * 2);
      expect(blue!.position.y + red!.position.y).toBe(RIFT_MAP_SPEC.center.y * 2);
    }
    for (const site of RIFT_MAP_SPEC.elementalSites) {
      const poly=element==='infernal' ? RIFT_MAP_SPEC.brushes.find(b=>b.id===site.burnedBrush)!.polygon : site.brush;
      const mid=poly.reduce((a,p)=>({x:a.x+p.x/poly.length,y:a.y+p.y/poly.length}),{x:0,y:0});
      if (element==='ocean' || element==='infernal') {
        expect(w.nav.isBrush(mid)).toBe(element==='ocean'); expect(untouched.nav.isBrush(mid)).not.toBe(w.nav.isBrush(mid));
      } else if (element==='mountain') {
        expect(w.nav.clear(site.wall.a,site.wall.b)).toBe(false); expect(untouched.nav.clear(site.wall.a,site.wall.b)).toBe(true);
      } else {
        const h=w.heroes.B1, original=untouched.heroes.B1;
        w.place(h,site.wind.center); untouched.place(original,site.wind.center);
        const walk={onTick:()=>({action:{move:{mode:'step_dir' as const,dir:{x:1,y:0}}},elapsedMs:0})};
        w.step(walk); untouched.step(walk); expect(h.position.x).toBeGreaterThan(original.position.x);
      }
    }
  }
});

it('bounds critical streaks at 50%, reproduces a seed and pays a visible shutdown only once', async () => {
  const {rollCrit,bountyGold}=await import('../src/combat.js');
  const rolls=(seed:number)=>{
    const w=arena({seed}), h=w.heroes.B1; h.items = { ...h.items, critChanceBps: 5000 };
    return Array.from({length:4096},()=>rollCrit(w,h)?'1':'0').join('');
  };
  const sample=rolls(73); expect(rolls(73)).toBe(sample); expect(rolls(74)).not.toBe(sample);
  expect(sample).not.toMatch(/1{5}|0{10}/); expect(sample.split('1').length-1).toBeCloseTo(2048,-1);
  const w=arena(), h=w.heroes.B1, enemy=w.heroes.R1;
  enemy.streak=3; enemy.earned+=4000; const payout=bountyGold(w,enemy);
  expect(w.fog.sense('blue').visibleEnemies.find(s=>s.id===enemy.id)?.bountyGold).toBe(payout);
  const gold=h.gold; w.damage(h,enemy,99999,'true');
  expect(h.gold-gold).toBe(450+payout); expect(bountyGold(w,enemy)).toBe(0);
  expect(w.events.find(e=>e.kind==='kill')).toMatchObject({bountyGold:payout});
});


it.each(['brush', 'leash', 'timeout'] as const)('switches focus on a champion AA and resumes the wave on %s', reason => {
  const w = arena(), h = w.heroes.B1, victim = w.heroes.R1;
  w.tick = 1;
  w.place(h, {x: 6300, y: 9070}); w.place(victim, {x: 6380, y: 9070});
  const defender = spawnMinion(w, 'red', 'mid', 'ranged', {x: 6200, y: 9070});
  const wave = spawnMinion(w, 'blue', 'mid', 'melee', {x: 6230, y: 9070});
  w.fog.refresh(); updateBattlefield(w);
  expect(defender.target).toBe(wave);
  expect(wave.incomingMinionDamagePerTick).toBeGreaterThan(0);
  w.damage(h, victim, 5, 'magic', 'spell');
  expect(defender.target).toBe(wave);
  basicAttack(w, h, victim);
  expect(defender.target).toBe(h);
  expect(wave.incomingMinionDamagePerTick).toBe(0);
  w.tick += 20;
  if (reason === 'brush') w.place(h, {x: 6200, y: 9610});
  if (reason === 'leash') w.place(h, {x: 6901, y: 9070});
  w.fog.refresh();
  expect(w.fog.seesHero('red', h)).toBe(reason !== 'brush');
  if (reason === 'timeout') {
    updateBattlefield(w); expect(defender.target).toBe(h);
    w.tick += 20;
  }
  updateBattlefield(w);
  expect(defender.target).toBe(wave);
});

it('keeps siege and super minions firing at an exposed structure during a call for help', () => {
  const w = arena(), tower = w.turrets.find(s => s.id === 'blue-mid-outer')!;
  w.place(w.heroes.B1, tower.position); w.place(w.heroes.R1, tower.position); w.fog.refresh();
  for (const kind of ['siege', 'super'] as const) {
    const m = spawnMinion(w, 'red', 'mid', kind, tower.position);
    m.target = tower;
    basicAttack(w, w.heroes.B1, w.heroes.R1);
    expect(m.target).toBe(tower);
  }
});

it.each(['hero','minion'] as const)('credits a Nexus last hit to its champion only (%s)', source => {
  const {w,h} = lolArena('lux','darius','diana');
  const nexus = w.structures.find(s=>s.id==='red-nexus')!;
  for (const s of w.structures) if (s.side==='red' && s!==nexus) s.hp=0;
  const minion = spawnMinion(w,'blue','mid','melee',nexus.position);
  const before = w.teams.blue.map(ally=>ally.earned);
  w.damage(source==='hero' ? h : minion,nexus,100000,'true');
  expect(w.winner).toBe('blue');
  expect(w.teams.blue.map((ally,i)=>ally.earned-before[i]!)).toEqual([source==='hero'?50:0,0,0,0,0]);
});
