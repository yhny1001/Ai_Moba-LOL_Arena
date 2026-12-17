import {useEffect, useState, type CSSProperties} from 'react';
import {AbsoluteFill, getStaticFiles, Img, interpolate, OffthreadVideo, staticFile,
  useCurrentFrame, useRemotionEnvironment, useVideoConfig, watchStaticFile} from 'remotion';
import type {CameraMotion, ShotSlotSpec} from '../data/game5Data';
import {clamp} from './motion';

const scales: Record<CameraMotion, [number, number]> = {
  'push-in': [1.01, 1.085], 'pull-out': [1.085, 1.01], 'tight-push': [1.03, 1.13],
  'pan-left': [1.07, 1.07], 'pan-right': [1.07, 1.07],
};

export function OpticalFlash({atFrame, duration = 6}: {atFrame: number; duration?: number}) {
  const age = useCurrentFrame() - atFrame;
  if (age < 0 || age >= duration) return null;
  const screenGlow = duration > 8;
  const peak = screenGlow ? .62 : .92;
  const opacity = interpolate(age, [0, 1, duration - 1], [peak, peak * .88, 0], clamp);
  return <AbsoluteFill style={{pointerEvents: 'none', opacity, mixBlendMode: screenGlow ? 'screen' : 'normal',
    background: 'radial-gradient(ellipse at 52% 60%, #FFFFFF 0%, #EDFFFF 30%, #8FF6FF 64%, #00B8F2 100%)'}}/>;
}

function ShotMedia({slot}: {slot: ShotSlotSpec}) {
  const {isStudio, isRendering} = useRemotionEnvironment();
  const [available, setAvailable] = useState(() => isStudio || isRendering
    ? getStaticFiles().some((file) => file.name === slot.src && file.sizeInBytes > 0)
    : true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!isStudio) return;
    return watchStaticFile(slot.src, (file) => {
      setAvailable(Boolean(file?.sizeInBytes));
      setRevision(file?.lastModified ?? 0);
    }).cancel;
  }, [isStudio, slot.src]);
  if (!available) return null;

  const file = staticFile(slot.src);
  const src = revision ? `${file}?v=${revision}` : file;
  const style: CSSProperties = {width: '100%', height: '100%', objectFit: 'cover', objectPosition: slot.focalPoint};
  const fallback = () => setAvailable(false);
  return slot.mediaType === 'video'
    ? <OffthreadVideo src={src} muted style={style} onError={fallback}/>
    : <Img src={src} alt={slot.label} style={style} onError={fallback} maxRetries={0}/>;
}

export function BroadcastShot({slot, flashAtFrame}: {slot: ShotSlotSpec; flashAtFrame?: number}) {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const range = [0, Math.max(1, durationInFrames - 1)];
  const scale = interpolate(frame, range, scales[slot.motion], clamp);
  const drift = slot.motion === 'pull-out' ? [-10, 0] : [0, -10];
  const y = interpolate(frame, range, drift, clamp);
  const pan = slot.motion === 'pan-left' ? [34, -34] : slot.motion === 'pan-right' ? [-34, 34] : [0, 0];
  const x = interpolate(frame, range, pan, clamp);
  const lightX = 18 + (Number(slot.id.split('_')[1]) * 17) % 66;
  return (
    <AbsoluteFill style={{backgroundColor: '#020824', overflow: 'hidden'}}>
      <AbsoluteFill style={{transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin: slot.focalPoint,
        background: `radial-gradient(ellipse at ${lightX}% 22%, #315A88 0%, transparent 53%),
          linear-gradient(124deg, #04091A 4%, #152D54 39%, #071525 65%, #03071A 100%)`}}>
        <ShotMedia key={slot.src} slot={slot}/>
      </AbsoluteFill>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse at 50% 43%, transparent 46%, rgba(0,3,17,.31) 100%)'}}/>
      {flashAtFrame !== undefined && <OpticalFlash atFrame={flashAtFrame}/>}
    </AbsoluteFill>
  );
}
