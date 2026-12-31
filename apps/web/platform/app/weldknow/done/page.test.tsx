/** "Done for you": the list, what of it is shown, and taking something back. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const env = vi.hoisted(() => ({ denied: new Set<string>(), push: vi.fn(), api: { done: vi.fn(), undo: vi.fn() } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
  useCan: (permission: string) => !env.denied.has(permission),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: env.push }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ knowAssistant: env.api }), useAppApiClient: () => ({ getClient: vi.fn() }) }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import DonePage from './page';

const row = (id: string, what: string, title: string) => ({
  id, what, why: 'told', params: { title, after: '50 euros' }, entityType: null, entityId: null, at: '2026-12-29T09:00:00Z', canUndo: true, undone: false,
});
const answers = { answered: 12, unanswered: 1, pages: 5 };
async function open(data: object) {
  env.api.done.mockResolvedValueOnce({ data: { items: [], hasMore: false, answers, ...data } });
  renderWithProviders(<DonePage />);
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  for (const call of [...Object.values(toast), ...Object.values(env.api)]) call.mockReset();
});

describe('done for you', () => {
  it('shows what was changed and written, and either alone', async () => {
    const user = await open({ items: [row('d1', 'page_changed', 'Prices'), row('d2', 'page_written', 'Oiling oak')] });
    expect(screen.getByText(/12 questions/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Undo/ })).toHaveLength(2);
    await user.click(screen.getByRole('radio', { name: 'Pages written' }));
    expect(screen.getByText(/Oiling oak/)).toBeInTheDocument();
    expect(screen.queryByText(/Prices/)).not.toBeInTheDocument();
  });

  it('takes one back, and says so when that does not work', async () => {
    const items = [row('d1', 'page_changed', 'Prices')];
    const user = await open({ items });
    env.api.done.mockResolvedValue({ data: { items, hasMore: false, answers } });
    env.api.undo.mockResolvedValueOnce({ data: { id: 'd1' } }).mockRejectedValueOnce(new Error('The page changed since'));
    await user.click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(env.api.undo).toHaveBeenCalledWith('d1');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Undo/ })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String), { description: 'The page changed since' }));
  });

  it('goes on after the oldest row', async () => {
    const user = await open({ items: [row('d1', 'page_changed', 'Prices')], hasMore: true });
    env.api.done.mockResolvedValueOnce({ data: { items: [row('d0', 'page_changed', 'Hours')], hasMore: false, answers } });
    await user.click(screen.getByRole('button', { name: /more/i }));
    expect(await screen.findByText(/Hours/)).toBeInTheDocument();
    expect(env.api.done).toHaveBeenLastCalledWith({ before: 'd1' });
  });

  it('offers no undo and no settings to someone who may only read', async () => {
    env.denied = new Set(['knowledge:update', 'knowledge:manage']);
    await open({ items: [row('d1', 'page_changed', 'Prices')], answers: { answered: 0, unanswered: 0, pages: 0 } });
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /settings/i })).not.toBeInTheDocument();
  });
});
