import { expect, it } from 'vitest';
import { ContractStateSchema, ITEM_CATALOG, ITEM_IDS, MatchScrimTelemetrySchema, PlayerObservationSchema, RIFT_MAP_SPEC, SEAT_IDS, TickContextSchema } from '@arena/protocol';
import type { CommsOperation, ItemId, SeatId, SummonerSpell } from '@arena/protocol';
import { buy, createShopHelper } from '../src/shop.js';
import { basicAttack } from '../src/combat.js';
import { advance, arena, controller, request } from './fixtures.js';
import { RiftWorld } from '../src/index.js';

it('consumes repeated ingredients recursively, supports all finished items, full inventory and unique boot speed', () => {
  const w=arena(), h=w.heroes.B1; h.gold=20000;
  buy(h,'long_sword',0); buy(h,'long_sword',0); buy(h,'pickaxe',0); buy(h,'long_sword',0);
  const shop=createShopHelper(h.inventory);
  expect(shop.goldNeeded('infinity_edge')).toBe(3400-875-350);
  expect(shop.buildPath('infinity_edge')).toEqual(['long_sword','bf_sword','cloak_of_agility','infinity_edge']);
  const before=h.gold; buy(h,'infinity_edge',0);
  expect(h.gold).toBe(before-(3400-875-350)); expect(h.inventory.filter(Boolean)).toHaveLength(1);
  buy(h,'boots',0); expect(buy(h,'berserker_greaves',0)).toBe(true);
  expect(buy(h,'boots',0)).toBe(false);
  const saved = h.gold; expect(buy(h,'mercury_treads',0)).toBe(false); expect(buy(h,'infinity_edge',0)).toBe(false); expect(h.gold).toBe(saved);
  expect(h.stats.moveSpeed).toBe(224);
  const finished=ITEM_IDS.filter(id=>ITEM_CATALOG[id].tier==='finished');
  for(const id of finished) { const a=arena().heroes.B1; a.gold=ITEM_CATALOG[id].gold; expect(buy(a,id,0)).toBe(true); expect(a.gold).toBe(0); }
  expect(finished).toHaveLength(31); expect(ITEM_IDS.filter(id=>ITEM_CATALOG[id].tier==='boots')).toHaveLength(5);
  const full=arena().heroes.B1; full.gold=30000;
  for(let i=0;i<6;i++) buy(full,'long_sword',0);
  expect(buy(full,'ruby_crystal',0)).toBe(false); expect(buy(full,'pickaxe',0)).toBe(true);
});
it('restricts shopping to the fountain and handles selling', () => {
  const w=arena(), h=w.heroes.B1, shopping=controller(id=>id==='B1'?{shopOp:{op:'buy',itemId:'long_sword'}}:{});
  advance(w,1,shopping); expect(h.gold).toBe(500); w.place(h,RIFT_MAP_SPEC.bases.blue.fountain.center);
  advance(w,1,shopping); expect(h.gold).toBe(150);
  advance(w,1,controller(id=>id==='B1'?{shopOp:{op:'sell',slotIndex:0}}:{})); expect(h.gold).toBe(395);
});
it.each(['zhonya_hourglass','redemption','locket','ghostblade','gargoyle_plate'] as const)('executes %s using its actual range, amounts, duration and cooldown', item => {
  const w=arena(), h=w.heroes.B1, ally=w.heroes.B2, e=w.heroes.R1; h.gold=9000; buy(h,item,0); w.place(ally,h.position); ally.hp=100;
  expect(w.skills.cast(h,{slot:'ITEM_ACTIVE',targetUnitId:item,targetPos:h.position})).toBe(true);
  expect(h.inventory[0]?.cooldownTicks).toBe(ITEM_CATALOG[item].active!.cooldownTicks);
  if(item==='zhonya_hourglass') { expect(w.damage(e,h,100,'true')).toBe(0); advance(w,50); expect(w.damage(e,h,100,'true')).toBe(100); }
  if(item==='redemption') { advance(w,49); expect(ally.hp).toBeLessThan(120); advance(w,1); expect(ally.hp).toBeGreaterThanOrEqual(400); }
  if(item==='locket') expect([h.shield,ally.shield]).toEqual([250,250]);
  if(item==='ghostblade') expect([h.fastBps,h.fast]).toEqual([2000,120]);
  if(item==='gargoyle_plate') expect(h.shield).toBe(100 + Math.round((h.items.health ?? 0) * 0.9));
});
it('implements on-hit, stacking, reactive, shielding and delayed item passives', () => {

  const w=arena(), a=w.heroes.B1, e=w.heroes.R1;
  const load=(hero:typeof a,ids:ItemId[])=>{hero.gold=40000; for(const item of ids) buy(hero,item,0);};
  load(a,['black_cleaver','ruined_blade','serylda_grudge','thornmail','axiom_arc','luden_echo']);
  load(e,['death_dance','force_of_nature','sterak_gage','guardian_angel','edge_of_night','randuin_omen']);
  expect(w.damage(a,e,100,'magic','spell')).toBe(0); expect(e.spellShieldReady).toBeGreaterThan(0);
  expect(w.damage(a,e,100,'magic','spell')).toBeGreaterThan(0); expect(e.absorbStacks).toBeGreaterThan(0);
  basicAttack(w,a,e); expect(e.armorStacks).toBeGreaterThan(0); expect(e.deferred).toBeGreaterThan(0);
  expect(e.slowBps).toBe(2500); expect(a.echoReady).toBeGreaterThan(0);
  basicAttack(w,e,a); expect(e.grievous).toBeGreaterThan(0);
  e.hp=200; w.damage(a,e,90,'true'); expect(e.lifelineReady).toBeGreaterThan(0); expect(e.shield).toBeGreaterThan(0);
  w.damage(a,e,5000,'true'); expect(e.hp).toBeGreaterThan(0); expect(e.stasis).toBeGreaterThan(0);
  a.skills.R.cooldownTicks=1000; e.stasis=0; w.damage(a,e,5000,'true'); expect(a.skills.R.cooldownTicks).toBe(800);
});
it('lands beside a ward covered by a mountain wall during teleport', () => {
  const w=arena(), h=w.heroes.B1, wall=RIFT_MAP_SPEC.elementalSites[0]!.wall;
  const pos={x:(wall.a.x+wall.b.x)/2,y:(wall.a.y+wall.b.y)/2};
  h.summoners[0].spell='teleport';
  const ward=w.deploy(h,'control',pos,90,300);
  w.fog.refresh();
  expect(w.skills.cast(h,{slot:'SUMMONER_1',targetUnitId:ward.id})).toBe(true);
  w.transformRift('mountain');
  expect(w.nav.isWalkable(ward.position)).toBe(false);
  advance(w,60);
  expect(h.position).toEqual(w.nav.outsideWall(ward.position));
});

it.each(['flash','smite','teleport','ignite','exhaust','cleanse'] as const)('resolves %s with a real target, position and cooldown', spell => {
  const w=arena(), h=w.heroes.B1, e=w.heroes.R1; h.summoners[0].spell=spell as SummonerSpell;
  let target=e.id; const aim={x:7850,y:8110};
  if(spell==='smite') { const m=w.monsters[0]!; m.hp=m.maxHp; w.place(m,e.position); target=m.id; }
  if(spell==='teleport') target='blue-mid-outer';
  if(spell==='cleanse') h.stunned=h.rooted=h.silenced=50;
  w.fog.refresh(); expect(w.skills.cast(h,{slot:'SUMMONER_1',targetUnitId:target,targetPos:aim})).toBe(true);
  expect(h.summoners[0].cooldownTicks).toBeGreaterThan(0);
  if(spell==='flash') expect(h.position).toEqual(aim);
  if(spell==='smite') expect(w.monsters[0]!.hp).toBe(w.monsters[0]!.maxHp-518);
  if(spell==='teleport') { advance(w,60); expect(h.position).toEqual(w.units.get(target)!.position); }
  if(spell==='ignite') { advance(w,20); expect(e.hp).toBeLessThan(e.maxHp); expect(e.grievous).toBeGreaterThan(w.tick); }
  if(spell==='exhaust') expect([e.exhaust,e.slowBps]).toEqual([60,3500]);
  if(spell==='cleanse') expect([h.stunned,h.rooted,h.silenced]).toEqual([0,0,0]);
});
it('refreshes ward charges and exposes only a detected enemy ward', () => {
  const w=arena(), h=w.heroes.B1,e=w.heroes.R1;
  expect(w.skills.cast(h,{slot:'WARD',targetPos:{x:14000,y:14000}})).toBe(false);
  expect(w.skills.cast(h,{slot:'WARD',targetPos:e.position})).toBe(true);
  const ward=w.wards[0]!; expect(h.wardCharges).toBe(1);
  w.fog.refresh(); expect(w.observation(e.seatId).sense.wards.some(a=>a.id===ward.id)).toBe(false);
  w.deploy(e,'control',e.position,100,250); advance(w,1); expect(w.observation(e.seatId).sense.wards.some(a=>a.id===ward.id)).toBe(true);
  w.tick=1799; advance(w,1); expect(h.wardCharges).toBe(2);
});

const rally={x:8000,y:8000}, proposal={kind:'PROPOSE',intent:'GANK',rallyPos:rally,etaTicks:10,invitedSeats:['B2','B3']} as const;
it('delivers at next-frame start, counts first invited responses only and locks on the first ACK', () => {
  const w=arena(); const frames: number[]=[];
  const seats=controller((id,ctx)=>{
    if(id==='B1' && ctx.tick===0) return {commsOp:proposal};
    if(id==='B4') { expect(TickContextSchema.safeParse(ctx).success).toBe(true); frames.push(ctx.comms.inbox.length); }
    const c=ctx.comms.activeContract;
    if(!c || c.status!=='PENDING') return {};
    if(id==='B2' || id==='B4') return {commsOp:{kind:'REJECT',proposalId:c.proposalId,reason:'DANGER_FOG'}};
    if(id==='B3' && ctx.tick===2) return {commsOp:{kind:'ACK',proposalId:c.proposalId,readyInTicks:12}};
    return {};
  });
  advance(w,4,seats); expect(frames).toEqual([0,1,1,1]);
  const c=w.bus.contracts.blue; expect(ContractStateSchema.parse(c).status).toBe('LOCKED_CONTRACT');
  expect(c).toMatchObject({openedTick:1,lockedTick:3,executeTick:15});
  expect(c?.responses.map(r=>[r.seatId,r.tick])).toEqual([['B2',2],['B3',3]]);
  expect(w.heroes.B2.bill.comms.rejectsSent.DANGER_FOG).toBe(1); expect(w.heroes.B4.bill.comms.invitationsReceived).toBe(0);
  expect(w.heroes.B1.bill.comms.acksReceived).toBe(1); expect(w.bus.next.B1).toBe(61);
  expect(MatchScrimTelemetrySchema.parse(w.output().telemetry).durationTicks).toBe(4);
});
it.each(['deadline_ack','timeout','all_rejected','sos'] as const)('handles %s on the protocol boundary', mode => {
  const w=new RiftWorld(request()); const invited:SeatId[]=['B2','B3'];
  const seats=controller((id,ctx)=>{
    const c=ctx.comms.activeContract;
    let op:CommsOperation|undefined;
    if(id==='B1' && !ctx.tick) op=mode==='sos'?{kind:'SOS',threatId:'R1'}:{...proposal,invitedSeats:invited};
    if(c?.status==='PENDING' && invited.includes(id)) {
      if(mode==='deadline_ack' && id==='B2' && ctx.tick===30 || mode==='sos' && id==='B2') op={kind:'ACK',proposalId:c.proposalId,readyInTicks:0};
      else if(mode==='all_rejected') op={kind:'REJECT',proposalId:c.proposalId,reason:'SKILL_ON_CD'};
    }
    return op?{commsOp:op}:{};
  });
  advance(w,32,seats);
  for(const id of SEAT_IDS) expect(PlayerObservationSchema.safeParse(w.observation(id)).success).toBe(true);
  if(mode==='timeout' || mode==='all_rejected') {
    expect(w.bus.contracts.blue).toBeNull();
    expect(ContractStateSchema.parse(w.bus.completed[0])).toMatchObject({status:'ABORTED',abortedTick:mode==='timeout'?31:2});
    expect(w.events.find(e=>e.kind==='contract_aborted')).toMatchObject({tick:mode==='timeout'?31:2,reason:mode==='timeout'?'TIMEOUT':'ALL_REJECTED'});
  } else {
    expect(w.bus.contracts.blue).toMatchObject({status:'LOCKED_CONTRACT',lockedTick:mode==='deadline_ack'?31:2});
    expect(w.heroes.B1.bill.comms.sosSent).toBe(mode==='sos'?1:0);
  }
});


it('applies spellblade once, caps percentage penetration, and scales spells and shields from owned items', () => {
  const w=arena(), h=w.heroes.B1, ally=w.heroes.B2, e=w.heroes.R1;
  h.gold=75000;
  for(const item of ['sheen','trinity_force','serylda_grudge','lord_dominiks_regards','deathcap','amp_tome'] as const) buy(h,item,0);
  expect(h.items.armorPenBps).toBe(3500); expect(h.stats.abilityPower).toBe(Math.round(150*1.35));
  w.skills.cast(h,{slot:'Q',targetPos:e.position}); expect(h.spellblade).toBeGreaterThan(0);
  basicAttack(w,h,e); expect(h.spellblade).toBe(0);
  ally.gold=75000; buy(ally,'bloodthirster',0); basicAttack(w,ally,e); expect(ally.shield).toBeGreaterThan(0);
  const support=w.heroes.B5; support.gold=75000; buy(support,'ardent_censer',0); buy(support,'locket',0);
  const before=h.stats.attacksPerThousandTicks; w.place(support,h.position); w.fog.refresh();
  expect(w.skills.cast(support,{slot:'ITEM_ACTIVE',targetUnitId:'locket'})).toBe(true);
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(before); expect(h.shield).toBeGreaterThan(250);
});

it('holds skill cooldowns and skill damage to the blue buff, tenacity and out-of-combat red buff rules', () => {
  const w=arena(), h=w.heroes.B1, e=w.heroes.R1;
  h.blueBuff=100; w.skills.cast(h,{slot:'Q',targetPos:e.position}); expect(h.skills.Q.cooldownTicks).toBe(Math.round(80/1.15));
  h.hp=100; h.redBuff=100; advance(w,20); expect(h.hp).toBeGreaterThanOrEqual(117);
  e.gold=5000; buy(e,'mercury_treads',w.tick);
  e.summoners[0].spell='cleanse'; h.summoners[0].spell='exhaust'; w.fog.refresh();
  expect(w.skills.cast(h,{slot:'SUMMONER_1',targetUnitId:e.id})).toBe(true);
  expect(e.slow-w.tick).toBe(42);
});


it('blocks the displacement and damage of a spell with Edge of Night', () => {
  const w=arena(), h=w.heroes.B1, e=w.heroes.R1;
  e.gold=5000; buy(e,'edge_of_night',0); const before={...e.position};
  const hook=h.spec.kit.W.primitives[0]!;
  w.skills.schedule(h,hook,e.position,e,1,null); advance(w,8);
  expect(e.hp).toBe(e.maxHp); expect(e.position).toEqual(before); expect(e.stunned).toBe(0);
  expect(e.spellShieldReady).toBeGreaterThan(w.tick);
  w.skills.schedule(h,hook,e.position,e,1,null); advance(w,8);
  expect(e.hp).toBeLessThan(e.maxHp); expect(e.position).toEqual(h.position);
});


it('attributes simultaneous hero damage after mitigation and shields, and counts jungle and vision independently', () => {
  const w=arena({recordReplay:true}), {B1:a,B2:b,R1:e}=w.heroes;
  e.shield=30; w.damage(a,e,100,'true'); w.damage(b,e,60,'true');
  const camp=w.monsters.find(m=>m.kind==='blue_buff')!;
  w.tick=11999; camp.hp=camp.maxHp; w.damage(b,camp,99999,'true');
  w.deploy(b,'stealth',b.position,90,1800);
  advance(w,1);
  const stats=w.events.filter(x=>x.kind==='hero_stats' && x.tick===12000);
  expect(stats.find(x=>x.kind==='hero_stats' && x.seatId==='B1')).toMatchObject({damageDealt:70});
  expect(stats.find(x=>x.kind==='hero_stats' && x.seatId==='B2')).toMatchObject({damageDealt:60,jungleCs:1,visionScore:1,earned:b.earned});
  expect(b.bill.csAt10Min).toBe(1);
});


it('heals self and only the lowest-HP living ally in range, including grievous wounds and haste', () => {
  const w = arena(), { B1: h, B2: ally, B3: healthier, B4: outside, B5: dead } = w.heroes;
  h.summoners[0].spell = 'heal'; h.level = 3;
  for (const [hero, offset, hp] of [[h, 0, 150], [ally, 850, 50], [healthier, 300, 51], [outside, 851, 1], [dead, 10, 0]] as const) {
    w.place(hero, { x: 7600 + offset, y: 8000 }); hero.hp = hp;
  }
  ally.grievous = 100;
  expect(w.skills.cast(h, { slot: 'SUMMONER_1' })).toBe(true);
  expect([h.hp, ally.hp, healthier.hp, outside.hp, dead.hp]).toEqual([285, 131, 51, 1, 0]);
  expect([h.healHasteUntil, ally.healHasteUntil, healthier.healHasteUntil]).toEqual([20, 20, 0]);
  expect(h.summoners[0].cooldownTicks).toBe(4800);
});

it('absorbs incoming damage with barrier and expires its remainder after exactly forty ticks', () => {
  const w = arena(), { B1: h, R1: e } = w.heroes;
  h.level = 2; h.summoners[1].spell = 'barrier';
  expect(w.skills.cast(h, { slot: 'SUMMONER_2' })).toBe(true);
  expect([h.shield, h.summoners[1].cooldownTicks]).toEqual([155, 3600]);
  w.damage(e, h, 100, 'true'); advance(w, 39);
  expect([h.hp, h.shield]).toEqual([h.maxHp, 55]);
  advance(w, 1); expect(h.shield).toBe(0);
});

it('retains the 36-tick execution lease for a legacy objective contract', () => {
  const w = arena();
  w.bus.deliver(w.heroes.B1, { ...proposal, intent: 'START_BARON' });
  w.tick++;
  w.bus.deliver(w.heroes.B2, { kind: 'ACK', proposalId: w.bus.contracts.blue!.proposalId, readyInTicks: 0 });
  w.bus.closeFrame(45); expect(w.bus.contracts.blue?.status).toBe('LOCKED_CONTRACT');
  w.bus.closeFrame(46); expect(w.bus.contracts.blue).toBeNull();
});
