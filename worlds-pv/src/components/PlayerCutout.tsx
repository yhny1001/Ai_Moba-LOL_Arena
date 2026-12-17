import {useId, type CSSProperties} from 'react';
import {Img, staticFile} from 'remotion';

export function PlayerCutout({src, name, offset, style}: {
  src: string; name: string; offset: [number, number]; style: CSSProperties;
}) {
  const id = 'klein-' + useId().replace(/:/g, '');
  const imageStyle: CSSProperties = {position: 'absolute', inset: 0, width: '100%', height: '100%'};
  return (
    <div style={{position: 'absolute', aspectRatio: '2 / 3', ...style}}>
      <svg width="0" height="0" aria-hidden="true" style={{position: 'absolute'}}>
        <defs>
          <filter id={id} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0.101960784  0 0 0 0 1  0 0 0 1 0"/>
          </filter>
        </defs>
      </svg>
      <Img src={staticFile(src)} alt="" style={{...imageStyle, filter: `url(#${id})`,
        transform: `translate(${offset[0]}px, ${offset[1]}px)`}}/>
      <Img src={staticFile(src)} alt={name} style={imageStyle}/>
    </div>
  );
}
