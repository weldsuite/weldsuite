import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

let pathname = '/weldchat';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({ usePathname: () => pathname }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_1' } }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => true }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ useChannels: vi.fn(), useDmChannels: () => ({ data: { data: [] } }) }));
vi.mock('@/hooks/queries/use-weldchat-extras-queries', () => ({
  useChatActivityUnread: () => ({ data: { data: { count: 0 } } }),
  useChatDrafts: () => ({ data: { data: [] } }),
}));
vi.mock('./use-conversations', () => ({ useConversations: () => ({ entries: [] }) }));
vi.mock('./use-last-weldchat-page', () => ({ useLastConversationHref: () => '/weldchat/chn_1' }));

import { useWeldchatSidebarItems } from './use-weldchat-sidebar-items';

const items = () => renderHook(() => useWeldchatSidebarItems(true)).result.current.menuGroups.flatMap((group) => group.items);

describe('WeldChat sidebar: Analytics', () => {
  it('asks for the permission to read the numbers', () => {
    expect(items().find((item) => item.href === '/weldchat/analytics')).toMatchObject({
      title: 'Analytics',
      permission: 'weldchat:analytics:read',
    });
  });

  it('is a page of its own, not a conversation', () => {
    pathname = '/weldchat/analytics';
    expect(items().find((item) => item.title === 'Chats')?.isActive).toBe(false);
  });
});
