import { afterEach, describe, expect, it, vi } from 'vitest';
import { adaptImagesToDarkMode, classifyImagePixels, lightenDarkPixels } from './dark-email-images';

const SURFACE = { r: 23, g: 23, b: 23 };
type Pixel = [number, number, number, number];
const CLEAR: Pixel = [0, 0, 0, 0];
const BLACK: Pixel = [10, 12, 20, 255];
const BLUE: Pixel = [77, 134, 255, 255];
const WHITE: Pixel = [255, 255, 255, 255];

const image = (...runs: [Pixel, number][]) =>
  new Uint8ClampedArray(runs.flatMap(([pixel, count]) => Array.from({ length: count }, () => pixel).flat()));

describe('classifyImagePixels', () => {
  it('lightens a dark logo on a transparent background', () => {
    expect(classifyImagePixels(image([CLEAR, 60], [BLACK, 30], [BLUE, 10]), SURFACE)).toBe('lighten');
  });

  it('keeps an image that brings its own background', () => {
    expect(classifyImagePixels(image([WHITE, 60], [BLACK, 40]), SURFACE)).toBe('keep');
    expect(classifyImagePixels(image([BLACK, 100]), SURFACE)).toBe('keep');
  });

  it('keeps a logo that is already readable', () => {
    expect(classifyImagePixels(image([CLEAR, 60], [BLUE, 40]), SURFACE)).toBe('keep');
    expect(classifyImagePixels(image([CLEAR, 60], [WHITE, 40]), SURFACE)).toBe('keep');
    expect(classifyImagePixels(image([CLEAR, 100]), SURFACE)).toBe('keep');
  });

  it('puts a logo that mixes dark and light artwork on white', () => {
    expect(classifyImagePixels(image([CLEAR, 50], [BLACK, 30], [WHITE, 20]), SURFACE)).toBe('plate');
  });
});

describe('lightenDarkPixels', () => {
  it('lightens what is lost on the surface and nothing else', () => {
    const pixels = image([BLACK, 1], [BLUE, 1], [CLEAR, 1], [[0, 0, 80, 128], 1]);
    lightenDarkPixels(pixels, SURFACE);
    expect(Math.min(...pixels.slice(0, 3))).toBeGreaterThan(200);
    expect(pixels[3]).toBe(255);
    expect([...pixels.slice(4, 12)]).toEqual([...BLUE, ...CLEAR]);
    // Navy turns light blue, as transparent as it was.
    const [r, g, b, a] = pixels.slice(12);
    expect(r).toBe(g);
    expect(b).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(130);
    expect(a).toBe(128);
  });
});

describe('adaptImagesToDarkMode', () => {
  afterEach(() => vi.restoreAllMocks());

  /** An image as it is once loaded, `complete` or still on its way. */
  function loadedImage({ width = 10, height = 10, complete = true } = {}) {
    const img = document.createElement('img');
    img.src = 'https://app.example/logo.png';
    Object.defineProperties(img, {
      naturalWidth: { value: width },
      naturalHeight: { value: height },
      complete: { value: complete },
    });
    return img;
  }

  /** The canvas an image is read through; null pixels stand for another host's image. */
  function mockCanvas(pixels: Uint8ClampedArray | null) {
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => {
        if (!pixels) throw new DOMException('tainted', 'SecurityError');
        return { data: pixels };
      }),
      putImageData: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
    return context;
  }

  const DARK_LOGO = () => image([CLEAR, 60], [BLACK, 40]);

  it('replaces a dark logo, and the sources that would win over it', () => {
    mockCanvas(DARK_LOGO());
    const img = loadedImage();
    img.setAttribute('srcset', 'logo@2x.png 2x');
    const picture = document.createElement('picture');
    picture.append(document.createElement('source'), img);
    adaptImagesToDarkMode([img], SURFACE);
    expect(img.src).toBe('data:image/png;base64,AAAA');
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(picture.querySelector('source')).toBeNull();
  });

  it('waits for an image that is still loading, and adapts it once', () => {
    const context = mockCanvas(DARK_LOGO());
    const img = loadedImage({ complete: false });
    adaptImagesToDarkMode([img], SURFACE);
    expect(context.drawImage).not.toHaveBeenCalled();
    img.dispatchEvent(new Event('load'));
    img.dispatchEvent(new Event('load'));
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(img.src).toBe('data:image/png;base64,AAAA');
  });

  it('puts an image it cannot read, or not cheaply, on white', () => {
    mockCanvas(null);
    const foreign = loadedImage();
    const huge = loadedImage({ width: 4000, height: 3000 });
    adaptImagesToDarkMode([foreign, huge], SURFACE);
    for (const img of [foreign, huge]) {
      expect(img.style.backgroundColor).toBe('rgb(255, 255, 255)');
      expect(img.src).toBe('https://app.example/logo.png');
    }
  });

  it('puts mixed dark and light artwork on white', () => {
    mockCanvas(image([CLEAR, 50], [BLACK, 30], [WHITE, 20]));
    const img = loadedImage();
    adaptImagesToDarkMode([img], SURFACE);
    expect(img.style.backgroundColor).toBe('rgb(255, 255, 255)');
  });

  it('leaves spacers and readable images alone', () => {
    mockCanvas(image([CLEAR, 60], [BLUE, 40]));
    const spacer = loadedImage({ width: 1, height: 1 });
    const readable = loadedImage();
    adaptImagesToDarkMode([spacer, readable], SURFACE);
    for (const img of [spacer, readable]) {
      expect(img.style.backgroundColor).toBe('');
      expect(img.src).toBe('https://app.example/logo.png');
    }
  });
});
