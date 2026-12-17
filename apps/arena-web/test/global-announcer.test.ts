import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Vector3 } from 'three';
import type { ReplayEvent, SeatId, Side } from '@arena/protocol';
import { announcementTrack, announcementsAt } from '../src/hud/announcer.js';
import { commentaryTrack } from '../src/hud/commentary.js';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastAudioTrack } from '../src/stage/audio.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { world } from '../src/stage/island.js';

const replay = createDemoReplay(), position = { x: 2000, y: 1000 };
type Kill = Extract<ReplayEvent, { kind: 'kill' }>;
type Epic = Extract<ReplayEvent, { kind: 'epic_objective' }>;
const kill = (tick: number, fields: Partial<Kill> = {}): Kill => ({
  kind: 'kill', tick, position, killer: 'B1', victim: 'R1', streak: 1, assists: [], ...fields,
});
const epic = (tick: number, fields: Partial<Epic> = {}): Epic => ({
  kind: 'epic_objective', tick, position, monster: 'elemental_dragon', element: 'cloud', slayer: 'B2', creditedSide: 'blue', stolen: false, ...fields,
});
const structure = (tick: number, structureId: string, creditedSide: Side = 'blue'): ReplayEvent =>
  ({ kind: 'structure_destroyed', tick, position, creditedSide, structureId });
const track = (...events: ReplayEvent[]) => announcementTrack({ header: replay.header, events });

describe('global replay announcements', () => {
  it('preserves executions, first credited blood, solo and assisted takedowns with every assist', () => {
    const assists: SeatId[] = ['B2','B4','B5'];
    const rows = track(kill(5,{killer:null}), kill(205), kill(410), kill(611,{assists}));
    expect(rows.map(r => r.tag)).toEqual(['EXECUTED','FIRST BLOOD','SOLO KILL','TAKEDOWN']);
    expect(rows[3]).toMatchObject({ actor:'B1', victim:'R1', side:'blue', assists });
  });
  it('recognizes a legacy spree shutdown without inventing a bounty amount', () => {
    const rows = track(kill(1,{streak:4}), kill(75,{killer:'R2',victim:'B1'}));
    expect(rows[1]).toMatchObject({tag:'SHUTDOWN',title:'连杀终结',bounty:undefined});
  });
  it.each([50,100,300,450,700])('shows the recorded +%i bounty', bountyGold => {
    expect(track(kill(1),kill(250,{bountyGold}))[1]).toMatchObject({tag:'SHUTDOWN', bounty:bountyGold});
  });
  it.each(['大杀特杀','主宰比赛','无人能挡','横扫千军','接近神了','超神','超神'].map((title,i) => [i+3,title] as const))('announces streak %i', (streak,title) => expect(track(kill(1),kill(250,{streak}))[1]?.title).toBe(title));
  it('chains at the inclusive 200-tick boundary, breaks on death or a longer interval', () => {
    const rows = track(...[0,200,400,600,800,1001].map((t,i) => kill(t,{streak:i+1})),
      kill(1010,{victim:'B1',killer:'R1',bountyGold:0}),kill(1020));
    expect(rows.map(r => r.tag)).toEqual(['FIRST BLOOD','DOUBLE KILL','TRIPLE KILL','QUADRA KILL','PENTA KILL','DOMINATING','SOLO KILL','SOLO KILL']);
  });
  it('keeps a penta and its shutdown payout on the ace and excludes respawned enemies', () => {
    const stats = replay.events.find(e => e.kind === 'hero_stats')!;
    const wave = (last: number) => [kill(1),{...stats,tick:200,seatId:'R1' as const,respawnTicksRemaining:80},
      kill(201,{victim:'R2'}),kill(220,{victim:'R3'}),kill(230,{victim:'R4'}),kill(last,{victim:'R5',bountyGold:100})];
    expect(track(...wave(279)).at(-1)).toMatchObject({tag:'ACE',detail:'五杀 · 赏金终结',bounty:100});
    expect(track(...wave(280)).at(-1)?.tag).toBe('PENTA KILL');
  });
  it.each([['cloud','云霄'],['infernal','炼狱'],['mountain','山脉'],['ocean','海洋'],['hextech','海克斯科技'],['chemtech','炼金科技']] as const)('names the %s dragon', (element,name) => expect(track(epic(1,{element}))[0]).toMatchObject({tag:'DRAGON SLAIN',title:name+'亚龙',icon:'dragon_'+element}));
  it('counts dragons by side, honors recorded soul and rift elements, retains both on steals', () => {
    const rows = track(epic(1),epic(2,{creditedSide:'red',slayer:'R2',riftElement:'infernal'}),epic(3),epic(4),epic(5),
      epic(6,{creditedSide:'red',slayer:'R2',stolen:true,soulElement:'ocean'}));
    expect(rows[1]).toMatchObject({tag:'RIFT TRANSFORM',detail:expect.stringContaining('炼狱峡谷变身')});
    expect(rows.map(r => r.tag).slice(2)).toEqual(['DRAGON SLAIN','DRAGON SLAIN','DRAGON SOUL','OBJECTIVE STOLEN']);
    expect(rows[4]?.title).toBe('云霄龙魂');
    expect(rows[5]?.detail).toContain('海洋龙魂成型');
  });
  it.each([['baron','BARON SLAIN','抢大龙'],['herald','HERALD SLAIN','抢先锋'],['elder_dragon','ELDER SLAIN','抢远古龙'],['elemental_dragon','DRAGON SLAIN','抢龙']] as const)('announces normal and stolen %s', (monster,tag,title) => {
      const fields = {monster,element:monster === 'elemental_dragon' ? 'cloud' as const : undefined};
      expect(track(epic(1,fields),epic(2,{...fields,stolen:true}))).toMatchObject([{tag},{tag:'OBJECTIVE STOLEN',title}]);
    });
  it('narrates every turret tier and crystal, awarding first tower only once across factions', () => {
    const events = [structure(1,'red-mid-crystal'),structure(2,'red-bot-outer'),structure(3,'blue-top-inner','red'),
      structure(4,'red-mid-inhibitor'),structure(5,'red-gate-2'),structure(6,'red-nexus')];
    const rows = track(...events);
    expect(rows.map(r => r.tag)).toEqual(['INHIBITOR DOWN','FIRST TOWER','TURRET DOWN','TURRET DOWN','TURRET DOWN']);
    expect(rows.map(r => r.detail)).toEqual(['蓝方攻破中路高地水晶','蓝方摧毁下路外塔','红方摧毁上路二塔','蓝方摧毁中路高地塔','蓝方摧毁门牙塔']);
    expect(commentaryTrack(new ReplayIndex({...replay,events})).map(r => r.label)).toEqual(['高地告破','一血塔','防御塔告破','防御塔告破','防御塔告破']);
  });
  it('arbitrates across the entire window even when the winner left the five-row stack; seeks reproduce the same result', () => {
    const rows = track(epic(100,{stolen:true}),...Array.from({length:6},(_,i) => structure(105+i,'red-top-outer')));
    const view = announcementsAt(rows,111);
    expect(view.banner?.tag).toBe('OBJECTIVE STOLEN');
    expect(view.feed.map(r => r.tick)).toEqual([110,109,108,107,106]);
    expect(announcementsAt(rows,99)).toEqual({feed:[],banner:undefined});
    expect(announcementsAt(rows,160).banner?.tag).toBe('FIRST TOWER');
    expect(announcementsAt(rows,170).banner).toBeUndefined();
    expect(announcementsAt(rows,204).feed).toHaveLength(1);
    expect(announcementsAt(rows,205).feed).toHaveLength(0);
    expect(announcementsAt(rows,111)).toEqual(view);
  });
  it('retains every same-tick event with distinct IDs and stable tie breaking', () => {
    const rows = track(kill(1),kill(300,{assists:['B3']}),structure(300,'red-mid-outer'),epic(300,{monster:'baron',element:undefined}));
    expect(announcementsAt(rows,300).feed.map(r=>r.id)).toEqual([3,2,1]);
    expect(announcementsAt(rows,300).banner?.tag).toBe('BARON SLAIN');
  });
  it('plays shutdown, herald, and soul cues once on forward crossings and suppresses seeks', () => {
    const events = [kill(5),kill(500,{bountyGold:100}),epic(600,{monster:'herald',element:undefined}),epic(700,{soulElement:'cloud'})];
    const audio = new BroadcastAudioTrack(new ReplayIndex({...replay,events}));
    expect(audio.advance(499,500,1,1000)).toBe('shutdown');
    expect(audio.advance(500,500,1,1010)).toBeUndefined();
    expect(audio.advance(599,600,1,2000)).toBe('herald');
    expect(audio.advance(699,700,1,3000)).toBe('soul');
    audio.seek(4000);
    expect(audio.advance(499,500,1,4050)).toBeUndefined();
  });
  it.each(['SUMMONER_1','SUMMONER_2'] as const)('anchors the 60-tick teleport to the destination for %s, including rewind', slot => {
    const fx = new TacticalCommsFx(), assignments = replay.header.draft.assignments;
    const header = {...replay.header,draft:{...replay.header.draft,assignments:{...assignments,B1:{...assignments.B1,
      summonerSpells:slot === 'SUMMONER_1' ? ['teleport','flash'] as const : ['flash','teleport'] as const}}}};
    const targetPos = {x:12000,y:6400};
    const index = new ReplayIndex({...replay,header,entities:[],events:[
      {kind:'cast',tick:10,seatId:'B1',slot,position,targetPos},
      {kind:'cast',tick:70,seatId:'B1',slot:slot === 'SUMMONER_1' ? 'SUMMONER_2' : 'SUMMONER_1',position,targetPos},
    ]});
    const champions = bySeat(() => CATALOG[0]!);
    const draw = (t:number) => {
      fx.update(index,t,[],champions,[],[]);
      return fx.root.children.filter((m): m is InstancedMesh => m instanceof InstancedMesh && m.count > 0);
    };
    try {
      for (const t of [9,10,69.9,70,15]) {
        const meshes = draw(t);
        if (t < 10) { expect(meshes).toHaveLength(0); continue; }
        if (t === 70) {
          expect(meshes.some(m => m.name === 'afterimage')).toBe(true);
          const beam = meshes.find(m => m.name === 'beam')!;
          expect(beam.count).toBe(1); // Only the new flash streak survives the teleport boundary.
          continue;
        }
        expect(meshes.length).toBeGreaterThan(1);
        for (const mesh of meshes) {
          const matrix = new Matrix4(); mesh.getMatrixAt(0,matrix);
          const point = new Vector3().setFromMatrixPosition(matrix);
          expect(point.x).toBeCloseTo(world(targetPos).x);
          expect(point.z).toBeCloseTo(world(targetPos).z);
        }
      }
    } finally { fx.dispose(); }
  });
});
