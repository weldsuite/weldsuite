import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { drawn, fillIn, installCanvas, newController, renderEditor } from './__tests__/harness';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(installCanvas);

function open(mode: 'find' | 'replace' = 'find') {
  const ctl = newController();
  fillIn(ctl, [
    ['Desk', 'desk lamp'],
    ['Chair', 'Desk'],
    ['Lamp', '=CONCAT("de","sk")'],
  ]);
  const g = renderEditor(ctl);
  act(() => ctl.openFind(mode));
  const bar = within(screen.getByRole('search'));
  return { ...g, bar, user: userEvent.setup(), field: bar.getByRole('textbox', { name: 'Find in sheet' }) };
}

describe('the find bar', () => {
  it('counts the matches, tints them and goes through them', async () => {
    const { ctl, user, bar, field } = open();
    expect(field).toHaveFocus();
    await user.type(field, 'desk');
    expect(bar.getByText('4 found')).toBeInTheDocument();
    expect(drawn.some((d) => d.method === 'fillRect' && d.fill === 'rgba(255, 214, 0, 0.38)')).toBe(true);
    await user.keyboard('{Enter}');
    // From the active cell on, which is a match itself.
    expect(bar.getByText('2 of 4')).toBeInTheDocument();
    await user.click(bar.getByRole('button', { name: 'Next match' }));
    expect(ctl.selection.active).toEqual({ row: 1, col: 1 });
    await user.click(bar.getByRole('button', { name: 'Previous match' }));
    expect(ctl.selection.active).toEqual({ row: 0, col: 1 });
    await user.clear(field);
    await user.type(field, 'sofa{Enter}');
    expect(bar.getByText('No results')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('narrows a search with its options', async () => {
    const { user, bar, field } = open();
    await user.type(field, 'Desk');
    await user.click(bar.getByRole('button', { name: 'Search options' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Match case' }));
    expect(bar.getByText('2 found')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Match entire cell contents' }));
    expect(bar.getByText('2 found')).toBeInTheDocument();
  });

  it('replaces one by one and all at once', async () => {
    const { user, bar, field, text } = open();
    await user.type(field, 'desk');
    await user.click(bar.getByRole('button', { name: 'Replace' }));
    await user.type(bar.getByRole('textbox', { name: 'Replace with' }), 'Table');
    const [, replaceOne] = bar.getAllByRole('button', { name: 'Replace' });
    await user.click(replaceOne!);
    await user.click(replaceOne!);
    expect(text(0, 0)).toBe('Table');
    await user.click(bar.getByRole('button', { name: 'Replace all' }));
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/cells? replaced/));
    expect(text(1, 1)).toBe('Table');
    await user.click(bar.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });
});
