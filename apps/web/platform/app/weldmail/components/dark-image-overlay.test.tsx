import { useRef } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { darkImageVersion } = vi.hoisted(() => ({ darkImageVersion: vi.fn() }));
vi.mock('../lib/dark-email-images', () => ({ darkImageVersion }));

import { DarkImageOverlay } from './dark-image-overlay';

const LOGO = '<p>Gert</p><img src="https://app.example/logo.png">';
const overlays = () => Array.from(screen.queryByTestId('dark-image-overlay')?.querySelectorAll('img') ?? []);

function Editor({ html }: Readonly<{ html: string }>) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="relative" style={{ backgroundColor: 'rgb(20, 24, 40)' }}>
      <div ref={ref} data-testid="editor" dangerouslySetInnerHTML={{ __html: html }} />
      <DarkImageOverlay containerRef={ref} />
    </div>
  );
}

beforeEach(() => {
  document.documentElement.classList.add('dark');
  darkImageVersion.mockReset().mockReturnValue({ src: 'data:image/png;base64,AAAA', onWhite: false });
  // jsdom has no canvas, layout or image loading.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(100);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(5, 6, 100, 20));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('draws the readable logo over the editor and leaves what is sent alone', () => {
  render(<Editor html={LOGO} />);
  const [overlay] = overlays();
  expect(overlay.src).toBe('data:image/png;base64,AAAA');
  expect(overlay.style.backgroundColor).toBe('rgb(20, 24, 40)');
  expect(overlay.style.width).toBe('100px');
  expect(screen.getByTestId('editor').innerHTML).toBe(LOGO);
});

it('puts a logo it cannot recolor on white', () => {
  darkImageVersion.mockReturnValue({ src: 'https://app.example/logo.png', onWhite: true });
  render(<Editor html={LOGO} />);
  expect(overlays()[0].style.backgroundColor).toBe('rgb(255, 255, 255)');
});

it('follows edits to the content', async () => {
  render(<Editor html="<p>Hi</p>" />);
  expect(overlays()).toHaveLength(0);
  await act(async () => {
    screen.getByTestId('editor').innerHTML = LOGO;
  });
  expect(overlays()).toHaveLength(1);
});

it('leaves out images in a block with its own background, and readable ones', () => {
  render(<Editor html={`<div style="background-color: rgb(37, 99, 235)">${LOGO}</div>`} />);
  expect(overlays()).toHaveLength(0);
  cleanup();
  darkImageVersion.mockReturnValue(null);
  render(<Editor html={LOGO} />);
  expect(overlays()).toHaveLength(0);
});

it('draws nothing in light mode', () => {
  document.documentElement.classList.remove('dark');
  render(<Editor html={LOGO} />);
  expect(overlays()).toHaveLength(0);
});
