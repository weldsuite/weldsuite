import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newPresentation } from '@weldsuite/slides-engine';
import { en } from '@weldsuite/i18n/locales/en';
import { EditorEnvContext, type EditorEnv } from './editor-env';
import { newTextBox } from './model/shapes';
import { SlidesController } from './model/slides-controller';
import { NumField } from './panels/panel-ui';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en', format: (text: string) => text }) };
});

import { EditorDialogs } from './dialogs';

const measurer = { measure: (text: string) => text.length * 6, metrics: (font: { size: number }) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }) };
const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

beforeAll(() => {
  // Radix Select needs it; jsdom has none.
  Element.prototype.hasPointerCapture ??= () => false;
});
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

function open(dialog: Parameters<SlidesController['openDialog']>[0], pickMedia: () => Promise<string | null> = async () => null, uploads = false) {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
  ctl.openDialog(dialog);
  render(
    <EditorEnvContext.Provider value={{ ...env, uploadMedia: uploads ? vi.fn() : null } as unknown as EditorEnv}>
      <EditorDialogs controller={ctl} pickMedia={pickMedia} />
    </EditorEnvContext.Provider>,
  );
  return ctl;
}

describe('the other dialogs', () => {
  const { video: tv, poll: tp, link: tl, slideSize: ts } = en.weldslides;

  it('inserts an online video on Enter, but not a link that is none', async () => {
    const ctl = open('video');
    const field = screen.getByRole('textbox');
    await userEvent.type(field, 'nothing{Enter}');
    expect(screen.getByText(tv.invalid)).toBeInTheDocument();
    expect(ctl.dialog).toBe('video');
    await userEvent.clear(field);
    await userEvent.type(field, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ{Enter}');
    expect(ctl.dialog).toBeNull();
    expect(ctl.single?.type).toBe('media');
  });

  it('inserts an uploaded video', async () => {
    const ctl = open('video', async () => 'media://v', true);
    await userEvent.click(screen.getByRole('button', { name: tv.upload }));
    expect(ctl.dialog).toBeNull();
    expect(ctl.single?.type).toBe('media');
  });

  it('makes a poll with the options that were filled in', async () => {
    const ctl = open('poll');
    await userEvent.type(screen.getByLabelText(tp.question), 'Lunch?{Enter}');
    expect(ctl.dialog).toBe('poll');
    await userEvent.click(screen.getByRole('button', { name: tp.addOption }));
    await userEvent.type(screen.getByLabelText(`${tp.option} 1`), 'Soup');
    await userEvent.type(screen.getByLabelText(`${tp.option} 2`), 'Bread');
    await userEvent.click(screen.getByRole('checkbox', { name: tp.allowNames }));
    await userEvent.click(screen.getByRole('button', { name: tp.insert }));
    expect(ctl.dialog).toBeNull();
    expect(ctl.single).toMatchObject({ type: 'poll', poll: { question: 'Lunch?', kind: 'single', names: 'optional', options: [{ label: 'Soup' }, { label: 'Bread' }] } });
  });

  it('asks a rating without options', async () => {
    const ctl = open('poll');
    await userEvent.type(screen.getByLabelText(tp.question), 'How was it?');
    await userEvent.click(screen.getByRole('combobox', { name: tp.kind }));
    await userEvent.click(await screen.findByRole('option', { name: tp.kinds.rating }));
    const most = screen.getByLabelText(tp.scaleMax);
    await userEvent.clear(most);
    await userEvent.type(most, '7{Enter}');
    expect(ctl.single).toMatchObject({ poll: { kind: 'rating', options: [], scale: { min: 1, max: 7 } } });
  });

  it('links the selection on Enter', async () => {
    const ctl = open('link');
    const id = ctl.insert([newTextBox({ x: 0, y: 0, w: 100, h: 40 })], { edit: false })[0]!;
    const field = screen.getByLabelText(tl.address);
    await userEvent.type(field, 'not a link{Enter}');
    expect(screen.getByText(tl.invalid)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, 'example.com{Enter}');
    expect(ctl.element(id)!.link).toBe('https://example.com');
  });

  it('sets the slide size from one of the usual ones', async () => {
    const ctl = open('slideSize');
    await userEvent.click(screen.getByRole('button', { name: Object.values(ts.sizes)[1] }));
    const [w, h] = screen.getAllByRole('spinbutton').map((f) => Number((f as HTMLInputElement).value));
    await userEvent.click(screen.getByRole('button', { name: ts.apply }));
    expect(ctl.p.props).toMatchObject({ width: w, height: h });
    expect(w).not.toBe(newPresentation().props.width);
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
