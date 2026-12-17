import type { VfxTheme } from '@arena/protocol';
import { elementThemes, type Tone } from './elementThemes.js';
import { signatureStyles, type SignatureId } from './signatureVfx.js';

import type { starUltimates } from './starUltimates.js';

// Onset (fraction of the cue), pitch ratio and accent. These scores are replayed
// by both the MP3 renderer and the browser's first-play PCM fallback.
type Note = readonly [number, number, number];
const volley = (count: number, spread: number, alternate: number): Note[] =>
  Array.from({ length: count }, (_, i) => [i * spread / count, i % 2 ? alternate : 1, i % 2 ? .72 : 1]);
const scores: Record<keyof typeof starUltimates, readonly Note[]> = {
  karthus_requiem: [[0,.6,.65],[.3,.75,.8],[.76,.45,1.4]],
  azir_phalanx: volley(7,.65,1.4),
  asol_falling_star: [[0,1.9,.75],[.3,1.4,.7],[.63,.51,1.4]],
  gangplank_barrage: volley(12,.96,.73),
  fiddle_crowstorm: volley(14,.92,1.55),
  malzahar_grasp: volley(9,.9,1.12),
  zilean_chronoshift: [[0,1,.9],[.2,1.5,.7],[.42,2,.7],[.72,1.25,1.1]],
  taric_radiance: [[0,.75,.7],[.25,1,.85],[.5,1.5,.9],[.75,2,.7]],
  kayle_judgment: volley(8,.82,1.5),
  ksante_all_out: [[0,1,.9],[.35,.55,1.3],[.52,.4,1.05]],
  qiyana_supreme: [[0,1,.9],[.25,1.25,1],[.5,1.5,1.1]],
  kalista_fate: [[0,.67,1],[.34,1.3,.8],[.69,.58,1.3]],
  mel_golden_eclipse: volley(6,.84,1.67),
  zaahen_absolution: [[0,.75,.9],[.35,1.45,.7],[.65,.43,1.4]],
  yunara_transcend: volley(8,.88,1.33),
  locke_purgatory: volley(6,.77,.58),
  garen_justice: [[0, 1.5, .5], [.31, .67, 1.25], [.37, 2, .65]],
  ornn_ram: [[0, .8, 1], [.24, 1, .55], [.46, .7, 1.3], [.82, .48, 1]],
  renekton_dominus: volley(6, .86, .76), nasus_fury: [[0, .75, 1], [.25, 1.12, .65], [.53, .56, 1.2], [.74, .84, .7]],
  riven_windslash: [[0, 1, .85], [.13, 1.25, 1], [.27, 1.5, 1.1]],
  jarvan_cataclysm: [[0, .85, 1.2], [.11, .66, 1], [.23, .52, .9], [.40, .43, .7]],
  amumu_curse: [[0, 1, .8], [.16, 1.2, .8], [.32, 1.5, .9], [.49, .75, 1.1]],
  ahri_spirit: [[0, 1, .95], [.30, 1.26, 1], [.61, 1.5, 1]],
  annie_tibbers: [[0, 1.7, .6], [.21, .62, 1.3], [.29, .42, .95], [.56, .8, .7]],
  xerath_barrage: [[0, 1.1, .9], [.32, 1.28, 1], [.65, .86, 1.15]],
  galio_arrival: [[0, 1, .7], [.22, 1.5, .8], [.45, 2, .75], [.72, .42, 1.4]],
  ezreal_barrage: [[0, 1, .8], [.09, 1.5, .7], [.21, 2, .95]],
  ashe_arrow: [[0, 1.3, .75], [.10, .78, .9], [.68, 1.9, 1.15], [.74, 2.48, .7]],
  jinx_rocket: [[0, 1, .9], [.17, 1.3, .7], [.36, 1.6, .65], [.67, .41, 1.45]],
  lucian_culling: volley(12, .94, 1.19),
  jhin_curtain: [[0, 1.2, .65], [.235, 1.1, .72], [.47, 1, .8], [.72, .48, 1.5]],
  blitz_grab: [...volley(5, .56, 1.4), [.61, .55, 1.2]], blitz_static_field: volley(5, .53, 1.72),
  braum_fissure: [[0, .7, 1.1], [.15, 1.3, 1], [.32, 1.6, .95], [.54, 1.86, .8]],
  leona_solar: [[0, 1, .8], [.13, 1.5, .6], [.32, .75, 1.1], [.34, 2, .75]],
  katarina_lotus: volley(10, .93, 1.44), yone_fate: [[0, .8, .7], [.35, 1.6, 1.1], [.42, .64, 1.2]],
  mf_bullet_time: volley(15, .96, .82),
  yasuo_last_breath: [[0, .9, .8], [.20, 1.25, 1], [.38, 1.5, .85], [.64, .65, 1.1]],
  vayne_final_hour: [[0, .8, .85], [.18, 1.5, .65], [.49, .62, 1]],
};

// Each motif defines its instrument, note onsets, attack in seconds and decay exponent.
const combatMotifs = {
  summoner_ghost: { tone: [180, 480, 1.24, .85, 1.51], notes: [[0, 1, .65], [.23, 1.33, .6], [.48, 1.5, .55]], attack: .095, decay: .84 },
  ignite_tick: { tone: [245, 91, .34, 1, 2.4], notes: [[0, 1, 1], [.14, .8, .5], [.41, 1.7, .42]], attack: .003, decay: 2.7 },
  teleport_land: { tone: [158, 43, .91, .65, 1.5], notes: [[0, 1, 1.3], [.085, .52, 1.1], [.31, 1.5, .48]], attack: .014, decay: 1.62 },
  charm_proc: { tone: [386, 420, .78, .05, 2], notes: [[0, 1, .9], [0, 1.25, .84]], attack: .032, decay: 1.22 },
  rune_electrocute: { tone: [610, 94, .59, .94, 2.41], notes: [[0, 1, 1], [.29, 1.2, .91], [.57, .78, 1.25]], attack: .002, decay: 3.1 },
  rune_comet: { tone: [840, 77, .97, .4, 1.76], notes: [[0, 1, .8], [.36, .68, .67], [.66, .28, 1.4]], attack: .021, decay: 1.48 },
  rune_aftershock: { tone: [112, 38, 1.07, .8, 2.17], notes: volley(6, .83, .71), attack: .011, decay: 1.74 },
  rune_grasp: { tone: [143, 370, .83, .24, 1.49], notes: [[0, .74, .55], [.22, .93, .74], [.51, 1.27, 1]], attack: .051, decay: 1.08 },
  rune_pta: { tone: [348, 285, .69, .13, 2.25], notes: [[0, 1, .7], [.28, 1.26, .86], [.56, 1.5, 1.2]], attack: .008, decay: 2.24 },
  rune_harvest: { tone: [428, 113, 1.16, .28, 1.19], notes: [[0, 1.2, .6], [.19, .9, .7], [.48, .61, 1.15]], attack: .064, decay: 1.34 },
  rune_scorch: { tone: [327, 167, .39, .9, 2.32], notes: [[0, .92, .83], [.25, 1.54, .53]], attack: .004, decay: 2.85 },
  rune_demolish: { tone: [740, 65, .88, .7, 2.48], notes: [[0, 1.45, .65], [.08, 1.81, .62], [.17, .31, 1.35], [.49, .5, .53]], attack: .006, decay: 2.04 },
} satisfies Record<string, { tone: Tone; notes: Note[]; attack: number; decay: number }>;
type MotifCue = keyof typeof combatMotifs;

export type DesignedCue =
  MotifCue | `cast_${VfxTheme}` | `hit_${VfxTheme}` | `sig_${SignatureId}` | 'missile_parry' | 'mark_impact';
const instruments = new Map<DesignedCue, Tone>([
  ['missile_parry', [1950, 680, 0.38, 0.12, 2.79]],
  ['mark_impact', [176, 42, 0.52, 0.52, 2.28]],
]);
for (const cue of Object.keys(combatMotifs) as MotifCue[]) instruments.set(cue, combatMotifs[cue].tone);
for (const key of Object.keys(elementThemes) as VfxTheme[]) {
  const tone = elementThemes[key].tone;
  instruments.set(`cast_${key}`, tone);
  instruments.set(`hit_${key}`, [
    tone[0] * 0.86,
    Math.min(tone[1] * 0.65, 320),
    tone[2] * 0.78,
    Math.min(1, tone[3] + 0.2),
    tone[4],
  ]);
}
for (const id of Object.keys(signatureStyles) as SignatureId[]) instruments.set(`sig_${id}`, signatureStyles[id].tone);
export const designedCues = [...instruments.keys()];
export const isDesignedCue = (cue: string): cue is DesignedCue => instruments.has(cue as DesignedCue);
export const synthRate = 22050;

/** Warm low-passed marimba/pluck fallback while decoded CC0 foley MP3s stream in. */
export function synthesizeCue(cue: DesignedCue) {
  const [start, end, duration, noise, harmonic] = instruments.get(cue)!;
  const pcm = new Float32Array(Math.ceil(duration * synthRate));
  const bell = cue === 'sig_pyke_cross' || cue === 'missile_parry',
    laser = cue === 'sig_lux_laser';
  const warmHarmonic = Math.min(harmonic, 2.5);
  let phase = 0,
    air = 0,
    seed = 0x5a12;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / synthRate,
      u = t / duration;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    air += 0.13 * (seed / 0x80000000 - 1 - air);
    const sweep = bell ? u * 0.23 : laser ? Math.min(1, u * 2.3) : 1 - Math.exp(-4 * u);
    phase += (2 * Math.PI * start * (end / start) ** sweep) / synthRate;
    const attack = Math.min(1, t / (laser ? 0.068 : 0.006));
    const tail = (1 - u) ** (bell ? 1.55 : 1.35);
    const fundamental = 0.56 * Math.sin(phase),
      overtone = 0.16 * Math.sin(warmHarmonic * phase) * Math.exp(-3.2 * u);
    const clang = bell ? 0.08 * Math.sin(phase * 2.98) * Math.exp(-4 * u) : 0;
    const mallet = noise * 0.055 * air * Math.exp(-9 * u);
    const pulse = cue === 'sig_thresh_hook' ? 0.62 + 0.38 * Math.cos(t * 52) ** 2 : 1;
    pcm[i] = attack * tail * pulse * (fundamental + overtone + clang + mallet);
  }
  const id = cue.slice(4);
  const motif = Object.hasOwn(combatMotifs, cue) ? combatMotifs[cue as MotifCue] : undefined;
  const notes = motif?.notes ?? (cue.startsWith('sig_') ? scores[id as keyof typeof scores] : undefined);
  if (notes) {
    for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! * .24;
    for (const [onset, pitch, accent] of notes) {
      const first = Math.round(onset * pcm.length);
      const length = Math.min(pcm.length - first, Math.round(synthRate * duration * Math.min(.50, 1.6 / notes.length)));
      let notePhase = 0;
      for (let i = 0; i < length; i++) {
        const u = i / length;
        notePhase += 2 * Math.PI * pitch * start * (end / start) ** (1 - Math.exp(-4 * u)) / synthRate;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        air += .14 * (seed / 0x80000000 - 1 - air);
        const ring = .52 * Math.sin(notePhase) + .12 * Math.sin(notePhase * warmHarmonic) * Math.exp(-2.8 * u);
        const envelope = Math.min(1, i / (motif ? motif.attack * synthRate : 72)) * (1 - u) ** (motif?.decay ?? 2.1);
        pcm[first + i] = pcm[first + i]! + accent * envelope * (ring + noise * 0.04 * air * Math.exp(-8 * u));
      }
    }
  }
  // Cascaded two-pole warm low-pass (~1.6 kHz) removes any residual high-frequency edge.
  let lp1 = 0,
    lp2 = 0;
  for (let i = 0; i < pcm.length; i++) {
    lp1 += 0.38 * (pcm[i]! - lp1);
    lp2 += 0.38 * (lp1 - lp2);
    pcm[i] = Math.tanh(lp2 * 1.18);
  }
  return pcm;
}
