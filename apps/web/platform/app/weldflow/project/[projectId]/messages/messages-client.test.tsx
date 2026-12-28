import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/app/weldflow/lib/api-client', () => ({ messagesApi: {} }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true }) }));
vi.mock('@/components/member-avatar', () => ({
  MemberAvatar: ({ name, picture }: { name?: string; picture?: string }) => <span data-testid="avatar">{`${name ?? 'none'}|${picture ?? 'none'}`}</span>,
}));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useMemberNames: () => ({
    nameOf: (id: string) => (id === 'u_ann' ? 'Ann Smit' : id),
    pictureOf: (id: string) => (id === 'u_ann' ? 'https://img.test/ann.png' : undefined),
  }),
}));

import { MessagesClient } from './messages-client';

type Messages = NonNullable<ComponentProps<typeof MessagesClient>['initialMessages']>;

const message = (id: string, text: string, extra: Partial<Messages[number]> = {}): Messages[number] => ({
  id,
  message: text,
  createdAt: new Date().toISOString(),
  ...extra,
});

const show = (messages: Messages) => render(<MessagesClient projectId="p1" initialMessages={messages} error={null} />);
const avatars = () => screen.getAllByTestId('avatar').map((el) => el.textContent);

describe('MessagesClient', () => {
  Element.prototype.scrollIntoView = () => undefined;

  it('names the author of a message from the workspace members (TASK-577)', () => {
    show([
      message('m1', 'The frame is in.', { senderId: 'u_ann' }),
      message('m2', 'From someone who left', { senderId: 'u_gone' }),
      message('m3', 'With its own name', { senderId: 'u_ann', sender: { name: 'Ann (guest)' } }),
      message('m4', 'Without a sender'),
    ]);
    expect(avatars()).toEqual(['Ann Smit|https://img.test/ann.png', 'none|none', 'Ann (guest)|none', 'none|none']);
    // An id is never shown as a name.
    expect(screen.queryByText('u_gone')).toBeNull();
  });

  it('finds messages by the name of their author', () => {
    show([message('m1', 'The frame is in.', { senderId: 'u_ann' }), message('m2', 'Hello', { senderId: 'u_gone' })]);
    fireEvent.change(screen.getByPlaceholderText(/search messages/i), { target: { value: 'smit' } });
    expect(avatars()).toHaveLength(1);
    expect(screen.getByText('The frame is in.')).toBeInTheDocument();
  });

  it('shows the empty state without messages, with room to type the first one', () => {
    show([]);
    expect(screen.getByText('No messages yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });
});
