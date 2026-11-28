import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children }: { children: ReactNode }) => <div data-testid="avatar">{children}</div>,
  AvatarImage: ({ src }: { src: string }) => <img src={src} alt="" />,
  AvatarFallback: ({ children, className }: { children: ReactNode; className?: string }) => (
    <span data-testid="fallback" className={className}>
      {children}
    </span>
  ),
}));

import { PipelineAssigneeAvatar } from './pipeline-assignee-avatar';

beforeEach(() => {
  avatar.resolve.mockReset();
  avatar.resolve.mockReturnValue(undefined);
});

describe('PipelineAssigneeAvatar', () => {
  it("looks the assignee up by the task's assignee id", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/ada.png');
    const { container } = render(
      <PipelineAssigneeAvatar
        task={{
          assignee: 'Ada Lovelace',
          assigneeId: 'user_ada',
          assignees: [{ id: 'user_other', name: 'Ada Lovelace', avatar: 'https://cdn.test/old.png' }],
        }}
      />,
    );
    expect(avatar.resolve).toHaveBeenCalledWith('user_ada', 'https://cdn.test/old.png', undefined);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/ada.png');
    expect(screen.getByTestId('fallback')).toHaveClass('bg-cyan-500');
  });

  it('falls back to the first assignee without an assignee id', () => {
    render(<PipelineAssigneeAvatar task={{ assignee: 'Grace Hopper', assignees: [{ id: 'user_grace', name: 'Grace Hopper' }] }} />);
    expect(avatar.resolve).toHaveBeenCalledWith('user_grace', undefined, undefined);
    expect(screen.getByTestId('fallback')).toHaveTextContent('GH');
  });

  it('is a muted placeholder when nobody has the task', () => {
    render(<PipelineAssigneeAvatar task={{ assignees: [{ id: 'user_stale', name: 'Stale', avatar: 'https://cdn.test/stale.png' }] }} />);
    expect(avatar.resolve).toHaveBeenCalledWith(undefined, undefined, undefined);
    expect(screen.getByTestId('fallback')).toHaveClass('bg-gray-100');
    expect(screen.getByTestId('fallback')).toHaveTextContent('?');
  });
});
