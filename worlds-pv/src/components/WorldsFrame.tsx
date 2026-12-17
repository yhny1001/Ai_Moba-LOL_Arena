import {useLayoutEffect, useState, type ReactNode} from 'react';
import {AbsoluteFill, staticFile, useDelayRender} from 'remotion';
import '../styles/fonts.css';

const typefaces = [
  ['Anton', 'fonts/anton.ttf', '400'],
  ['Rajdhani', 'fonts/rajdhani-semibold.ttf', '600'],
  ['Rajdhani', 'fonts/rajdhani-bold.ttf', '700'],
] as const;

let fontLoad: Promise<void> | undefined;
function loadTypefaces() {
  fontLoad ??= Promise.all(typefaces.map(async ([family, file, weight]) => {
    const face = new FontFace(family, `url("${staticFile(file)}") format("truetype")`, {weight});
    document.fonts.add(await face.load());
  })).then(() => undefined);
  return fontLoad;
}

export function WorldsFrame({children}: {children: ReactNode}) {
  const [ready, setReady] = useState(false);
  const {delayRender, continueRender, cancelRender} = useDelayRender();

  useLayoutEffect(() => {
    if (ready) return;
    const handle = delayRender('Loading Anton and both Rajdhani weights');
    let mounted = true;
    loadTypefaces().then(() => {
      if (mounted) setReady(true);
    }).catch(cancelRender);
    // Release after the commit which mounts the typeset scene, or on unmount.
    return () => {
      mounted = false;
      continueRender(handle);
    };
  }, [ready, delayRender, continueRender, cancelRender]);

  return <AbsoluteFill className="worlds-frame">{ready ? children : null}</AbsoluteFill>;
}
