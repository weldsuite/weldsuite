import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pdfPicture } from './pdf-picture';

/** The picture the browser reads, and what the canvas is asked to draw. */
const natural = { width: 0, height: 0 };
const drawImage = vi.fn();
const canvas = { context: true };

beforeEach(() => {
  canvas.context = true;
  drawImage.mockReset();
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = natural.width;
      naturalHeight = natural.height;
      decode = async () => {
        if (natural.width < 0) throw new Error('not a picture');
      };
    },
  );
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => (canvas.context ? { drawImage } : null)) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type?: string) => `data:${type};base64,redrawn`);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function picture(type: string, width: number, height: number, bytes = 3): File {
  Object.assign(natural, { width, height });
  return new File([new Uint8Array(bytes)], 'picture', { type });
}

describe('a picture for a PDF', () => {
  it('keeps a small PNG as it is', async () => {
    expect(await pdfPicture(picture('image/png', 400, 200))).toEqual({ src: 'data:image/png;base64,AAAA', width: 400, height: 200 });
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('redraws a PNG that is too large, but shows it at its own size', async () => {
    expect(await pdfPicture(picture('image/png', 4000, 1000))).toEqual({ src: 'data:image/png;base64,redrawn', width: 4000, height: 1000 });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2000, 500);

    await pdfPicture(picture('image/png', 100, 100, 1024 * 1024 + 1));
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 100, 100);
  });

  it('redraws a photo as JPEG, and what a PDF does not take as PNG', async () => {
    expect((await pdfPicture(picture('image/jpeg', 300, 200)))?.src).toBe('data:image/jpeg;base64,redrawn');
    expect((await pdfPicture(picture('image/webp', 300, 200)))?.src).toBe('data:image/png;base64,redrawn');
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 300, 200);
  });

  it('draws an SVG sharper than it is shown, also one without a size', async () => {
    expect(await pdfPicture(picture('image/svg+xml', 0, 0))).toMatchObject({ width: 300, height: 300 });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 900, 900);
  });

  it('is nothing when it can not be drawn, and lets go of the file either way', async () => {
    canvas.context = false;
    expect(await pdfPicture(picture('image/webp', 300, 200))).toBeNull();
    await expect(pdfPicture(picture('image/webp', -1, -1))).rejects.toThrow('not a picture');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});
