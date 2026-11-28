import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CSSProperties, ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div data-testid="avatar" className={className}>
      {children}
    </div>
  ),
  AvatarImage: ({ src }: { src?: string }) => (src ? <img src={src} alt="" /> : null),
  AvatarFallback: ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
    <span data-testid="fallback" style={style}>
      {children}
    </span>
  ),
}));

import { AssigneeAvatar, RecordAvatar, assigneeFallbackColor } from './task-avatars';

beforeEach(() => {
  avatar.resolve.mockReset();
});

describe('assigneeFallbackColor', () => {
  it('gives the same person the same color every time', () => {
    expect(assigneeFallbackColor('user_ada')).toBe(assigneeFallbackColor('user_ada'));
    expect(assigneeFallbackColor('user_ada')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('AssigneeAvatar', () => {
  it("shows the assignee's current member picture, found by user id", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(
      <AssigneeAvatar id="user_ada" name="Ada Lovelace" avatar="https://cdn.test/old.png" className="size-[18px]" />,
    );
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('avatar')).toHaveClass('size-[18px]');
  });

  it('falls back to colored initials', () => {
    avatar.resolve.mockReturnValue(undefined);
    render(<AssigneeAvatar id="user_ada" name="Ada Lovelace" />);
    expect(screen.getByTestId('fallback')).toHaveTextContent('AL');
    expect(screen.getByTestId('fallback').style.backgroundColor).not.toBe('');
  });

  it('colors by name without an id, and by a placeholder without either', () => {
    avatar.resolve.mockReturnValue(undefined);
    const { unmount } = render(<AssigneeAvatar name="Grace Hopper" />);
    expect(screen.getByTestId('fallback').style.backgroundColor).not.toBe('');
    unmount();

    render(<AssigneeAvatar />);
    expect(screen.getByTestId('fallback')).toHaveTextContent('?');
    expect(screen.getByTestId('fallback').style.backgroundColor).not.toBe('');
  });
});

describe('RecordAvatar', () => {
  it("shows a linked record's own picture, never a member lookup", () => {
    const { container } = render(<RecordAvatar id="cmp_1" name="acme" avatar="https://cdn.test/acme.png" />);
    expect(avatar.resolve).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/acme.png');
    expect(screen.getByTestId('fallback')).toHaveTextContent('A');
  });

  it('shows a question mark for a record without a name', () => {
    const { unmount } = render(<RecordAvatar name="Initech" />);
    expect(screen.getByTestId('fallback')).toHaveTextContent('I');
    unmount();

    render(<RecordAvatar />);
    expect(screen.getByTestId('fallback')).toHaveTextContent('?');
  });
});
