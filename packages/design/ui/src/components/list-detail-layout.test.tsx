import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ListDetailLayout, type ListDetailLayoutProps } from './list-detail-layout';

afterEach(cleanup);

// jsdom applies no stylesheet, so these check the classes that decide it.
function renderLayout(props: Partial<ListDetailLayoutProps> = {}) {
  const { container } = render(
    <ListDetailLayout list={<span>The list</span>} {...props}>
      <span>The detail</span>
    </ListDetailLayout>,
  );
  const root = container.firstElementChild as HTMLElement;
  const list = screen.getByText('The list').parentElement as HTMLElement;
  return { root, list };
}

describe('ListDetailLayout', () => {
  it('keeps the list beside a selected detail on every md+ width', () => {
    const { root, list } = renderLayout({ isDetailSelected: true });
    expect(list.className).toContain('hidden md:flex');
    expect(root.className).not.toContain('@container');
  });

  it('hides the list below the container size it is given, so the detail gets the whole layout', () => {
    const { root, list } = renderLayout({ isDetailSelected: true, listHiddenBelow: '6xl' });
    expect(root.className).toContain('@container/list-detail');
    expect(list.className).toContain('hidden @6xl/list-detail:flex');
    // The window's width no longer brings the list back: only the layout's does.
    expect(list.className).not.toContain('md:flex');
  });

  it('shows the list when no detail is selected, whatever the layout width', () => {
    const { list } = renderLayout({ isDetailSelected: false, listHiddenBelow: '6xl' });
    expect(list.className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });
});
