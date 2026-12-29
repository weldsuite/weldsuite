import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({ pathname: '', save: vi.fn() }));

vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => null }));
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  preferencesKey: ['prefs'],
  useUpdateWeldchatLastPath: () => ({ mutate: state.save }),
  useUserPreferences: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ useChannel: vi.fn(), useDmByUser: vi.fn() }));

import { useLastConversationHref, useRememberLastConversation, useRememberWeldChatPage } from './use-last-weldchat-page';

function visit(...paths: string[]) {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </Provider>
  );
  state.pathname = paths[0];
  const view = renderHook(
    () => {
      useRememberWeldChatPage(true);
      useRememberLastConversation();
      return useLastConversationHref('/weldchat/ch_newest');
    },
    { wrapper },
  );
  for (const path of paths.slice(1)) {
    state.pathname = path;
    view.rerender();
  }
  return view.result.current;
}

beforeEach(() => state.save.mockReset());

describe('the last WeldChat page', () => {
  it("remembers a DM by the conversation's address, not by the link that led there", () => {
    expect(visit('/weldchat/dm/user_ann', '/weldchat/ch_ann')).toBe('/weldchat/ch_ann');
    expect(state.save.mock.calls).toEqual([['/weldchat/ch_ann']]);
  });

  it('remembers Activity as the page to reopen, but not as a conversation', () => {
    expect(visit('/weldchat/activity')).toBe('/weldchat/ch_newest');
    expect(state.save).toHaveBeenCalledWith('/weldchat/activity');
  });
});
