import { describe, expect, it } from 'vitest';
import { createMailGroupSchema, updateMailGroupSchema, listMailGroupsQuery } from './mail-groups';
import { sendMailMessageSchema } from './mail-accounts';
import { forwardMailMessageSchema, replyMailMessageSchema } from './mail-messages';
import { createMailDraftSchema, updateMailDraftSchema } from './mail-drafts';
import { scheduleMailSchema } from './mail-scheduled';

const valid = { name: 'Info', email: 'info@weldsuite.eu', memberAccountIds: ['mail_1', 'mail_2'] };

describe('createMailGroupSchema', () => {
  it('accepts the contract body and leaves the optional flags to the server defaults', () => {
    const parsed = createMailGroupSchema.parse(valid);
    expect(parsed.allowSendAs).toBeUndefined();
    expect(parsed.isActive).toBeUndefined();
  });

  it('trims the name and keeps a null description', () => {
    const parsed = createMailGroupSchema.parse({ ...valid, name: '  Info  ', description: null });
    expect(parsed.name).toBe('Info');
    expect(parsed.description).toBeNull();
  });

  it('needs one to a hundred distinct members', () => {
    expect(createMailGroupSchema.safeParse({ ...valid, memberAccountIds: [] }).success).toBe(false);
    expect(createMailGroupSchema.safeParse({ ...valid, memberAccountIds: ['a', 'a'] }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `mail_${i}`);
    expect(createMailGroupSchema.safeParse({ ...valid, memberAccountIds: many }).success).toBe(false);
    expect(createMailGroupSchema.safeParse({ ...valid, memberAccountIds: many.slice(0, 100) }).success).toBe(true);
  });

  it('rejects an empty name, a bad address and a long description', () => {
    expect(createMailGroupSchema.safeParse({ ...valid, name: '   ' }).success).toBe(false);
    expect(createMailGroupSchema.safeParse({ ...valid, email: 'info' }).success).toBe(false);
    expect(createMailGroupSchema.safeParse({ ...valid, description: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('updateMailGroupSchema', () => {
  it('takes any subset of the fields', () => {
    expect(updateMailGroupSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updateMailGroupSchema.safeParse({}).success).toBe(true);
  });

  it('still checks the fields it is given', () => {
    expect(updateMailGroupSchema.safeParse({ memberAccountIds: [] }).success).toBe(false);
    expect(updateMailGroupSchema.safeParse({ email: 'nope' }).success).toBe(false);
  });
});

describe('listMailGroupsQuery', () => {
  it('filters by member mailbox', () => {
    expect(listMailGroupsQuery.parse({ accountId: 'mail_1' })).toEqual({ accountId: 'mail_1' });
  });
});

describe('fromAddress on the send requests', () => {
  const to = ['a@example.com'];

  it('is optional and nullable on send, reply, forward, draft and scheduled', () => {
    expect(sendMailMessageSchema.parse({ to }).fromAddress).toBeUndefined();
    expect(sendMailMessageSchema.parse({ to, fromAddress: null }).fromAddress).toBeNull();
    expect(replyMailMessageSchema.parse({ fromAddress: 'info@weldsuite.eu' }).fromAddress).toBe('info@weldsuite.eu');
    expect(forwardMailMessageSchema.parse({ to, fromAddress: 'info@weldsuite.eu' }).fromAddress).toBe('info@weldsuite.eu');
    expect(createMailDraftSchema.parse({ accountId: 'mail_1', fromAddress: 'info@weldsuite.eu' }).fromAddress).toBe(
      'info@weldsuite.eu',
    );
    expect(updateMailDraftSchema.parse({ fromAddress: null }).fromAddress).toBeNull();
    expect(
      scheduleMailSchema.parse({ accountId: 'mail_1', to, scheduledFor: '2026-12-03T10:00:00.000Z', fromAddress: 'info@weldsuite.eu' })
        .fromAddress,
    ).toBe('info@weldsuite.eu');
  });

  it('must be an address', () => {
    expect(sendMailMessageSchema.safeParse({ to, fromAddress: 'not an address' }).success).toBe(false);
  });
});
