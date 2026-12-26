import { describe, expect, it } from 'vitest';
import { classifyImagePixels, lightenDarkPixels } from './dark-email-images';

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
