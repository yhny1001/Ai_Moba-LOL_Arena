import {Composition, Folder} from 'remotion';
import {FPS, WIDTH, HEIGHT, TOTAL_FRAMES} from './data/game5Data';
import {WorldsFrame} from './components/WorldsFrame';
import {scenes, WorldsPvComposition} from './WorldsPvComposition';
import {Game2IntroPV} from './game2/Intro';
import {Game2OutroPV} from './game2/Outro';
import {loadGame2} from './game2/results';
import {Bo1R4IntroPV} from './bo1r4/Intro';
import {Bo1R4OutroPV} from './bo1r4/Outro';
import {loadBo1R4} from './bo1r4/results';
import {G12IntroPV} from './g12/Intro';
import {G12OutroPV} from './g12/Outro';
import {loadG12Outro} from './g12/results';

import {Pulse} from './pulse/Film';
import {CastCut} from './pulse/CastCut';
import {duration as filmDuration} from './pulse/cut';
import {Clash} from './clash/Film';
import {duration as clashFrames} from './clash/stage';

const format = {width: WIDTH, height: HEIGHT, fps: FPS};
const previews = scenes.map(({id, duration, Scene}) => ({
  id, duration, Preview: () => <WorldsFrame><Scene/></WorldsFrame>,
}));

export function RemotionRoot() {
  return (
    <>
      <Composition id="AmlVsCnl" component={Clash} durationInFrames={clashFrames} {...format}/>
      <Composition id="ArenaCast" component={CastCut} durationInFrames={filmDuration} width={1920} height={1080} fps={60}/>
      <Composition id="ArenaPulse" component={Pulse} durationInFrames={filmDuration} width={1920} height={1080} fps={60}/>
      <Composition id="WorldsGame5PV" component={WorldsPvComposition} durationInFrames={TOTAL_FRAMES} {...format}/>
      <Composition id="Game2IntroPV" component={Game2IntroPV} durationInFrames={3900} width={1920} height={1080} fps={60}/>
      <Composition id="Game2OutroPV" component={Game2OutroPV} defaultProps={{}} calculateMetadata={loadGame2}
        durationInFrames={1920} width={1920} height={1080} fps={60}/>
      <Composition id="Bo1R4IntroPV" component={Bo1R4IntroPV} durationInFrames={5592} width={1920} height={1080} fps={60}/>
      <Composition id="Bo1R4OutroPV" component={Bo1R4OutroPV} defaultProps={{}} calculateMetadata={loadBo1R4}
        durationInFrames={1920} width={1920} height={1080} fps={60}/>
      <Composition id="G12IntroPV" component={G12IntroPV} durationInFrames={7236} width={1920} height={1080} fps={60}/>
      <Composition id="G12OutroPV" component={G12OutroPV} defaultProps={{}} calculateMetadata={loadG12Outro}
        durationInFrames={3776} width={1920} height={1080} fps={60}/>
      <Folder name="Scenes">
        {previews.map(({id, duration, Preview}) =>
          <Composition key={id} id={id} component={Preview} durationInFrames={duration} {...format}/>,
        )}
      </Folder>
    </>
  );
}
