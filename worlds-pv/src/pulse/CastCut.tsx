import {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useDelayRender} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {CloseUp} from './Film';
import {LiveGame, type Take} from './LiveGame';
import {clamp, smooth, start, blue, red, gold, TAU} from './cut';

type Call = {from: number; to: number; line: string; excited: boolean; up?: boolean; printed?: boolean};
type Media = {shots: Record<string, Take>; calls: Call[]};
function Reel({from, to, source}: {from: number; to: number; source: number}) {
  return (
    <Sequence from={from} durationInFrames={to - from}>
      <OffthreadVideo muted trimBefore={source} src={staticFile('film.mp4')} style={{width: 1920, height: 1080}} />
    </Sequence>
  );
}
function Rewind() {
  const frame = useCurrentFrame(),
    u = frame / 269,
    p = smooth(u);
  const k = Math.round(352 * (1 - p));
  return (
    <AbsoluteFill style={{background: '#001022', overflow: 'hidden'}}>
      <OffthreadVideo
        muted
        src={staticFile('reverse.mp4')}
        style={{
          width: 1920,
          height: 1080,
          filter: 'saturate(.37) contrast(1.23)',
          opacity: 0.5,
          transform: 'scale(' + (1.4 - 0.33 * p) + ')',
        }}
      />
      <AbsoluteFill
        style={{
          background: 'radial-gradient(circle at center, transparent, #000823a8)',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div style={{font: '700 42px Rajdhani', letterSpacing: 14, color: gold}}>REPLAY　 /　 复盘</div>
        <div style={{font: '400 162px Anton', letterSpacing: 4, color: 'white', margin: '17px 0 31px'}}>
          − {String(Math.floor(k / 20)).padStart(2, '0')} : {String(k % 20).padStart(2, '0')}
        </div>
        <div style={{display: 'flex', gap: 9}}>
          {Array.from({length: 107}, (_, j) => (
            <i
              key={j}
              style={{
                width: 4,
                height: j % 10 ? 18 : 39,
                background: j / 107 > 1 - p ? gold : '#fcffff',
                opacity: Math.abs(j / 107 - 1 + p) < 0.05 ? 1 : 0.72,
              }}
            />
          ))}
        </div>
      </AbsoluteFill>
      {Array.from({length: 11}, (_, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            width: 530,
            height: i % 4 ? 1 : 6,
            left: 1750 * Math.sin(i * 77 + frame / 20),
            top: (i * 139 + frame * 11) % 1080,
            background: '#abeeff55',
          }}
        />
      ))}
    </AbsoluteFill>
  );
}
function Edit({calls}: {calls: Call[]}) {
  const f = useCurrentFrame();
  const line = calls.find((c) => f >= c.from && f < c.to && !c.printed);
  const age = line ? f - line.from : 0;
  const shifts = [166, 660, 1650, 2430, 3390, 4230, 4380, 4649, 5073, 5394, 6204, 6810, 7920, 8049];
  const i = shifts.findIndex((c) => f >= c - 6 && f < c + 7);
  const p = (f - shifts[i] + 6) / 13;
  const main = line?.excited,
    drive = start(age / (main ? 6 : 8));
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {f >= 4649 && f < 5073 && (
        <div
          style={{
            position: 'absolute',
            right: 71,
            top: 54,
            font: '600 27px "PingFang SC", sans-serif',
            letterSpacing: 6,
            color: gold,
          }}
        >
          策略示意
        </div>
      )}
      {line && (
        <div
          style={{
            position: 'absolute',
            top: line.up ? 110 : 912,
            left: 0,
            right: 0,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            height: 111,
          }}
        >
          <div
            style={{
              color: main ? '#ffe69c' : 'white',
              font: '800 ' + (main ? 57 : 50) + 'px/1.34 "PingFang SC","Noto Sans SC",sans-serif',
              textShadow: '0 3px 7px #000, 1px 1px 2px #000',
              WebkitTextStroke: '.85px currentColor',
              letterSpacing: 2,
              background: 'linear-gradient(90deg,transparent,#010615de 10%,#010615df 90%,transparent)',
              padding: '11px 77px 13px',
              transform: 'translateY(' + (1 - drive) * 18 + 'px) scale(' + (1 + (main ? 0.095 : 0) * (1 - drive)) + ')',
              opacity: Math.min(0.62 + 0.38 * drive, clamp((line.to - f) / 3)),
            }}
          >
            {line.line}
          </div>
        </div>
      )}
      {i !== -1 && (
        <AbsoluteFill style={{overflow: 'hidden'}}>
          {[0, 1, 2, 3].map((j) => (
            <div
              key={j}
              style={{
                background: j === 0 ? (i % 2 ? red : blue) : j === 1 ? gold : '#fff',
                position: 'absolute',
                width: [262, 31, 10, 130][j],
                opacity: [0.56, 0.87, 0.72, 0.15][j],
                height: 1400,
                left: -550 + 3350 * p - j * 96,
                top: -140,
                transform: 'skewX(-18deg)',
              }}
            />
          ))}
          <AbsoluteFill style={{background: '#ffedd4', opacity: Math.max(0, Math.sin((p * TAU) / 2)) ** 7 * 0.35}} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
}
export function CastCut() {
  const [data, setData] = useState<Media>();
  const {delayRender, continueRender, cancelRender} = useDelayRender();
  const [wait] = useState(() => delayRender('Reading selected replay events and timed commentary'));
  useEffect(() => {
    Promise.all(['live.json', 'calls.json'].map((name) => fetch(staticFile(name)).then((r) => r.json())))
      .then(([shots, calls]) => {
        setData({shots, calls});
        continueRender(wait);
      })
      .catch(cancelRender);
  }, [wait, continueRender, cancelRender]);
  if (!data) return null;
  return (
    <WorldsFrame>
      <AbsoluteFill style={{background: '#000'}}>
        <Reel from={0} to={166} source={0} />
        <Reel from={660} to={1650} source={331} />
        <Reel from={1650} to={2430} source={1476} />
        {Array.from({length: 5}, (_, lane) => {
          const f = 2430 + lane * 192;
          return (
            <Sequence key={lane} from={f} durationInFrames={192}>
              <Sequence durationInFrames={54}>
                <CloseUp player={lane} />
              </Sequence>
              <Sequence from={54} durationInFrames={54}>
                <CloseUp player={lane + 5} />
              </Sequence>
              <Reel from={108} to={192} source={2256 + lane * 192 + 107} />
            </Sequence>
          );
        })}
        {Object.values(data.shots).map((take) => (
          <Sequence key={take.key} from={take.from} durationInFrames={take.ledger.length}>
            <LiveGame take={take} />
          </Sequence>
        ))}
        <Reel from={4230} to={4380} source={4170} />
        <Sequence from={4380} durationInFrames={269}>
          <Rewind />
        </Sequence>
        <Reel from={4649} to={5073} source={4649} />
        <Reel from={5073} to={5394} source={7060} />
        <Sequence from={7920} durationInFrames={129}>
          <CloseUp player={3} finale />
        </Sequence>
        <Reel from={8049} to={9000} source={8049} />
        <Edit calls={data.calls} />
        <Audio src={staticFile('mix.m4a')} />
      </AbsoluteFill>
    </WorldsFrame>
  );
}
