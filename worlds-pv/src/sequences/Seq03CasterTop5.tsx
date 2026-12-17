import {AbsoluteFill, Img, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {SHOT_SLOTS, TOP5_DPM_LEADERS, type Top5LeaderItem} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {PlayerCutout} from '../components/PlayerCutout';
import {WorldsCrest} from '../components/WorldsLogos';
import {counter, enter} from '../components/motion';

// Top alpha in the supplied 960 × 1440 portraits, so all five break the rim by 54 px.
const portraitTops = [36, 51, 109, 43, 36];

function RankedPortrait({player}: {player: Top5LeaderItem}) {
  const frame = useCurrentFrame();
  const index = player.rank - 1;
  const show = enter(frame, 7 + index * 3, 29);
  const width = 384;
  return (
    <div style={{position: 'relative', flex: '1 1 0', opacity: show,
      transform: `translateY(${(1 - show) * 35}px)`}}>
      <PlayerCutout src={player.portrait} name={player.id} offset={[-8, -4]}
        style={{width, left: '50%', marginLeft: -width / 2 - 10, top: 4 - portraitTops[index] * width / 960}}/>
    </div>
  );
}

function RankLabel({player}: {player: Top5LeaderItem}) {
  const frame = useCurrentFrame();
  const index = player.rank - 1;
  const show = enter(frame, 7 + index * 3, 29);
  return (
    <div style={{position: 'relative', flex: '1 1 0', height: '100%', minWidth: 0, opacity: show,
      transform: `translateY(${(1 - show) * 35}px)`}}>
      <div className="display" style={{position: 'absolute', right: 8, top: 8, fontSize: 25,
        color: '#001AFF', writingMode: 'vertical-rl', textOrientation: 'sideways',
        WebkitTextStroke: '4px #F3F5F9', paintOrder: 'stroke fill'}}>{player.id}</div>
      <div className="display" style={{position: 'absolute', left: '50%', bottom: 12, transform: 'translateX(-50%)',
        display: 'flex', height: 37, fontSize: 29}}>
        <span style={{background: '#001AFF', color: 'white', width: 36, display: 'grid', placeItems: 'center'}}>{player.rank}</span>
        <span style={{background: 'white', color: '#001AFF', width: 79, display: 'grid', placeItems: 'center'}}>
          {counter(player.dpm, frame, 10 + index * 3, 55 + index * 3)}
        </span>
      </div>
    </div>
  );
}

export function Seq03CasterTop5() {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const reveal = spring({frame, fps, config: {damping: 22, stiffness: 240}});
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <BroadcastShot slot={SHOT_SLOTS.casterDesk}/>
      <div style={{position: 'absolute', left: 0, top: 816, width: 1920, height: 264, display: 'flex',
        transform: `translateY(${(1 - reveal) * 328}px)`}}>
        <div style={{position: 'relative', width: 390, height: '100%', background: '#001AFF', display: 'flex',
          alignItems: 'center', justifyContent: 'center', gap: 8}}>
          <WorldsCrest width={157} height={164}/>
          <span className="display" style={{fontSize: 140}}>G5</span>
        </div>
        <div style={{position: 'relative', flex: 1, display: 'flex', background: '#F3F5F9', borderBottom: '3px solid #001AFF'}}>
          <Img src={staticFile('art/white-folds.png')} alt="" style={{position: 'absolute', width: '100%', height: '100%',
            objectFit: 'cover', opacity: .5}}/>
          <div style={{position: 'relative', width: 373, flexShrink: 0, color: '#06080F', textAlign: 'center',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 15}}>
            <div className="han" style={{fontSize: 46, letterSpacing: -2}}>前四局分均伤害</div>
            <div className="display" style={{fontSize: 45, color: 'white', background: '#001AFF', padding: '4px 20px 5px'}}>TOP5</div>
            <div style={{position: 'absolute', bottom: 13, fontFamily: 'var(--han)', fontSize: 15}}>*数据截止至总决赛G4</div>
          </div>
          <div style={{flex: 1, position: 'relative'}}>
            <div style={{position: 'absolute', inset: '-54px 0 0', display: 'flex', overflow: 'hidden'}}>
              {TOP5_DPM_LEADERS.map((player) => <RankedPortrait key={player.id} player={player}/>)}
            </div>
            <div style={{position: 'absolute', inset: 0, display: 'flex'}}>
              {TOP5_DPM_LEADERS.map((player) => <RankLabel key={player.id} player={player}/>)}
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}
