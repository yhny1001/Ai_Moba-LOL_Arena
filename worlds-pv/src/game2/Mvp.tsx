import type {ReactNode} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Art, asset, clock, ease, kilo, linear, number, RoleMark, useLanding} from './graphics';
import {Equipment} from './PostGame';
import type {Match} from './results';
import {roster, teams} from './roster';
import './mvp.css';

const tickerText = 'THIS IS OUR MOMENT · AI MOBA GRAND FINALS GAME 02 · PLAYER OF THE GAME';
function Ticker({bottom = false}: {bottom?: boolean}) {
  const frame = useCurrentFrame();
  const tileWidth = 840;
  const offset = frame * 1.08 % tileWidth;
  return <div className={'g2-ticker ' + (bottom ? 'bottom' : 'top')}>
    <div style={{transform: 'translateX(' + (bottom ? offset - tileWidth : -offset) + 'px)'}}>
      {[0, 1, 2, 3].map(i => <span key={i} style={{width: tileWidth}}>{tickerText}<i/></span>)}
    </div>
  </div>;
}

function TalentStage() {
  const frame = useCurrentFrame();
  const push = linear(frame, 5, 714);
  const light = .5 + .5 * Math.sin(frame / 62);
  const matte = 'url("' + asset('studio/qwen_studio_matte.png') + '")';
  return <AbsoluteFill>
    <Art file="studio/indigo_velvet_stage.png" className="g2-velvet"
      style={{transform: 'scale(' + (1.04 + push * .012) + ') translateX(' + (7 - push * 16) + 'px)'}}/>
    <div className="g2-mvp-wash"/>
    <div className="g2-stage-light" style={{opacity: .58 + light * .18, transform: 'translateX(' + push * 17 + 'px)'}}/>
    <Art file={teams.blue.emblem} className="g2-stage-crest" style={{transform: 'translate(' + (-push * 18) + 'px,' + push * 6 + 'px)'}}/>
    <svg className="g2-air" viewBox="0 0 1920 1080" aria-hidden="true">
      {Array.from({length: 39}, (_, i) => {
        const x = (31 + i * 257) % 1830 + Math.sin(frame / 170 + i) * 12;
        const y = 1010 - (i * 151 + frame * (.14 + i % 4 * .035)) % 960;
        const a = (.28 + .22 * Math.sin(i * 2.8 + frame / 69)) * Math.min(1, (1010 - y) / 55, (y - 50) / 55);
        return <circle key={i} cx={x} cy={y} r={i % 6 === 0 ? 2.25 : 1.3} fill={i % 4 ? '#b0d6ff' : '#e3cdb3'} opacity={a}/>;
      })}
    </svg>
    <Art file="studio/qwen_studio_matte.png" style={{position: 'absolute', width: 1, height: 1, opacity: 0}}/>
    <div className="g2-talent" style={{opacity: frame >= 5 ? 1 : 0,
      transform: 'translate(' + push * 9 + 'px,' + (-push * 3) + 'px) scale(' + (1 + push * .05) + ')',
      filter: 'drop-shadow(-3px 1px ' + (8 + light * 5) + 'px rgba(94,139,255,' + (.24 + light * .13) + '))'}}>
      <Art file="studio/qwen_studio_cool_cobalt_4k.png" alt="Qwen" style={{width: '100%', height: '100%',
        maskImage: matte, WebkitMaskImage: matte, maskSize: '100% 100%', WebkitMaskSize: '100% 100%'}}/>
    </div>
    <div className="g2-mvp-edge"/>
  </AbsoluteFill>;
}

function Impact({at, className, children, onBeat = false}: {
  at: number; className: string; children: ReactNode; onBeat?: boolean;
}) {
  const frame = useCurrentFrame();
  const land = useLanding(at - 1, 31);
  const opacity = onBeat ? (frame >= at ? .86 + .14 * Math.min(1, land) : 0) : linear(frame, at, at + 8);
  return <div className={className} style={{opacity,
    transform: 'translateY(' + (1 - land) * (onBeat ? 12 : 26) + 'px) scale(' + (1 + (1 - land) * .042) + ')',
    transformOrigin: 'left center'}}>{children}</div>;
}

export function Mvp({report, replay}: Match) {
  const frame = useCurrentFrame();
  const score = report.seats.B2;
  const rival = report.seats.R2;
  const player = roster.blue[1];
  const timeline = report.economyTimeline;
  const minutes = timeline[timeline.length - 1].min;
  const kills = replay.quadTicks;
  const ocean = replay.oceanTicks;
  const stat = (index: number) => ease(frame, 42 + index * 5, 107 + index * 5);
  return <AbsoluteFill className="g2-mvp">
    <TalentStage/>
    <div className="g2-mvp-info">
      <div className="g2-award-meta"><span>S2 GRAND FINALS · GAME 02</span><b>CNL {report.blue.kills} — {report.red.kills} AML　·　{report.durationStr}</b></div>
      <Impact className="g2-award-title" at={5} onBeat>PLAYER OF THE GAME</Impact>
      <Impact className="g2-award-id" at={5} onBeat>
        <div><span>CNL ·</span><strong>{player.name}</strong><b>MVP</b></div>
        <p><RoleMark role={player.role} size={25}/>JUNGLE · {player.hero}</p>
      </Impact>
      <Impact className="g2-award-kda" at={14}>
        <div><b>{score.k}</b><i>/</i><b>{score.d}</b><i>/</i><b>{score.a}</b></div>
        <span>KDA<strong>{((score.k + score.a) / score.d).toFixed(2)}</strong></span>
      </Impact>
      <Impact className="g2-build-row" at={24}>
        <div className="g2-build-label">FINAL BUILD<span>终局出装</span></div><Equipment replay={replay} seat="B2" large/>
      </Impact>
      <div className="g2-award-metrics" style={{opacity: ease(frame, 34, 51)}}>
        <div><span>参团率</span><b>{((score.k + score.a) / report.blue.kills * 100 * stat(0)).toFixed(1)}<em>%</em></b><small>{score.cs} CS</small></div>
        <div><span>英雄伤害</span><b>{kilo(score.dmg * stat(1))}</b><small>{Math.round(score.dmg / minutes)} DPM</small></div>
        <div><span>伤害转化率</span><b>{(score.dmg / score.earned * 100 * stat(2)).toFixed(1)}<em>%</em></b><small>输出 / 经济</small></div>
        <div><span>对位经济差</span><b>+{number((score.earned - rival.earned) * stat(3))}</b><small>{kilo(score.earned)} GOLD</small></div>
      </div>
      <Impact className="g2-award-honors" at={55}>
        <div><b>{clock(kills[kills.length - 1] / replay.tickRateHz)}</b><span>21 分钟四连斩翻盘</span></div>
        <div><b>{clock(ocean[ocean.length - 1] / replay.tickRateHz)}</b><span>独控四海龙 · 夺取海洋龙魂</span></div>
      </Impact>
    </div>
    <Ticker/><Ticker bottom/>
  </AbsoluteFill>;
}
