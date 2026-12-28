import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const commands = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('@weldsuite/ui/lib/editor-commands', () => ({
  runEditorCommand: commands.run,
  isEditorCommandActive: () => false,
}));
vi.mock('./merge-tag-picker', () => ({ MergeTagPicker: () => null }));

import { completeHexColor, RichTextField } from './rich-text-field';

/** The formatting commands that ran, each with the markup mode (`styleWithCSS`) it ran in. */
function formats(): [command: string, value: string | undefined, css: string | undefined][] {
  let css: string | undefined;
  const out: [string, string | undefined, string | undefined][] = [];
  for (const [command, value] of commands.run.mock.calls as [string, string | undefined][]) {
    if (command === 'styleWithCSS') css = value;
    else out.push([command, value, css]);
  }
  return out;
}

beforeEach(() => commands.run.mockReset());

describe('RichTextField', () => {
  it('writes bold, italic and underline as tags, which the email keeps', async () => {
    const user = userEvent.setup();
    render(<I18nProvider initialLanguage="en"><RichTextField value="<p>new bikes</p>" onChange={vi.fn()} label="Text" /></I18nProvider>);
    for (const name of ['Bold', 'Italic', 'Underline']) await user.click(screen.getByRole('button', { name }));
    expect(formats()).toEqual([
      ['bold', undefined, 'false'],
      ['italic', undefined, 'false'],
      ['underline', undefined, 'false'],
    ]);
  });

  it('colours the text once the whole code is typed and applied, not on every key', async () => {
    const user = userEvent.setup();
    render(<I18nProvider initialLanguage="en"><RichTextField value="<p>new bikes</p>" onChange={vi.fn()} label="Text" /></I18nProvider>);
    await user.click(screen.getByRole('button', { name: 'Text colour' }));
    const code = screen.getByRole('textbox', { name: 'Text colour, hex code' });
    await user.clear(code);
    await user.type(code, '#cc00');
    expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
    await user.type(code, '00');
    expect(document.activeElement).toBe(code);
    expect(formats()).toEqual([]);

    await user.keyboard('{Enter}');
    expect(formats()).toEqual([['foreColor', '#cc0000', 'true']]);
    // Back to tags for Ctrl+B in the text.
    expect(commands.run.mock.calls.filter(([command]) => command === 'styleWithCSS').at(-1)).toEqual(['styleWithCSS', 'false']);
  });
});

describe('completeHexColor', () => {
  it.each([
    ['#CC0000', '#cc0000'],
    ['cc0000', '#cc0000'],
    ['#c00', '#cc0000'],
    ['#cc00', null],
    ['', null],
    ['red', null],
  ])('%s', (typed, expected) => {
    expect(completeHexColor(typed)).toBe(expected);
  });
});
