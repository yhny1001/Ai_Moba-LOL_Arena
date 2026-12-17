// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CodexEncyclopediaView } from '../src/views/CodexEncyclopediaView.js';

vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setSize() {}
    setPixelRatio() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  },
}));

it('keeps the turntable canvas, selected skin and pose when browsing another hero', async () => {
  class Context {}
  vi.stubGlobal('WebGL2RenderingContext', Context);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Context() as WebGL2RenderingContext);
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(() => root.render(createElement(CodexEncyclopediaView)));
    const canvas = host.querySelector('canvas');
    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    const choices = host.querySelectorAll('.cx-turntable-controls fieldset');
    const skin = choices[0]!.querySelectorAll('button')[1]!;
    const pose = choices[1]!.querySelectorAll('button')[2]!;
    await act(() => { skin.click(); pose.click(); });
    const next = host.querySelectorAll<HTMLButtonElement>('.cx-roster button')[1]!;
    await act(() => next.click());
    expect(host.querySelector('.cx-identity h2')?.textContent).toBe(next.querySelector('b')!.textContent);
    expect(host.querySelector('canvas')).toBe(canvas);
    expect([...host.querySelectorAll('.cx-turntable-controls [aria-pressed="true"]')].map(b => b.textContent))
      .toEqual([skin.textContent, pose.textContent]);
  } finally {
    await act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
