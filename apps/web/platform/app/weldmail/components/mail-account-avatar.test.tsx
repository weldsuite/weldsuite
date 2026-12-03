import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@weldsuite/ui/components/sidebar';
import { SidebarScopeSwitcher } from '@/components/layout/sidebar-scope-switcher';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import { MailAccountAvatar } from './mail-account-avatar';

const { useMemberAvatar } = vi.hoisted(() => ({
  useMemberAvatar: vi.fn((_id?: string | null, picture?: string | null) => picture || undefined),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar }));

const account = { email: 'weldhost@example.com', displayName: 'WeldHost' };

function fallbackOf(container: HTMLElement): HTMLElement {
  const fallback = container.querySelector<HTMLElement>('[data-slot="avatar-fallback"]');
  if (!fallback) throw new Error('no avatar fallback');
  return fallback;
}

describe('MailAccountAvatar', () => {
  beforeEach(() => useMemberAvatar.mockClear());

  it("shows the initial of the account's name on the colour picked from that name", () => {
    const { container } = render(<MailAccountAvatar account={account} className="size-4" />);
    const fallback = fallbackOf(container);
    expect(fallback).toHaveTextContent('W');
    expect(fallback).toHaveStyle({ backgroundColor: getAvatarColor('WeldHost') });
  });

  it('goes by the address when the account has no display name', () => {
    const { container } = render(<MailAccountAvatar account={{ email: 'sales@example.com', displayName: null }} />);
    expect(fallbackOf(container)).toHaveStyle({ backgroundColor: getAvatarColor('sales@example.com') });
  });

  // A personal mailbox shows its owner's picture, as the account's mail in a thread does.
  it("looks up the member by the account's address", () => {
    render(<MailAccountAvatar account={account} />);
    expect(useMemberAvatar).toHaveBeenCalledWith(undefined, undefined, 'weldhost@example.com');
  });
});

describe('SidebarScopeSwitcher with an option avatar', () => {
  it("draws the option's own avatar, sized for the trigger", () => {
    render(
      <SidebarProvider>
        <SidebarScopeSwitcher
          options={[
            {
              id: 'acc',
              name: 'WeldHost',
              description: 'weldhost@example.com',
              avatar: (className) => <MailAccountAvatar account={account} className={className} />,
            },
          ]}
          currentId="acc"
          onSelect={() => {}}
          placeholder="Email accounts"
        />
      </SidebarProvider>,
    );
    const avatar = screen.getByRole('button').querySelector('[data-slot="avatar"]');
    expect(avatar).toHaveClass('h-[25px]', 'w-[25px]', 'text-xs');
    expect(avatar?.querySelector('[data-slot="avatar-fallback"]')).toHaveStyle({
      backgroundColor: getAvatarColor('WeldHost'),
    });
  });
});
