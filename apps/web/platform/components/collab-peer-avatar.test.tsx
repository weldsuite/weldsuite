import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CSSProperties, ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) => (
    <div data-testid="avatar" className={className} style={style}>
      {children}
    </div>
  ),
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
    <span data-testid="fallback" style={style}>
      {children}
    </span>
  ),
}));

import { CollabPeerAvatar } from './collab-peer-avatar';

beforeEach(() => {
  avatar.resolve.mockReset();
});

describe('CollabPeerAvatar', () => {
  const peer = { userId: 'user_ada', name: 'Ada Lovelace', picture: 'https://cdn.test/old.png', color: 'rgb(255, 0, 0)' };

  it("shows the co-editor's member picture, ringed in their cursor color", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(<CollabPeerAvatar peer={peer} />);

    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('avatar').style.boxShadow).toBe('0 0 0 2px rgb(255, 0, 0)');
  });

  it('fills the initials with their cursor color without a picture', () => {
    avatar.resolve.mockReturnValue(undefined);
    render(<CollabPeerAvatar peer={{ ...peer, picture: null }} />);
    expect(screen.getByTestId('fallback')).toHaveTextContent('AL');
    expect(screen.getByTestId('fallback').style.backgroundColor).toBe('rgb(255, 0, 0)');
  });
});
