import { queueAnnouncerLine, type DragonElement } from '@arena/protocol';
import {
  ambienceCues, audioAssetUrl, audioChannels, bedCues, bgmCues, combatCues, contractPingGain, phaseBeds, riftBed, voiceCues, voicePriority,
  type AmbienceCue, type AudioAsset, type AudioChannel, type BedCue, type CombatCue, type SampledCombatCue, type CombatSpatial,
  type GlobalCue, type MatchPhase, type MixerSnapshot, type VoiceCue,
} from './audioContracts.js';

import { isDesignedCue, synthesizeCue, synthRate } from './designedSound.js';

const clamp01 = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
const prominentCombat = (cue: CombatCue) => cue.startsWith('summoner_') || cue.startsWith('rune_') ||
  cue === 'ignite_tick' || cue === 'teleport_land' || cue === 'charm_proc';
const edgeEnergy = (cue: CombatCue) => cue.startsWith('sig_') || cue.startsWith('ult_') || prominentCombat(cue) || cue === 'turret_shot' || cue === 'kill_drop';
const minor = new Set<CombatCue>(['aa_melee', 'aa_ranged', 'gold_coin', 'skill_cast']);
const aerialLoud = new Set<CombatCue>(['ult_cast', 'ult_impact', 'kill_drop', 'turret_fall', 'nexus_explode']);
const varied = new Set<CombatCue>(['aa_melee', 'aa_ranged', 'skill_cast', 'skill_hit', 'crit_impact', 'turret_shot', 'gold_coin']);
const variationSeed = 0x53ad19ef;
const fightThreshold = .45, fightHoldSeconds = 4.5, fightAttack = .24, fightRelease = .85;

export function fightEnvelope(raw: number, current: number, holdUntil: number, now: number) {
  const next = clamp01(raw);
  if (next >= fightThreshold) holdUntil = now + fightHoldSeconds;
  return { fight: now < holdUntil ? Math.max(next, current) : next, holdUntil };
}

/** A missing or invalid projection fails closed, before any audio graph or sample work. */
export function spatialMix(cue: CombatCue, view: CombatSpatial | undefined) {
  if (!view?.inFront || !Number.isFinite(view.ndcX) || !Number.isFinite(view.ndcY) ||
      !Number.isFinite(view.cameraDist) || view.cameraDist < 0) return { gain: 0, pan: 0 };
  const edge = Math.max(Math.abs(view.ndcX), Math.abs(view.ndcY));
  if (edge >= 1.35 || (edge > 1.05 && !edgeEnergy(cue))) return { gain: 0, pan: 0 };
  const viewport = edge <= 1.05 ? 1 : .25 * (1 - (edge - 1.05) / .30);
  let distance = 1;
  if (view.cameraMode === 'aerial' || view.cameraDist > 22) distance = minor.has(cue) ? 0 : (aerialLoud.has(cue) || prominentCombat(cue) || cue.startsWith('sig_')) ? .30 : .20;
  else if (view.cameraDist > 13) distance -= .28 * (view.cameraDist - 13) / 9;
  return { gain: viewport * distance, pan: Math.min(.7, Math.max(-.7, view.ndcX * .65)) };
}

const limits = {
  aa: { max: 2, spacing: .075 }, skill: { max: 4, spacing: .060 }, impact: { max: 3, spacing: .065 },
  ult: { max: 2, spacing: 0 }, summoner: { max: 3, spacing: 0 }, kill: { max: 1, spacing: 0 },
};
type Category = keyof typeof limits;
function category(cue: CombatCue): Category {
  if (cue.startsWith('aa_')) return 'aa';
  if (cue.startsWith('sig_') || cue.startsWith('ult_')) return 'ult';
  if (cue.startsWith('hit_') || cue==='missile_parry' || cue==='mark_impact') return 'impact';
  if (cue.startsWith('summoner_') || cue === 'teleport_land') return 'summoner';
  if (cue === 'kill_drop') return 'kill';
  if (cue.startsWith('rune_') || cue === 'ignite_tick' || cue.endsWith('_impact') || cue.endsWith('_hit') || cue === 'turret_shot' || cue === 'turret_fall' || cue === 'nexus_explode') return 'impact';
  return 'skill';
}

/** A new clip or seek starts the same sequence of authored pitch and trim variations. */
export function combatVariations() {
  let state = variationSeed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  }
  return (cue: CombatCue, gain: number, speed: number) => {
    const group = category(cue), weighted = group === 'impact' || group === 'ult' || group === 'kill';
    let rate = speed <= .5 && weighted ? .88 : 1;
    let trim = cue === 'turret_lock' ? gain * .5 : gain;
    if (varied.has(cue)) {
      rate *= .93 + .14 * random();
      trim *= .92 + .13 * random();
    }
    return { rate, trim };
  };
}

// Compact sample instruments for unavailable assets. PCM buffers keep each voice to one source
// node and work on the audio clock even when the main thread is drawing a busy teamfight.
type Timbre = readonly [fromHz: number, toHz: number, seconds: number, noise: number, harmonic: number];
const timbres: Record<SampledCombatCue | 'contract_ping', Timbre> = {
  aa_melee: [248,82,.31,.48,2.7], aa_ranged: [810,230,.27,.37,1.6],
  skill_cast: [280,840,.48,.16,2], skill_hit: [310,85,.44,.42,3.2], crit_impact: [280,53,.64,.52,3.8],
  ult_cast: [62,355,1.18,.18,2.5], ult_impact: [168,37,1.42,.42,2],
  stun_proc: [411,204,.53,.29,4.2], shield_proc: [223,352,.68,.10,3.4], heal_proc: [294,588,.79,.03,1.5],
  summoner_flash: [2110,315,.38,.54,2.1], summoner_smite: [468,52,.71,.34,2.4],
  summoner_ignite: [122,277,.85,.58,3.1], summoner_teleport: [181,870,1.18,.19,1.5],
  summoner_barrier: [172,279,.80,.10,2.67], summoner_cleanse: [820,1460,.86,.12,1.25],
  summoner_exhaust: [485,64,.91,.45,2.1], turret_lock: [683,686,.41,.02,1.5],
  turret_shot: [320,62,.66,.38,2], turret_fall: [112,38,1.37,.64,3.3], kill_drop: [129,37,1.12,.19,2],
  gold_coin: [1550,1370,.48,.05,1.79], contract_ping: [710,717,.61,.01,1.5], nexus_explode: [187,35,1.61,.67,2.6],
};
const motifs: Record<VoiceCue | 'multi_kill', readonly number[]> = {
  welcome: [262,330,392,523], champion_slain: [330,196], killing_spree: [294,370,494],
  rampage: [330,415,554], unstoppable: [370,466,622], dominating: [392,494,740],
  godlike: [440,554,659,831], legendary: [494,622,740,988,1175],
  multi_kill: [392,494,587], first_blood: [196,392,587], double_kill: [392,587], triple_kill: [392,494,659],
  quadra_kill: [392,494,587,784], penta_kill: [392,494,587,740,988], shutdown: [784,587,294], ace: [196,294,392,494],
  first_tower: [147,370,554], tower: [196,147], inhibitor: [220,165,110], dragon: [147,196,247], herald: [196,247,220],
  baron: [98,147,185], elder: [110,165,220,330], steal: [294,440,587], soul: [440,554,659,880],
  rift_shift: [494,659,988], victory: [262,392,494,523,784],
};
const TAU = 2 * Math.PI;
// Noise bandwidth, sustained resonance (Hz) and its level while the MP3 decodes.
const weatherTimbres: Record<AmbienceCue, readonly [number, number, number]> = {
  rift_wind: [.038, 0, 0], rift_river: [.23, 0, 0], rift_infernal: [.065, 62, .09],
  rift_ocean: [.42, 0, 0], rift_mountain: [.025, 87, .065], rift_cloud: [.16, 1320, .015],
  rift_hextech: [.08, 294, .14], rift_chemtech: [.34, 53, .055],
};
export function procedural(ctx: AudioContext, cue: AudioAsset | 'multi_kill'): AudioBuffer {
  if (isDesignedCue(cue)) {
    const pcm=synthesizeCue(cue), buffer=ctx.createBuffer(1,pcm.length,synthRate);
    buffer.getChannelData(0).set(pcm);
    return buffer;
  }
  const sampleRate = 22050;
  const bed = (bedCues as readonly string[]).includes(cue);
  const weather = bed && cue.startsWith('rift_') ? weatherTimbres[cue as AmbienceCue] : undefined;
  const motif = Object.hasOwn(motifs, cue) ? motifs[cue as keyof typeof motifs] : undefined;
  const instrument = !bed && !motif ? timbres[cue as keyof typeof timbres] : undefined;
  const length = bed ? 4 : motif ? .32 + .095 * motif.length : instrument![2];
  const buffer = ctx.createBuffer(1, Math.ceil(length * sampleRate), sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 7531, air = 0, phase = 0, lp1 = 0, lp2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 0x80000000 - 1;
    if (instrument) {
      const [start, end, duration, grit, partial] = instrument;
      const u = t / duration;
      phase += TAU * start * (end / start) ** (start < end ? u : 1 - Math.exp(-5*u)) / sampleRate;
      air += .12 * (noise - air);
      const attack = cue === 'ult_cast' || cue === 'summoner_teleport' ? .12 : .006;
      const env = Math.min(1,t/attack) * (1-u) ** 1.75;
      const body = .52*Math.sin(phase) + .14*Math.sin(phase*Math.min(partial, 2.4))*Math.exp(-3*u);
      const raw = env * (body + grit*.065*air*Math.exp(-8*u));
      lp1 += .36 * (raw - lp1);
      lp2 += .36 * (lp1 - lp2);
      samples[i] = lp2 * 1.12;
    } else if (motif) {
      let chord = 0;
      for (let n = 0; n < motif.length; n++) {
        const age = t - n*.095;
        if (age < 0) break;
        const p = TAU * motif[n]! * age;
        chord += (.22*Math.sin(p) + .07*Math.sin(2*p)) * Math.min(1,age/.012) * Math.exp(-8*age);
      }
      samples[i] = chord * Math.min(1, (length-t)/.035);
    } else if (weather) {
      const swell = Math.sin(TAU*t/length);
      air += weather[0] * (noise-air);
      samples[i] = air * (.28 + .06*swell) + weather[2] * (.6 + .4*swell) * Math.sin(TAU*weather[1]*t);
    } else if (cue === 'bgm_mid') {
      // Pulsing D minor in the low strings. All voices close on the four-second boundary.
      const pulse = (.5 + .5*Math.cos(TAU*2*t)) ** 2;
      samples[i] = (.065 + .085*pulse)*Math.sin(TAU*73.5*t) + .06*Math.sin(TAU*110*t)
        + (.035 + .03*pulse)*Math.sin(TAU*174.5*t);
    } else if (cue === 'bgm_late') {
      // A swelling low C horn with E-flat and B-flat above it.
      const horn = TAU*65.5*t, swell = .78 - .22*Math.cos(TAU*t/length);
      samples[i] = swell*(.12*Math.sin(horn) + .05*Math.sin(2*horn) + .035*Math.sin(3*horn)
        + .07*Math.sin(TAU*155.5*t) + .05*Math.sin(TAU*233*t));
    } else {
      // Integral cycles fit the four-second sustaining chord exactly at the wrap.
      const chord = .11*Math.sin(TAU*98*t) + .07*Math.sin(TAU*147*t) + .045*Math.sin(TAU*220*t);
      const beat = t % .5;
      const drum = Math.sin(TAU*(53*beat + 1.8*(1-Math.exp(-22*beat)))) * Math.exp(-13*beat);
      samples[i] = cue === 'bgm_fight' ? chord*.8 + .21*drum : chord*(.75 + .15*Math.cos(TAU*t/length));
    }
  }
  if (weather) {
    const seam = 441, delta = samples[0]! - samples[samples.length-1]!;
    for (let i = 0; i < seam; i++) samples[samples.length-seam+i]! += delta * i / (seam-1);
  }
  return buffer;
}

function gainNode(ctx: AudioContext, target: AudioNode, gain = 1) {
  const node = ctx.createGain();
  node.gain.value = gain;
  node.connect(target);
  return node;
}
function smooth(param: AudioParam, value: number, time: number, seconds: number) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time);
  else param.cancelScheduledValues(time);
  param.setTargetAtTime(value, time, seconds);
}

function mixerGraph(ctx: AudioContext) {
  const limiter = ctx.createDynamicsCompressor?.();
  if (limiter) {
    limiter.threshold.value = -5;
    limiter.knee.value = 6;
    limiter.ratio.value = 10;
    limiter.connect(ctx.destination);
  }
  const master = gainNode(ctx, limiter ?? ctx.destination, 0);
  const bgmDuck = gainNode(ctx, master), sfxDuck = gainNode(ctx, master);
  const hitstop = gainNode(ctx, bgmDuck);
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 30;
  highpass.Q.value = .7;
  highpass.connect(hitstop);
  const buses = { bgm: gainNode(ctx, highpass), sfx: gainNode(ctx, sfxDuck), voice: gainNode(ctx, master), ambience: gainNode(ctx, master) };
  const beds = { bgm_calm: gainNode(ctx,buses.bgm,0), bgm_mid: gainNode(ctx,buses.bgm,0),
    bgm_late: gainNode(ctx,buses.bgm,0), bgm_fight: gainNode(ctx,buses.bgm,0),
    rift_wind: gainNode(ctx,buses.ambience,0), rift_river: gainNode(ctx,buses.ambience,0),
    rift_infernal: gainNode(ctx,buses.ambience,0), rift_ocean: gainNode(ctx,buses.ambience,0),
    rift_mountain: gainNode(ctx,buses.ambience,0), rift_cloud: gainNode(ctx,buses.ambience,0),
    rift_hextech: gainNode(ctx,buses.ambience,0), rift_chemtech: gainNode(ctx,buses.ambience,0) };
  return { ctx, master, buses, beds, highpass, hitstop, bgmDuck, sfxDuck };
}
type Graph = ReturnType<typeof mixerGraph>;
type LiveBed = { source: AudioBufferSourceNode; trim: GainNode };
type Shot = { category?: Category; stop: () => void };
const initialMix = (): MixerSnapshot => ({ muted: true, status: 'locked', channels: {
  sfx: { gain: .76, muted: false }, bgm: { gain: .54, muted: false },
  voice: { gain: .95, muted: false }, ambience: { gain: .43, muted: false },
} });

export class Soundscape {
  private graph?: Graph;
  private state = initialMix();
  private readonly listeners = new Set<() => void>();
  private readonly recordings = new Map<AudioAsset, AudioBuffer>();
  private readonly requested = new Set<AudioAsset>();
  private lineupCues: readonly CombatCue[] = [];
  private readonly instruments = new Map<AudioAsset | 'multi_kill', AudioBuffer>();
  private readonly beds = new Map<BedCue, LiveBed>();
  private readonly shots = new Set<Shot>();
  private readonly sources = new Map<AudioBufferSourceNode, () => void>();
  private readonly lastStart = new Map<Category, number>();
  private voice?: Shot;
  private readonly pendingVoices: VoiceCue[] = [];
  private loading?: AbortController;
  private disarm?: () => void;
  private explicitMute = false;
  private resuming = false;
  private speed = 1;
  private scrubbing = false;
  private paused = false;
  private finishing = false;
  private stopped = false;
  private epoch = 0;
  private matchPhase: MatchPhase = 'early';
  private riftElement?: DragonElement;
  private variation = combatVariations();
  private intensity?: number;
  private fightHoldUntil = 0;
  private heat = 0;
  private heatTime = 0;

  readonly getSnapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(change: Partial<MixerSnapshot>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  get muted() { return this.state.muted; }
  set muted(value: boolean) { this.setMuted(value); }
  toggle() {
    this.setMuted(!this.muted);
    return this.muted;
  }
  setMuted(muted: boolean) {
    this.explicitMute = muted;
    if (!muted) { this.unlock(); return; }
    this.disarm?.();
    this.update({ muted: true, status: 'muted' });
    if (this.graph) smooth(this.graph.master.gain, 0, this.graph.ctx.currentTime, .012);
    this.silence();
  }

  /** Opt in from the owning component. The mute button and M consume their own gesture. */
  armAutoUnlock(target: EventTarget | undefined = globalThis.window) {
    if (!target || this.explicitMute || this.state.status === 'playing' || this.disarm) return () => {};
    const gesture = (event: Event) => {
      if ((event.target as Element | null)?.closest?.('button.audio-toggle')) return;
      if (event.type === 'keydown' && (event as KeyboardEvent).key?.toLowerCase() === 'm') return;
      this.unlock();
    };
    target.addEventListener('pointerdown', gesture);
    target.addEventListener('keydown', gesture);
    const remove = () => {
      target.removeEventListener('pointerdown', gesture);
      target.removeEventListener('keydown', gesture);
      if (this.disarm === remove) this.disarm = undefined;
      if (this.state.status === 'armed' && this.muted) this.update({ status: 'locked' });
    };
    this.disarm = remove;
    this.update({ status: 'armed' });
    return remove;
  }

  private unlock(forceResume = false) {
    this.stopped = false;
    const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Audio) { this.disarm?.(); this.update({ muted: true, status: 'unavailable' }); return; }
    if (this.paused) {
      this.disarm?.();
      this.update({ muted: false, status: 'playing' });
      return;
    }
    if (!this.graph) {
      this.graph = mixerGraph(new Audio());
      for (const channel of audioChannels) this.applyChannel(channel);
    }
    const graph = this.graph;
    const ready = () => {
      if (this.graph !== graph || this.explicitMute || this.paused || this.stopped || graph.ctx.state !== 'running') return;
      this.update({ muted: false, status: 'playing' });
      this.disarm?.();
      smooth(graph.master.gain, .82, graph.ctx.currentTime, .03);
      this.startBeds(graph);
      this.preload(graph);
    };
    graph.ctx.onstatechange = () => {
      if (this.graph !== graph || this.explicitMute || this.paused || this.stopped) return;
      if (graph.ctx.state === 'running') ready();
      else if (graph.ctx.state !== 'closed') {
        this.update({ status: 'armed' });
        this.armAutoUnlock();
      }
    };
    if (graph.ctx.state === 'running' && !forceResume) { ready(); return; }
    this.update({ muted: false, status: 'armed' });
    if (this.resuming && !forceResume) return;
    this.resuming = true;
    void graph.ctx.resume().then(() => {
      if (this.graph !== graph) return;
      this.resuming = false;
      ready();
    }, () => {
      if (this.graph !== graph) return;
      this.resuming = false;
      if (this.explicitMute || this.paused || this.stopped) return;
      this.update({ muted: true, status: 'armed' });
      this.armAutoUnlock();
    });
  }

  private fallback(ctx: AudioContext, cue: AudioAsset | 'multi_kill') {
    let buffer = this.instruments.get(cue);
    if (!buffer) { buffer = procedural(ctx, cue); this.instruments.set(cue, buffer); }
    return buffer;
  }
  prepareCombat(cues: readonly CombatCue[]) {
    this.lineupCues = cues;
    if (this.graph && this.loading) this.loadRecordings(this.graph, this.loading.signal, cues);
  }
  private preload(graph: Graph) {
    if (this.loading || !globalThis.fetch || !graph.ctx.decodeAudioData) return;
    const controller = new AbortController();
    this.loading = controller;
    this.loadRecordings(graph, controller.signal, ['welcome', 'first_blood', ...this.beds.keys(), ...this.lineupCues,
      ...bgmCues, ...voiceCues, 'contract_ping', ...combatCues, ...bedCues]);
  }
  private loadRecordings(graph: Graph, signal: AbortSignal, cues: readonly AudioAsset[]) {
    const queue: AudioAsset[] = [];
    for (const cue of cues) {
      if (this.requested.has(cue)) continue;
      this.requested.add(cue);
      queue.push(cue);
    }
    const worker = async () => {
      while (!signal.aborted && queue.length) {
        const cue = queue.shift()!;
        try {
          const response = await fetch(audioAssetUrl(cue), { signal });
          if (!response.ok) continue;
          const buffer = await graph.ctx.decodeAudioData(await response.arrayBuffer());
          if (this.graph !== graph || signal.aborted) return;
          this.recordings.set(cue, buffer);
          const bed = cue as BedCue;
          if (this.beds.has(bed)) this.startBed(graph, bed, buffer);
        } catch { /* An unavailable recording retains its procedural instrument. */ }
      }
    };
    const workers = Math.min(4, queue.length);
    for (let i = 0; i < workers; i++) void worker();
  }
  private trackSource(source: AudioBufferSourceNode, ...outputs: (AudioNode | undefined)[]) {
    const disconnect = () => {
      this.sources.delete(source);
      source.onended = null;
      source.disconnect();
      for (const output of outputs) output?.disconnect();
    };
    this.sources.set(source, disconnect);
    return disconnect;
  }
  private startBed(graph: Graph, cue: BedCue, buffer: AudioBuffer) {
    const now = graph.ctx.currentTime;
    const previous = this.beds.get(cue);
    const source = graph.ctx.createBufferSource();
    const trim = gainNode(graph.ctx, graph.beds[cue], 0);
    source.buffer = buffer;
    source.loop = true;
    source.connect(trim);
    source.onended = this.trackSource(source, trim);
    source.start(now, (now - this.epoch) % buffer.duration);
    smooth(trim.gain, 1, now, .055);
    if (previous) this.stopBed(previous, now);
    this.beds.set(cue, { source, trim });
  }
  private stopBed(bed: LiveBed, now: number) {
    smooth(bed.trim.gain, 0, now, .04);
    bed.source.stop(now + .22);
  }
  private ensureBed(graph: Graph, cue: BedCue) {
    if (!this.beds.has(cue))
      this.startBed(graph, cue, this.recordings.get(cue) ?? this.fallback(graph.ctx, cue));
  }
  private startBeds(graph: Graph) {
    if (this.beds.size) return;
    this.epoch = graph.ctx.currentTime;
    for (const cue of [phaseBeds[this.matchPhase], 'bgm_fight', 'rift_wind', 'rift_river'] as const)
      this.ensureBed(graph, cue);
    this.mixRift(graph, .012);
    if ((this.intensity ?? 0) >= fightThreshold) this.fightHoldUntil = graph.ctx.currentTime + fightHoldSeconds;
    this.blend(.012);
  }

  setMatchPhase(phase: MatchPhase) {
    if (phase === this.matchPhase) return;
    this.matchPhase = phase;
    if (this.graph && this.beds.size) {
      this.ensureBed(this.graph, phaseBeds[phase]);
      this.blend(.35, true);
    }
  }
  setRiftElement(element?: DragonElement) {
    if (element === this.riftElement) return;
    this.riftElement = element;
    // Three time constants put the fade within 5% of its destination after 1.5 seconds.
    if (this.graph && this.beds.size) this.mixRift(this.graph, .5);
  }
  private mixRift(graph: Graph, timeConstant: number) {
    const selected = this.riftElement && riftBed(this.riftElement);
    if (selected) this.ensureBed(graph, selected);
    for (const cue of ambienceCues) {
      if (!this.beds.has(cue)) continue;
      const neutral = cue === 'rift_wind' ? .66 : cue === 'rift_river' ? .45 : 0;
      const level = selected ? (cue === selected ? .80 : 0) : neutral;
      smooth(graph.beds[cue].gain, level, graph.ctx.currentTime, timeConstant);
    }
  }

  setChannelGain(channel: AudioChannel, gain: number) {
    this.setChannel(channel, { ...this.state.channels[channel], gain: clamp01(gain) });
  }
  setChannelMuted(channel: AudioChannel, muted: boolean) {
    this.setChannel(channel, { ...this.state.channels[channel], muted });
  }
  private setChannel(channel: AudioChannel, value: MixerSnapshot['channels'][AudioChannel]) {
    this.update({ channels: { ...this.state.channels, [channel]: value } });
    this.applyChannel(channel);
    if (channel === 'voice' && !this.audible(channel)) {
      this.pendingVoices.length = 0;
      this.voice?.stop();
    }
  }
  private applyChannel(channel: AudioChannel) {
    const { gain, muted } = this.state.channels[channel];
    if (this.graph) smooth(this.graph.buses[channel].gain, muted ? 0 : gain, this.graph.ctx.currentTime, .018);
  }
  private audible(channel: AudioChannel) {
    const state = this.state.channels[channel];
    return !state.muted && state.gain > 0;
  }
  private blend(timeConstant: number, phaseOnly = false) {
    if (!this.graph) return;
    const { ctx, beds } = this.graph;
    const now = ctx.currentTime, selected = phaseBeds[this.matchPhase];
    // Without director frames, one-shot heat releases on the audio clock after the last cue.
    const releaseAt = Math.max(this.heatTime + fightRelease, this.fightHoldUntil);
    const effectiveFight = this.intensity ?? this.heat * Math.exp(-Math.max(0, now - releaseAt) / fightRelease);
    const fightMix = Math.sin(effectiveFight * Math.PI / 2);
    const baseMix = Math.sin((1 - effectiveFight) * Math.PI / 2);
    for (const cue of bgmCues) {
      if (phaseOnly && cue === 'bgm_fight') continue;
      const level = cue === 'bgm_fight' ? fightMix : cue === selected ? baseMix : 0;
      smooth(beds[cue].gain, level, now, timeConstant);
      if (this.intensity === undefined && this.heat > 0 && (cue === selected || cue === 'bgm_fight'))
        beds[cue].gain.setTargetAtTime(cue === selected ? 1 : 0, Math.max(now, releaseAt), fightRelease);
    }
  }
  /** Optional director input, computed from combat inside the current frame. */
  setTeamfightIntensity(intensity01: number) {
    if (this.paused) return;
    if (!this.graph || !this.beds.size) { this.intensity = clamp01(intensity01); return; }
    const now = this.graph.ctx.currentTime, current = this.intensity ?? 0;
    const { fight: next, holdUntil } = fightEnvelope(intensity01, current, this.fightHoldUntil, now);
    this.fightHoldUntil = holdUntil;
    this.intensity = next;
    if (next === current && this.heat === 0) return;
    this.heat = 0;
    this.blend(next > current ? fightAttack : fightRelease);
  }
  private addHeat(cue: CombatCue, now: number) {
    const amount = edgeEnergy(cue) ? .34 : minor.has(cue) ? .07 : .16;
    this.heat = Math.min(1, this.heat * Math.exp(-(now-this.heatTime)/1.3) + amount);
    this.heatTime = now;
    this.blend(fightAttack);
  }

  setPlaybackState(speed: number, scrubbing = false, playing = speed > 0) {
    const wasSuppressed = this.suppressed, wasPaused = this.paused;
    this.finishing = false;
    this.speed = speed;
    this.scrubbing = scrubbing;
    this.paused = !playing;
    this.stopped = false;
    if (this.suppressed && !wasSuppressed && !this.paused) this.onSeek();
    if (this.muted) return;
    if (this.paused) {
      // Suspending the audio clock preserves loop offsets, live cues and the remaining fight hold.
      if (!wasPaused && this.graph) void this.graph.ctx.suspend();
    } else if (wasPaused) this.unlock(true);
    else if (this.graph?.ctx.state === 'running') this.startBeds(this.graph);
  }
  finishPlayback() {
    this.finishing = true;
    this.pauseAfterLastShot();
  }
  private pauseAfterLastShot() {
    if (this.finishing && !this.shots.size) this.setPlaybackState(this.speed, this.scrubbing, false);
  }
  private get suppressed() { return this.scrubbing || !Number.isFinite(this.speed) || this.speed <= 0 || this.speed >= 8; }
  private get activeGraph() {
    if (!this.muted && !this.paused && !this.suppressed && this.graph?.ctx.state === 'running') return this.graph;
  }
  private shot(graph: Graph, buffer: AudioBuffer, channel: 'sfx' | 'voice', gain: number, pan?: number, rate = 1, group?: Category) {
    const { ctx } = graph;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const panner = pan !== undefined ? ctx.createStereoPanner?.() : undefined;
    if (panner) { panner.pan.value = pan!; panner.connect(graph.buses[channel]); }
    const amp = gainNode(ctx, panner ?? graph.buses[channel], gain);
    source.connect(amp);
    const release = () => {
      this.shots.delete(shot);
      if (this.voice === shot) { this.voice = undefined; this.duckVoice(false); }
    };
    const shot: Shot = { category: group, stop: () => {
      if (!this.shots.has(shot)) return;
      release();
      smooth(amp.gain, 0, ctx.currentTime, .004);
      source.stop(ctx.currentTime + .024);
    } };
    const disconnect = this.trackSource(source, amp, panner);
    source.onended = () => {
      const finishedVoice = this.voice === shot;
      release();
      disconnect();
      const next = finishedVoice && this.pendingVoices.shift();
      if (next) this.playGlobal(next);
      this.pauseAfterLastShot();
    };
    this.shots.add(shot);
    source.start();
    return shot;
  }

  playCombat(cue: CombatCue, view: CombatSpatial): boolean {
    const { gain, pan } = spatialMix(cue, view);
    const graph = this.activeGraph;
    if (!gain || !graph) return false;
    const group = category(cue), limit = limits[group], now = graph.ctx.currentTime;
    if (now + 1e-9 < (this.lastStart.get(group) ?? -Infinity) + limit.spacing) return false;
    const active = Array.from(this.shots).filter(shot => shot.category === group);
    if (active.length >= limit.max) {
      if (limit.spacing) return false;
      active[0]!.stop(); // Reserved priority slots steal the oldest voice of their own kind.
    }
    this.lastStart.set(group, now);
    this.startBeds(graph);
    if (this.intensity === undefined && Math.max(Math.abs(view.ndcX), Math.abs(view.ndcY)) <= 1) this.addHeat(cue, now);
    if (!this.audible('sfx')) return false;
    const { trim, rate } = this.variation(cue, gain, this.speed);
    if (isDesignedCue(cue) && this.loading && !this.requested.has(cue)) this.loadRecordings(graph, this.loading.signal, [cue]);
    this.shot(graph, this.recordings.get(cue) ?? this.fallback(graph.ctx,cue), 'sfx', trim, pan, rate, group);
    return true;
  }
  private duckVoice(active: boolean) {
    if (!this.graph) return;
    const { ctx, bgmDuck, sfxDuck } = this.graph;
    smooth(bgmDuck.gain, active ? .60 : 1, ctx.currentTime, active ? .025 : .16);
    smooth(sfxDuck.gain, active ? .80 : 1, ctx.currentTime, active ? .018 : .12);
  }
  playGlobal(cue: GlobalCue) {
    if (cue !== 'contract_ping' && !Object.hasOwn(motifs, cue)) return;
    const graph = this.activeGraph;
    if (!graph) return;
    this.startBeds(graph);
    const instrument = () => this.fallback(graph.ctx, cue);
    if (cue === 'contract_ping' || cue === 'multi_kill') {
      if (this.audible('sfx')) this.shot(graph, (cue === 'contract_ping' && this.recordings.get(cue)) || instrument(), 'sfx', cue === 'contract_ping' ? contractPingGain : .73);
      return;
    }
    const recording = this.recordings.get(cue);
    if (this.audible('voice')) {
      if (this.voice) { queueAnnouncerLine(this.pendingVoices, cue, line => voicePriority[line]); return; }
      this.voice = this.shot(graph, recording ?? instrument(), 'voice', 1);
      this.duckVoice(true);
    }
    if (this.audible('sfx') && (recording || !this.audible('voice'))) this.shot(graph, instrument(), 'sfx', .38);
  }
  /** The freeze ducks the score independently of the combat one-shots. */
  triggerHitstopDuck(ms: number, view?: CombatSpatial) {
    const graph = this.activeGraph;
    if (!graph || !Number.isFinite(ms) || ms <= 0 || (view && !spatialMix('kill_drop', view).gain)) return;
    const { ctx, hitstop, highpass } = graph, end = ctx.currentTime + ms/1000;
    smooth(hitstop.gain, .36, ctx.currentTime, .012);
    smooth(highpass.frequency, 280, ctx.currentTime, .014);
    hitstop.gain.setTargetAtTime(1, end, .095);
    highpass.frequency.setTargetAtTime(30, end, .09);
  }
  /** Drop old transients while all music and weather beds keep their phase. */
  onSeek() {
    this.pendingVoices.length = 0;
    for (const shot of this.shots) shot.stop();
    this.pauseAfterLastShot();
    this.lastStart.clear();
    this.variation = combatVariations();
    const hadFight = (this.intensity ?? this.heat) > 0;
    this.fightHoldUntil = 0;
    this.intensity = undefined;
    this.heat = 0;
    this.blend(hadFight ? .10 : .35);
    if (this.graph) {
      smooth(this.graph.hitstop.gain, 1, this.graph.ctx.currentTime, .02);
      smooth(this.graph.highpass.frequency, 30, this.graph.ctx.currentTime, .02);
    }
  }
  silence() {
    for (const [source, disconnect] of this.sources) {
      source.stop();
      disconnect();
    }
    this.shots.clear();
    if (this.voice) this.duckVoice(false);
    this.voice = undefined;
    this.beds.clear();
    this.onSeek();
    this.stopped = true;
  }
  dispose() {
    this.disarm?.();
    this.loading?.abort();
    this.loading = undefined;
    this.silence();
    const ctx = this.graph?.ctx;
    this.graph = undefined;
    if (ctx) { ctx.onstatechange = null; if (ctx.state !== 'closed') void ctx.close(); }
    this.recordings.clear();
    this.requested.clear();
    this.lineupCues = [];
    this.instruments.clear();
    this.explicitMute = this.resuming = this.scrubbing = this.paused = false;
    this.speed = 1;
    this.heatTime = 0;
    this.matchPhase = 'early';
    this.riftElement = undefined;
    this.update(initialMix());
  }
}
