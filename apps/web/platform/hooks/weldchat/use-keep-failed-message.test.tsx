import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const upsert = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-weldchat-extras-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-weldchat-extras-queries')>()),
  useUpsertDraft: () => ({ mutateAsync: upsert }),
}));

import { weldchatExtrasKeys } from '@/hooks/queries/use-weldchat-extras-queries';
import { useKeepFailedMessage } from './use-keep-failed-message';

const file = (id: string) => ({ id, fileName: `${id}.pdf`, fileSize: 1, mimeType: 'application/pdf', url: `https://x/${id}` });

function keep(drafts: unknown[]) {
  const client = new QueryClient();
  client.setQueryDefaults(weldchatExtrasKeys.draftsList(), { queryFn: () => Promise.resolve({ data: drafts }) });
  // What the cache held before the composer closed.
  client.setQueryData(weldchatExtrasKeys.draftsList(), { data: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useKeepFailedMessage(), { wrapper }).result.current;
}

beforeEach(() => upsert.mockReset().mockResolvedValue(null));

describe('useKeepFailedMessage', () => {
  it('saves the message as the draft of its channel', async () => {
    await keep([{ channelId: 'ch_1', threadParentMessageId: 'msg_1', content: 'a thread', attachments: null }])({
      channelId: 'ch_1', parentId: null, content: 'hello', attachments: [],
    });
    expect(upsert).toHaveBeenCalledWith({ channelId: 'ch_1', content: 'hello' });
  });

  it('goes in front of the draft that is there, files included', async () => {
    await keep([{ channelId: 'ch_1', threadParentMessageId: 'msg_1', content: 'next', attachments: [file('b')] }])({
      channelId: 'ch_1', parentId: 'msg_1', content: 'hello', attachments: [file('a')],
    });
    expect(upsert).toHaveBeenCalledWith({
      channelId: 'ch_1', threadParentMessageId: 'msg_1', content: 'hello\nnext', attachments: [file('a'), file('b')],
    });
  });
});
