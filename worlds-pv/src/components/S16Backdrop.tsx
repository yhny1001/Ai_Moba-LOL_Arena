import {useId} from 'react';
import {useCurrentFrame} from 'remotion';

const horizon = 'M-80 513 C380 478 682 476 974 479 S1605 476 2000 513';
const hem = 'M-40 1018 C309 822 639 783 962 802 S1534 817 1964 1023';

export function S16Backdrop({breakdown = false}: {breakdown?: boolean}) {
  const id = useId().replace(/:/g, '');
  const frame = useCurrentFrame();
  const paint = (name: string) => `url(#${id}-${name})`;
  const glint = 960 + 52 * Math.sin(frame / 116);
  const crown = breakdown
    ? 'M-115 755 C302 672 670 599 949 601 S1671 651 2030 761'
    : 'M-115 716 C302 646 670 573 949 575 S1671 635 2030 738';
  const fold = breakdown
    ? 'M-90 883 C380 825 596 777 956 798 S1594 781 2020 866'
    : 'M-90 790 C380 701 596 675 956 700 S1594 752 2020 835';
  return (
    <svg viewBox="0 0 1920 1080" width="100%" height="100%" preserveAspectRatio="none"
      aria-hidden="true" style={{position: 'absolute', inset: 0}}>
      <defs>
        <linearGradient id={id + '-sky'} x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="#020824"/><stop offset=".16" stopColor="#02072F"/><stop offset=".30" stopColor="#071B66"/>
          <stop offset=".47" stopColor={breakdown ? '#2342DC' : '#102CCC'}/><stop offset=".59" stopColor="#0D219B"/>
          <stop offset="1" stopColor="#02051D"/>
        </linearGradient>
        <radialGradient id={id + '-aura'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(960 484) scale(1330 488)">
          <stop stopColor="#4665FA" stopOpacity=".74"/><stop offset=".57" stopColor="#1021AA" stopOpacity=".24"/>
          <stop offset="1" stopColor="#010317" stopOpacity=".48"/>
        </radialGradient>
        <radialGradient id={id + '-back'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(968 488) scale(1290 148)">
          <stop stopColor="#809FFF"/><stop offset=".21" stopColor="#315CF0"/><stop offset=".55" stopColor="#0A24BA"/>
          <stop offset=".8" stopColor="#050B64"/><stop offset="1" stopColor="#01031A"/>
        </radialGradient>
        <radialGradient id={id + '-silk'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1"
          gradientTransform={breakdown ? 'translate(973 640) scale(1320 245)' : 'translate(984 560) scale(1180 216)'}>
          <stop stopColor="#6A92FD"/><stop offset=".21" stopColor="#3C66F9"/><stop offset=".52" stopColor="#132FC8"/>
          <stop offset=".76" stopColor="#050F70"/><stop offset="1" stopColor="#010319"/>
        </radialGradient>
        <linearGradient id={id + '-front'} x1=".1" x2=".22" y2="1">
          <stop stopColor="#0B176E"/><stop offset=".17" stopColor="#02051A"/>
          <stop offset=".72" stopColor="#010218"/><stop offset=".89" stopColor="#061342"/>
          <stop offset="1" stopColor="#122CA4"/>
        </linearGradient>
        <linearGradient id={id + '-edge'}>
          <stop stopColor="#263DE8"/><stop offset=".26" stopColor="#608EFF"/>
          <stop offset=".44" stopColor="#7CEEFF"/><stop offset=".49" stopColor="#FFE299"/>
          <stop offset=".56" stopColor="#83C5FF"/><stop offset=".74" stopColor="#2546D3"/>
          <stop offset=".94" stopColor="#7CEEFF"/><stop offset="1" stopColor="#314BFF"/>
        </linearGradient>
        <radialGradient id={id + '-spark'}>
          <stop stopColor="#FFF5CB" stopOpacity=".96"/><stop offset=".12" stopColor="#B6E4FF" stopOpacity=".74"/>
          <stop offset=".47" stopColor="#6792FC" stopOpacity=".32"/><stop offset="1" stopColor="#5975FF" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id={id + '-satin'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(948 1012) scale(1230 138)">
          <stop stopColor="#FFF3C6"/><stop offset=".12" stopColor="#D7E9FF"/>
          <stop offset=".33" stopColor="#638EFF"/><stop offset=".62" stopColor="#173EDF"/>
          <stop offset=".84" stopColor="#0A219B"/><stop offset="1" stopColor="#020733"/>
        </radialGradient>
        <radialGradient id={id + '-turn'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(980 857) scale(1230 182)">
          <stop stopColor="#183AC0"/><stop offset=".48" stopColor="#06136E"/><stop offset="1" stopColor="#01031A"/>
        </radialGradient>
        <linearGradient id={id + '-side'}>
          <stop stopColor="#1835C7"/><stop offset=".035" stopColor="#74ABFF"/><stop offset=".055" stopColor="#163CC9"/>
          <stop offset=".24" stopColor="#02051D"/><stop offset=".77" stopColor="#020318"/>
          <stop offset=".965" stopColor="#0D2093"/><stop offset="1" stopColor="#5078FF"/>
        </linearGradient>
        <filter id={id + '-bloom'} x="-10%" y="-60%" width="120%" height="220%">
          <feGaussianBlur stdDeviation="5"/>
        </filter>
      </defs>
      <rect width="1920" height="1080" fill={paint('sky')}/>
      <rect width="1920" height="1080" fill={paint('aura')}/>
      <path d={horizon + ' V1100 H-80Z'} fill={paint('back')}/>
      <ellipse cx={glint} cy="479" rx="695" ry="29" fill={paint('spark')}/>
      <path d={horizon} fill="none" stroke={paint('edge')} strokeWidth="1" opacity=".57"/>
      <path d={crown + ' L2020 1084 H-115Z'} fill={paint('silk')}/>
      <path d={crown} fill="none" stroke={paint('edge')} strokeWidth="6" opacity=".6" filter={paint('bloom')}/>
      <path d={crown} fill="none" stroke={paint('edge')} strokeWidth="1.4"/>
      <ellipse cx={glint} cy={breakdown ? 602 : 577} rx={breakdown ? 335 : 44} ry={breakdown ? 15 : 32} fill={paint('spark')} opacity=".65"/>
      <path d={fold + ' V1090 H-90Z'} fill={paint(breakdown ? 'turn' : 'front')}/>
      <path d={fold} fill="none" stroke="#2646BD" strokeWidth="1.4"/>
      {breakdown ? <>
        <path d="M-60 886C314 982 666 1003 949 997S1646 938 1984 851V1100H-60Z" fill={paint('satin')}/>
        <ellipse cx={glint} cy="1014" rx="515" ry="20" fill={paint('spark')}/>
      </> : <>
        <path d={hem + ' V1100 H-40Z'} fill="#051176"/>
        <path d="M43 974Q354 827 604 802C850 774 1204 851 1646 803L1874 975 1881 1080H38Z" fill={paint('side')}/>
        <path d="M38 1080 43 974Q354 828 604 802" fill="none" stroke={paint('edge')} strokeWidth="2"/>
      </>}
      <ellipse cx={1930 - (glint - 960) * .35} cy={breakdown ? 735 : 711} rx="178" ry="13" fill={paint('spark')} opacity=".71"/>
    </svg>
  );
}
