import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useDelayRender} from 'remotion';
import {WorldsFrame} from '../components/WorldsFrame';
import {Stage, Media, Timeline, night, h, w, ramp} from './stage';
import {prologue} from './prologue';
import {studio, closingPortrait} from './studio';
import {GamePlate, gameGraphics} from './Battle';
import {farewell} from './graphics';

async function getMedia(): Promise<Media> {
  const response = await fetch(staticFile('cut.json'));
  if (!response.ok) throw new Error('Run scripts/stage-clash.mjs and select out/clash-work/public.');
  const cut: Timeline = await response.json();
  const art: Record<string, HTMLImageElement> = {};
  await Promise.all(
    cut.images.map(async (key) => {
      const image = new Image();
      image.src = staticFile('art/' + key + '.png');
      await image.decode();
      art[key] = image;
    }),
  );
  return {...cut, art};
}

function overlays(s: Stage) {
  const g = s.g,
    t = s.t;
  g.clearRect(0, 0, w, h);
  const live = s.media.takes.find((x) => x.from <= s.f && s.f < x.from + x.ledger.length);
  if (live) {
    gameGraphics(s, live);
  } else {
    s.wash(night);
    if (t < 79) prologue(s);
    else if (t < 168.55) studio(s);
    else if (t < 172) s.wash(night);
    else farewell(s);
  }
  if (t >= 168.23 && t < 172) closingPortrait(s);
  // The matte opens for real play. Give the VO a little more breathing room in the quiet scenes.
  if (t < 172) {
    const bar = live ? 0 : t >= 79 && t < 147 ? 27 : 46;
    if (bar) {
      s.rect(0, 0, w, bar, '#010307', 0.95);
      s.rect(0, h - bar, w, bar, '#010307', 0.95);
    }
    s.caption(!!live);
  }
  if (t >= 171.69 && t < 172) s.wash('#000', ramp(t, 171.69, 172));
  if (t < 0.3 || t >= 178.78 || (t >= 172 && t < 173)) s.wash('#000');
}

function TimelineLayer({media}: {media: Media}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const f = useCurrentFrame();
  useLayoutEffect(() => {
    const g = ref.current!.getContext('2d')!;
    g.save();
    g.imageSmoothingQuality = 'high';
    overlays(new Stage(g, media, f));
    g.restore();
  }, [media, f]);
  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {media.takes.map((take) => (
        <Sequence
          key={take.key}
          name={take.focus + ' · ' + take.key}
          from={take.from}
          durationInFrames={take.ledger.length}
        >
          <GamePlate take={take} />
        </Sequence>
      ))}
      <canvas ref={ref} width={1920} height={1080} style={{position: 'absolute', inset: 0}} />
      <Audio src={staticFile('mix.m4a')} />
    </AbsoluteFill>
  );
}

export function Clash() {
  const [media, setMedia] = useState<Media>();
  const {delayRender, continueRender, cancelRender} = useDelayRender();
  const [pending] = useState(() => delayRender('Loading original key art and battle camera data'));
  useEffect(() => {
    let active = true;
    getMedia()
      .then((data) => {
        if (active) {
          setMedia(data);
          continueRender(pending);
        }
      })
      .catch(cancelRender);
    return () => {
      active = false;
    };
  }, [cancelRender, continueRender, pending]);
  return <WorldsFrame>{media ? <TimelineLayer media={media} /> : null}</WorldsFrame>;
}
