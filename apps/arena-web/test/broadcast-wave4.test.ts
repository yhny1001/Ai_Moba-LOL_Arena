import { expect, it } from 'vitest';
import { InstancedMesh } from 'three';
import { type HighlightMarker } from '@arena/protocol';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { goldSeekTick, highlightDirectory, tacticalStats } from '../src/hud/tacticalStats.js';
import { ArenaAudio, BroadcastAudioTrack } from '../src/stage/audio.js';
import { TacticalCommsFx } from '../src/stage/effects.js';

const replay = createDemoReplay(), index = new ReplayIndex(replay);

it('partitions every highlight including tower and keeps chronological order in each directory', () => {
  const kinds: HighlightMarker['kind'][] = ['contract','tower','solo_kill','multi_kill','teamfight','dragon','first_blood','baron','steal','ace'];
  const markers = kinds.map((kind,tick) => ({ ...replay.highlights[0]!, kind, tick }));
  const groups = highlightDirectory(markers);
  expect(groups.精选).toEqual(markers.slice(1));
  expect(groups.击杀.map(h => h.kind)).toEqual(['solo_kill','multi_kill','teamfight','first_blood','ace']);
  expect(groups.目标.map(h => h.kind)).toEqual(['tower','dragon','baron','steal']);
  expect(groups.合击).toEqual(markers.slice(0,1));
  expect(groups.全部).toBe(markers);
  expect(highlightDirectory([]).精选).toEqual([]);
});

it('maps SVG plot margins and fractional clicks to bounded ticks including zero-duration replays', () => {
  expect([-1,40/320,170/320,300/320,2].map(x => goldSeekTick(x,501))).toEqual([0,0,251,501,501]);
  expect(goldSeekTick(.5,0)).toBe(0);
});

it('uses unrounded team totals for damage share and samples gold, CS, terrain and buffs at the cursor', () => {
  const snap = index.stats.B1[0]!, objective = index.objectives[0]!;
  const stats = Object.values(index.stats).map((rows,i) => ({...rows[0]!, tick: 0, cs: i, gold: 500+i,
    damageDealt: i < 5 ? i+1 : 0 }));
  const sample = new ReplayIndex({ ...replay, events: [...stats, { ...snap, tick: 100, damageDealt: 16, cs: 25, gold: 1200 },
    {...objective, tick: 120, monster: 'elemental_dragon', creditedSide: 'blue', riftElement: 'mountain', soulElement: 'mountain'},
    {...objective, tick: 125, monster: 'baron', creditedSide: 'red'}] });
  const live = tacticalStats(sample,126);
  expect(live.teams.map(team => team.rows.length)).toEqual([5,5]);
  expect(live.teams[0]!.rows[0]).toMatchObject({id:'B1', damage:16, cs:25, gold:1200, share:16/30*100});
  expect(live.teams[1]!.rows.every(r=>r.share===0)).toBe(true);
  expect(live).toMatchObject({estimated:false, terrain:'mountain', dragons:{blue:1,red:0}, soul:{blue:'mountain'}, buffs:{baron:{side:'red',ticks:3599}}});
  expect(tacticalStats(sample,0)).toMatchObject({buffs:{},soul:{},dragons:{blue:0,red:0}});
  expect(tacticalStats(sample,3725).buffs.baron).toBeUndefined();
});

it('dispatches the highest priority forward cue once, suppressing seeks, rewind, pauses and 8x', () => {
  const kill = index.kills[0]!;
  const track = new BroadcastAudioTrack(new ReplayIndex({ ...replay, highlights: [], events: [
    {...kill,tick:190,killer:'B2',victim:'R1'}, {...kill,tick:191,killer:'B3',victim:'R2'},
    {...kill,tick:192,killer:'B1',victim:'R3'}, {...kill,tick:200,killer:'B1',victim:'R4',bountyGold:0},
    {...kill,tick:201,killer:'B1',victim:'R5'},
  ] }));
  expect(new ArenaAudio().muted).toBe(true);
  expect(track.advance(199.5,200,1,1000)).toBe('multi_kill');
  expect(track.advance(200,200.8,1,1016)).toBeUndefined();
  expect(track.advance(200.8,201,1,1032)).toBe('ace');
  for (const [from,to,speed] of [[201,100,1],[199,201,8],[201,201,1],[0,201,1]] as const)
    expect(track.advance(from,to,speed,1800)).toBeUndefined();
  track.seek(2000);
  expect(track.advance(199,200,1,2016)).toBeUndefined();
  expect(track.advance(199,200,1,2500)).toBe('multi_kill');
  const end = replay.header.durationTicks;
  expect(track.advance(end-1,end,1,3000)).toBe('victory');
});

it('resets the instanced finale shards on rewind and reuses the same buffers on replay', () => {
  const fx = new TacticalCommsFx(), champions = bySeat(() => CATALOG[0]!);
  const sample = new ReplayIndex({ ...replay, events: [], entities: [] });
  const draw = (seconds?: number) => fx.update(sample,0,[],champions,[],[],seconds === undefined ? undefined :
    { position:{x:1200,y:1200},side:'blue',seconds });
  const total = () => fx.root.children.reduce((n,o) => n+(o as InstancedMesh).count,0);
  try {
    draw(.3); expect(total()).toBe(44);
    draw(2); expect(total()).toBe(0);
    draw(); expect(total()).toBe(0);
    draw(.3); expect(total()).toBe(44);
  } finally { fx.dispose(); }
});

it('maps objective claims, terrain changes and turret destruction to distinct cues and throttles repeated contracts', () => {
  const objective = index.objectives[0]!, tower = index.structures.find(e => e.kind === 'structure_destroyed')!;
  const lock = index.tactics.find(e => e.kind === 'contract_locked')!;
  const track = new BroadcastAudioTrack(new ReplayIndex({ ...replay, highlights: [], events: [
    { ...lock, tick: 3 }, { ...lock, tick: 4 }, { ...tower, structureId: 'blue-top-outer', tick: 5 },
    { ...objective, tick: 6, monster: 'elemental_dragon', riftElement: undefined },
    { ...objective, tick: 7, monster: 'baron', riftElement: undefined },
    { ...objective, tick: 8, monster: 'elemental_dragon', riftElement: 'cloud' },
    { ...index.kills[0]!, tick: 9, bountyGold: 0 },
  ] }));
  expect(track.advance(2,3,1,1000)).toBe('contract');
  expect(track.advance(3,4,1,1050)).toBeUndefined();
  expect(track.advance(4,5,1,1100)).toBe('first_tower');
  expect(track.advance(5,6,1,2000)).toBe('dragon');
  expect(track.advance(6,7,1,3000)).toBe('baron');
  expect(track.advance(7,8,1,4000)).toBe('rift_shift');
  expect(track.advance(8,9,1,5000)).toBe('kill');
});
