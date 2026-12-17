import {useLayoutEffect, useRef} from 'react';
import * as T from 'three';
import {AbsoluteFill, Audio, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {state, names, lanes, marks, blue, red, start} from './cut';
import {light} from './light';
import {company} from './cast';
import {stage} from './arena';
import {battlefield} from './river';
import {titles} from './titles';

function create(canvas: HTMLCanvasElement, ink: HTMLCanvasElement) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(43, 16 / 9, 0.08, 130);
  const fx = light(canvas, scene, camera);
  const actors = company();
  const podium = stage(scene, camera, actors),
    field = battlefield(scene, camera, actors);
  const ctx = ink.getContext('2d')!;
  return {
    show: (frame: number, player?: number) => {
      const x = state(player === undefined ? frame : 2430 + (player % 5) * 192 + (player >= 5 ? 54 : 0) + frame);
      if (player !== undefined) {
        x.s = 0.53 + Math.min(frame, 54) / 36;
        x.u = x.s / 2.3;
        x.name = player >= 5 ? 'also' : 'other';
        x.role = player % 5;
        x.map = false;
      }
      actors.reset(x);
      podium(x, player);
      const labels = field(x);
      fx.draw(x);
      ctx.resetTransform();
      ctx.clearRect(0, 0, 1920, 1080);
      if (player === undefined) titles(ctx, x, labels);
    },
    dispose: () => {
      fx.destroy();
      actors.dispose();
    },
  };
}
function View({player}: {player?: number}) {
  const web = useRef<HTMLCanvasElement>(null),
    ink = useRef<HTMLCanvasElement>(null);
  const engine = useRef<ReturnType<typeof create>>();
  const f = useCurrentFrame();
  useLayoutEffect(() => {
    const e = create(web.current!, ink.current!);
    engine.current = e;
    return () => e.dispose();
  }, []);
  useLayoutEffect(() => engine.current!.show(f, player), [f, player]);
  return (
    <AbsoluteFill style={{background: '#000'}}>
      <canvas width={1920} height={1080} ref={web} />
      <canvas width={1920} height={1080} style={{position: 'absolute', inset: 0}} ref={ink} />
    </AbsoluteFill>
  );
}
export function CloseUp({player, finale = false}: {player: number; finale?: boolean}) {
  const frame = useCurrentFrame(),
    lane = player % 5,
    side = player >= 5 ? 1 : 0;
  const col = side ? red : blue,
    p = start(frame / 17),
    dir = side ? -1 : 1;
  return (
    <AbsoluteFill style={{overflow: 'hidden', background: '#02040a'}}>
      <View player={player} />
      <AbsoluteFill
        style={{background: 'linear-gradient(' + (side ? 90 : 270) + 'deg,#030714e8 4%,#070f21b0 34%,transparent 61%)'}}
      />
      <div
        style={{
          position: 'absolute',
          width: 845,
          left: side ? 50 : 1025,
          top: 322,
          color: '#fffcf1',
          textAlign: 'center',
          textShadow: '0 6px 22px #000b',
          transform: 'translateX(' + dir * 135 * (1 - p) + 'px)',
          opacity: 0.34 + 0.66 * p,
        }}
      >
        <div style={{font: '700 48px Rajdhani', letterSpacing: 9, color: col}}>
          {side ? 'AML' : 'CNL'}　/　0{lane + 1}　{marks[lane]}
        </div>
        <div style={{font: '400 ' + (lane === 2 && !side ? 184 : 214) + 'px/1.48 Anton', letterSpacing: 1}}>
          {names[side][lane]}
        </div>
        <div style={{width: 465 * p, margin: '0 auto 28px', height: 5, background: col}} />
        <div style={{font: '900 54px "PingFang SC", sans-serif', letterSpacing: 13}}>
          {finale ? '连续三次击杀' : (side ? '全美班' : '全华班') + '　' + lanes[lane]}
        </div>
      </div>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            top: -200,
            left: dir * (frame * 172 - 1100 - 85 * i) + 960,
            transform: 'skewX(-19deg)',
            background: i === 1 ? '#fff' : col,
            width: i === 0 ? 72 : 9,
            height: 1500,
            opacity: 0.6,
          }}
        />
      ))}
    </AbsoluteFill>
  );
}
export function Pulse() {
  return (
    <WorldsFrame>
      <View />
      <Audio src={staticFile('pulse/theme.m4a')} />
    </WorldsFrame>
  );
}
