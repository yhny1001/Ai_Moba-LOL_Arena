// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArenaAudio, BroadcastAudioTrack } from '../src/stage/audio.js';
import { audioAssetUrl, bedCues, bgmCues, combatCues, voiceCues, type AudioAsset, type CombatCue, type CombatSpatial } from '../src/stage/audioContracts.js';
import { designedCues, synthesizeCue } from '../src/stage/designedSound.js';
import { MockBuffer, MockContext, type Source } from './webAudioMock.js';
import { procedural, spatialMix } from '../src/stage/soundscape.js';
import { AudioMixer } from '../src/hud/AudioMixer.js';
import type { Announcement } from '../src/hud/announcer.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';

const center: CombatSpatial = { ndcX: 0, ndcY: 0, inFront: true, cameraDist: 13, cameraMode: 'follow' };
const margin = new Set<CombatCue>(['ult_cast','ult_impact','turret_shot','kill_drop', ...combatCues.filter(c => c.startsWith('summoner_'))]);
const allAssets: AudioAsset[] = [...bedCues, ...voiceCues, ...combatCues, 'contract_ping'];
const elements = ['infernal', 'ocean', 'mountain', 'cloud', 'hextech', 'chemtech'] as const;

const engines: ArenaAudio[] = [];
function makeAudio() { const sound = new ArenaAudio(); engines.push(sound); return sound; }
async function startAudio() {
  const sound = makeAudio(); sound.toggle(); await Promise.resolve();
  return { sound, ctx: MockContext.latest };
}
beforeEach(() => {
  vi.stubGlobal('AudioContext', MockContext);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
});
afterEach(() => {
  for (const sound of engines.splice(0)) sound.dispose();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('projected combat', () => {
  it.each(combatCues)('gates both axes and every edge class for %s', cue => {
    for (const axis of ['ndcX', 'ndcY'] as const) for (const sign of [-1, 1]) {
      const at = (v: number) => spatialMix(cue, { ...center, [axis]: sign*v }).gain;
      expect(at(1.05)).toBe(1);
      expect(at(1.050001)).toBeCloseTo(margin.has(cue) ? .249999 : 0, 5);
      expect(at(1.20)).toBeCloseTo(margin.has(cue) ? .125 : 0, 8);
      expect(at(1.35)).toBe(0);
      expect(at(1.351)).toBe(0);
    }
    expect(spatialMix(cue,{...center,inFront:false}).gain).toBe(0);
    expect(spatialMix(cue,undefined).gain).toBe(0);
  });
  it('applies the two zoom thresholds, aerial exceptions, stereo pan and invalid projections', () => {
    for (const [cameraDist, gain] of [[12,1],[13,1],[17.5,.86],[22,.72],[22.01,.3]] as const)
      expect(spatialMix('ult_impact',{...center,cameraDist}).gain).toBeCloseTo(gain);
    for (const view of [{...center,cameraMode:'aerial' as const},{...center,cameraDist:23}]) {
      for (const cue of ['aa_melee','aa_ranged','gold_coin','skill_cast'] as const) expect(spatialMix(cue,view).gain).toBe(0);
      for (const cue of ['ult_cast','ult_impact','turret_fall','kill_drop'] as const) expect(spatialMix(cue,view).gain).toBe(.30);
      expect(spatialMix('skill_hit',view).gain).toBe(.20);
    }
    expect(spatialMix('ult_cast',{...center,ndcX:1.2,cameraDist:17.5})).toMatchObject({gain:expect.closeTo(.125*.86),pan:.7});
    for (const [x, pan] of [[-1.2,-.7],[-.5,-.325],[0,0],[.6,.39]] as const)
      expect(spatialMix('kill_drop',{...center,ndcX:x}).pan).toBeCloseTo(pan);
    for (const invalid of [{ndcY:NaN},{ndcX:Infinity},{cameraDist:NaN},{cameraDist:-1}])
      expect(spatialMix('ult_cast',{...center,...invalid}).gain).toBe(0);
  });
  it('allocates zero nodes or heat for rejected events, even after stopping all beds', async () => {
    const {sound,ctx} = await startAudio(); sound.silence();
    const count = ctx.nodes.length;
    for (const cue of combatCues) {
      expect(sound.playCombat(cue,{...center,inFront:false})).toBe(false);
      expect(sound.playCombat(cue,{...center,ndcY:-1.36})).toBe(false);
      if (!margin.has(cue)) expect(sound.playCombat(cue,{...center,ndcX:1.06})).toBe(false);
    }
    for (const cue of ['aa_melee','aa_ranged','skill_cast','gold_coin'] as const)
      expect(sound.playCombat(cue,{...center,cameraMode:'aerial'})).toBe(false);
    sound.sound('ult_impact',{...center,inFront:false});
    sound.sound('kill');
    sound.sound('kill',{...center,ndcX:1.4});
    // Runtime dispatch from plain JavaScript must also fail closed for missing projections.
    Reflect.apply(sound.sound, sound, ['ult_impact']);
    Reflect.apply(sound.playGlobal, sound, ['kill_drop']);
    sound.triggerHitstopDuck(130,{...center,ndcX:2});
    expect(ctx.nodes).toHaveLength(count);
    expect(ctx.createStereoPanner).not.toHaveBeenCalled();
  });
  it('uses the projected gain/pan on the actual source and tolerates a missing stereo panner', async () => {
    const {sound,ctx} = await startAudio();
    sound.playCombat('kill_drop',{...center,ndcX:-1.20,cameraDist:17.5});
    const trim = ctx.sources.at(-1)!.destination!;
    expect(trim.gain.value).toBeCloseTo(.125*.86);
    expect(trim.destination!.pan.value).toBe(-.7);
    Object.defineProperty(ctx,'createStereoPanner',{value:undefined});
    expect(sound.playCombat('aa_melee',center)).toBe(true);
  });
  it.each([['aa_melee',2,.075],['skill_cast',4,.060],['skill_hit',3,.065]] as const)('enforces the spacing and active voice cap for %s', async (cue,max,period) => {
    const {sound,ctx} = await startAudio();
    expect(sound.playCombat(cue,center)).toBe(true);
    ctx.currentTime = period - .0001;
    expect(sound.playCombat(cue,center)).toBe(false);
    for (let i = 1; i < max; i++) { ctx.currentTime = i*period; expect(sound.playCombat(cue,center)).toBe(true); }
    ctx.currentTime = max*period;
    const count = ctx.nodes.length;
    expect(sound.playCombat(cue,center)).toBe(false);
    expect(ctx.nodes).toHaveLength(count);
    for (const important of ['ult_cast','summoner_flash','kill_drop'] as const) expect(sound.playCombat(important,center)).toBe(true);
    ctx.sources.find(s => !s.loop)!.onended!();
    expect(sound.playCombat(cue,center)).toBe(true);
  });
  it('reserves priority slots and steals the oldest only within the same group', async () => {
    const {sound,ctx} = await startAudio();
    sound.playCombat('aa_melee',center); const aa = ctx.sources.at(-1)!;
    sound.playCombat('ult_cast',center); const first = ctx.sources.at(-1)!;
    sound.playCombat('ult_impact',center);
    sound.playCombat('summoner_flash',center); const flash = ctx.sources.at(-1)!;
    expect(sound.playCombat('ult_impact',center)).toBe(true);
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(aa.stop).not.toHaveBeenCalled(); expect(flash.stop).not.toHaveBeenCalled();
  });
  it.each([
    ['aa_melee', 1], ['aa_ranged', 1], ['skill_cast', 1], ['skill_hit', .88],
    ['crit_impact', .88], ['turret_shot', .88], ['gold_coin', 1],
  ] as const)('varies %s within its pitch and gain bounds on top of the spatial mix and slow motion', async (cue, slowRate) => {
    const {sound,ctx} = await startAudio();
    const view = {...center, ndcX: -.5, cameraDist: 17.5};
    function volley(speed: number, baseRate: number) {
      sound.onSeek();
      sound.setPlaybackState(speed);
      return Array.from({length: 24}, () => {
        ctx.currentTime += .25;
        expect(sound.playCombat(cue, view)).toBe(true);
        const source = ctx.sources.at(-1)!, trim = source.destination!;
        const rate = source.playbackRate.value, gain = trim.gain.value;
        expect(rate).toBeGreaterThanOrEqual(baseRate*.93); expect(rate).toBeLessThanOrEqual(baseRate*1.07);
        expect(gain).toBeGreaterThanOrEqual(.86*.92); expect(gain).toBeLessThanOrEqual(.86*1.05);
        expect(trim.destination!.pan.value).toBeCloseTo(-.325);
        source.onended!();
        return {rate, gain};
      });
    }
    const normal = volley(1, 1), slow = volley(.5, slowRate);
    expect(new Set(normal.map(s => s.rate)).size).toBeGreaterThan(1);
    expect(new Set(normal.map(s => s.gain)).size).toBeGreaterThan(1);
    slow.forEach((s, i) => {
      expect(s.rate).toBeCloseTo(normal[i]!.rate * slowRate, 12);
      expect(s.gain).toBe(normal[i]!.gain);
    });
  });
  it('keeps ultimates, kill drops and the nexus at their authored pitch and gain at each speed', async () => {
    const {sound,ctx} = await startAudio();
    for (const speed of [1, .5]) {
      sound.setPlaybackState(speed);
      for (const cue of ['ult_cast', 'ult_impact', 'kill_drop', 'nexus_explode'] as const) {
        for (let i = 0; i < 3; i++) {
          ctx.currentTime += .25;
          expect(sound.playCombat(cue, center)).toBe(true);
          const source = ctx.sources.at(-1)!;
          expect(source.playbackRate.value).toBe(speed === 1 ? 1 : .88);
          expect(source.destination!.gain.value).toBe(1);
          source.onended!();
        }
      }
    }
  });
});

describe('broadcast mixer and asset lifecycle', () => {
  it('routes every shipped asset and immediately sounds its distinct procedural buffer with failed fetches', async () => {
    const {sound,ctx} = await startAudio();
    const buffers = new Set<MockBuffer>();
    const audible = (s: Source) => { expect(s.buffer!.data.some(v => Math.abs(v) > .015)).toBe(true); buffers.add(s.buffer!); };
    expect(ctx.sources.filter(s => s.loop)).toHaveLength(4);
    for (const bed of ctx.sources) audible(bed);
    const scores = ctx.sources.slice(0, 2).map(s => s.buffer!);
    for (const phase of ['mid', 'late'] as const) {
      sound.setMatchPhase(phase);
      const bed = ctx.sources.at(-1)!;
      audible(bed);
      for (const other of scores)
        expect(bed.buffer!.data.some((v, i) => Math.abs(v - other.data[i]!) > .1)).toBe(true);
      scores.push(bed.buffer!);
    }
    for (const element of elements) { sound.setRiftElement(element); audible(ctx.sources.at(-1)!); }
    for (const cue of combatCues) {
      ctx.currentTime += 2;
      expect(sound.playCombat(cue,center)).toBe(true);
      const source = ctx.sources.at(-1)!; audible(source); source.onended!();
    }
    const pans = ctx.createStereoPanner.mock.calls.length;
    const motifs = new Set<string>();
    for (const cue of [...voiceCues,'contract_ping'] as const) {
      sound.playGlobal(cue); const source = ctx.sources.at(-1)!; audible(source); source.onended!();
      expect(source.playbackRate.value).toBe(1);
      if (cue !== 'contract_ping') motifs.add(source.buffer!.data.filter((_, i) => i % 311 === 0).join(','));
    }
    expect(motifs.size).toBe(voiceCues.length);
    expect(ctx.createStereoPanner).toHaveBeenCalledTimes(pans);
    expect(buffers.size).toBe(allAssets.length);
    for (const cue of bgmCues) expect(audioAssetUrl(cue)).toBe(`/assets/audio/bgm/${cue}.mp3`);
    for (const cue of allAssets) {
      const url = audioAssetUrl(cue);
      expect(readFileSync(new URL('../public' + url,import.meta.url)).length).toBeGreaterThan(1000);
    }
  });
  it('preloads the selected lineup and plays its decoded signature MP3 on the first cast', async () => {
    const fetchFile = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
    vi.stubGlobal('fetch', fetchFile);
    const sound = makeAudio();
    sound.prepareCombat(['sig_ashe_arrow', 'sig_ashe_arrow']);
    sound.toggle();
    const ctx = MockContext.latest;
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledTimes(allAssets.length + 1));
    expect(sound.playCombat('sig_ashe_arrow', center)).toBe(true);
    expect(ctx.sources.at(-1)!.buffer?.duration).toBe(2);
    expect(fetchFile).toHaveBeenCalledWith(audioAssetUrl('sig_ashe_arrow'), expect.anything());
    expect(fetchFile).not.toHaveBeenCalledWith(audioAssetUrl('sig_jinx_rocket'), expect.anything());
  });
  it('crossfades phase-aligned beds after decode without replaying late one-shots', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const fetchFile = vi.fn(async () => { await gate; return { ok:true, arrayBuffer:async () => new ArrayBuffer(4) }; });
    vi.stubGlobal('fetch', fetchFile);
    const {sound,ctx} = await startAudio(); sound.playGlobal('first_blood');
    ctx.currentTime = .75;
    sound.setMatchPhase('mid');
    const firstBeds = ctx.sources.filter(s => s.loop);
    expect(firstBeds).toHaveLength(5);
    const midLevel = firstBeds.at(-1)!.destination!.destination!;
    ctx.currentTime = 3.25; release();
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledTimes(allAssets.length));
    const beds = ctx.sources.filter(s => s.loop);
    expect(beds).toHaveLength(10);
    for (const s of firstBeds) expect(s.stop).toHaveBeenCalledOnce();
    for (const s of beds.slice(5)) expect(s.start).toHaveBeenCalledWith(3.25,1.25);
    expect(beds.slice(5).some(s => s.destination!.destination === midLevel)).toBe(true);
    expect(midLevel.gain.targets.at(-1)).toEqual([1, .75, .35]);
    expect(ctx.sources.filter(s => !s.loop)).toHaveLength(1);
    sound.playGlobal('first_blood');
    expect(ctx.sources.at(-2)!.buffer?.duration).toBe(2); // The following source is the global musical accent.
    sound.setMatchPhase('late');
    const late = ctx.sources.at(-1)!;
    expect(late.loop).toBe(true);
    expect(late.buffer?.duration).toBe(2);
    expect(late.start).toHaveBeenCalledWith(3.25, 1.25);
    expect(new Set(vi.mocked(fetch).mock.calls.map(([url]) => url))).toEqual(new Set(allAssets.map(audioAssetUrl)));
  });
  it('crossfades each rift element, including reversals mid-fade, without restarting the bed clocks', async () => {
    const {sound,ctx} = await startAudio();
    const [, , wind, river] = ctx.sources;
    const level = (bed: Source) => bed.destination!.destination!.gain;
    const bus = wind!.destination!.destination!.destination;
    const climates: Source[] = [];
    for (const element of elements) {
      ctx.currentTime += .25;
      sound.setRiftElement(element);
      const bed = ctx.sources.at(-1)!;
      climates.push(bed);
      expect(bed.loop).toBe(true);
      expect(bed.destination!.destination!.destination).toBe(bus);
      expect(bed.start).toHaveBeenCalledWith(ctx.currentTime, ctx.currentTime % bed.buffer!.duration);
      for (const source of [wind!, river!, ...climates])
        expect(level(source).targets.at(-1)).toEqual([source === bed ? .80 : 0, ctx.currentTime, .5]);
      const count = level(bed).targets.length;
      sound.setRiftElement(element);
      expect(level(bed).targets).toHaveLength(count);
    }
    sound.onSeek();
    sound.setRiftElement();
    expect(level(wind!).targets.at(-1)).toEqual([.66, ctx.currentTime, .5]);
    expect(level(river!).targets.at(-1)).toEqual([.45, ctx.currentTime, .5]);
    for (const bed of climates) expect(level(bed).targets.at(-1)).toEqual([0, ctx.currentTime, .5]);
    sound.setRiftElement('infernal');
    expect(level(climates[0]!).targets.at(-1)?.[0]).toBe(.80);
    expect(ctx.sources).toHaveLength(4 + elements.length);
    for (const bed of ctx.sources) { expect(bed.stop).not.toHaveBeenCalled(); expect(bed.start).toHaveBeenCalledOnce(); }
  });
  it('starts on the selected climate after a muted seek and keeps its fade when the recording decodes', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal('fetch', async () => { await gate; return {ok: true, arrayBuffer: async () => new ArrayBuffer(4)}; });
    const sound = makeAudio();
    sound.setRiftElement('ocean'); sound.toggle(); await Promise.resolve();
    const ctx = MockContext.latest, ocean = ctx.sources.at(-1)!;
    const level = ocean.destination!.destination!;
    expect(level.gain.targets.at(-1)?.[0]).toBe(.80);
    expect(ctx.sources[2]!.destination!.destination!.gain.targets.at(-1)?.[0]).toBe(0);
    ctx.currentTime = 3.25;
    sound.setRiftElement(); release();
    await vi.waitFor(() => expect(ocean.stop).toHaveBeenCalledOnce());
    const replacement = ctx.sources.find(s => s !== ocean && s.destination!.destination === level)!;
    expect(replacement.start).toHaveBeenCalledWith(3.25, 1.25);
    expect(level.gain.targets.at(-1)).toEqual([0, 3.25, .5]);
    sound.setRiftElement('ocean');
    expect(replacement.start).toHaveBeenCalledOnce();
    expect(level.gain.targets.at(-1)?.[0]).toBe(.80);
  });
  it('discards pending decode on disposal, including across reusing the instance', async () => {
    let complete!: (buffer: MockBuffer) => void;
    vi.stubGlobal('fetch', async () => ({ ok:true, arrayBuffer:async () => new ArrayBuffer(4) }));
    const sound = makeAudio(); sound.toggle(); const old = MockContext.latest;
    old.decodeAudioData.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    await vi.waitFor(() => expect(old.decodeAudioData).toHaveBeenCalled());
    sound.dispose(); const count = old.sources.length;
    vi.stubGlobal('fetch',async () => ({ok:false}));
    sound.toggle(); await Promise.resolve(); complete(new MockBuffer(4,2)); await Promise.resolve();
    expect(old.sources).toHaveLength(count);
    expect(MockContext.latest.sources.filter(s => s.loop)).toHaveLength(4);
    expect(old.close).toHaveBeenCalledOnce();
  });
  it('drives score intensity from the inner frame, independent of the SFX fader, and schedules decay', async () => {
    const {sound,ctx} = await startAudio();
    const calm = ctx.sources[0]!.destination!.destination!.gain, fight = ctx.sources[1]!.destination!.destination!.gain;
    const calls = fight.targets.length;
    sound.playCombat('ult_cast',{...center,ndcX:1.20});
    sound.playCombat('ult_cast',{...center,ndcX:1.40});
    expect(fight.targets).toHaveLength(calls);
    sound.setChannelMuted('sfx',true);
    expect(sound.playCombat('skill_cast',center)).toBe(false);
    expect(fight.targets.at(-2)![0]).toBeGreaterThan(0);
    expect(fight.targets.at(-1)![0]).toBe(0);
    for (const [intensity, early, late] of [[0, 1, 0], [.5, Math.SQRT1_2, Math.SQRT1_2], [1, 0, 1]] as const) {
      sound.setTeamfightIntensity(intensity);
      expect(calm.targets.at(-1)![0]).toBeCloseTo(early);
      expect(fight.targets.at(-1)![0]).toBeCloseTo(late);
    }
  });
  it('suspends sources and the fight hold for a paused replay and disconnects outstanding nodes on teardown', async () => {
    const { sound, ctx } = await startAudio();
    const fight = ctx.sources[1]!.destination!.destination!.gain;
    sound.setTeamfightIntensity(.8);
    sound.playGlobal('dragon');
    sound.playCombat('skill_hit', center);
    ctx.currentTime = 2;
    const changes = fight.targets.length, sources = ctx.sources.length;
    sound.setPlaybackState(1, false, false);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    expect(ctx.state).toBe('suspended');
    sound.setTeamfightIntensity(1);
    sound.playGlobal('ace');
    expect(fight.targets).toHaveLength(changes);
    expect(ctx.sources).toHaveLength(sources);
    sound.setPlaybackState(1, false, true);
    await Promise.resolve();
    ctx.currentTime = 4.49;
    sound.setTeamfightIntensity(0);
    expect(fight.targets).toHaveLength(changes);
    ctx.currentTime = 4.5;
    sound.setTeamfightIntensity(0);
    expect(fight.targets.at(-1)).toEqual([0, 4.5, .85]);
    sound.onSeek();
    sound.silence();
    for (const source of ctx.sources) {
      expect(source.disconnect).toHaveBeenCalledOnce();
      expect(source.onended).toBeNull();
    }
  });
  it('drains the queued victory line and the final impact before suspending the audio clock', async () => {
    const { sound, ctx } = await startAudio();
    sound.playGlobal('ace');
    const ace = ctx.sources.at(-1)!;
    sound.playGlobal('victory');
    sound.playCombat('nexus_explode', center);
    const impact = ctx.sources.at(-1)!;
    sound.finishPlayback();
    expect(ctx.state).toBe('running');
    ace.onended!();
    const victory = ctx.sources.at(-1)!;
    expect(victory).not.toBe(impact);
    expect(victory.start).toHaveBeenCalledOnce();
    impact.onended!();
    expect(ctx.suspend).not.toHaveBeenCalled();
    victory.onended!();
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });
  it('cancels the victory tail on seek and keeps a restarted replay running', async () => {
    const { sound, ctx } = await startAudio();
    sound.playGlobal('victory');
    const victory = ctx.sources.at(-1)!;
    sound.finishPlayback();
    sound.onSeek();
    expect(victory.stop).toHaveBeenCalledOnce();
    expect(ctx.state).toBe('suspended');
    sound.setPlaybackState(1, false, true);
    victory.onended!();
    expect(ctx.state).toBe('running');
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });
  it('holds the fight peak across a lull, releases into the selected phase and clears the hold on seek', async () => {
    const { sound, ctx } = await startAudio();
    const level = (s: Source) => s.destination!.destination!.gain.targets.at(-1);
    const [calm, fight] = ctx.sources;
    const peak = .9, fightMix = Math.sin(peak * Math.PI / 2), baseMix = Math.sin((1 - peak) * Math.PI / 2);
    sound.setTeamfightIntensity(.6);
    ctx.currentTime = 1;
    sound.setTeamfightIntensity(peak);
    expect(level(fight!)).toEqual([fightMix, 1, .24]);
    expect(level(calm!)).toEqual([baseMix, 1, .24]);
    ctx.currentTime = 2;
    sound.setTeamfightIntensity(.45); // Refresh the hold even on the falling edge.
    ctx.currentTime = 4;
    sound.setTeamfightIntensity(0);
    sound.setMatchPhase('mid');
    const mid = ctx.sources.at(-1)!;
    expect(level(fight!)).toEqual([fightMix, 1, .24]);
    expect(level(mid)).toEqual([baseMix, 4, .35]);
    expect(level(calm!)).toEqual([0, 4, .35]);
    ctx.currentTime = 6.499;
    sound.setTeamfightIntensity(0);
    expect(level(fight!)).toEqual([fightMix, 1, .24]);
    ctx.currentTime = 6.5;
    sound.setTeamfightIntensity(0);
    expect(level(fight!)).toEqual([0, 6.5, .85]);
    expect(level(mid)).toEqual([1, 6.5, .85]);
    ctx.currentTime = 10;
    sound.setTeamfightIntensity(1);
    ctx.currentTime = 10.1;
    sound.onSeek();
    sound.setTeamfightIntensity(0);
    expect(level(fight!)?.slice(0, 2)).toEqual([0, 10.1]);
    expect(level(mid)?.slice(0, 2)).toEqual([1, 10.1]);
    ctx.currentTime = 10.2;
    sound.setTeamfightIntensity(.3);
    ctx.currentTime = 10.3;
    sound.setTeamfightIntensity(0);
    expect(level(fight!)).toEqual([0, 10.3, .85]); // The old peak cannot hold this sub-threshold attack.
  });
  it('ducks only the music/effects for speech and leaves an independent hitstop envelope', async () => {
    const {sound,ctx} = await startAudio();
    const bgmBus = ctx.sources[0]!.destination!.destination!.destination!;
    const filter = bgmBus.destination!, hitstop = filter.destination!, bgmDuck = hitstop.destination!;
    sound.playCombat('skill_hit',center);
    const sfxBus = ctx.sources.at(-1)!.destination!.destination!.destination!;
    sound.playGlobal('victory'); const voice = ctx.sources.at(-1)!;
    expect(bgmDuck.gain.targets.at(-1)?.[0]).toBe(.6);
    expect(sfxBus.destination!.gain.targets.at(-1)?.[0]).toBe(.8);
    const count = ctx.sources.length;
    sound.triggerHitstopDuck(200);
    expect(ctx.sources).toHaveLength(count); // No unprojected kill impact.
    expect(hitstop.gain.targets.slice(-2).map(t => t.slice(0,2))).toEqual([[.36,0],[1,.2]]);
    expect(filter.frequency.targets.at(-2)?.[0]).toBe(280);
    sound.triggerHitstopDuck(140,{...center,ndcX:.5});
    expect(ctx.sources).toHaveLength(count);
    voice.onended!();
    expect(bgmDuck.gain.targets.at(-1)?.[0]).toBe(1);
    expect(sfxBus.destination!.gain.targets.at(-1)?.[0]).toBe(1);
    expect(hitstop.gain.targets.at(-1)?.[1]).toBe(.14);
  });
  it('suppresses active and future transients across fast-forward, pause and scrubbing, and weights slow impacts', async () => {
    const {sound,ctx} = await startAudio(); sound.playGlobal('dragon'); const line = ctx.sources.at(-1)!;
    sound.playCombat('skill_hit',center); const hit = ctx.sources.at(-1)!;
    for (const [speed,scrub] of [[8,false],[16,false],[1,true],[0,false]] as const) {
      sound.setPlaybackState(speed,scrub); const count = ctx.nodes.length;
      expect(sound.playCombat('ult_cast',center)).toBe(false); sound.playGlobal('ace'); sound.triggerHitstopDuck(80,center);
      expect(ctx.nodes).toHaveLength(count);
    }
    expect(line.stop).toHaveBeenCalledOnce(); expect(hit.stop).toHaveBeenCalledOnce();
    sound.setPlaybackState(.5); sound.playCombat('ult_cast',center);
    expect(ctx.sources.at(-1)!.playbackRate.value).toBe(.88);
    sound.playCombat('aa_ranged',center); expect(ctx.sources.at(-1)!.playbackRate.value).toBeGreaterThanOrEqual(.93);
    sound.setPlaybackState(1); sound.playCombat('kill_drop',center); expect(ctx.sources.at(-1)!.playbackRate.value).toBe(1);
  });
  it('arms on demand, retries browser unlock, and respects explicit mute and disposal', async () => {
    const sound = makeAudio(), target = document.createElement('div');
    sound.armAutoUnlock(target);
    expect(sound.getSnapshot()).toMatchObject({ muted:true,status:'armed' });
    target.dispatchEvent(new KeyboardEvent('keydown',{key:'m'})); expect(sound.muted).toBe(true);
    target.dispatchEvent(new PointerEvent('pointerdown')); await Promise.resolve();
    const ctx = MockContext.latest;
    expect(sound.getSnapshot()).toMatchObject({ muted:false,status:'playing' });
    ctx.state = 'suspended'; ctx.onstatechange?.();
    expect(sound.getSnapshot().status).toBe('armed');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'k'})); await Promise.resolve();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    sound.muted = true; sound.armAutoUnlock(target);
    target.dispatchEvent(new PointerEvent('pointerdown')); expect(sound.muted).toBe(true);
    expect(sound.toggle()).toBe(false);
    sound.dispose(); target.dispatchEvent(new PointerEvent('pointerdown'));
    expect(sound.getSnapshot()).toMatchObject({ muted:true,status:'locked' });
  });
  it('handles browsers without Web Audio without entering a false playing state', () => {
    vi.stubGlobal('AudioContext', undefined);
    const sound = makeAudio(); expect(sound.toggle()).toBe(true);
    expect(sound.getSnapshot().status).toBe('unavailable');
    expect(sound.playCombat('kill_drop',center)).toBe(false);
    expect(() => sound.sound('contract')).not.toThrow();
  });
});

it('retains legacy replay cue names and supplies the exact global lines to the new caller', () => {
  const pairs = [
    ['FIRST BLOOD','first_blood','kill'],['DOUBLE KILL','double_kill','multi_kill'],['TRIPLE KILL','triple_kill','multi_kill'],
    ['QUADRA KILL','quadra_kill','multi_kill'],['PENTA KILL','penta_kill','multi_kill'],['ELDER SLAIN','elder','baron'],
    ['INHIBITOR DOWN','inhibitor','tower'],['FIRST TOWER','first_tower','first_tower'],
  ] as const;
  const index = new ReplayIndex({...createDemoReplay(),events:[]});
  const rows: Announcement[] = pairs.map(([tag],id) => ({tick:(id+1)*20,id,tag,side:'blue',title:'',detail:'',assists:[]}));
  const detailed = new BroadcastAudioTrack(index,rows), legacy = new BroadcastAudioTrack(index,rows);
  pairs.forEach(([,line,compat],i) => {
    const to = (i+1)*20;
    expect(detailed.advanceDetailed(to-1,to,1,to*50)).toBe(line);
    expect(legacy.advance(to-1,to,1,to*50)).toBe(compat);
  });
  detailed.seek(9000); expect(detailed.advanceDetailed(19,20,1,9100)).toBeUndefined();
  const neighboring = [rows[0]!, {...rows[0]!, tick:21, tag:'TURRET DOWN' as const}];
  const oldTrack = new BroadcastAudioTrack(index,neighboring), newTrack = new BroadcastAudioTrack(index,neighboring);
  expect(oldTrack.advance(19,21,1,1000)).toBe('tower');
  expect(newTrack.advanceDetailed(19,21,1,1000)).toBe('first_blood');
});

it('schedules the welcome, plain kills, every spree and sparse pings independently of seek windows', () => {
  const demo = createDemoReplay(), lock = demo.events.find(e => e.kind === 'contract_locked')!;
  const index = new ReplayIndex({ ...demo, events: [20, 200, 260, 499, 500, 740, 1040, 1280, 1520].map(tick => ({ ...lock, tick })) });
  const lines = [
    [80,'SOLO KILL'], [139,'TAKEDOWN'], [140,'TAKEDOWN'], [200,'SOLO KILL'], [220,'KILLING SPREE'],
    [240,'TAKEDOWN'], [300,'RAMPAGE'], [390,'UNSTOPPABLE'], [520,'DOMINATING'], [620,'GODLIKE'],
    [720,'LEGENDARY'], [780,'TAKEDOWN'], [800,'ACE'],
  ] as const;
  const rows: Announcement[] = lines.map(([tick,tag],id) => ({tick,tag,id,side:'blue',title:'',detail:'',assists:[]}));
  const track = new BroadcastAudioTrack(index, rows);
  const collect = (a: number, b: number) => {
    const events: [number,string][] = [];
    track.forEachLine(a,b,(cue,tick) => events.push([tick,cue]));
    return events;
  };
  expect(collect(-1,800)).toEqual([[15,'welcome'],[80,'champion_slain'],[140,'champion_slain'],[220,'killing_spree'],
    [300,'rampage'],[390,'unstoppable'],[520,'dominating'],[620,'godlike'],[720,'legendary'],[800,'ace']]);
  expect(collect(800,1520)).toEqual([[1040,'contract_ping'],[1520,'contract_ping']]);
  expect(collect(135,245)).toEqual(collect(-1,800).filter(([tick]) => tick > 135 && tick <= 245));
  expect(track.advance(79,80,1,1000)).toBe('kill');
  expect(track.advance(138,139,1,4000)).toBe('kill');
  const short = new BroadcastAudioTrack(new ReplayIndex({ ...demo, header: { ...demo.header, durationTicks: 199 }, events: [] }));
  const announce = vi.fn();
  short.forEachLine(-1,15,announce);
  expect(announce).not.toHaveBeenCalled();
});

it('mounts an accessible four-channel popover outside the clipped HUD and consumes M only once', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sound = makeAudio(), host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const legacyShortcut = (e: KeyboardEvent) => { if (!e.defaultPrevented && e.key === 'm') host.querySelector<HTMLButtonElement>('.audio-toggle')!.click(); };
  window.addEventListener('keydown', legacyShortcut);
  try {
    await act(() => root.render(createElement(AudioMixer,{sound})));
    const toggle = host.querySelector<HTMLButtonElement>('.audio-toggle')!, expand = host.querySelector<HTMLButtonElement>('[aria-haspopup]')!;
    await act(() => { toggle.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); toggle.click(); });
    expect(sound.muted).toBe(false);
    await act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'m',bubbles:true,cancelable:true})); });
    expect(sound.muted).toBe(true);
    await act(() => expand.click());
    const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(host.contains(panel)).toBe(false); expect(panel.textContent).toContain('主声道已静音');
    expect(panel.querySelectorAll('[role="switch"]')).toHaveLength(4);
    expect(panel.querySelectorAll('input[type="range"]')).toHaveLength(4);
    const sfx = panel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(() => sfx.click()); expect(sfx.getAttribute('aria-checked')).toBe('false');
    await act(() => sound.setChannelGain('sfx',.27));
    expect(panel.querySelector('input')!.value).toBe('27');
    await act(() => { panel.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); });
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement).toBe(expand);
  } finally {
    window.removeEventListener('keydown',legacyShortcut); await act(() => root.unmount()); host.remove();
  }
});

it('ships 117 distinct combat SFX MP3s and keeps pre-decode fallbacks warm and low-passed', () => {
  const sfxCues: AudioAsset[] = [...combatCues, 'contract_ping', ...designedCues];
  expect(sfxCues).toHaveLength(129);
  const digests = new Set<string>();
  for (const cue of sfxCues) {
    const bytes = readFileSync(new URL('../public' + audioAssetUrl(cue), import.meta.url));
    expect(bytes.byteLength).toBeGreaterThan(2000);
    digests.add(createHash('sha256').update(bytes).digest('hex'));
  }
  expect(digests.size).toBe(sfxCues.length);

  const slewRatio = (pcm: Float32Array) => {
    let power = 0, diffPower = 0;
    for (let i = 1; i < pcm.length; i++) {
      const a = pcm[i]!, b = pcm[i - 1]!;
      power += a * a;
      diffPower += (a - b) * (a - b);
    }
    return Math.sqrt(diffPower / Math.max(1e-9, power));
  };
  const ctx = new MockContext() as unknown as AudioContext;
  for (const cue of designedCues) {
    const pcm = synthesizeCue(cue);
    expect(slewRatio(pcm)).toBeLessThan(0.55);
  }
  for (const cue of [...combatCues, 'contract_ping'] as const) {
    const buf = procedural(ctx, cue);
    expect(slewRatio(buf.getChannelData(0))).toBeLessThan(0.55);
  }
});

it('ships separate elemental recordings and a distinct procedural timbre for each climate', () => {
  const ctx = new MockContext() as unknown as AudioContext;
  const recordings = new Set<string>(), fallbacks = new Set<string>();
  for (const element of elements) {
    const cue = `rift_${element}` as const;
    const bytes = readFileSync(new URL('../public' + audioAssetUrl(cue), import.meta.url));
    recordings.add(createHash('sha256').update(bytes).digest('hex'));
    const pcm = procedural(ctx, cue).getChannelData(0);
    fallbacks.add(createHash('sha256').update(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)).digest('hex'));
  }
  expect(recordings.size).toBe(elements.length);
  expect(fallbacks.size).toBe(elements.length);
});
