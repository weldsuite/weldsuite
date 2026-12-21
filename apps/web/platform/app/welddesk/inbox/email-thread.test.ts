/**
 * Reply all's Cc is everyone else on the customer's latest email, and Forward
 * sends on the newest email of the thread, whoever wrote it.
 */

import { describe, expect, it } from 'vitest';
import type { DeskConversation, DeskMessage } from '@/hooks/queries/use-desk-queries';
import { latestEmails, replyAllCc } from './email-thread';

const conversation = { id: 'dconv_1', email: 'pieter@example.com' } as DeskConversation;

function email(id: string, authorType: DeskMessage['authorType'], metadata: DeskMessage['metadata'] = null): DeskMessage {
  return {
    id,
    createdAt: '2026-12-19T09:00:00.000Z',
    conversationId: 'dconv_1',
    kind: 'message',
    body: id,
    authorType,
    authorId: authorType === 'agent' ? 'user_1' : null,
    attachments: null,
    metadata,
  };
}

describe('replyAllCc', () => {
  it('takes the others on the customer’s latest email, without the customer, the support address or repeats', () => {
    const messages = [
      email('dmsg_old', 'visitor', { emailTo: ['support@weldsuite.eu'], emailCc: ['old@example.com'] }),
      email('dmsg_reply', 'agent'),
      email('dmsg_new', 'visitor', {
        emailFrom: 'Pieter@Example.com',
        helpdeskAddress: 'support@weldsuite.eu',
        emailTo: ['support@weldsuite.eu', 'anna@example.com'],
        emailCc: ['SUPPORT@weldsuite.eu', ' finance@example.com ', 'Anna@example.com', 'pieter@example.com'],
      }),
    ];
    expect(replyAllCc(messages, conversation)).toEqual(['anna@example.com', 'finance@example.com']);
  });

  it('is empty when the email went to the support address alone', () => {
    const messages = [email('dmsg_1', 'visitor', { helpdeskAddress: 'support@weldsuite.eu', emailTo: ['support@weldsuite.eu'] })];
    expect(replyAllCc(messages, conversation)).toEqual([]);
  });

  it('is empty without an email from the customer', () => {
    expect(replyAllCc([email('dmsg_1', 'agent')], conversation)).toEqual([]);
  });
});

describe('latestEmails', () => {
  it('finds the newest email of either side, leaving out notes, events and replies still sending', () => {
    const note = { ...email('dmsg_note', 'agent'), kind: 'note' as const };
    const event = { ...email('dmsg_event', 'agent'), kind: 'event' as const };
    const sending = { ...email('dmsg_sending', 'agent'), pending: 'sending' as const };
    const messages = [email('dmsg_customer', 'visitor'), email('dmsg_reply', 'agent'), note, event, sending];
    const latest = latestEmails(messages);
    expect(latest.newest?.id).toBe('dmsg_reply');
    expect(latest.fromCustomer?.id).toBe('dmsg_customer');
  });
});
