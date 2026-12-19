import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FRAME_Z_INDEX } from './frame-layering';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The Tailwind z-index in the first class list after `marker`. */
function zIndexOf(file: string, marker: string): number {
  const start = file.indexOf(marker);
  expect(start, `${marker} not found`).toBeGreaterThanOrEqual(0);
  const match = /\bz-(\d+)\b/.exec(file.slice(start).split('\n').find((line) => /\bz-\d+\b/.test(line)) ?? '');
  expect(match, `no z-index after ${marker}`).not.toBeNull();
  return Number(match?.[1]);
}

describe('WeldApp frame layering', () => {
  it('sits above the page, or the slot paints over the app', () => {
    const main = zIndexOf(source('../../../components/layout/platform-shell.tsx'), '<main');
    expect(FRAME_Z_INDEX).toBeGreaterThan(main);
  });

  it('stays under the portalled overlays', () => {
    const ui = '../../../../../../packages/design/ui/src/components/';
    for (const [file, marker] of [
      ['dialog.tsx', 'function DialogContent'],
      ['popover.tsx', 'function PopoverContent'],
      ['dropdown-menu.tsx', 'function DropdownMenuContent'],
      ['sheet.tsx', 'function SheetContent'],
    ]) {
      expect(FRAME_Z_INDEX, file).toBeLessThan(zIndexOf(source(ui + file), marker));
    }
  });
});
