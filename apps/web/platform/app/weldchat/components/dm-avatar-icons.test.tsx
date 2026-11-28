import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
// jsdom never loads images: plain elements show which picture the avatar asked for.
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="avatar" className={className}>
      {children}
    </div>
  ),
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { createDmAvatarIcon, createGroupDmAvatarIcon } from './dm-avatar-icons';

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockImplementation((id: string | null) => (id ? `https://cdn.test/${id}.png` : undefined));
});

describe('createDmAvatarIcon', () => {
  it("shows the other person's current picture, found by their user id", () => {
    const Icon = createDmAvatarIcon('user_ada', 'Ada Lovelace', 'https://cdn.test/old.png');
    const { container } = render(<Icon />);

    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/user_ada.png');
    expect(screen.getByTestId('fallback')).toHaveTextContent('AL');
    expect(screen.getByTestId('avatar')).toHaveClass('h-5', 'w-5');
  });
});

describe('createGroupDmAvatarIcon', () => {
  it('overlaps the first two members, each by user id or email', () => {
    const Icon = createGroupDmAvatarIcon([
      { id: 'mbr_1', userId: 'user_ada', name: 'Ada Lovelace' },
      { id: 'mbr_2', email: 'grace@example.com', picture: 'https://cdn.test/grace.png' },
      { id: 'mbr_3', userId: 'user_alan', name: 'Alan Turing' },
    ]);
    render(<Icon />);

    const avatars = screen.getAllByTestId('avatar');
    expect(avatars).toHaveLength(2);
    expect(avatars[0]).toHaveClass('top-0', 'left-0');
    expect(avatars[1]).toHaveClass('bottom-0', 'right-0');
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', undefined, undefined);
    expect(avatar.resolve).toHaveBeenCalledWith(undefined, 'https://cdn.test/grace.png', 'grace@example.com');
    expect(screen.getAllByTestId('fallback').map((el) => el.textContent)).toEqual(['AL', 'G']);
  });
});
