import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { client, push } = vi.hoisted(() => ({
  push: vi.fn(),
  client: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('@/lib/router', () => ({
  useParams: () => ({ slug: 'machines', recordId: 'rec_1' }),
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/api/use-app-api', () => {
  const getClient = () => Promise.resolve(client);
  return { useAppApiClient: () => ({ getClient }), useAppApi: () => ({ search: { search: vi.fn() } }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-custom-fields', () => ({
  useCustomFields: () => ({
    data: [{ id: 'f1', slug: 'model', name: 'Model', fieldType: 'text', required: false, sortOrder: 0 }],
  }),
}));
vi.mock('./object-import-dialog', () => ({ ObjectImportDialog: () => null }));

import { I18nProvider } from '@/lib/i18n/provider';
import CustomObjectListPage from './list-page';
import CustomObjectRecordPage from './record-page';

beforeAll(() => {
  class RO {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  }
  (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
  Element.prototype.scrollIntoView = () => {};
});

const record = (id: string, title: string) => ({ id, title, fields: { model: `${title} model` } });
const panel = (cardinality: string, records: unknown[]) => ({
  linkId: `link_${cardinality}`,
  linkSlug: 'spare',
  label: 'Spare parts',
  cardinality,
  targetEntityKey: 'co_parts',
  records,
});
const bolt = { id: 'part_1', entityType: 'co_parts', title: 'Bolt', href: '/objects/parts/part_1', relationId: 'rel_1' };

let machines: ReturnType<typeof record>[];
let panels: unknown[];

beforeEach(() => {
  vi.clearAllMocks();
  machines = [record('rec_1', 'Laser cutter')];
  panels = [];
  client.get.mockImplementation((path: string) => {
    if (path.startsWith('/custom-objects')) {
      return Promise.resolve({
        data: [{ id: 'o1', slug: 'machines', entityKey: 'co_machines', labelSingular: 'Machine', labelPlural: 'Machines' }],
      });
    }
    if (path.startsWith('/objects/parts/records')) {
      return Promise.resolve({
        data: [record('part_1', 'Bolt'), record('part_2', 'Nut')],
        pagination: { totalCount: 2, hasMore: false, cursor: null },
      });
    }
    if (path.endsWith('/links')) return Promise.resolve({ data: panels });
    if (path === '/objects/machines/records/rec_1') return Promise.resolve({ data: machines[0] });
    // Two records a page, by offset.
    const from = Number(new URLSearchParams(path.split('?')[1]).get('cursor')?.slice(1) ?? 0);
    const hasMore = from + 2 < machines.length;
    return Promise.resolve({
      data: machines.slice(from, from + 2),
      pagination: { totalCount: machines.length, hasMore, cursor: hasMore ? `o${from + 2}` : null },
    });
  });
  client.post.mockResolvedValue({ data: {} });
  client.delete.mockResolvedValue(undefined);
});

function show(page: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    </I18nProvider>,
  );
}

describe('the record list of a custom object', () => {
  it('opens a record from its name', async () => {
    show(<CustomObjectListPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Laser cutter' }));
    expect(push).toHaveBeenCalledWith('/objects/machines/rec_1');
  });

  it('shows a new record without a reload', async () => {
    show(<CustomObjectListPage />);
    await screen.findByRole('button', { name: 'Laser cutter' });
    client.post.mockImplementation(() => {
      machines = [record('rec_2', 'Drill'), ...machines];
      return Promise.resolve({ data: machines[0] });
    });

    await userEvent.click(screen.getAllByRole('button', { name: /machine/i })[0]!);
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'D-1');
    await userEvent.click(within(dialog).getAllByRole('button').find((b) => /save|form\.save/i.test(b.textContent ?? ''))!);

    expect(await screen.findByRole('button', { name: 'Drill' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Laser cutter' })).toBeInTheDocument();
  });
});

describe('the linked records of a record', () => {
  it('links a record that is not linked yet', async () => {
    panels = [panel('many_to_many', [bolt])];
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: /link a record/i }));

    const option = await screen.findByRole('option', { name: /nut/i });
    expect(screen.getByRole('option', { name: /bolt/i })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(option);

    expect(client.post).toHaveBeenCalledWith('/objects/machines/records/rec_1/links/spare/part_2', {});
  });

  it('offers no second record where only one fits, as it would replace the first', async () => {
    panels = [panel('many_to_one', [bolt])];
    show(<CustomObjectRecordPage />);
    await screen.findByText('Bolt');
    expect(screen.queryByRole('button', { name: /link a record/i })).not.toBeInTheDocument();
  });

  it('asks before removing a link', async () => {
    panels = [panel('many_to_many', [bolt])];
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink Bolt' }));
    const dialog = await screen.findByRole('dialog');
    expect(client.delete).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    await waitFor(() =>
      expect(client.delete).toHaveBeenCalledWith('/objects/machines/records/rec_1/links/spare/part_1'),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
