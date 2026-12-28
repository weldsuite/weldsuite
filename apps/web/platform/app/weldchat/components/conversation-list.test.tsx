/** Whose avatar a row of the conversation list shows. */
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ConversationEntry } from '../lib/conversation-list';
import DmListPage from '../dm/page';

const env = vi.hoisted(() => ({ entries: [] as object[], user: null as object | null }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: env.user }) }));
vi.mock('@/lib/router', () => ({ usePathname: () => '/weldchat', Link: () => null }));
vi.mock('../hooks/use-conversations', () => ({ useConversations: () => ({ entries: env.entries, isLoading: false, failed: false }) }));
vi.mock('../hooks/use-active-call-channels', () => ({ useActiveCallChannels: () => new Map() }));
vi.mock('./conversation-actions', () => ({ useConversationActions: () => ({ sections: [], actionsFor: () => [] }) }));
vi.mock('./record-logo-tile', () => ({ RecordLogoTile: () => <i data-testid="logo" /> }));
vi.mock('@/components/entity-list', () => ({ EmptyStateIllustration: () => null }));
vi.mock('@/components/member-avatar', () => ({
  MemberAvatar: (person: { userId?: string | null; name?: string; email?: string; picture?: string }) => (
    <i data-testid="avatar">{[person.userId, person.name, person.email, person.picture].join('|')}</i>
  ),
}));
vi.mock('@/components/shared/conversation-list/conversation-list', () => ({
  ConversationList: ({ items }: { items: { id: string; avatar?: React.ReactNode }[] }) => items.map((item) => <div key={item.id}>{item.avatar ?? 'initial'}</div>),
}));

import { ConversationList } from './conversation-list';

const entry = (id: string, over: Partial<ConversationEntry>) => ({
  id, name: id, kind: 'dm', members: [], mentionCount: 0, preview: null, activityAt: '2026-12-01T10:00:00.000Z', href: `/weldchat/${id}`, ...over,
});
const show = (...entries: object[]) => {
  env.entries = entries;
  render(
    <I18nProvider initialLanguage="en">
      <ConversationList />
    </I18nProvider>,
  );
  return screen.queryAllByTestId('avatar').map((avatar) => avatar.textContent);
};

beforeEach(() => {
  env.user = { id: 'me', fullName: 'Alex', primaryEmailAddress: { emailAddress: 'alex@example.com' } };
});

it('shows the other person of a DM, by name, by email or by the DM’s own name', () => {
  const other = (over: object) => ({ members: [{ userId: 'u', name: null, email: null, picture: null, ...over }] }) as unknown as Partial<ConversationEntry>;
  const avatars = show(
    entry('Priya', other({ name: 'Priya Shah', email: 'priya@example.com', picture: 'p.png' })),
    entry('Sam', other({ email: 'sam@example.com' })),
    entry('Noor', other({})),
  );
  expect(new Set(avatars)).toEqual(new Set(['u|Priya Shah|priya@example.com|p.png', 'u|sam@example.com|sam@example.com|', 'u|Noor||']));
});

it('shows yourself in the chat with yourself, also before your account has loaded', () => {
  expect(show(entry('You', { isSelf: true } as Partial<ConversationEntry>))).toEqual(['me|Alex|alex@example.com|']);
  env.user = null;
  expect(show(entry('You', { isSelf: true } as Partial<ConversationEntry>)).at(-1)).toBe('|You||');
});

it('leaves a channel its initial', () => {
  expect(show(entry('general', { kind: 'channel' } as Partial<ConversationEntry>))).toEqual([]);
  expect(screen.getByText('initial')).toBeInTheDocument();
});

it('asks to pick a conversation when none is open', () => {
  render(
    <I18nProvider initialLanguage="en">
      <DmListPage />
    </I18nProvider>,
  );
  expect(screen.getByRole('heading')).toBeInTheDocument();
});
