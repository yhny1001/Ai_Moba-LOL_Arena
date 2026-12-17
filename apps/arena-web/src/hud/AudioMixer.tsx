import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { ArenaAudio } from '../stage/audio.js';
import { audioChannels, type AudioChannel, type MixerSnapshot } from '../stage/audioContracts.js';
import './audio-mixer.css';

const labels: Record<AudioChannel, string> = {
  sfx: '战斗音效 (SFX)', bgm: '动态配乐 (BGM)', voice: '赛事播报 (VO)', ambience: '峡谷环境 (AMB)',
};
const hints: Record<MixerSnapshot['status'], string> = {
  locked: '等待开启', armed: '等待浏览器解锁', playing: '声音已开启', muted: '主声道已静音', unavailable: '浏览器音频不可用',
};

function Speaker({ muted }: { muted: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4Z" />
    <path d={muted ? 'm17 9 5 6m0-6-5 6' : 'M16 8q5 4 0 8m2-11q8 7 0 14'} /></svg>;
}

export function AudioMixer({ sound }: { sound: ArenaAudio }) {
  const mix = useSyncExternalStore(sound.subscribe, sound.getSnapshot, sound.getSnapshot);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ right: 12, top: 48 });
  const controls = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLElement>(null);
  const id = useId();
  useEffect(() => sound.armAutoUnlock(), [sound]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      } else if (event.key.toLowerCase() === 'm' && !event.repeat && !document.querySelector('dialog[open]') &&
          !document.activeElement?.closest('input, textarea, select, [contenteditable]')) {
        event.preventDefault();
        sound.toggle();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open, sound]);
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect) setAnchor({ right: Math.max(8, Math.min(innerWidth - Math.min(282, innerWidth - 16) - 8, innerWidth - rect.right)),
        top: Math.min(rect.bottom + 8, Math.max(8, innerHeight - (panel.current?.offsetHeight ?? 200) - 8)) });
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !controls.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
    };
    position();
    panel.current?.focus();
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('resize', position); document.removeEventListener('pointerdown', outside); };
  }, [open]);
  const muteLabel = mix.muted ? '开启音效' : '静音';
  return <div className="arena-audio-controls" ref={controls}>
    <button type="button" className="audio-toggle" aria-label={muteLabel} title={`${muteLabel} (M)`}
      aria-pressed={mix.muted} onClick={() => sound.toggle()}><Speaker muted={mix.muted} />{mix.muted && <span className="audio-unmute-hint">开启原声</span>}</button>
    <button type="button" ref={trigger} className="audio-mixer-trigger" title="混音器" aria-label="混音器"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3v5m0 4v5m6-14v8m0 4v2m6-14v2m0 4v8M2 10h4m2 3h4m2-6h4" /></svg>
    </button>
    {open && createPortal(<section ref={panel} id={id} className="arena-audio-panel" style={anchor} role="dialog"
      aria-labelledby={`${id}-title`} tabIndex={-1}>
      <header><h2 id={`${id}-title`}>混音器</h2><span role="status">{hints[mix.status]}</span></header>
      {audioChannels.map(channel => {
        const value = mix.channels[channel], percent = Math.round(100 * value.gain), label = labels[channel];
        return <div className="audio-mixer-row" key={channel}>
          <button type="button" role="switch" aria-checked={!value.muted} aria-label={label} title={`${value.muted ? '开启' : '静音'}${label}`}
            onClick={() => sound.setChannelMuted(channel, !value.muted)}><Speaker muted={value.muted} /><span>{label}</span></button>
          <input type="range" min="0" max="100" step="1" aria-label={`${label}音量`} aria-valuetext={`${percent}%`}
            value={percent} onChange={event => sound.setChannelGain(channel, Number(event.currentTarget.value) / 100)} />
          <span className="audio-mixer-level" aria-hidden="true">{percent}%</span>
        </div>;
      })}
    </section>, document.body)}
  </div>;
}
