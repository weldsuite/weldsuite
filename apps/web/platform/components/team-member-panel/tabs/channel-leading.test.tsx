import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="avatar" className={className}>
      {children}
    </div>
  ),
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { channelLeading } from './channel-leading';

beforeEach(() => {
  avatar.resolve.mockReset();
});

describe('channelLeading', () => {
  it('shows a DM between the two as the member, by their user id', () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(<>{channelLeading('dm', 'Ada Lovelace', 2, 'user_ada')}</>);

    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', undefined, undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('fallback')).toHaveTextContent('AL');
  });

  it('shows a group DM as two overlapping initials from its name', () => {
    avatar.resolve.mockReturnValue(undefined);
    render(<>{channelLeading('dm', 'Ada Lovelace, Grace Hopper & Alan Turing', 3, 'user_ada')}</>);

    expect(screen.getAllByTestId('avatar')).toHaveLength(2);
    expect(screen.getAllByTestId('fallback').map((el) => el.textContent)).toEqual(['AL', 'GH']);
  });

  it('repeats the one name a group DM has, and shows ? without one', () => {
    avatar.resolve.mockReturnValue(undefined);
    const { unmount } = render(<>{channelLeading('dm', 'Ada Lovelace', 4, 'user_ada')}</>);
    expect(screen.getAllByTestId('fallback').map((el) => el.textContent)).toEqual(['AL', 'AL']);
    unmount();

    render(<>{channelLeading('dm', '', 4, 'user_ada')}</>);
    expect(screen.getAllByTestId('fallback').map((el) => el.textContent)).toEqual(['?', '?']);
  });

  it('shows a channel as its kind, without an avatar', () => {
    const { container, rerender } = render(<>{channelLeading('public', 'general', 12, 'user_ada')}</>);
    expect(screen.queryByTestId('avatar')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();

    rerender(<>{channelLeading('private', 'board', 3, 'user_ada')}</>);
    expect(screen.queryByTestId('avatar')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
