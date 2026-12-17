import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {SERIES_MATCHES} from '../data/game5Data';
import {BroadcastTrim} from '../components/BroadcastGraphics';
import {S16Backdrop} from '../components/S16Backdrop';
import {TeamMark, Worlds26Mark} from '../components/WorldsLogos';
import {enter, progress} from '../components/motion';

const matchWidth = 310;
const gameTops = [247, 413, 579, 745];
const connections = [
  'M520 324 H602 V407 H682', 'M520 490 H602 V407 H682',
  'M520 656 H602 V739 H682', 'M520 822 H602 V739 H682',
  'M682 407 H759 V573 H844', 'M682 739 H759 V573 H844', 'M1162 573 H1292',
];

function TeamRow({code, score, losing = false, show}: {code: string; score: number; losing?: boolean; show: number}) {
  return <div style={{display: 'flex', alignItems: 'center', marginTop: 5, height: 51,
    background: losing ? '#8A92A6' : '#FFFFFF', color: '#06080F', padding: '0 13px',
    gap: 19, opacity: show, transform: `translateX(${(1 - show) * -9}px)`}}>
    <TeamMark team={code} width={39} height={39}/>
    <span className="display" style={{fontSize: 34, flex: 1}}>{code}</span>
    <span className="display" style={{fontSize: 35, minWidth: 43, textAlign: 'right', borderLeft: '1px solid #06080F'}}>{score}</span>
  </div>;
}

function GameBlock({index}: {index: number}) {
  const frame = useCurrentFrame();
  const match = SERIES_MATCHES[index];
  const teams = [
    {code: match.blueTeam, score: match.blueScore, won: match.winner === 'blue'},
    {code: match.redTeam, score: match.redScore, won: match.winner === 'red'},
  ].sort((a, b) => Number(b.won) - Number(a.won));
  const show = enter(frame, 5 + index * 3);
  return (
    <div style={{position: 'absolute', left: 202, top: gameTops[index], width: matchWidth, opacity: show,
      transform: `translateY(${(1 - show) * 16}px)`}}>
      <div style={{height: 36, background: '#002BFF', padding: '0 10px', display: 'flex',
        alignItems: 'center', justifyContent: 'space-between', fontSize: 26, fontWeight: 700}}>
        <span>{match.code}</span><span>{match.time}</span>
      </div>
      {teams.map(({code, score, won}, n) => <TeamRow key={code} code={code} score={score} losing={!won}
        show={enter(frame, 8 + index * 3 + n * 2)}/>)}
    </div>
  );
}

export function Seq02SeriesBracket() {
  const frame = useCurrentFrame();
  const title = enter(frame);
  const final = enter(frame, 45);
  const tiedSeries = SERIES_MATCHES[SERIES_MATCHES.length - 1];
  return (
    <AbsoluteFill>
      <S16Backdrop/>
      <BroadcastTrim bottom/>
      <div style={{position: 'absolute', left: 395, right: 395, top: 64, height: 112, display: 'flex',
        transform: `translateY(${(1 - title) * -18}px)`, opacity: title}}>
        <div style={{width: 136, background: '#0022FF', display: 'grid', placeItems: 'center'}}>
          <Worlds26Mark width={109} height={77}/>
        </div>
        <div className="display" style={{flex: 1, background: '#030A22', fontSize: 74, letterSpacing: -1.5,
          display: 'grid', placeItems: 'center'}}>KNOCKOUT // GAME 5 DECIDER</div>
      </div>
      <div style={{position: 'absolute', left: 162, right: 162, top: 218, bottom: 90, background: 'rgba(0,2,18,.50)'}}/>
      <svg width="1920" height="1080" style={{position: 'absolute'}} aria-hidden="true">
        {connections.map((d, i) => <path key={d} d={d} fill="none" stroke="white" strokeWidth="2" pathLength="1"
          strokeDasharray="1" strokeDashoffset={1 - progress(frame, 14 + i * 3, 54 + i * 3)}/>)}
      </svg>
      {SERIES_MATCHES.map((match, i) => <GameBlock key={match.code} index={i}/>)}
      <div style={{position: 'absolute', left: 846, top: 498, width: matchWidth, opacity: enter(frame, 29)}}>
        <div style={{height: 36, background: '#002BFF', padding: '0 12px', display: 'flex',
          alignItems: 'center', justifyContent: 'space-between', fontSize: 25, fontWeight: 700}}>
          <span>SERIES SCORE</span><span>AFTER G4</span>
        </div>
        <TeamRow code={tiedSeries.blueTeam} score={tiedSeries.blueScore} show={enter(frame, 32)}/>
        <TeamRow code={tiedSeries.redTeam} score={tiedSeries.redScore} show={enter(frame, 35)}/>
      </div>
      <div style={{position: 'absolute', left: 1292, top: 510, width: 386, height: 126, background: '#002BFF',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column',
        gap: 1, opacity: final, transform: `scale(${.94 + .06 * final})`}}>
        <div style={{fontSize: 25, fontWeight: 700, letterSpacing: 2}}>GAME 5</div>
        <div className="display" style={{fontSize: 67}}>CHAMPION</div>
      </div>
      <div style={{position: 'absolute', left: 162, right: 162, top: 916, height: 74, display: 'grid',
        placeItems: 'center', background: '#07184D', borderTop: '1px solid rgba(255,255,255,.45)',
        fontSize: 30, fontWeight: 700, letterSpacing: 1, opacity: enter(frame, 26)}}>
        FEARLESS DRAFT · 40 EXHAUSTED MODELS (G1–G4)
      </div>
    </AbsoluteFill>
  );
}
