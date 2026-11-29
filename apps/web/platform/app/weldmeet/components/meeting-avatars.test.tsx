import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => <a className={className}>{children}</a>,
}));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="avatar" className={className}>
      {children}
    </div>
  ),
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { AttendeeList } from './attendee-list';
import { OrganizerCell } from './meeting-people-cells';

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockReturnValue(undefined);
});

describe('AttendeeList avatars', () => {
  it('looks attendees up by user id, else by workspace member id, else by email', () => {
    render(
      <AttendeeList
        attendees={[
          { userId: 'user_ada', name: 'Ada Lovelace', email: 'ada@example.com' },
          { workspaceMemberId: 'wm_grace', name: 'Grace Hopper', email: 'grace@example.com' },
          { email: 'guest@other.test', avatar: 'https://cdn.test/guest.png' },
        ]}
      />,
    );

    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', undefined, 'ada@example.com');
    expect(avatar.resolve).toHaveBeenCalledWith('wm_grace', undefined, 'grace@example.com');
    expect(avatar.resolve).toHaveBeenCalledWith(undefined, 'https://cdn.test/guest.png', 'guest@other.test');
    expect(screen.getAllByTestId('fallback').map((el) => el.textContent)).toEqual(['AL', 'GH', 'G']);
  });
});

describe('OrganizerCell', () => {
  it("shows the organizer's member picture and name", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(<OrganizerCell organizer={{ key: 'user_ada', userId: 'user_ada', name: 'Ada Lovelace' }} />);
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', undefined, undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByTestId('avatar')).toHaveClass('w-[23px]');
  });

  it('is a dash without an organizer', () => {
    render(<OrganizerCell organizer={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
