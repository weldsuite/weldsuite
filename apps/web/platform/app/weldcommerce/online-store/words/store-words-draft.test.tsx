import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@weldsuite/api-client/client';

const client = vi.hoisted(() => ({
  get: vi.fn(),
  getRaw: vi.fn(),
  post: vi.fn(),
  postForm: vi.fn(),
  postBinary: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const env = vi.hoisted(() => ({
  denied: [] as string[],
  ai: true,
  frame: { url: null as string | null, state: 'idle', send: vi.fn(), reload: vi.fn(), frameRef: { current: null } },
}));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub }));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }), useAppApiClient: () => ({ getClient: async () => client }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => !env.denied.includes(key) }));
vi.mock('../components/publish-dialog', () => ({ PublishDialog: ({ siteId }: { siteId: string }) => <p>publish {siteId}</p> }));
// The link to the preview and its messages are tested with the editor.
vi.mock('../editor/use-preview-bridge', () => ({ usePreviewBridge: () => env.frame }));
vi.mock('@/components/app-assistant/composer', () => ({
  AssistantComposer: ({ onSubmit }: { onSubmit: (text: string) => void }) => (
    <button type="button" onClick={() => onSubmit('a bigger title')}>
      say
    </button>
  ),
}));

import { StoreWords } from './store-words';

const site = {
  id: 's1',
  channelName: 'Web shop',
  draft: { title: 'Old', sub: 'Keep' },
  draftRevision: 3,
  previewHost: 'shop.example',
  hasUnpublishedChanges: false,
};
const change = (number: number, sectionId: string | null, patch: object) => ({ number, title: `Title ${number}`, detail: `Detail ${number}`, sectionId, template: null, patches: [patch] });
const idea = {
  reply: 'Two changes.',
  revision: 3,
  changes: [change(1, 'hero', { op: 'replace', path: '/title', value: 'New' }), change(2, null, { op: 'remove', path: '/sub' })],
};
const SAVED = 'In your draft. Customers see it once you put it live.';

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StoreWords siteId="s1" />
    </QueryClientProvider>,
  );
}
const say = async () => userEvent.click(await screen.findByRole('button', { name: 'say' }));
const inChange = (title: string) => within(screen.getByText(title).closest('li')!);

beforeEach(() => {
  env.denied = [];
  env.ai = true;
  Object.assign(env.frame, { url: 'https://shop.example/?preview=1', state: 'ready' });
  env.frame.send.mockReset();
  env.frame.reload.mockReset();
  let revision = 3;
  client.get.mockReset().mockResolvedValue({ data: site });
  client.post.mockReset().mockResolvedValue({ data: idea });
  client.put.mockReset().mockImplementation(async () => ({ data: { draftRevision: ++revision } }));
});

describe('changing the store in words', () => {
  it('saves the changes in the draft, shows them in the preview and marks where they are', async () => {
    show();
    expect(await screen.findByText('Customers see what you see')).toBeInTheDocument();
    await say();
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/store/s1/ideas', expect.objectContaining({ text: 'a bigger title', template: 'home' }));
    expect(await screen.findByText(SAVED)).toBeInTheDocument();
    expect(client.put).toHaveBeenCalledWith(expect.stringMatching(/s1\/draft$/), { document: { title: 'New' }, revision: 3 });
    await waitFor(() => expect(env.frame.send.mock.calls).toEqual([[{ type: 'refresh' }], [{ type: 'highlight', sectionId: 'hero' }]]));
    expect(screen.getByText('Changes customers do not see yet')).toBeInTheDocument();
    expect(inChange('Title 2').getByText('Look of the whole shop')).toBeInTheDocument();
  });

  it('takes one change out and puts it back, each on the newest draft', async () => {
    show();
    await say();
    await screen.findByText(SAVED);
    // It is in already.
    await userEvent.click(inChange('Title 1').getByRole('button', { name: 'Keep' }));
    expect(client.put).toHaveBeenCalledTimes(1);

    await userEvent.click(inChange('Title 1').getByRole('button', { name: 'Take out' }));
    expect(client.put).toHaveBeenLastCalledWith(expect.any(String), { document: { title: 'Old' }, revision: 4 });
    await waitFor(() => expect(inChange('Title 1').getByRole('button', { name: 'Take out' })).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(inChange('Title 1').getByRole('button', { name: 'Keep' }));
    expect(client.put).toHaveBeenLastCalledWith(expect.any(String), { document: { title: 'New' }, revision: 5 });
    await waitFor(() => expect(inChange('Title 1').getByRole('button', { name: 'Keep' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('points at a change that is pointed at', async () => {
    show();
    await say();
    await screen.findByText(SAVED);
    env.frame.send.mockReset();
    await userEvent.hover(screen.getByText('Title 1'));
    expect(env.frame.send).toHaveBeenCalledWith({ type: 'highlight', sectionId: 'hero' });
  });

  it('says it when nothing had to change, and saves nothing', async () => {
    client.post.mockResolvedValue({ data: { reply: 'It is big already.', revision: 3, changes: [] } });
    show();
    await say();
    expect(await screen.findByText('It is big already.')).toBeInTheDocument();
    expect(screen.getByText('I did not change anything.')).toBeInTheDocument();
    expect(client.put).not.toHaveBeenCalled();
  });

  it('does not touch a store someone else changed meanwhile', async () => {
    client.post.mockResolvedValue({ data: { ...idea, revision: 4 } });
    show();
    await say();
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed the store meanwhile.');
    expect(client.put).not.toHaveBeenCalled();
    expect(screen.queryByText('Title 1')).not.toBeInTheDocument();
  });

  it('tells a lost race from another failure', async () => {
    client.put.mockRejectedValueOnce(new ApiError('conflict', 409, { error: { code: 'REVISION_CONFLICT', details: { currentRevision: 9 } } }));
    show();
    await say();
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed the store meanwhile.');
    expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
    client.put.mockRejectedValueOnce(new Error('The title is too long.'));
    await userEvent.click(inChange('Title 2').getByRole('button', { name: 'Take out' }));
    expect(await screen.findByText('The title is too long.')).toBeInTheDocument();
    // It is still in, as the draft has it.
    expect(inChange('Title 2').getByRole('button', { name: 'Keep' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('refuses changes that do not fit the draft, and says when there was no answer', async () => {
    client.post.mockResolvedValueOnce({ data: { ...idea, changes: [change(1, 'hero', { op: 'remove', path: '/gone/0' })] } });
    show();
    await say();
    expect(await screen.findByRole('alert')).toHaveTextContent('I could not make those changes.');
    expect(client.put).not.toHaveBeenCalled();
    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    await say();
    expect(await screen.findByText('No credits left.')).toBeInTheDocument();
  });
});

describe('around the store in words', () => {
  it('has the preview of a phone, the way by hand, and putting it live', async () => {
    show();
    const preview = await screen.findByTitle('Preview of your shop');
    expect(preview).toHaveAttribute('src', 'https://shop.example/?preview=1');
    expect(preview).toHaveClass('w-full');
    await userEvent.click(screen.getByRole('radio', { name: 'Phone' }));
    expect(screen.getByTitle('Preview of your shop')).toHaveClass('w-[390px]');
    expect(screen.getByRole('link', { name: 'Edit by hand' })).toHaveAttribute('href', '/weldcommerce/online-store/s1/editor');
    expect(screen.queryByText('publish s1')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Put it live' }));
    expect(screen.getByText('publish s1')).toBeInTheDocument();
  });

  it('says there is no preview without an address', async () => {
    client.get.mockResolvedValue({ data: { ...site, previewHost: null } });
    show();
    expect(await screen.findByText('Claim an address for this shop to see the preview.')).toBeInTheDocument();
    expect(screen.queryByTitle('Preview of your shop')).not.toBeInTheDocument();
  });

  it('says it while the preview is on its way', async () => {
    Object.assign(env.frame, { url: null, state: 'loading' });
    show();
    expect(await screen.findByText('Preview of your shop')).toBeInTheDocument();
  });

  it('can ask for a preview that failed again', async () => {
    Object.assign(env.frame, { url: null, state: 'error' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: /again|retry/i }));
    expect(env.frame.reload).toHaveBeenCalledTimes(1);
  });

  it('has no field without AI, and no way to publish without permission', async () => {
    env.ai = false;
    env.denied = ['websites:manage'];
    show();
    expect(await screen.findByText('Changing by words is not switched on here.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'say' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put it live' })).not.toBeInTheDocument();
  });

  it('has no field for someone who may not change the store', async () => {
    env.denied = ['websites:update'];
    show();
    expect(await screen.findByText('You do not have access to this.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'say' })).not.toBeInTheDocument();
  });

  it('offers to try again when the store cannot be loaded', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText('This could not be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Web shop' })).toBeInTheDocument();
  });
});
