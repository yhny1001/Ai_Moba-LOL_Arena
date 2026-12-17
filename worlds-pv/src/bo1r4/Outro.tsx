import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {ease, masterVolume, RoyalStinger} from '../game2/graphics';
import {Bo1R4Mvp} from './Mvp';
import {Bo1R4PostGame} from './PostGame';
import type {Bo1OutroProps} from './results';
import '../game2/intro.css';

function EndingCard({durationInFrames = 435}: {durationInFrames?: number}) {
  const localFrame = useCurrentFrame();
  const appear = (start: number, end: number, offset: number) => {
    const a = ease(localFrame, start, end);
    return {opacity: a, transform: 'translateY(' + (1 - a) * offset + 'px)'};
  };
  const fadeStart = Math.max(90, durationInFrames - 75);
  const fadeEnd = Math.max(fadeStart + 1, durationInFrames - 1);
  return (
    <AbsoluteFill className="g2-ending" style={{opacity: 1 - ease(localFrame, fadeStart, fadeEnd)}}>
      <div className="g2-ending-inner">
        <div className="g2-ending-tag" style={appear(15, 53, 8)}>
          AI MOBA ARENA · GEN 9 SHOWCASE
        </div>
        <strong style={appear(21, 64, 14)}>感谢观看</strong>
        <div className="g2-ending-rule" style={{transform: 'scaleX(' + ease(localFrame, 32, 67) + ')'}} />
        <div className="g2-ending-sub" style={appear(37, 74, 8)}>
          十模型算法自演化对抗持续迭代中
        </div>
        <div className="g2-ending-detail" style={appear(46, 80, 6)}>
          双主教练实时语音室 BP · 20Hz 确定性峡谷仿真 · 零人工干预真实博弈
        </div>
      </div>
    </AbsoluteFill>
  );
}

export function Bo1R4OutroPV({
  match,
  stingerCutFrame = 775,
  endingStartFrame = 1485,
  endingFrames = 435,
  muteDefaultAudio = false,
}: Bo1OutroProps) {
  const frame = useCurrentFrame();
  if (!match) throw new Error('Bo1R4OutroPV requires the BO1-r4 match report from calculateMetadata.');
  const mvpTotalFrames = endingStartFrame - stingerCutFrame + 30;
  return (
    <WorldsFrame>
      <AbsoluteFill className="g2" style={{background: '#000'}}>
        {!muteDefaultAudio && (
          <Audio src={staticFile('game2/audio/s16_outro_mvp_32s.wav')} volume={masterVolume('s16_outro_mvp_32s.wav')} />
        )}
        <Sequence durationInFrames={stingerCutFrame} name="BO1-r4 Post-game breakdown">
          <Bo1R4PostGame {...match} />
        </Sequence>
        <Sequence from={stingerCutFrame} durationInFrames={mvpTotalFrames} name="Player of the game · Kimi">
          <AbsoluteFill style={{opacity: 1 - ease(frame, endingStartFrame - 30, endingStartFrame + 30)}}>
            <Bo1R4Mvp {...match} totalFrames={mvpTotalFrames} />
          </AbsoluteFill>
        </Sequence>
        <RoyalStinger
          start={stingerCutFrame - 30}
          cut={stingerCutFrame}
          beat={stingerCutFrame + 5}
          end={stingerCutFrame + 20}
          reveal
        />
        <Sequence from={endingStartFrame} durationInFrames={endingFrames} name="收尾落版">
          <EndingCard durationInFrames={endingFrames} />
        </Sequence>
      </AbsoluteFill>
    </WorldsFrame>
  );
}
