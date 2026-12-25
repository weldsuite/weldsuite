// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { asPhotoFile, fingerprintOf } from './photo-files';
import { fitWithin } from './photo-pictures';

describe('asPhotoFile', () => {
  it('fills in the type a browser leaves out', () => {
    expect(asPhotoFile(new File(['x'], 'IMG_1.HEIC'))?.type).toBe('image/heic');
    const known = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(asPhotoFile(known)).toBe(known);
  });

  it('takes no documents', () => {
    expect(asPhotoFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toBeNull();
    expect(asPhotoFile(new File(['x'], 'a.svg', { type: 'image/svg+xml' }))).toBeNull();
    expect(asPhotoFile(new File(['x'], 'notes'))).toBeNull();
  });
});

describe('fingerprintOf', () => {
  it('is the same for the same bytes only', async () => {
    const first = await fingerprintOf(new Blob(['one']));
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprintOf(new Blob(['one']))).toBe(first);
    expect(await fingerprintOf(new Blob(['two']))).not.toBe(first);
  });

  it('sees a change at the end of a large file', async () => {
    const start = new Uint8Array(3 * 1024 * 1024);
    expect(await fingerprintOf(new Blob([start, 'a']))).not.toBe(await fingerprintOf(new Blob([start, 'b'])));
  });
});

describe('fitWithin', () => {
  it('shrinks to the longest side and never enlarges', () => {
    expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(300, 200, 480)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(10_000, 3, 480)).toEqual({ width: 480, height: 1 });
  });
});
