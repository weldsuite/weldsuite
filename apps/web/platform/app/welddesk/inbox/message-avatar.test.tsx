import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CSSProperties, ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, title }: { children: ReactNode; title?: string }) => (
    <div data-testid="avatar" title={title}>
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

import { MessageAvatar, getAvatarColor } from './message-avatar';

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockReturnValue(undefined);
});

describe('getAvatarColor', () => {
  it('gives a name the same color every time', () => {
    expect(getAvatarColor('Ada Lovelace')).toBe(getAvatarColor('Ada Lovelace'));
    expect(getAvatarColor('Ada Lovelace')).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('MessageAvatar', () => {
  it("shows an agent's live member picture, by user id", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(
      <MessageAvatar label="Ada Lovelace" authorId="user_ada" memberPicture="https://cdn.test/old.png" isVisitor={false} isBot={false} />,
    );
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('avatar')).toHaveAttribute('title', 'Ada Lovelace');
  });

  it('never looks a visitor up, and colors their initials', () => {
    render(<MessageAvatar label="Jan Jansen" authorId="vis_1" memberPicture="https://cdn.test/x.png" isVisitor isBot={false} />);
    expect(avatar.resolve).toHaveBeenCalledWith(null, null, undefined);
    expect(screen.getByTestId('fallback')).toHaveTextContent('JJ');
    expect(screen.getByTestId('fallback').style.backgroundColor).not.toBe('');
  });

  it('shows the bot icon for a bot', () => {
    const { container } = render(<MessageAvatar label="WeldAgent" authorId="bot_1" isVisitor={false} isBot />);
    expect(avatar.resolve).toHaveBeenCalledWith(null, undefined, undefined);
    expect(screen.getByTestId('fallback').textContent).toBe('');
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
