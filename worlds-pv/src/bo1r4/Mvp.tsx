import type {ReactNode} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Art, asset, clock, ease, kilo, linear, number, RoleMark, useLanding} from '../game2/graphics';
import {Bo1Equipment} from './PostGame';
import type {Bo1Match} from './results';
import {bo1Roster, bo1Teams} from './roster';
import '../game2/mvp.css';

const tickerText = 'THIS IS OUR MOMENT · AI MOBA SHOWCASE BO1 · PLAYER OF THE GAME';

function Ticker({bottom = false}: {bottom?: boolean}) {
  const frame = useCurrentFrame();
  const tileWidth = 840;
  const offset = (frame * 1.08) % tileWidth;
  return (
    <div className={'g2-ticker ' + (bottom ? 'bottom' : 'top')}>
      <div style={{transform: 'translateX(' + (bottom ? offset - tileWidth : -offset) + 'px)'}}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} style={{width: tileWidth}}>
            {tickerText}
            <i />
          </span>
        ))}
      </div>
    </div>
  );
}

function KimiTalentStage({totalFrames = 740}: {totalFrames?: number}) {
  const frame = useCurrentFrame();
  const push = linear(frame, 5, Math.max(60, totalFrames - 26));
  const light = 0.5 + 0.5 * Math.sin(frame / 62);
  return (
    <AbsoluteFill>
      <Art
        file="studio/indigo_velvet_stage.png"
        className="g2-velvet"
        style={{transform: 'scale(' + (1.04 + push * 0.012) + ') translateX(' + (7 - push * 16) + 'px)'}}
      />
      <div className="g2-mvp-wash" />
      <div
        className="g2-stage-light"
        style={{opacity: 0.58 + light * 0.18, transform: 'translateX(' + push * 17 + 'px)'}}
      />
      <Art
        file={bo1Teams.red.emblem}
        className="g2-stage-crest"
        style={{transform: 'translate(' + -push * 18 + 'px,' + push * 6 + 'px)'}}
      />
      <svg className="g2-air" viewBox="0 0 1920 1080" aria-hidden="true">
        {Array.from({length: 39}, (_, i) => {
          const x = ((31 + i * 257) % 1830) + Math.sin(frame / 170 + i) * 12;
          const y = 1010 - ((i * 151 + frame * (0.14 + (i % 4) * 0.035)) % 960);
          const a =
            (0.28 + 0.22 * Math.sin(i * 2.8 + frame / 69)) * Math.min(1, (1010 - y) / 55, (y - 50) / 55);
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={i % 6 === 0 ? 2.25 : 1.3}
              fill={i % 4 ? '#b0d6ff' : '#e3cdb3'}
              opacity={a}
            />
          );
        })}
      </svg>
      <Art file="studio/kimi_studio_matte.png" style={{position: 'absolute', width: 1, height: 1, opacity: 0}} />
      <div
        className="g2-talent"
        style={{
          opacity: frame >= 5 ? 1 : 0,
          transform: 'translate(' + push * 9 + 'px,' + -push * 3 + 'px) scale(' + (1 + push * 0.05) + ')',
          filter: 'drop-shadow(-3px 1px ' + (8 + light * 5) + 'px rgba(94,139,255,' + (0.24 + light * 0.13) + '))',
        }}
      >
        <Art
          file="studio/kimi_studio_cool_cobalt_4k.png"
          alt="Kimi"
          style={{
            width: '100%',
            height: '100%',
          }}
        />
      </div>
      <div className="g2-mvp-edge" />
    </AbsoluteFill>
  );
}

function Impact({
  at,
  className,
  children,
  onBeat = false,
}: {
  at: number;
  className: string;
  children: ReactNode;
  onBeat?: boolean;
}) {
  const frame = useCurrentFrame();
  const land = useLanding(at - 1, 31);
  const opacity = onBeat ? (frame >= at ? 0.86 + 0.14 * Math.min(1, land) : 0) : linear(frame, at, at + 8);
  return (
    <div
      className={className}
      style={{
        opacity,
        transform: 'translateY(' + (1 - land) * (onBeat ? 12 : 26) + 'px) scale(' + (1 + (1 - land) * 0.042) + ')',
        transformOrigin: 'left center',
      }}
    >
      {children}
    </div>
  );
}

export function Bo1R4Mvp({report, replay, totalFrames = 740}: Bo1Match & {totalFrames?: number}) {
  const frame = useCurrentFrame();
  const score = report.seats.R4;
  const player = bo1Roster.red[3]!;
  const timeline = report.economyTimeline;
  const minutes = timeline[timeline.length - 1]!.min;
  const soulTick = replay.soulTicks[3]!;
  const clutchTick = replay.clutchTicks[replay.clutchTicks.length - 2]!;
  const stat = (index: number) => ease(frame, 42 + index * 5, 107 + index * 5);
  return (
    <AbsoluteFill className="g2-mvp">
      <KimiTalentStage totalFrames={totalFrames} />
      <div className="g2-mvp-info">
        <div className="g2-award-meta">
          <span>SHOWCASE BO1 · FEATURE MATCH</span>
          <b>
            CNL {report.red.kills} — {report.blue.kills} AML　·　{report.durationStr}
          </b>
        </div>
        <Impact className="g2-award-title" at={5} onBeat>
          PLAYER OF THE GAME
        </Impact>
        <Impact className="g2-award-id" at={5} onBeat>
          <div>
            <span>CNL ·</span>
            <strong>{player.name}</strong>
            <b>MVP</b>
          </div>
          <p>
            <RoleMark role={player.role} size={25} />
            BOT CARRY · {player.hero}
          </p>
        </Impact>
        <Impact className="g2-award-kda" at={14}>
          <div>
            <b>{score.k}</b>
            <i>/</i>
            <b>{score.d}</b>
            <i>/</i>
            <b>{score.a}</b>
          </div>
          <span>
            KDA<strong>{((score.k + score.a) / score.d).toFixed(2)}</strong>
          </span>
        </Impact>
        <Impact className="g2-build-row" at={24}>
          <div className="g2-build-label">
            FINAL BUILD<span>终局出装</span>
          </div>
          <Bo1Equipment replay={replay} seat="R4" large />
        </Impact>
        <div className="g2-award-metrics" style={{opacity: ease(frame, 34, 51)}}>
          <div>
            <span>参团率</span>
            <b>
              {(((score.k + score.a) / report.red.kills) * 100 * stat(0)).toFixed(1)}
              <em>%</em>
            </b>
            <small>{score.cs} CS</small>
          </div>
          <div>
            <span>英雄伤害</span>
            <b>{kilo(score.dmg * stat(1))}</b>
            <small>{Math.round(score.dmg / minutes)} DPM · 全队最高</small>
          </div>
          <div>
            <span>伤害转化率</span>
            <b>
              {((score.dmg / score.earned) * 100 * stat(2)).toFixed(1)}
              <em>%</em>
            </b>
            <small>{kilo(score.earned)} GOLD</small>
          </div>
          <div>
            <span>视野得分</span>
            <b>{number(score.vision * stat(3))}</b>
            <small>鹰击长空全图侦察</small>
          </div>
        </div>
        <Impact className="g2-award-honors" at={55}>
          <div>
            <b>{clock(soulTick / replay.tickRateHz)}</b>
            <span>7.7K 逆风夺取山脉龙魂</span>
          </div>
          <div>
            <b>{clock(clutchTick / replay.tickRateHz)}</b>
            <span>高地双杀终结 16 杀战神诺手</span>
          </div>
        </Impact>
      </div>
      <Ticker />
      <Ticker bottom />
    </AbsoluteFill>
  );
}
