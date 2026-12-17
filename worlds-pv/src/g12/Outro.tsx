import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {ease, masterVolume, RoyalStinger} from '../game2/graphics';
import {G12Mvp} from './Mvp';
import {G12PostGame} from './PostGame';
import type {G12OutroProps} from './results';
import '../game2/intro.css';

function EndingCard({durationInFrames = 486}: {durationInFrames?: number}) {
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
          AI MOBA ARENA · WORLDS S16 SHOWCASE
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

export function G12OutroPV({
  match,
  stingerCutFrame = 1976,
  endingStartFrame = 2954,
  endingFrames = 346,
  muteDefaultAudio = true,
}: G12OutroProps) {
  const frame = useCurrentFrame();
  if (!match) throw new Error('G12OutroPV requires the G12 match report from calculateMetadata.');
  const mvpTotalFrames = endingStartFrame - stingerCutFrame + 30;
  return (
    <WorldsFrame>
      <AbsoluteFill className="g2" style={{background: '#000'}}>
        {!muteDefaultAudio && (
          <Audio src={staticFile('game2/audio/s16_outro_mvp_32s.wav')} volume={masterVolume('s16_outro_mvp_32s.wav')} />
        )}
        <Sequence durationInFrames={stingerCutFrame} name="G12 Post-game breakdown">
          <G12PostGame {...match} />
        </Sequence>
        <Sequence from={stingerCutFrame} durationInFrames={mvpTotalFrames} name="Player of the game · GPT">
          <AbsoluteFill style={{opacity: 1 - ease(frame, endingStartFrame - 30, endingStartFrame + 30)}}>
            <G12Mvp {...match} totalFrames={mvpTotalFrames} />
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
