import { describe, expect, it } from 'vitest';
import { windowAreas } from './areas';

const areas = (opts: Partial<Parameters<typeof windowAreas>[0]>) =>
  windowAreas({ width: 1440, height: 900, active: 'app', ratio: null, panel: false, ...opts });

describe('windowAreas', () => {
  it('gives one page the window, and a website its address row', () => {
    expect(areas({})).toEqual({ app: { x: 0, y: 40, width: 1440, height: 860 }, web: null, toolbar: null, divider: null, panel: null });
    expect(areas({ active: 'web', panel: true })).toMatchObject({
      app: null,
      toolbar: { x: 0, y: 40, width: 1060, height: 40 },
      web: { x: 0, y: 80, width: 1060, height: 820 },
      panel: { x: 1060, y: 40, width: 380, height: 860 },
    });
  });

  it('puts two pages next to each other without a gap or an overlap', () => {
    const { app, divider, web, toolbar } = areas({ ratio: 0.4 });
    expect(divider!.x).toBe(app!.width);
    expect(web!.x).toBe(divider!.x + divider!.width);
    expect(web!.x + web!.width).toBe(1440);
    expect(toolbar).toMatchObject({ x: web!.x, width: web!.width });
  });

  it('makes room for a note under the address', () => {
    expect(areas({ active: 'web', note: true })).toMatchObject({ toolbar: { height: 72 }, web: { y: 112, height: 788 } });
  });

  it('shows only the active page when two don’t fit', () => {
    expect(areas({ width: 1000, ratio: 0.5, panel: true, active: 'web' })).toMatchObject({ app: null, divider: null, web: { width: 620 } });
    expect(areas({ width: 700, ratio: 0.5 })).toMatchObject({ web: null, app: { width: 700 } });
  });
});
