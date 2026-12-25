import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appIconPng } from './app-icon-png';

const drawImage = vi.fn();
const decode = vi.fn(() => Promise.resolve());
let size = { width: 64, height: 32 };

class FakeImage {
  src = '';
  crossOrigin: string | null = null;
  decode = decode;
  get naturalWidth() {
    return size.width;
  }
  get naturalHeight() {
    return size.height;
  }
}

describe('appIconPng', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    size = { width: 64, height: 32 };
    vi.stubGlobal('Image', FakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return { canvas: this, drawImage } as unknown as RenderingContext;
    } as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fits the logo in a square, centred, in its own proportions', async () => {
    await expect(appIconPng('/wide.svg')).resolves.toBe('data:image/png;base64,AAAA');
    expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: '/wide.svg', crossOrigin: 'anonymous' }), 0, 8, 32, 16);
  });

  it('draws a logo once', async () => {
    await Promise.all([appIconPng('/once.svg'), appIconPng('/once.svg')]);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('is null without a logo, or when it cannot be read', async () => {
    await expect(appIconPng('')).resolves.toBeNull();
    decode.mockRejectedValueOnce(new Error('broken'));
    await expect(appIconPng('/broken.svg')).resolves.toBeNull();
    size = { width: 0, height: 0 };
    await expect(appIconPng('/empty.svg')).resolves.toBeNull();
  });
});
