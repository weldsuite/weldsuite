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
  AvatarFallback: ({ children, className }: { children: ReactNode; className?: string }) => (
    <span data-testid="fallback" className={className}>
      {children}
    </span>
  ),
}));

import { FilterMemberAvatar } from './filter-member-avatar';

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
});

describe('FilterMemberAvatar', () => {
  const ada = { label: 'Ada Lovelace', userId: 'user_ada', avatar: 'https://cdn.test/old.png' };

  it('looks the picked person up by user id, in the small chip size', () => {
    const { container } = render(<FilterMemberAvatar name="Ada Lovelace" member={ada} variant="chip" />);
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('avatar')).toHaveClass('h-[18px]', 'w-[18px]');
    expect(screen.getByTestId('fallback')).toHaveClass('bg-gray-200');
  });

  it('is a little larger in the list to pick from', () => {
    render(<FilterMemberAvatar name="Ada Lovelace" member={ada} variant="option" />);
    expect(screen.getByTestId('avatar')).toHaveClass('h-5', 'w-5');
    expect(screen.getByTestId('fallback')).not.toHaveClass('bg-gray-200');
  });

  it('shows the initials for a name no member matches', () => {
    avatar.resolve.mockReturnValue(undefined);
    render(<FilterMemberAvatar name="Grace Hopper" member={undefined} variant="chip" />);
    expect(avatar.resolve).toHaveBeenCalledWith(undefined, undefined, undefined);
    expect(screen.getByTestId('fallback')).toHaveTextContent('GH');
  });
});
