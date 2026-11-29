import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children }: { children: ReactNode }) => <div data-testid="avatar">{children}</div>,
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { MemberPickRow } from './member-pick-row';

const ada = { id: 'user_ada', name: 'Ada Lovelace', email: 'ada@example.com', avatar: 'https://cdn.test/old.png' };

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
});

describe('MemberPickRow', () => {
  it("shows the member's current picture, name and email", () => {
    const { container } = render(<MemberPickRow member={ada} isSelected={false} />);

    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', 'ada@example.com');
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    expect(screen.queryByTestId('member-picked')).toBeNull();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('ticks and checks a picked member', () => {
    render(<MemberPickRow member={ada} isSelected />);
    expect(screen.getByTestId('member-picked')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
  });
});
