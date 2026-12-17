import {AbsoluteFill} from 'remotion';
import {SHOT_SLOTS} from '../data/game5Data';
import {BroadcastShot} from '../components/BroadcastShot';
import {QuotePlinth} from '../components/BroadcastGraphics';

export function Seq06PromoClaude() {
  return (
    <AbsoluteFill>
      <BroadcastShot slot={SHOT_SLOTS.promoClaude}/>
      <QuotePlinth team="AML" kicker="AML · MID ·" name="CLAUDE"
        quote="“前四局让你秀够了。决胜局三十五分钟后，舞台只属于大核。”"/>
    </AbsoluteFill>
  );
}
