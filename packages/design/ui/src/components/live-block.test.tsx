import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Table } from 'lucide-react';
import { LiveBlock, LiveBlockMessage, LiveBlockTable } from './live-block';

afterEach(cleanup);

describe('LiveBlock', () => {
  it('is named by its title, and refreshes and opens the source', () => {
    const onRefresh = vi.fn();
    render(
      <LiveBlock icon={Table} title="Key accounts" meta="12" openHref="/x" openLabel="Open" onRefresh={onRefresh} refreshLabel="Refresh">
        <p>rows</p>
      </LiveBlock>,
    );
    const block = screen.getByRole('region', { name: 'Key accounts' });
    fireEvent.click(within(block).getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    const open = within(block).getByRole('link', { name: 'Open' });
    expect(open.getAttribute('href')).toBe('/x');
    expect(open.getAttribute('target')).toBe('_blank');
  });

  it('cannot be refreshed again while it refreshes', () => {
    render(
      <LiveBlock icon={Table} title="T" onRefresh={() => {}} refreshLabel="Refresh" refreshing>
        <LiveBlockMessage title="No access" />
      </LiveBlock>,
    );
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('region', { name: 'T' }).getAttribute('aria-busy')).toBe('true');
  });
});

describe('LiveBlock with a size of its own', () => {
  it('fills the element around it and scrolls inside', () => {
    render(
      <div style={{ height: 200 }}>
        <LiveBlock icon={Table} title="T" fill>
          <p>rows</p>
        </LiveBlock>
      </div>,
    );
    expect(screen.getByRole('region', { name: 'T' }).className).toContain('h-full');
    expect(screen.getByText('rows').parentElement!.hasAttribute('data-fill')).toBe(true);
  });
});

describe('LiveBlockTable', () => {
  it('draws a table in a region that takes focus, and links a row by its first cell', () => {
    render(
      <LiveBlockTable
        label="Key accounts"
        columns={[{ key: 'name', label: 'Name' }, { key: 'score', label: 'Score', align: 'end' }]}
        rows={[
          { key: '1', href: '/companies/1', cells: ['Acme', '7'] },
          { key: '2', cells: ['Globex', ''] },
        ]}
        footer="Showing 2 of 5"
      />,
    );
    expect(screen.getByRole('region', { name: 'Key accounts' }).tabIndex).toBe(0);
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Name', 'Score']);
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Acme', '/companies/1']]);
    expect(screen.getByText('Globex')).toBeTruthy();
    expect(screen.getByText('Showing 2 of 5')).toBeTruthy();
  });
});
