import { expect, it } from 'vitest';
import { MAP_SIZE, SkillSlotSchema, SummonerSpellSchema, TickActionSchema } from '@arena/protocol';
import { validateTickAction } from '../src/action.js';

it('matches the Zod wire contract, including normalization, strict keys and nested operations', () => {
  const propose = { kind:'PROPOSE',intent:'GANK',rallyPos:{x:0,y:MAP_SIZE},etaTicks:0,invitedSeats:['B1','B2'],needTag:'HARD_CC' };
  const moves = [{mode:'stop'}, {mode:'recall'}, {mode:'path_to',target:{x:0,y:0},kiteKeepDistance:0},
    {mode:'step_dir',dir:{x:-5,y:33}}, {mode:'stop',dir:{}}, {mode:'path_to',target:{x:-1,y:0}}, {mode:'unknown'}];
  const casts = ['AA','Q','W','E','R','WARD','SUMMONER_1','SUMMONER_2','ITEM_ACTIVE','D'].map(slot=>({slot,targetUnitId:' x '}));
  const comms = [propose,{...propose,invitedSeats:[]},{...propose,invitedSeats:['B1','B1']},{...propose,invitedSeats:['B1','R2']},
    {...propose,etaTicks:0.5},{...propose,needTag:'PEEL'},{kind:'ACK',proposalId:' ok ',readyInTicks:0},
    {kind:'REJECT',proposalId:'ok',reason:'LOW_HP_MP'},{kind:'REJECT',proposalId:'ok',reason:'BETTER_OPTION'},
    {kind:'SOS',threatId:' R1 '}, {kind:'SOS',threatId:' '},
    {kind:'COUNTER',proposalId:' p1 ',intent:'COUNTER_GANK',rallyPos:{x:100,y:200},etaTicks:10,targetId:' R2 '},
    {kind:'COUNTER',proposalId:' ',intent:'GROUP',rallyPos:{x:100,y:200},etaTicks:10},
    {kind:'PING',pingKind:'ENEMY_MISSING',seatId:'R1'},
    {kind:'PING',pingKind:'SUMMONER_DOWN',seatId:'R2',spell:'flash',estReadyTick:500},
    {kind:'PING',pingKind:'DANGER',pos:{x:100,y:200}},
    {kind:'PING',pingKind:'ON_MY_WAY',pos:{x:100,y:200},etaTicks:20},
    {kind:'PING',pingKind:'RETREAT'},
    {kind:'PING',pingKind:'VISION_HERE',pos:{x:100,y:200}},
    {kind:'PING',pingKind:'PLAN',intent:'SPLIT_PUSH',targetId:' red-top-outer ',targetPos:{x:100,y:200},etaTicks:30},
    {kind:'PING',pingKind:'ASSIST_ME',targetId:' blue-mid-outer '},
    {kind:'PING',pingKind:'ENEMY_MISSING',seatId:' R1 '},
    {kind:'PING',pingKind:'UNKNOWN'}];
  const samples = [null,[],{}, {unexpected:true}, JSON.parse('{"__proto__":{}}'),{cast:{slot:'Q',constructor:'x'}},
    {shopOp:{op:'buy',itemId:'boots'}},{shopOp:{op:'buy',itemId:'__proto__'}},{shopOp:{op:'sell',slotIndex:5}},{shopOp:{op:'sell',slotIndex:6}},
    ...moves.map(move=>({move})),...casts.map(cast=>({cast})),...comms.map(commsOp=>({commsOp})),
    ...casts.map(instantCast=>({move:moves[2],cast:casts[0],instantCast})),
    {instantCast:{slot:'W',targetPos:{x:-1,y:0}}},{instantCast:{slot:'R',unknown:true}},
    {intentTag:'𠮷'.repeat(32)},{intentTag:'𠮷'.repeat(33)},{intentTag:'a\nb'},{move:moves[0],cast:casts[0],commsOp:propose}];
  for (const sample of samples) {
    const reference = TickActionSchema.safeParse(sample);
    expect(validateTickAction(sample,'B3'),JSON.stringify(sample)).toEqual(reference.success ? reference.data : undefined);
  }
});

it('accepts proposals only for other players on the sending team', () => {
  const proposal = (invitedSeats: string[]) => ({commsOp:{kind:'PROPOSE',intent:'START_BARON',
    rallyPos:{x:10,y:10},etaTicks:4,invitedSeats}});
  for (const seats of [['R1'], ['B2'], ['B1','B2'], ['B1','R3']])
    expect(validateTickAction(proposal(seats),'B2')).toBeUndefined();
  const valid = proposal(['R1','R3','R4','R5']);
  expect(validateTickAction(valid,'R2')).toEqual(valid);
});

it('accepts every S16 skill and summoner swap while preserving protocol normalization', () => {
  expect(SummonerSpellSchema.options).toHaveLength(9);
  expect(SummonerSpellSchema.options).toContain('ghost');
  for (const levelUpSkill of SkillSlotSchema.options)
    for (const slot of ['SUMMONER_1','SUMMONER_2'])
      for (const spell of SummonerSpellSchema.options) {
        const action = { levelUpSkill, spellbookSwap:{slot,spell}, cast:{slot:'AA',targetUnitId:' R1 '} };
        expect(validateTickAction(action,'B1')).toStrictEqual(TickActionSchema.parse(action));
      }
  for (const action of [{levelUpSkill:'R'}, {spellbookSwap:{slot:'SUMMONER_1',spell:'ghost'}},
    {levelUpSkill:undefined,spellbookSwap:undefined}])
    expect(validateTickAction(action,'B1')).toStrictEqual(TickActionSchema.parse(action));
});

it('rejects malformed S16 actions even when another field needs normalization', () => {
  const invalid = [null, false, 1, [], {}, '', ' ', ' Q ', 'q', 'AA', 'SUMMONER_3'];
  const swap = {slot:'SUMMONER_2', spell:'ghost'};
  const samples = [
    ...invalid.map(levelUpSkill => ({levelUpSkill})),
    ...[...invalid, {slot:'SUMMONER_1'}, {spell:'ghost'}, {...swap,extra:true},
      ...[undefined,...invalid,' SUMMONER_1 '].map(slot => ({...swap,slot})),
      ...[undefined,...invalid,'Ghost','ghost ','clarity'].map(spell => ({...swap,spell}))].map(spellbookSwap => ({spellbookSwap})),
    {levelUpSkill:'Q',spellbookSwap:swap,extra:1},
  ];
  for (const sample of samples) {
    const action = {cast:{slot:'AA',targetUnitId:' R1 '},...sample};
    expect(TickActionSchema.safeParse(action).success, JSON.stringify(sample)).toBe(false);
    expect(validateTickAction(action,'B1')).toBeUndefined();
  }
  expect(validateTickAction({spellbookSwap:Object.create(swap)},'B1')).toBeUndefined();
  expect(validateTickAction({spellbookSwap:{get slot() { throw Error('unreadable'); },spell:'ghost'}},'B1')).toBeUndefined();
});
