import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {SHOT_SLOTS} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {QuotePlinth} from '../components/BroadcastGraphics';
import {progress} from '../components/motion';

export function Seq10PressOutro() {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const fade = progress(frame, durationInFrames - 35, durationInFrames - 1);
  return (
    <AbsoluteFill>
      <BroadcastShot slot={SHOT_SLOTS.pressDefeat}/>
      <QuotePlinth team="CNL" kicker="CNL · DEEPSEEK [SVP · 36.8K]" name="& COACH LIANG"
        quote="“35 分钟远古龙前抓死辅助后贪了，没及时喊回防门牙。记住今晚的不甘，明年讨回来。”"/>
      <AbsoluteFill style={{background: '#000000', opacity: fade}}/>
    </AbsoluteFill>
  );
}
