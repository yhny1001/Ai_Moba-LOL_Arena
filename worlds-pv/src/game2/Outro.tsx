import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {ease, masterVolume, RoyalStinger} from './graphics';
import {Mvp} from './Mvp';
import {PostGame} from './PostGame';
import type {OutroProps} from './results';
import './intro.css';

function ComingSoon() {
  const frame = useCurrentFrame() + 1485;
  const appear = (start: number, end: number, offset: number) => {
    const a = ease(frame, start, end);
    return {opacity: a, transform: 'translateY(' + (1 - a) * offset + 'px)'};
  };
  return <AbsoluteFill className="g2-ending" style={{opacity: 1 - ease(frame, 1845, 1919)}}>
    <div className="g2-ending-inner">
      <div className="g2-ending-tag" style={appear(1500, 1538, 8)}>TO BE CONTINUED</div>
      <strong style={appear(1506, 1549, 14)}>敬请期待</strong>
      <div className="g2-ending-rule" style={{transform: 'scaleX(' + ease(frame, 1517, 1552) + ')'}}/>
      <div className="g2-ending-sub" style={appear(1522, 1559, 8)}>总决赛完整正式版正在制作中</div>
      <div className="g2-ending-detail" style={appear(1531, 1565, 6)}>全程赛事解说 · 角色群像正片 · 完整赛前 BP · 选手高光特写</div>
    </div>
  </AbsoluteFill>;
}

export function Game2OutroPV({match}: OutroProps) {
  const frame = useCurrentFrame();
  if (!match) throw new Error('Game2OutroPV requires the Game 2 match report from calculateMetadata.');
  return <WorldsFrame><AbsoluteFill className="g2">
    <Audio src={staticFile('game2/audio/s16_outro_mvp_32s.wav')} volume={masterVolume('s16_outro_mvp_32s.wav')}/>
    <Sequence durationInFrames={775} name="Post-game breakdown"><PostGame {...match}/></Sequence>
    <Sequence from={775} durationInFrames={740} name="Player of the game · Qwen">
      <AbsoluteFill style={{opacity: 1 - ease(frame, 1455, 1515)}}><Mvp {...match}/></AbsoluteFill>
    </Sequence>
    <RoyalStinger start={745} cut={775} beat={780} end={795} reveal/>
    <Sequence from={1485} durationInFrames={435} name="敬请期待"><ComingSoon/></Sequence>
  </AbsoluteFill></WorldsFrame>;
}
