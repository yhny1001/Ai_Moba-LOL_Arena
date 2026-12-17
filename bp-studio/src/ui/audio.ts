import { catalog } from '../core/catalog';
import type { Session } from '../core/session';
import type { Frame } from '../core/timeline';
let context: AudioContext | undefined, line: HTMLAudioElement | undefined;
export function enableAudio() {
  context ??= new AudioContext();
  void context.resume().catch(() => {});
}
export function soundCue(
  kind: 'pick' | 'ban' | 'final' | 'swap-init' | 'swap',
  slug: string | null,
  s: Session,
) {
  if (s.sound && context?.state !== 'running') enableAudio();
  if (s.sound && context) {
    const notes =
      kind === 'ban'
        ? [310, 190]
        : kind === 'pick'
          ? [620, 930]
          : kind === 'swap-init'
            ? [760, 1020]
            : kind === 'swap'
              ? [540, 810, 1180]
              : [440, 660, 880, 1100];
    const stepSec = kind === 'swap' ? 0.038 : kind === 'swap-init' ? 0.045 : 0.052;
    const durSec = kind === 'swap-init' ? 0.14 : kind === 'swap' ? 0.19 : 0.24;
    notes.forEach((freq, i) => {
      const ctx = context!,
        osc = ctx.createOscillator(),
        gain = ctx.createGain(),
        at = ctx.currentTime + stepSec * i;
      osc.type = kind === 'swap' || kind === 'swap-init' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.11, at + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + durSec - 0.01);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + durSec);
    });
  }
  if (kind === 'pick' && slug && s.voice) {
    line?.pause();
    const local = '/cdragon/vo/' + slug + '.ogg';
    const remote =
      'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/zh_cn/v1/champion-choose-vo/' +
      catalog.get(slug)?.key +
      '.ogg';
    const audio = new Audio(local);
    line = audio;
    audio.onerror = () => {
      audio.onerror = null;
      audio.src = remote;
      void audio.play().catch(() => {});
    };
    void audio.play().catch(() => {});
  }
}
export function playChange(prev: Frame | null, cur: Frame, s: Session) {
  if (!prev) return;
  if (cur.phase === 'final' && prev.phase !== 'final') soundCue('final', null, s);
  else if (cur.activeSwap && !prev.activeSwap) soundCue('swap-init', null, s);
  else if (cur.activeSwap?.stage === 'slide' && prev.activeSwap?.stage === 'highlight')
    soundCue('swap', null, s);
  else if (cur.cursor === prev.cursor + 1) {
    const v = s.steps[cur.cursor - 1]!;
    soundCue(v.action, v.champion, s);
  }
}
