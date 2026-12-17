import { useLayoutEffect, useRef } from 'react';
import type { Side } from '../core/catalog';
import {
  resolveVoiceRoomState, type VoiceActor, type VoiceCue, type VoiceRoomState, type VoiceTimeline,
} from '../core/voice-timeline';
import { VIZ_HEIGHT, VIZ_WIDTH, voiceVizPixels } from '../core/voice-viz';
import './voice-room.css';

const emblem = { blue: '/assets/emblem_cn_white.png', red: '/assets/emblem_us_white.png' };
const digits = (n: number) => String(n).padStart(2, '0');

function Mic() {
  return (
    <svg width="15" height="17" viewBox="0 0 18 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="6" y="1.5" width="6" height="10" rx="3" fill="currentColor" />
      <path d="M2.5 8v1a6.5 6.5 0 0 0 13 0V8M9 15.5V19M5 19h8" />
    </svg>
  );
}

function Trace({ side, active, time, clean }: {
  side: Side; active?: VoiceCue; time: number; clean: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const speaking = active?.side === side;
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d', { alpha: false });
    if (!ctx || clean) return;
    ctx.putImageData(new ImageData(voiceVizPixels(side, active, time), VIZ_WIDTH, VIZ_HEIGHT), 0, 0);
  }, [side, active, time, clean]);
  return (
    <canvas ref={ref} className="vr-trace" data-trace={side} data-live={speaking}
      aria-label={side === 'blue' ? 'CNL speech spectrum' : 'AML speech oscilloscope'}
      width={VIZ_WIDTH} height={VIZ_HEIGHT} style={{ visibility: clean ? 'hidden' : 'visible' }} />
  );
}

function Roster({ actors, state }: { actors: VoiceActor[]; state: VoiceRoomState }) {
  return (
    <div className="vr-roster">
      {actors.map(actor => {
        const cue = state.seats[actor.id], on = actor.id === state.active?.speaker;
        const src = actor.avatar ?? cue?.avatarUrl ?? actor.portraitDir + '/normal.png';
        return (
          <div key={actor.id} className="vr-seat" data-seat={actor.seat ?? actor.id}
            data-live={on} data-expression={cue?.expression ?? 'normal'}>
            <img src={src} alt={actor.name} width="126" height="126" />
            <div className="vr-seat-caption">
              <span>{actor.seat ? actor.seat + ' ' + actor.role : 'COACH'}</span>
              <b>{actor.seat ? actor.name : actor.code.replace('COACH ', '')}</b>
            </div>
            {on && <span className="vr-mic"><Mic /> LIVE</span>}
          </div>
        );
      })}
    </div>
  );
}

function Portrait({ actor, cue, on }: { actor: VoiceActor; cue?: VoiceCue; on: boolean }) {
  return (
    <div className="vr-portrait">
      {actor.card ? (
        <>
          <img src={actor.card} width="228" height="285" alt={actor.name} />
          <div className="vr-coach-plate">
            <strong>{actor.name} · {actor.code}</strong>
            <span>{actor.model}</span>
          </div>
        </>
      ) : (
        <>
          <div className="vr-portrait-strip">
            <span>{on ? 'ON MIC' : 'MONITOR'} //</span> {actor.seat} · {actor.role}
          </div>
          <img src={cue?.avatarUrl} width="228" height="228" alt={actor.name} />
          <div className="vr-player-plate">{actor.code} · {actor.model}</div>
        </>
      )}
    </div>
  );
}

function Transcript({ cue, side }: { cue?: VoiceCue; side: Side }) {
  if (!cue) return (
    <div className="vr-wait">
      <img src={emblem[side]} alt="" height="56" width="56" />
      <div>{side === 'blue' ? 'CNL' : 'AML'}<small>COMMS STANDBY</small></div>
    </div>
  );
  const zh = cue.subtitleZh, en = cue.ttsText;
  const fontSize = side === 'blue' ? (zh.length > 75 ? 20.5 : 23) : (zh.length > 70 ? 19.5 : 21.5);
  return (
    <div className="vr-transcript" data-cue={cue.cueId}>
      <p lang="zh-CN" style={{ fontSize }}>{zh.replace(/——/g, '\u2060——')}</p>
      {side === 'red' && <p lang="en" style={{ fontSize: en.length > 165 ? 13.5 : 14.5 }}>{en}</p>}
    </div>
  );
}

function Wing({ side, timeline, state, time, clean }: {
  side: Side; timeline: VoiceTimeline; state: VoiceRoomState; time: number; clean: boolean;
}) {
  const blue = side === 'blue', team = timeline.sides[side];
  const cue = state.latest[side], on = state.active?.side === side;
  const actor = timeline.cast[cue?.speaker ?? team.coach]!;
  const actors = Object.values(timeline.cast).filter(a => a.side === side)
    .sort((a, b) => (a.seat ?? '').localeCompare(b.seat ?? ''));
  const { brightness, saturation } = state.lights[side];
  const status = !cue ? (blue ? 'STANDBY // BLUE TERMINAL' : 'STANDBY // RED DECK')
    : (blue ? 'TACTICAL SYNC' : 'COMMS LINK') + (on ? ' // LIVE' : ' // HOLD');
  return (
    <section className={'vr-wing vr-' + side} data-wing={side} data-feature={actor.id}
      aria-label={team.team} style={{ filter: 'brightness(' + brightness + ') saturate(' + saturation + ')' }}>
      <div className="vr-banner">
        <strong>{team.team}</strong><i>//</i>
        {blue ? 'TACTICAL COMMS TERMINAL' : 'ANGLED BROADCAST DECK'}
        <span className="vr-channel">{blue ? 'CH-01 [ZH-CN]' : 'CH-02 [EN-US / ZH-SUB]'}</span>
        <span className="vr-signal" aria-hidden><i /><i /><i /><i /></span>
      </div>
      <Roster actors={actors} state={state} />
      <div className="vr-feature">
        <Portrait actor={actor} cue={cue} on={on} />
        <div className="vr-voice">
          <div className="vr-title">
            <strong>{actor.name}</strong>
            <span>{actor.seat ? actor.seat + ' · ' + actor.role : 'HEAD COACH'}</span>
            <small>{actor.model}</small>
          </div>
          <div className="vr-tags">
            <div className="vr-tag" data-badge={Boolean(cue?.badge)}>
              <span>{cue?.badge ?? status}</span>
            </div>
            <span className="vr-link" data-live={on}><Mic /> {on ? 'ON AIR' : 'STANDBY'}</span>
          </div>
          <Trace side={side} active={state.active} time={time} clean={clean} />
          <Transcript cue={cue} side={side} />
        </div>
      </div>
    </section>
  );
}

export function VoiceRoomStage({ timeline, tMs, cleanPlate }: {
  timeline: VoiceTimeline; tMs: number; cleanPlate: boolean;
}) {
  const state = resolveVoiceRoomState(timeline, tMs);
  const { step, active, number } = state;
  return (
    <div className="voice-room" data-active-cue={active?.cueId} data-step={step}>
      <header className="vr-header">
        <div><img src={emblem.blue} alt="" /><b>CNL</b> · BLUE SIDE · 1ST PICK · COACH LIANG</div>
        <div className="vr-headline">
          <b>WORLDS S16</b> · DRAFT VOICE ROOM <span>// LIVE TEAM COMMS</span>
          <strong>{state.phase}</strong>
        </div>
        <div>COACH DARIO · 2ND PICK · RED SIDE · <b>AML</b><img src={emblem.red} alt="" /></div>
      </header>
      <Wing side="blue" timeline={timeline} state={state} time={tMs} clean={cleanPlate} />
      <div className="vr-spine" data-side={active?.side} data-step={step}>
        <span>STEP</span><b>{state.stepLabel}</b>
        <div className="vr-ruler">
          {timeline.locksMs.map((t, i) => <i key={t} data-lit={i <= step} />)}
        </div>
        <div className="vr-source">
          <Mic />
          {active?.side === 'blue' ? '◀ CNL' : active ? 'AML ▶' : '—'}
        </div>
        <i className="vr-line" />
        <span>CUE</span><b>{digits(number)}</b><span>/ {timeline.cues.length}</span>
      </div>
      <Wing side="red" timeline={timeline} state={state} time={tMs} clean={cleanPlate} />
    </div>
  );
}
