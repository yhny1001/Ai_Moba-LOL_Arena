import {Audio, Sequence, staticFile} from 'remotion';
import {TOTAL_FRAMES} from './data/game5Data';
import {WorldsFrame} from './components/WorldsFrame';
import {WorldsStinger} from './components/WorldsStinger';
import {Seq01ColdOpen} from './sequences/Seq01ColdOpen';
import {Seq02SeriesBracket} from './sequences/Seq02SeriesBracket';
import {Seq03CasterTop5} from './sequences/Seq03CasterTop5';
import {Seq04PromoDpsk} from './sequences/Seq04PromoDpsk';
import {Seq05PlayerData} from './sequences/Seq05PlayerData';
import {Seq06PromoClaude} from './sequences/Seq06PromoClaude';
import {Seq07LiveBpMontage} from './sequences/Seq07LiveBpMontage';
import {Seq08PostGameS16} from './sequences/Seq08PostGameS16';
import {Seq09ChampionshipStage} from './sequences/Seq09ChampionshipStage';
import {Seq10PressOutro} from './sequences/Seq10PressOutro';

const timeline = [
  {id: 'Seq01ColdOpen', from: 0, Scene: Seq01ColdOpen},
  {id: 'Seq02SeriesBracket', from: 210, Scene: Seq02SeriesBracket},
  {id: 'Seq03CasterTop5', from: 480, Scene: Seq03CasterTop5},
  {id: 'Seq04PromoDpsk', from: 750, Scene: Seq04PromoDpsk},
  {id: 'Seq05PlayerData', from: 960, Scene: Seq05PlayerData},
  {id: 'Seq06PromoClaude', from: 1170, Scene: Seq06PromoClaude},
  {id: 'Seq07LiveBpMontage', from: 1380, Scene: Seq07LiveBpMontage},
  {id: 'Seq08PostGameS16', from: 2280, Scene: Seq08PostGameS16},
  {id: 'Seq09ChampionshipStage', from: 2670, Scene: Seq09ChampionshipStage},
  {id: 'Seq10PressOutro', from: 3030, Scene: Seq10PressOutro},
];

export const scenes = timeline.map((scene, i) => ({
  ...scene, duration: (timeline[i + 1]?.from ?? TOTAL_FRAMES) - scene.from,
}));
const stingerFrames = [202, 472, 952, 1162, 1372, 2272, 2662];

export function WorldsPvComposition() {
  return (
    <WorldsFrame>
      <Audio src={staticFile('audio/worlds-g5-pv.wav')} volume={0.9}/>
      {scenes.map(({id, from, duration, Scene}) =>
        <Sequence key={id} name={id} from={from} durationInFrames={duration}><Scene/></Sequence>,
      )}
      {stingerFrames.map((atFrame) => <WorldsStinger key={atFrame} atFrame={atFrame}/>)}
    </WorldsFrame>
  );
}
