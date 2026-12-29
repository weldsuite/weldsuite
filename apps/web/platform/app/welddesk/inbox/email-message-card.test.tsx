/**
 * An email of a conversation, drawn as WeldMail draws a thread: one line
 * collapsed, the sender over who it went to when open.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DeskConversation, DeskMessage } from '@/hooks/queries/use-desk-queries';

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});
vi.mock('./message-avatar', () => ({ MessageAvatar: () => null }));
vi.mock('./translation/message-translation', () => ({ MessageTranslation: () => null }));
vi.mock('@/app/weldmail/components/attachment-chip', () => ({
  AttachmentChip: ({ att, onDownload }: { att: { fileName: string }; onDownload: () => void }) => (
    <button type="button" onClick={onDownload}>
      {att.fileName}
    </button>
  ),
}));

import { EmailMessageCard, emailAddresses, messageDateLabel } from './email-message-card';

const conversation = {
  id: 'dconv_1',
  email: 'pieter@example.com',
  title: 'Charged twice',
} as unknown as DeskConversation;

function message(overrides: Partial<DeskMessage>): DeskMessage {
  return {
    id: 'dmsg_1',
    createdAt: '2026-12-19T09:00:00.000Z',
    conversationId: 'dconv_1',
    kind: 'message',
    body: 'I was charged twice for December.',
    authorType: 'visitor',
    authorId: null,
    attachments: null,
    metadata: null,
    ...overrides,
  };
}

function renderCard(msg: DeskMessage, props: { expanded?: boolean; onToggle?: () => void; onRetry?: () => void; onDiscard?: () => void } = {}) {
  render(
    <EmailMessageCard
      conversation={conversation}
      messages={[msg]}
      message={msg}
      authorName={msg.authorType === 'visitor' ? 'Pieter Visser' : 'Daniel'}
      expanded={props.expanded ?? true}
      newest={false}
      onToggle={props.onToggle ?? vi.fn()}
      onRetry={props.onRetry ?? vi.fn()}
      onDiscard={props.onDiscard ?? vi.fn()}
    />,
  );
}

afterEach(cleanup);

describe('emailAddresses', () => {
  it('reads the customer’s email from its headers', () => {
    const msg = message({
      metadata: {
        emailFrom: 'p.visser@example.com',
        emailTo: ['support@weldsuite.eu'],
        emailCc: ['finance@example.com', ' '],
        emailSubject: 'Re: invoice',
      },
    });
    expect(emailAddresses(msg, conversation, 'Pieter Visser')).toEqual({
      fromName: 'Pieter Visser',
      fromEmail: 'p.visser@example.com',
      to: ['support@weldsuite.eu'],
      cc: ['finance@example.com'],
      subject: 'Re: invoice',
    });
  });

  it('sends a reply to the customer, with the Cc it was sent with', () => {
    const msg = message({ authorType: 'agent', authorId: 'user_1', metadata: { emailCc: ['finance@example.com'] } });
    expect(emailAddresses(msg, conversation, 'Daniel')).toMatchObject({
      to: ['pieter@example.com'],
      cc: ['finance@example.com'],
      subject: 'Charged twice',
    });
  });
});

describe('EmailMessageCard', () => {
  it('names everyone it went to once, by name', () => {
    renderCard(
      message({
        metadata: { emailTo: ['support@weldsuite.eu', 'finance@example.com'], emailCc: ['Support@weldsuite.eu'] },
      }),
    );
    expect(screen.getByText('to Support, Finance')).toBeInTheDocument();
    expect(screen.getByText('I was charged twice for December.')).toBeInTheDocument();
  });

  it('says "to me" when the email names no recipient', () => {
    renderCard(message({}));
    expect(screen.getByText('to me')).toBeInTheDocument();
  });

  it('is one line when collapsed, and opens on a click', () => {
    const onToggle = vi.fn();
    renderCard(message({}), { expanded: false, onToggle });

    expect(screen.getByTestId('desk-email-message')).toHaveAttribute('data-expanded', 'false');
    expect(screen.queryByTestId('desk-email-details')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pieter Visser' }));
    expect(onToggle).toHaveBeenCalled();
  });

  it('marks an internal note, with no recipients', () => {
    renderCard(message({ kind: 'note', authorType: 'agent', authorId: 'user_1', body: 'Checked with finance' }));
    expect(screen.getByText('Internal note')).toBeInTheDocument();
    expect(screen.queryByTestId('desk-email-details')).toBeNull();
  });

  it('offers to send a reply again when it failed', () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const msg = message({ authorType: 'agent', authorId: 'user_1', pending: 'failed' });
    renderCard(msg, { onRetry, onDiscard });

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledWith(msg);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onDiscard).toHaveBeenCalledWith(msg);
  });
});

describe('messageDateLabel', () => {
  it('adds the day, and the year only when it is another one', () => {
    const now = new Date();
    expect(messageDateLabel(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 5))).toBe('9:05 AM');
    const day = now.getMonth() === 0 && now.getDate() === 2 ? 3 : 2;
    expect(messageDateLabel(new Date(now.getFullYear(), 0, day, 14, 30))).toBe(`Jan ${day}, 2:30 PM`);
    expect(messageDateLabel(new Date(2020, 11, 24, 9, 5))).toBe('Dec 24, 2020, 9:05 AM');
  });
});
