import {AbsoluteFill} from 'remotion';
import {SHOT_SLOTS} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {QuotePlinth} from '../components/BroadcastGraphics';

export function Seq04PromoDpsk() {
  return (
    <AbsoluteFill>
      <BroadcastShot slot={SHOT_SLOTS.promoDpsk} flashAtFrame={0}/>
      <QuotePlinth team="CNL" kicker="CNL · MID ·" name="DEEPSEEK"
        quote="“战歌响了正好。全局BP第五局，今天中路不是你死就是我亡。”"/>
    </AbsoluteFill>
  );
}
