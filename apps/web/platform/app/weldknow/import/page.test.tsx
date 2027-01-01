/** Bringing in pages: what is found in the files, leaving one out, and what is said when some do not work. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const env = vi.hoisted(() => ({ denied: new Set<string>(), push: vi.fn(), post: vi.fn(), put: vi.fn(), getClient: vi.fn(), read: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));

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
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: env.getClient }) }));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  knowledgeKeys: { all: ['knowledge'] },
  useKnowledgeSpaces: () => ({
    isError: false,
    refetch: vi.fn(),
    data: {
      data: [
        { id: 'mine', kind: 'personal', name: '', canWrite: true },
        { id: 'read', kind: 'team', name: 'Board', canWrite: false },
        { id: 'team', kind: 'team', name: 'Workshop', canWrite: true },
      ],
    },
  }),
}));
vi.mock('./read-files', async (original) => ({ ...(await original<object>()), readFiles: env.read }));
vi.mock('./to-blocks', () => ({ toBlocks: (page: { title: string; body?: string }) => (page.body ? [{ content: [{ type: 'link', href: page.body }] }] : [page.title]) }));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import ImportPage from './page';

const page = (key: string, title: string, parent: string | null = null) => ({ key, title, parent });
async function choose() {
  const user = userEvent.setup();
  const { container } = renderWithProviders(<ImportPage />);
  await user.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, new File(['# Oak'], 'oak.md', { type: 'text/markdown' }));
  return user;
}

beforeEach(() => {
  env.denied = new Set();
  for (const call of [env.push, env.post, env.put, env.getClient, env.read, ...Object.values(toast)]) call.mockReset();
  env.getClient.mockResolvedValue({ post: env.post, put: env.put });
  env.put.mockResolvedValue({});
  env.post.mockImplementation(async (_path: string, body: { title: string }) => ({ data: { id: `made-${body.title}` } }));
  env.read.mockResolvedValue({ pages: [page('a', 'Wood'), page('b', 'Oak', 'a'), page('c', 'Oiling', 'b')], skipped: 1 });
});

describe('bringing in pages', () => {
  it('makes each page under the page it was under, in the teamspace of the team', async () => {
    const user = await choose();
    expect(await screen.findByText('3 pages found')).toBeInTheDocument();
    expect(screen.getByText('1 file skipped, I cannot read it')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bring in 3 pages' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldknow/page/made-Wood'));
    expect(env.post.mock.calls.map(([, body]) => body)).toEqual([
      { spaceId: 'team', parentId: null, title: 'Wood', contentJson: ['Wood'] },
      { spaceId: 'team', parentId: 'made-Wood', title: 'Oak', contentJson: ['Oak'] },
      { spaceId: 'team', parentId: 'made-Oak', title: 'Oiling', contentJson: ['Oiling'] },
    ]);
    expect(toast.success).toHaveBeenCalledWith('3 pages are there');
  });

  it('points links at the pages that were made, and only then saves a page again', async () => {
    env.read.mockResolvedValue({ pages: [{ ...page('0/wood', 'Wood'), body: 'wood/oak.md' }, { ...page('0/wood/oak', 'Oak', '0/wood'), body: 'https://oak.example' }], skipped: 0 });
    const user = await choose();
    await user.click(await screen.findByRole('button', { name: 'Bring in 2 pages' }));
    await waitFor(() => expect(env.push).toHaveBeenCalled());
    expect(env.put.mock.calls).toEqual([
      ['/knowledge/pages/made-Wood/content', { contentJson: [{ content: [{ type: 'link', href: '/weldknow/page/made-Oak' }] }] }],
    ]);
  });

  it('moves the pages under one that is left out up to where it was', async () => {
    const user = await choose();
    await user.click(await screen.findByRole('button', { name: 'Leave out Oak' }));
    await user.click(screen.getByRole('button', { name: 'Bring in 2 pages' }));
    await waitFor(() => expect(env.push).toHaveBeenCalled());
    expect(env.post).toHaveBeenLastCalledWith('/knowledge/pages', expect.objectContaining({ title: 'Oiling', parentId: 'made-Wood' }));
  });

  it('says how many are there when one does not work', async () => {
    env.post.mockImplementation(async (_path: string, body: { title: string }) => {
      if (body.title === 'Oak') throw new Error('no');
      return { data: { id: `made-${body.title}` } };
    });
    const user = await choose();
    await user.click(await screen.findByRole('button', { name: 'Bring in 3 pages' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('2 of 3 pages are there. The others did not work.'));
  });

  it('stays here when none work, or there is no connection', async () => {
    env.post.mockRejectedValue(new Error('no'));
    const user = await choose();
    await user.click(await screen.findByRole('button', { name: 'Bring in 3 pages' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    env.getClient.mockRejectedValue(new Error('offline'));
    await user.click(await screen.findByRole('button', { name: 'Bring in 3 pages' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenLastCalledWith('I could not bring them in');
    expect(env.push).not.toHaveBeenCalled();
  });

  it('says so when there is no page in a file, or it cannot be read', async () => {
    env.read.mockResolvedValue({ pages: [], skipped: 0 });
    const user = await choose();
    expect(await screen.findByText('I found no pages in that')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bring in \d/ })).not.toBeInTheDocument();
    env.read.mockRejectedValue(new Error('broken'));
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(['x'], 'x.zip'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I found no pages in that'));
  });

  it('is not for someone who may not write pages', () => {
    env.denied = new Set(['knowledge:create']);
    renderWithProviders(<ImportPage />);
    expect(screen.queryByText('Drop files here, or')).not.toBeInTheDocument();
  });
});
