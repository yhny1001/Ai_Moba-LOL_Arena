import { MonsterCampStateSchema, RIFT_MAP_SPEC } from '@arena/protocol';
import { expect, it } from 'vitest';
import { updateBattlefield } from '../src/battlefield.js';
import { smiteDamage } from '../src/combat.js';
import { frozenCalculation } from '../src/frozen-numbers.js';
import type { Hero } from '../src/entities.js';
import { RiftWorld } from '../src/world.js';
import { duel, step } from './lol-world-fixture.js';

function fixture() {
  const {w,h,e} = duel('ivern');
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.tick = 6000;
  updateBattlefield(w);
  const position = (hero: Hero, offset: number) => {
    w.place(hero,{x:camp.position.x+offset,y:camp.position.y});
    w.fog.refresh();
  };
  position(h,50);
  const other = w.heroes.B2;
  position(other,80);
  for (const hero of [h,other,e]) hero.summoners[1] = {spell:'smite',cooldownTicks:0};
  const see = (viewer = h) => w.observation(viewer.seatId).sense.monsters.find(m => m.id === camp.id);
  const smite = (caster = h, target = camp) => w.skills.cast(caster,{slot:'SUMMONER_2',targetUnitId:target.id});
  const plant = () => {
    expect(w.skills.cast(h,{slot:'AA',targetUnitId:camp.id})).toBe(true);
    const duration = h.castLockUntil-w.tick;
    expect([10,50]).toContain(duration);
    step(w,duration);
    w.fog.refresh();
  };
  return {w,h,e,camp,other,position,see,smite,plant};
}

it('reports only the owner’s visible grove and immediately releases it for the ordinary mature harvest reward', () => {
  const collect = (early: boolean) => {
    const {w,h,camp,other,position,see,smite,plant} = fixture();
    expect(see()?.groveReadyInTicks).toBeUndefined();
    plant();
    const remaining = see()?.groveReadyInTicks ?? 0;
    expect(remaining).toBeGreaterThan(0);
    expect(MonsterCampStateSchema.parse(see()).groveReadyInTicks).toBe(remaining);
    expect(see(other)?.groveReadyInTicks).toBeUndefined();
    position(h,601); h.nearsightUntil=w.tick+10; h.nearsightRadius=525;
    expect(see()).toBeUndefined();
    h.nearsightUntil=0;
    w.place(h,RIFT_MAP_SPEC.bases.blue.fountain.center); w.place(other,RIFT_MAP_SPEC.bases.blue.fountain.center); w.fog.refresh();
    expect(see()?.hp).toBeNull();
    expect(see()?.groveReadyInTicks).toBeUndefined();
    position(h,551);
    expect(smite()).toBe(false);
    expect(h.summoners[1].cooldownTicks).toBe(0);
    position(h,50);
    const before = [h.earned,h.experience,h.jungleCs,h.cs];
    if (early) {
      expect(camp.hp).toBeGreaterThan(smiteDamage(h,w.tick));
      expect(smite()).toBe(true);
      expect(h.summoners[1].cooldownTicks).toBe(900);
      expect(smite()).toBe(false);
      step(w,10); // Compare equal passive income during the normal harvest cast.
    } else {
      w.tick+=remaining; w.fog.refresh();
      expect(see()?.groveReadyInTicks).toBe(0);
      plant();
    }
    expect(camp.hp).toBe(0);
    w.fog.refresh(); expect(see()?.groveReadyInTicks).toBeUndefined();
    return [h.earned,h.experience,h.jungleCs,h.cs].map((n,i)=>n-before[i]!);
  };
  const reward=collect(true);
  expect(reward.every(n=>n>0)).toBe(true);
  expect(collect(false)).toEqual(reward);
});

it('rejects Ivern’s unmarked smite, preserves another caster and epic smites, and clears a stolen grove on respawn', () => {
  const {w,h,e,camp,other,position,see,smite,plant}=fixture();
  const hp=camp.hp;
  expect(smite()).toBe(false);
  expect(h.summoners[1].cooldownTicks).toBe(0);
  expect(camp.hp).toBe(hp);
  plant();
  const next=camp.hp;
  expect(smite(other)).toBe(true);
  expect(next-camp.hp).toBe(smiteDamage(other,w.tick));
  position(h,3000);
  w.damage(e,camp,camp.hp+10,'true');
  w.tick=camp.respawnAt; updateBattlefield(w); position(h,60);
  expect(camp.hp).toBeGreaterThan(0);
  expect(see()?.groveReadyInTicks).toBeUndefined();
  const dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!;
  w.place(h,dragon.position);w.fog.refresh();
  expect(h.hooks?.replaceAttack?.(w,h,dragon)).toBe(false);
  h.summoners[1].cooldownTicks=0;
  const epicHp=dragon.hp;
  expect(smite(h,dragon)).toBe(true);
  expect(epicHp-dragon.hp).toBe(smiteDamage(h,w.tick));
});

it('lets Ivern plant and smite a living Rift Scuttler', () => {
  const {w,h,smite}=fixture();
  const crab=w.monsters.find(m=>m.kind==='scuttle' && m.hp>0)!;
  w.place(h,crab.position); w.fog.refresh();
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:crab.id})).toBe(true);
  step(w,50); w.fog.refresh();
  expect(w.observation(h.seatId).sense.monsters.find(m=>m.id===crab.id)?.groveReadyInTicks).toBeGreaterThan(0);
  expect(smite(h,crab)).toBe(true);
  expect(crab.hp).toBe(0);
  expect(crab.zoneSide).toBe(h.side);
});

it('opens a grove after 50 ticks at 275 units, and charges the spell costs only on completion', () => {
  const {w,h,camp,position,see}=fixture();
  const interact=()=>w.skills.cast(h,{slot:'AA',targetUnitId:camp.id});
  expect(w.observation(h.seatId).self.groveInteractionRange).toBe(275);
  position(h,276); expect(interact()).toBe(false);
  position(h,275); h.silenced=w.tick+1; expect(interact()).toBe(false); h.silenced=0;
  const hp=h.hp, mana=h.mana;
  expect(interact()).toBe(true);
  expect(w.observation(h.seatId).self.castLockTicksRemaining).toBe(50);
  step(w,2,{B1:{move:{mode:'step_dir',dir:{x:1,y:0}}}});
  expect(h.castLockUntil-w.tick).toBe(48);
  step(w,1,{B1:{move:{mode:'step_dir',dir:{x:1,y:0}}}});
  expect(h.castLockUntil).toBe(w.tick);
  expect([h.hp,h.mana]).toEqual([hp,mana]);
  expect(see()?.groveReadyInTicks).toBeUndefined();
  expect(interact()).toBe(true);
  step(w,39);
  expect(interact()).toBe(false);
  step(w,10,{B1:{move:{mode:'step_dir',dir:{x:1,y:0}}}});
  expect(see()?.groveReadyInTicks).toBeUndefined();
  expect([h.hp,h.mana]).toEqual([hp,mana]);
  step(w,1);
  expect(see()?.groveReadyInTicks).toBe(800);
  expect(h.hp).toBeLessThan(hp); expect(h.mana).toBeLessThan(mana);
});

it('interrupts planting with control or another ability and cannot use early Smite to free an unplanted camp', () => {
  const {w,h,camp,see,smite}=fixture();
  const interact=()=>w.skills.cast(h,{slot:'AA',targetUnitId:camp.id});
  expect(interact()).toBe(true); step(w,4);
  expect(w.skills.cast(h,{slot:'E',targetUnitId:h.id})).toBe(true);
  step(w,20);
  expect(see()?.groveReadyInTicks).toBeUndefined();
  expect(interact()).toBe(true); step(w,4);
  const hp=camp.hp;
  expect(smite()).toBe(false);
  expect(h.summoners[1].cooldownTicks).toBe(0);
  expect(camp.hp).toBe(hp);
  h.stunned=w.tick+5; step(w,1);
  expect(h.castLockUntil).toBe(w.tick);
  step(w,50);
  expect(see()?.groveReadyInTicks).toBeUndefined();
});

it('keeps legacy Ivern planting, harvest, death cleanup and summoner behavior on the attack-impact path', () => {
  const modern=duel('ivern').w;
  const w=new RiftWorld({...modern.request,catalog:modern.request.catalog.map(s=>({...s,lolPatch:undefined,useLolNonlinearGrowth:false}))});
  expect(w.lolRules).toBe(false);
  const h=w.heroes.B1, camp=w.monsters.find(m=>m.id==='blue-blue_buff')!;
  h.summoners[1]={spell:'smite',cooldownTicks:0};
  w.tick=6000; updateBattlefield(w); w.place(h,camp.position); w.fog.refresh();
  const start=()=>{expect(w.skills.cast(h,{slot:'AA',targetUnitId:camp.id})).toBe(true);step(w,h.attackAt-w.tick);};
  const mana=h.mana;
  start();
  expect(h.mana).toBeLessThan(mana);
  expect(h.castLockUntil).toBe(0);
  expect(w.observation(h.seatId).self.groveInteractionRange).toBeUndefined();
  const hp=camp.hp;
  expect(w.skills.cast(h,{slot:'SUMMONER_2',targetUnitId:camp.id})).toBe(true);
  expect(hp-camp.hp).toBe(smiteDamage(h,w.tick));
  h.hooks!.nearbyDeath!(w,h,camp,null);
  w.tick+=900; h.mana=h.maxMana; h.hp=h.maxHp;
  start(); expect(camp.hp).toBeGreaterThan(0);
  w.tick+=900; start(); expect(camp.hp).toBe(0);
});

it('Smite releases a mature camp during the ten-tick harvest cast without paying a second reward', () => {
  const {w,h,camp,smite,plant,see}=fixture();
  plant(); w.tick+=see()!.groveReadyInTicks!; w.fog.refresh();
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:camp.id})).toBe(true);
  step(w,4);
  expect(h.castLockUntil-w.tick).toBe(6);
  expect(camp.hp).toBeGreaterThan(0);
  expect(smite()).toBe(true);
  expect(h.castLockUntil).toBe(w.tick);
  expect(camp.hp).toBe(0);
  const xp=h.experience,cs=h.jungleCs;
  step(w,10);
  expect([h.experience,h.jungleCs]).toEqual([xp,cs]);
});

it('accepts the exact health cost, leaves one health, and rejects a deficit', () => {
  const {w,h,camp}=fixture();
  const cost=Math.round(frozenCalculation(h,'P','HealthTooltip'));
  const interact=()=>w.skills.cast(h,{slot:'AA',targetUnitId:camp.id});
  h.hp=cost-1; expect(interact()).toBe(false);
  h.hp=cost; expect(interact()).toBe(true); step(w,49);
  h.hp=cost; step(w,1);
  expect(h.hp).toBe(1);
  expect(h.groveReadyAt?.has(camp.id)).toBe(true);
});

it('allows free summoners while planting and cancels on health damage, including in the protected movement window', () => {
  const {w,h,e,camp,see}=fixture();
  h.summoners[0]={spell:'barrier',cooldownTicks:0};
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:camp.id})).toBe(true);
  step(w,4);
  expect(w.skills.cast(h,{slot:'SUMMONER_1'})).toBe(true);
  expect(h.castLockUntil-w.tick).toBe(46);
  expect(w.damage(e,h,10,'true','spell')).toBe(0);
  expect(h.castLockUntil-w.tick).toBe(46);
  step(w,37);
  expect(w.damage(e,h,h.shield+1,'true','spell')).toBe(1);
  expect(h.castLockUntil).toBe(w.tick);
  step(w,9);expect(see()?.groveReadyInTicks).toBeUndefined();
});

it('lands Rootcaller on an unmarked camp without damage or aggro, refunds half the cooldown and permits the travel recast', () => {
  const {w,h,camp,position}=fixture();
  position(h,390);
  const hp=camp.hp;
  expect(w.tickContext(h.seatId).math.estimateDamage('Q',camp.id)).toBe(0);
  expect(w.skills.cast(h,{slot:'Q',targetPos:camp.position})).toBe(true);
  const full=h.skills.Q.cooldownTicks,start=w.tick;
  for(let i=0;i<24 && !camp.approachOnAttack;i++) step(w,1);
  expect(camp.approachOnAttack?.side).toBe(h.side);
  expect(h.skills.Q.cooldownTicks).toBe(full-(w.tick-start)-Math.round(full/2));
  expect(camp.hp).toBe(hp);
  expect(camp.target).toBeNull();
  expect(h.bill.skillHitRateBySlot.Q.hits).toBe(0); // The bill counts champion hits.
  expect(w.skills.cast(h,{slot:'Q'})).toBe(true);
  expect(h.dash).toBeTruthy();
  step(w,12);
  expect(Math.hypot(h.position.x-camp.position.x,h.position.y-camp.position.y)).toBeLessThan(275);
  expect(camp.hp).toBe(hp);
});

it('keeps ordinary monsters peaceful toward Ivern and Daisy while allowing other heroes and epic monsters to fight', () => {
  const {w,h,other,camp}=fixture();
  const hp=camp.hp;
  expect(w.damage(h,camp,30,'magic','spell')).toBe(0);
  expect(w.damage(camp,h,30,'physical','attack')).toBe(0);
  expect(w.damage(other,camp,30,'magic','spell')).toBeGreaterThan(0);
  expect(w.damage(camp,other,30,'physical','attack')).toBeGreaterThan(0);
  camp.target=h; w.activeMonsters.add(camp); updateBattlefield(w);
  expect(camp.target).toBe(other);
  expect(w.skills.cast(h,{slot:'R',targetPos:h.position})).toBe(true); step(w,12);
  const daisy=w.deployables.find(u=>u.variant==='daisy')!;
  daisy.target=camp; daisy.nextAttack=0;
  const before=camp.hp; step(w,1);
  expect(camp.hp).toBe(before);
  expect(daisy.nextAttack).toBe(0);
  expect(w.damage(daisy,camp,30,'physical','attack')).toBe(0);
  const epic=w.monsters.find(m=>m.kind==='elemental_dragon')!;
  expect(w.damage(h,epic,30,'magic','spell')).toBeGreaterThan(0);
  expect(w.damage(epic,h,30,'physical','attack')).toBeGreaterThan(0);
  expect(camp.hp).toBeLessThan(hp);
});

it('lets Smite free a different marked camp while the current grove is still being planted', () => {
  const {w,h,camp,plant,smite}=fixture();
  plant();
  const next=w.monsters.find(m=>m.kind==='gromp' && m.homeSide===camp.homeSide)!;
  // Bring the two targets into range to isolate simultaneous interactions.
  w.place(next,{x:camp.position.x+100,y:camp.position.y}); w.fog.refresh();
  expect(w.skills.cast(h,{slot:'AA',targetUnitId:next.id})).toBe(true);
  step(w,5);
  expect(smite()).toBe(true);
  expect(camp.hp).toBe(0);
  expect(h.castLockUntil-w.tick).toBe(45);
  step(w,45);
  expect(h.groveReadyAt?.has(next.id)).toBe(true);
});

it('Triggerseed still shields Ivern but its explosion leaves a non-epic camp’s health and aggro untouched', () => {
  const {w,h,camp}=fixture();
  const hp=camp.hp;
  expect(w.skills.cast(h,{slot:'E',targetUnitId:h.id})).toBe(true);
  step(w,1);
  expect(h.shield).toBeGreaterThan(0);
  step(w,60);
  expect(camp.hp).toBe(hp);
  expect(camp.target).toBeNull();
});
