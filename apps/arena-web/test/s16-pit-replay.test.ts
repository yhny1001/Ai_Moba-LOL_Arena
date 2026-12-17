import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ECONOMY_SAMPLE_INTERVAL_TICKS, REPLAY_FRAME_ENCODING_V2, RIFT_MAP_SPEC, SEAT_IDS,
  encodeReplayChunk, packMatchReplay, type MatchReplayPackage, type ReplayEvent, type ReplayFrameChange } from '@arena/protocol';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { Scoreboard } from '../src/hud/BroadcastHud.js';
import { announcementTrack } from '../src/hud/announcer.js';
import { matchReport, serializeMatchReportJson } from '../src/hud/matchReport.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { unpackStageReplay } from '../src/services/stageReplay.js';
import { CombatCues } from '../src/stage/combatCues.js';

const pit = RIFT_MAP_SPEC.pits.baron;
const duration = 24001;
const heroState = { ...pit.center, hp: 900, mana: 100, shield: 0, headingDeg: 0, pose: 'idle' as const };

function replay(individual: boolean, contested = false) {
  const bugs = individual ? pit.voidgrubs : [{ id: 'voidgrubs', position: pit.center }];
  const kills = individual ? [10000, 10100, 10200] : [6100, 8100];
  const grubDeaths = contested ? [17700, 17700, 17900] : kills;
  const heraldSpawn = individual ? 18000 : 9600;
  const entities: MatchReplayPackage['entities'] = [...SEAT_IDS.map(seatId => ({ kind: 'hero' as const, id: seatId, seatId })),
    ...bugs.map(b => ({ id: b.id, campId: b.id, kind: 'monster' as const, monsterKind: 'voidgrubs' as const,
      ...(individual && { healthGrowth: [{tick:9600,maxHp:2269},{tick:9800,maxHp:2464}] }) })),
    ...(['herald','baron'] as const).map(id => ({id, kind:'monster' as const, monsterKind:id, campId:id}))];
  const events: ReplayEvent[] = contested ? [] : kills.map((tick, i) => ({
    kind:'epic_objective', monster:'voidgrubs', creditedSide: i === 1 ? 'red' : 'blue', slayer: i === 1 ? 'R2' : 'B2',
    stolen:i === 1, tick, position: bugs[individual ? i : 0]!.position, ...(individual && { monsterId: bugs[i]!.id }),
  }));
  if (individual && !contested) events.splice(0, 0, {kind:'cast',seatId:'B3',slot:'Q',targetId:bugs[1]!.id,tick:9999,position:pit.center});
  const chunks = [];
  for (let start = 0; start <= duration; start += 400) {
    const ticks: ReplayFrameChange[][] = [];
    for (let tick = start; tick < Math.min(duration + 1, start + 400); tick++) {
      const key = tick === start;
      const changes: ReplayFrameChange[] = key ? SEAT_IDS.map((_,entity) => ({kind:'spawn',entity,state:heroState})) : [];
      function life(entity: number, from: number, to: number, position = pit.center) {
        if (tick >= from && tick < to && (key || tick === from))
          changes.push({kind:'spawn',entity,state:{...heroState,...position}});
        else if (tick === to && !key) changes.push({kind:'remove',entity});
      }
      if (individual) bugs.forEach((g,i) => life(10+i,9600,grubDeaths[i]!,g.position));
      else { life(10,6000,6100); life(10,7900,8100); }
      life(10+bugs.length,heraldSpawn,individual ? 23900 : 24000); life(11+bugs.length,24000,Infinity);
      ticks.push(changes);
    }
    chunks.push(encodeReplayChunk(start,ticks,REPLAY_FRAME_ENCODING_V2));
  }
  const pkg: MatchReplayPackage = {header:{...createDemoReplay(undefined,1,{durationTicks:200}).header,durationTicks:duration},
    entities, events, frames:{ encoding:REPLAY_FRAME_ENCODING_V2, chunks }, highlights:[],
    economySamples:Array.from({length:1+Math.floor(duration/ECONOMY_SAMPLE_INTERVAL_TICKS)},(_,i) =>
      ({tick:i*ECONOMY_SAMPLE_INTERVAL_TICKS,goldDiff:0,experienceDiff:0}))};
  const {manifest,frameData} = packMatchReplay(pkg);
  return new ReplayIndex(unpackStageReplay(manifest,frameData));
}

it('loads independently recorded grub lives, keeps the pit alive through two kills and reports a 2:1 split and steal', () => {
  const index = replay(true);
  expect(index.baronPit(0)).toEqual({kind:'voidgrubs',spawn:9600});
  for (const [t, count] of [[9600,3],[10000,2],[10100,1],[10200,0]] as const) {
    const frame = index.frame(t);
    expect(pit.voidgrubs.filter(g => frame[index.ids.get(g.id)!]?.hp)).toHaveLength(count);
    expect(index.baronPit(t)).toEqual(count ? {kind:'voidgrubs',spawn:t} : {kind:'herald',spawn:18000});
  }
  expect(index.baronPit(18000)).toEqual({kind:'herald',spawn:18000});
  expect(index.baronPit(23900)).toEqual({kind:'baron',spawn:24000});
  const cues = new CombatCues(index);
  expect(cues.objectiveMaxHp(10, 9900, 900)).toBe(2464);
  expect(cues.objectiveMaxHp(10, 9650, 900)).toBe(2269);
  expect(index.monsterTracks.filter(m => m.monsterKind==='voidgrubs').map(m => m.home)).toEqual(pit.voidgrubs.map(g => g.position));
  const board = renderToStaticMarkup(createElement(Scoreboard,{index,t:10200,score:index.score(10200)}));
  expect(board).toContain('巢虫 2'); expect(board).toContain('巢虫 1'); expect(board).toContain('峡谷先锋');
  const rows = announcementTrack(index.replay);
  expect(rows.map(row => row.tag)).toEqual(['VOIDGRUBS SLAIN','OBJECTIVE STOLEN','VOIDGRUBS SLAIN']);
  expect(rows[1]?.detail).toContain('抢下一只虚空巢虫');
  const report = matchReport(index), score = JSON.parse(serializeMatchReportJson(report, index.replay)).score;
  expect([score.blue.voidgrubs,score.red.voidgrubs]).toEqual([2,1]);
  expect(report.rows.find(r => r.id==='B3')?.objectives).toBe(0); // B3 hit a different grub.
});

it('keeps a contested survivor on the HUD until 14:55 and does not count retirement as a kill', () => {
  const index = replay(true,true);
  expect(index.baronPit(17899)).toEqual({kind:'voidgrubs',spawn:17899});
  expect(index.baronPit(17900)).toEqual({kind:'herald',spawn:18000});
  expect(index.objectives).toHaveLength(0);
});

it('loads a legacy brood, times its second spawn, and switches to the original 8:00 Herald', () => {
  const index = replay(false);
  expect(index.singleGrubs).toBe(false);
  expect(index.baronPit(1000)).toEqual({kind:'voidgrubs',spawn:6000});
  expect(index.baronPit(6001)).toEqual({kind:'voidgrubs',spawn:6001});
  expect(index.baronPit(6200)).toEqual({kind:'voidgrubs',spawn:7900});
  expect(index.baronPit(8000)).toEqual({kind:'voidgrubs',spawn:8000});
  expect(index.baronPit(8100)).toEqual({kind:'herald',spawn:9600});
  expect(index.baronPit(9600)).toEqual({kind:'herald',spawn:9600});
  expect(announcementTrack(index.replay)[0]).toMatchObject({icon:'obj_herald',title:'虚空巢虫'});
});
