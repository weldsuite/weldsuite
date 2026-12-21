import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Bot } from 'lucide-react';
import { RecordListCard } from '@/components/home/app-cards';
import { byNewest, listWidget, money, shortDate, shortDateTime } from './list-widget';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

vi.mock('@/lib/router', () => ({
  Link: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const columns = { title: 'Agent', status: 'Status', meta: 'Last run' };

describe('RecordListCard', () => {
  it('lists rows under their column headers; a row with a link opens its record', () => {
    render(
      <RecordListCard
        icon={Bot}
        emptyKind="agents"
        columns={columns}
        rows={[
          { id: 'a', title: 'Helper', subtitle: 'Answers mail', status: { label: 'Active', tone: 'success' }, meta: '12 Dec', href: '/agents/a' },
          { id: 'b', title: 'Draft agent' },
        ]}
      />,
    );
    for (const header of ['Agent', 'Status', 'Last run']) expect(screen.getByText(header)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/agents/a');
    expect(screen.getByRole('link')).toHaveTextContent('HelperAnswers mailActive12 Dec');
    expect(screen.getByText('Draft agent').closest('a')).toBeNull();
  });

  it('leaves out the status and meta columns it is not given', () => {
    render(<RecordListCard icon={Bot} emptyKind="agents" columns={{ title: 'Page' }} rows={[{ id: 'a', title: 'Home', meta: 'x' }]} />);
    expect(screen.getByText('Page')).toBeInTheDocument();
    expect(screen.queryByText('x')).toBeNull();
  });

  it('shows the empty state of its kind without rows', () => {
    render(<RecordListCard icon={Bot} emptyKind="agents" columns={columns} rows={[]} />);
    expect(screen.queryByText('Agent')).toBeNull();
  });

  it('shows skeleton rows while loading', () => {
    const { container } = render(<RecordListCard icon={Bot} emptyKind="agents" columns={columns} rows={[]} isLoading />);
    expect(screen.queryByText('Agent')).toBeNull();
    expect(container.querySelector('.p-3')).not.toBeNull();
  });
});

describe('the row count setting', () => {
  beforeAll(() => {
    // jsdom has no pointer capture; the select's trigger asks for it.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  });

  const widget = listWidget({
    id: 'weldagent-agents',
    module: 'weldagent',
    icon: Bot,
    emptyKind: 'agents',
    columns: (h) => ({ title: h.agent }),
    useRows: () => ({ rows: [], isLoading: false }),
  });

  it('offers 5, 10 and 20 rows', async () => {
    const onChange = vi.fn();
    const { SettingsForm } = widget;
    render(<SettingsForm value={{ maxCount: 10 }} onChange={onChange} />);
    expect(screen.getByText('Max rows')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: '20' }));
    expect(onChange).toHaveBeenCalledWith({ maxCount: 20 });
  });
});

describe('formatting', () => {
  it('shows a dash for a missing or broken date', () => {
    expect(shortDate(null)).toBe('—');
    expect(shortDate('not a date')).toBe('—');
    expect(shortDateTime(undefined)).toBe('—');
    expect(shortDateTime('not a date')).toBe('—');
    expect(shortDate('2026-12-12T10:00:00Z')).toMatch(/12/);
    expect(shortDateTime('2026-12-12T10:00:00Z')).toMatch(/12/);
  });

  it('sorts newest first, rows without a date last', () => {
    const rows = [{ at: null }, { at: '2026-01-01' }, { at: 'nope' }, { at: '2026-06-01' }];
    expect(byNewest(rows, (r) => r.at).map((r) => r.at)).toEqual(['2026-06-01', '2026-01-01', null, 'nope']);
  });

  it('shows an amount in its currency, or a dash without one', () => {
    expect(money(null, 'EUR')).toBe('—');
    expect(money('abc', 'EUR')).toBe('—');
    expect(money('12.5', null)).toMatch(/12[.,]50/);
    // A currency code Intl does not know still shows the number.
    expect(money(3, 'not-a-currency')).toBe('3');
  });
});
