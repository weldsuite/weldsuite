import { describe, expect, it } from 'vitest';
import { isFullBleedPage } from './connect-layout-client';

describe('the edges of the WeldConnect pages', () => {
  it('are the page\'s own for the overview, the lists and the editors', () => {
    for (const path of ['/weldconnect', '/weldconnect/', '/weldconnect/workflows', '/weldconnect/workflows/wfl_1/edit', '/weldconnect/workflows/wfl_1/settings/', '/weldconnect/templates/tpl_1/edit']) {
      expect(isFullBleedPage(path), path).toBe(true);
    }
  });

  it('keep the page padding everywhere else', () => {
    for (const path of ['/weldconnect/workflows/wfl_1', '/weldconnect/templates/tpl_1', '/weldconnect/unknown']) {
      expect(isFullBleedPage(path), path).toBe(false);
    }
  });
});
