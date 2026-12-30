/** "Done for you": what was done, taking it back, and the older pages. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { StashDone } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({ denied: new Set<string>(), api: { done: vi.fn(), undo: vi.fn() } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StashDonePage from './page';

const done = (id: string, at: string, over: Partial<StashDone> = {}): StashDone => ({
  id, what: 'booked_count', why: 'small_difference', params: { product: 'Slate mug', location: null, counted: 23, expected: 24 }, entityType: null, entityId: null, at, canUndo: true, undone: false, ...over,
});
const page = (items: StashDone[], hasMore = false, sinceYesterday = 0) => ({ data: { items, hasMore, sinceYesterday } });

beforeEach(() => {
  env.denied = new Set();
  [env.api.done, env.api.undo, toast.success, toast.error].forEach((mock) => mock.mockReset());
});

describe('Done for you', () => {
  it('says what was done and why, and takes it back', async () => {
    env.api.done.mockResolvedValue(page([done('d1', new Date().toISOString())], false, 2));
    env.api.undo.mockResolvedValue({ data: {} });
    renderWithProviders(<StashDonePage />);
    expect(await screen.findByRole('heading', { name: '2 things since yesterday' })).toBeInTheDocument();
    expect(screen.getByText('Booked the count of Slate mug in —: 23 instead of 24')).toBeInTheDocument();
    expect(screen.getByText('Small differences after a count')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'What I may do' })).toHaveAttribute('href', '/settings/apps/weldstash');
    await userEvent.setup().click(screen.getByRole('button', { name: /^Undo: Booked the count/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Taken back'));
    expect(env.api.undo).toHaveBeenCalledWith('d1');
  });

  it('says why it could not be taken back, and lets it be tried again', async () => {
    env.api.done.mockResolvedValue(page([done('d1', '2026-01-05T09:00:00Z')]));
    env.api.undo.mockRejectedValue(new Error('Counted since'));
    renderWithProviders(<StashDonePage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not take it back', { description: 'Counted since' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Undo/ })).toBeEnabled());
  });

  it('loads what is older than the last row', async () => {
    env.api.done.mockResolvedValueOnce(page([done('d1', '2026-01-05T09:00:00Z')], true)).mockResolvedValueOnce(page([done('d2', '2026-01-04T09:00:00Z', { what: 'moved_bin', params: { product: 'Tray' } })]));
    renderWithProviders(<StashDonePage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Moved Tray')).toBeInTheDocument();
    expect(env.api.done).toHaveBeenLastCalledWith({ before: '2026-01-05T09:00:00Z' });
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('offers no undo and no settings to a person who may only look', async () => {
    env.denied = new Set(['inventory:update', 'inventory:manage']);
    env.api.done.mockResolvedValue(page([done('d1', '2026-01-05T09:00:00Z')]));
    renderWithProviders(<StashDonePage />);
    expect(await screen.findByRole('region', { name: 'January 5' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'What I may do' })).not.toBeInTheDocument();
  });

  it('says when nothing was done', async () => {
    env.api.done.mockResolvedValue(page([]));
    renderWithProviders(<StashDonePage />);
    expect(await screen.findByText('What I do on my own is listed here, and you can take it back.')).toBeInTheDocument();
  });
});
