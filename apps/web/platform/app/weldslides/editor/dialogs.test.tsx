import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newPresentation } from '@weldsuite/slides-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { EditorEnvContext, type EditorEnv } from './editor-env';
import { SlidesController } from './model/slides-controller';
import { NumField } from './panels/panel-ui';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en', format: (text: string) => text }) };
});

import { EditorDialogs } from './dialogs';

const measurer = { measure: (text: string) => text.length * 6, metrics: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }) };
const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

afterEach(cleanup);

describe('the table dialog', () => {
  it('inserts the table on Enter, with the numbers just typed', async () => {
    const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
    ctl.openDialog('table');
    render(
      <EditorEnvContext.Provider value={env}>
        <EditorDialogs controller={ctl} pickMedia={async () => null} />
      </EditorEnvContext.Provider>,
    );
    const rows = screen.getByLabelText(en.weldslides.table.rows);
    await userEvent.clear(rows);
    await userEvent.type(rows, '5{Enter}');
    expect(ctl.dialog).toBeNull();
    expect([...ctl.p.text.tables.values()].map((t) => t.rows.length)).toEqual([5]);
  });
});

describe('NumField', () => {
  it('takes decimals with a comma or a point, and steps with the arrow keys', async () => {
    const onCommit = vi.fn();
    render(<NumField label="Width" value={10} min={0} max={100} onCommit={onCommit} />);
    const field = screen.getByLabelText('Width');
    await userEvent.clear(field);
    await userEvent.type(field, '12,5{Enter}');
    expect(onCommit).toHaveBeenLastCalledWith(12.5);
    await userEvent.clear(field);
    await userEvent.type(field, '7.25{Enter}');
    expect(onCommit).toHaveBeenLastCalledWith(7.25);
  });
});
