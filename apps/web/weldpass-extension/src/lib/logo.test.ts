import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { LOGO_COLOR, LOGO_PATH, LOGO_STROKE_WIDTH, LOGO_VIEW_BOX } from './logo';

it('has the shape and the colour of the WeldPass icon', () => {
  const source = readFileSync(
    path.resolve(import.meta.dirname, '../../../platform/public/assets/images/weldpass/icon.svg'),
    'utf8',
  );
  expect(source).toContain(`viewBox="${LOGO_VIEW_BOX}"`);
  expect(source).toContain(`d="${LOGO_PATH}"`);
  expect(source).toContain(`stroke="${LOGO_COLOR}"`);
  expect(source).toContain(`stroke-width="${LOGO_STROKE_WIDTH}"`);
});
