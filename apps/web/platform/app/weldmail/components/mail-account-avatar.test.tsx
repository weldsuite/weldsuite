import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@weldsuite/ui/components/sidebar';
import { SidebarScopeSwitcher } from '@/components/layout/sidebar-scope-switcher';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import {
  MailAccountAvatar,
  MailAccountLabel,
  MailAccountOption,
  ReplyAccountAvatar,
  mailAccountScopeOption,
} from './mail-account-avatar';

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

  it('shows one letter, also for a name of two words', () => {
    const { container } = render(
      <MailAccountAvatar account={{ email: 'support@example.com', displayName: 'Acme Support' }} />,
    );
    expect(fallbackOf(container)).toHaveTextContent(/^A$/);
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

const nameless = { email: 'sales@example.com', displayName: null };

describe('MailAccountLabel', () => {
  it("shows the account's avatar and the name it sends with", () => {
    const { container } = render(<MailAccountLabel account={account} />);
    expect(container).toHaveTextContent('WWeldHost');
    expect(fallbackOf(container)).toHaveStyle({ backgroundColor: getAvatarColor('WeldHost') });
  });
});

describe('MailAccountOption', () => {
  it('shows the address under a display name', () => {
    const { container } = render(<MailAccountOption account={account} />);
    expect(screen.getByText('WeldHost')).toBeInTheDocument();
    expect(screen.getByText('weldhost@example.com')).toBeInTheDocument();
    expect(container.querySelector('[data-slot="avatar"]')).toHaveClass('size-7');
  });

  it('shows the address once, with a smaller avatar, without a display name', () => {
    const { container } = render(<MailAccountOption account={nameless} />);
    expect(screen.getAllByText('sales@example.com')).toHaveLength(1);
    expect(container.querySelector('[data-slot="avatar"]')).toHaveClass('size-5');
  });
});

describe('ReplyAccountAvatar', () => {
  it('is the sending account, not the person typing', () => {
    const { container } = render(<ReplyAccountAvatar account={account} />);
    expect(fallbackOf(container)).toHaveStyle({ backgroundColor: getAvatarColor('WeldHost') });
    expect(useMemberAvatar).toHaveBeenCalledWith(undefined, undefined, 'weldhost@example.com');
  });

  it('keeps its place, empty, while the accounts load', () => {
    const { container } = render(<ReplyAccountAvatar />);
    expect(container.querySelector('[data-slot="avatar"]')).toBeNull();
    expect(container.firstElementChild).toHaveClass('size-[28px]');
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('mailAccountScopeOption', () => {
  it('names the account and puts its address under a display name', () => {
    expect(mailAccountScopeOption({ id: 'a1', ...account })).toMatchObject({
      id: 'a1',
      name: 'WeldHost',
      description: 'weldhost@example.com',
    });
  });

  it('goes by the address alone without a display name', () => {
    const option = mailAccountScopeOption({ id: 'a2', ...nameless });
    expect(option.name).toBe('sales@example.com');
    expect(option.description).toBeUndefined();
  });
});

describe('SidebarScopeSwitcher with an option avatar', () => {
  it("draws the option's own avatar, sized for the trigger", () => {
    render(
      <SidebarProvider>
        <SidebarScopeSwitcher
          options={[
            mailAccountScopeOption({ id: 'acc', ...account }),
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

  it('draws it small in the menu for an option without a second line, and letters for other options', async () => {
    render(
      <SidebarProvider>
        <SidebarScopeSwitcher
          options={[
            { id: 'books', name: 'Books BV' },
            { ...mailAccountScopeOption({ id: 'acc', ...nameless }) },
          ]}
          currentId="books"
          onSelect={() => {}}
          placeholder="Email accounts"
        />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button');
    expect(trigger.querySelector('[data-slot="avatar-fallback"]')).toHaveStyle({
      backgroundColor: getAvatarColor('Books BV'),
    });

    fireEvent.keyDown(trigger, { key: 'Enter' });
    const option = (await screen.findAllByRole('menuitem'))[1];
    expect(option.querySelector('[data-slot="avatar"]')).toHaveClass('h-5', 'w-5', 'text-[10px]');
    expect(option.querySelector('[data-slot="avatar-fallback"]')).toHaveStyle({
      backgroundColor: getAvatarColor('sales@example.com'),
    });
  });
});
