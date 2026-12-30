import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ navigate: vi.fn(), expand: vi.fn(), pathname: '' }));

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => state.navigate }));
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'me' } }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/lib/i18n', () => ({ getTranslations: () => ({ pipWidget: {} }) }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: { data: { id: 'ch_dm', type: 'dm' } } }),
  useChannelMembers: () => ({ data: { data: [{ userId: 'me', name: 'Me' }, { userId: 'ann', name: 'Ann' }] } }),
}));
vi.mock('@/contexts/weldchat-call-context', () => {
  const call = { status: 'connected', channelId: 'ch_dm', isFullscreen: false, isPiP: false, expandFromPiP: state.expand };
  return { useWeldChatCall: () => call, useWeldChatCallOptional: () => call };
});
vi.mock('@/components/call', () => ({
  MinimizedCallWidget: ({ title, shouldShow, onExpand }: { title: string; shouldShow: boolean; onExpand: () => void }) =>
    shouldShow ? (
      <button type="button" onClick={onExpand}>
        {title}
      </button>
    ) : null,
}));

import { PiPCallWidget } from './pip-call-widget';

beforeEach(() => {
  state.navigate.mockReset();
  state.expand.mockReset();
});

describe('PiPCallWidget in a DM call', () => {
  it("stays away on the call's own conversation", () => {
    state.pathname = '/weldchat/ch_dm';
    render(<PiPCallWidget />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows elsewhere, and leads back to the conversation', () => {
    state.pathname = '/weldchat/ch_general';
    render(<PiPCallWidget />);
    screen.getByRole('button', { name: 'Ann' }).click();
    expect(state.expand).toHaveBeenCalled();
    expect(state.navigate).toHaveBeenCalledWith({ to: '/weldchat/$channelId', params: { channelId: 'ch_dm' } });
  });
});
