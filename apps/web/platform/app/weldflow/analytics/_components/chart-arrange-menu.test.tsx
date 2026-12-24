import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ChartArrangeMenu } from './chart-arrange-menu';
import type { ChartBox } from '../lib/chart-layout';

const boxes: ChartBox[] = [
  { id: 'a', x: 0, y: 0, w: 6, h: 6 },
  { id: 'b', x: 6, y: 0, w: 6, h: 6 },
  { id: 'c', x: 0, y: 6, w: 12, h: 6 },
];

async function open(props: Partial<Parameters<typeof ChartArrangeMenu>[0]> = {}) {
  const onArrange = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <ChartArrangeMenu chart={{ id: 'a', title: 'Hours' }} boxes={boxes} onArrange={onArrange} {...props} />
    </I18nProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Move or resize Hours' }));
  return { onArrange, pick: async (name: string) => user.click(await screen.findByRole('menuitem', { name })) };
}

const sizes = (layout: ChartBox[]) => layout.map(({ id, x, y, w, h }) => [id, x, y, w, h]);

describe('ChartArrangeMenu', () => {
  it.each([
    ['Move Right', [['b', 0, 0, 6, 6], ['a', 6, 0, 6, 6], ['c', 0, 6, 12, 6]]],
    ['Wider', [['a', 0, 0, 8, 6], ['b', 8, 0, 4, 6], ['c', 0, 6, 12, 6]]],
    ['Narrower', [['a', 0, 0, 4, 6], ['b', 4, 0, 8, 6], ['c', 0, 6, 12, 6]]],
    ['Taller', [['a', 0, 0, 6, 8], ['b', 6, 0, 6, 8], ['c', 0, 8, 12, 6]]],
  ])('%s', async (action, expected) => {
    const { onArrange, pick } = await open();
    await pick(action);
    expect(onArrange).toHaveBeenCalledWith(expect.any(Array), action);
    expect(sizes(onArrange.mock.calls[0]![0])).toEqual(expected);
  });

  it('turns off what changes nothing', async () => {
    await open();
    for (const name of ['Move Left', 'Move Up', 'Shorter']) {
      expect(await screen.findByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    expect(screen.getByRole('menuitem', { name: 'Move Down' })).not.toHaveAttribute('aria-disabled');
  });

  it('only offers what the person may do', async () => {
    await open();
    expect(await screen.findByRole('menuitem', { name: 'Wider' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Duplicate Chart' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete Chart' })).not.toBeInTheDocument();
  });

  it('duplicates and deletes', async () => {
    const [onDuplicate, onDelete] = [vi.fn(), vi.fn()];
    const { pick } = await open({ onDuplicate, onDelete });
    await pick('Duplicate Chart');
    expect(onDuplicate).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Move or resize Hours' }));
    await pick('Delete Chart');
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('is nothing for a chart that is not in the report', () => {
    const { container } = render(
      <I18nProvider initialLanguage="en">
        <ChartArrangeMenu chart={{ id: 'gone', title: 'Gone' }} boxes={boxes} onArrange={vi.fn()} />
      </I18nProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
