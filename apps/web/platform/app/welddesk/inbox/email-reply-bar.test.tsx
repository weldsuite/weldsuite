/**
 * The buttons under the newest email: Reply all only when the customer's
 * email went to others too, Forward only when there is an email to send on.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof en) => en[ns] };
});

import { EmailReplyBar } from './email-reply-bar';

afterEach(cleanup);

describe('EmailReplyBar', () => {
  it('offers Reply, Reply all, Forward and Internal note, each opening the box in its mode', () => {
    const onChoose = vi.fn();
    render(<EmailReplyBar canReplyAll canForward onChoose={onChoose} />);

    fireEvent.click(screen.getByTestId('desk-email-reply'));
    fireEvent.click(screen.getByTestId('desk-email-reply-all'));
    fireEvent.click(screen.getByTestId('desk-email-forward'));
    fireEvent.click(screen.getByTestId('desk-email-note'));

    expect(onChoose.mock.calls.map(([choice]) => choice)).toEqual(['reply', 'replyAll', 'forward', 'note']);
    expect(screen.getByTestId('desk-email-reply-all')).toHaveTextContent('Reply All');
  });

  it('leaves out Reply all with nobody else on the email, and Forward with no email to send', () => {
    render(<EmailReplyBar canReplyAll={false} canForward={false} onChoose={vi.fn()} />);

    expect(screen.queryByTestId('desk-email-reply-all')).toBeNull();
    expect(screen.queryByTestId('desk-email-forward')).toBeNull();
    expect(screen.getByTestId('desk-email-reply')).toBeInTheDocument();
    expect(screen.getByTestId('desk-email-note')).toBeInTheDocument();
  });
});
