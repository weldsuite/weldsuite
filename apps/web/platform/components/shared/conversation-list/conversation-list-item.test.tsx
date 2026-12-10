import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ConversationListItem } from './conversation-list-item';
import type { ConversationItem } from './types';
import { getAvatarColor } from './utils';

const { useMemberAvatar } = vi.hoisted(() => ({
  useMemberAvatar: vi.fn((_id?: string | null, picture?: string | null) => picture || undefined),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

function item(overrides: Partial<ConversationItem> = {}): ConversationItem {
  return {
    id: 't1',
    name: 'WeldHost',
    email: 'weldhost@example.com',
    subject: 'Hello',
    preview: 'Hi there',
    date: new Date('2026-12-01T10:00:00Z'),
    isRead: true,
    isStarred: false,
    hasAttachments: false,
    labels: [],
    messageCount: 1,
    unreadCount: 0,
    ...overrides,
  };
}

function renderRow(row: ConversationItem, avatarInitials?: 1 | 2) {
  return render(
    <I18nProvider initialLanguage="en">
      <ConversationListItem item={row} href="/weldmail/t1" avatarInitials={avatarInitials} />
    </I18nProvider>,
  );
}

function avatarFallback(container: HTMLElement): HTMLElement {
  const fallback = container.querySelector<HTMLElement>('[data-slot="avatar-fallback"]');
  if (!fallback) throw new Error('no avatar fallback');
  return fallback;
}

describe('ConversationListItem avatar', () => {
  beforeEach(() => useMemberAvatar.mockClear());

  it("shows the sender: their initials, colour and directory picture by the row's name and address", () => {
    const { container } = renderRow(item());
    expect(avatarFallback(container)).toHaveStyle({ backgroundColor: getAvatarColor('WeldHost') });
    expect(useMemberAvatar).toHaveBeenCalledWith(undefined, undefined, 'weldhost@example.com');
  });

  // Sent rows read "To: Jane": the avatar is Jane's, looked up by her address,
  // not the sending mailbox's (whose owner's picture it showed).
  it('shows the avatar person instead of the sender when the row has one', () => {
    const { container } = renderRow(
      item({ namePrefix: 'To:', name: 'Jane Doe', avatarPerson: { name: 'Jane Doe', email: 'jane@example.com' } }),
    );
    expect(avatarFallback(container)).toHaveStyle({ backgroundColor: getAvatarColor('Jane Doe') });
    expect(useMemberAvatar).toHaveBeenCalledWith(undefined, undefined, 'jane@example.com');
    expect(useMemberAvatar).not.toHaveBeenCalledWith(undefined, undefined, 'weldhost@example.com');
  });

  it('shows two letters by default and one when the list asks for one (WeldMail)', () => {
    const row = item({ name: 'Jane Doe', email: 'jane@example.com' });
    expect(avatarFallback(renderRow(row).container)).toHaveTextContent(/^JD$/);
    expect(avatarFallback(renderRow(row, 1).container)).toHaveTextContent(/^J$/);
  });
});
