import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { adaptImagesToDarkMode } = vi.hoisted(() => ({ adaptImagesToDarkMode: vi.fn() }));
vi.mock('../lib/dark-email-images', () => ({ adaptImagesToDarkMode }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

import { IsolatedHtmlContent } from './isolated-html-content';

const HTML = `
  <img alt="signature">
  <div style="background-color: rgb(37, 99, 235)"><img alt="in a colored block"></div>`;

beforeEach(() => {
  // jsdom has no canvas, which resolves colors other than rgb().
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  adaptImagesToDarkMode.mockClear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('adapts the images on the dark canvas, not those in a block the sender colored', () => {
  document.documentElement.classList.add('dark');
  render(
    <div style={{ backgroundColor: 'rgb(20, 24, 40)' }}>
      <IsolatedHtmlContent html={HTML} />
    </div>,
  );
  expect(adaptImagesToDarkMode).toHaveBeenCalledTimes(1);
  const [images, surface] = adaptImagesToDarkMode.mock.calls[0] as [HTMLImageElement[], unknown];
  expect(surface).toEqual({ r: 20, g: 24, b: 40 });
  expect(images.map((img) => img.alt)).toEqual(['signature']);
});

it('leaves images alone in light mode', () => {
  render(<IsolatedHtmlContent html={HTML} />);
  expect(adaptImagesToDarkMode).not.toHaveBeenCalled();
});
