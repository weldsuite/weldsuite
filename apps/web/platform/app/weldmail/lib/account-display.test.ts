import { describe, expect, it } from 'vitest';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import {
  findMailAccount,
  mailAccountFrom,
  mailAccountName,
  optimisticReplyFrom,
  replySender,
  sendAsIdentity,
  senderColorKey,
} from './account-display';

const named = { email: 'weldhost@example.com', displayName: 'WeldHost' };
const nameless = { email: 'weldhost@example.com', displayName: null };

describe('mailAccountName', () => {
  it('is the display name the mail is sent with', () => {
    expect(mailAccountName(named)).toBe('WeldHost');
  });

  it('is the address without a display name', () => {
    expect(mailAccountName(nameless)).toBe('weldhost@example.com');
    expect(mailAccountName({ email: 'weldhost@example.com', displayName: '  ' })).toBe('weldhost@example.com');
  });
});

describe('mailAccountFrom', () => {
  it('is the name and address the server stores on sent mail', () => {
    expect(mailAccountFrom(named)).toEqual({ name: 'WeldHost', email: 'weldhost@example.com' });
  });

  it('is the bare address without a display name', () => {
    expect(mailAccountFrom(nameless)).toBe('weldhost@example.com');
  });
});

describe('sendAsIdentity and replySender', () => {
  const info = { email: 'info@example.com', name: 'Info' };

  it('names a group as the server sends its mail: its name and address', () => {
    expect(sendAsIdentity(info)).toEqual({ email: 'info@example.com', displayName: 'Info' });
    expect(mailAccountName(sendAsIdentity({ email: 'info@example.com', name: '' }))).toBe('info@example.com');
  });

  it('is the group a reply goes out as, else the mailbox', () => {
    expect(replySender(named, info)).toEqual({ email: 'info@example.com', displayName: 'Info' });
    expect(replySender(named, undefined)).toBe(named);
    expect(replySender(undefined, undefined)).toBeUndefined();
  });
});

describe('findMailAccount', () => {
  const accounts = [
    { id: 'a1', ...named },
    { id: 'a2', email: 'sales@example.com' },
  ];

  it('is the account with the id', () => {
    expect(findMailAccount(accounts, 'a2')).toBe(accounts[1]);
  });

  it('is nothing for an unknown id, without an id or before the accounts load', () => {
    expect(findMailAccount(accounts, 'a3')).toBeUndefined();
    expect(findMailAccount(accounts, undefined)).toBeUndefined();
    expect(findMailAccount(undefined, 'a1')).toBeUndefined();
  });
});

describe('optimisticReplyFrom', () => {
  // The bug: a reply just sent showed the bare address (another name and colour)
  // until the thread refetched the server's copy.
  it('is the sending account, named as the server stores it', () => {
    expect(optimisticReplyFrom(named, 'jane@example.com')).toEqual({ name: 'WeldHost', email: 'weldhost@example.com' });
    expect(optimisticReplyFrom(nameless, 'jane@example.com')).toBe('weldhost@example.com');
  });

  it('is the answered mail\'s recipient before the accounts load, else "Me"', () => {
    const recipient = { name: 'WeldHost', email: 'weldhost@example.com' };
    expect(optimisticReplyFrom(undefined, recipient)).toBe(recipient);
    expect(optimisticReplyFrom(undefined, undefined)).toBe('Me');
    expect(optimisticReplyFrom(undefined, '')).toBe('Me');
  });
});

describe('senderColorKey', () => {
  it('is the name of a "Name <address>" sender', () => {
    expect(senderColorKey('WeldHost <weldhost@example.com>')).toBe('WeldHost');
  });

  it('is the address of a sender without a name', () => {
    expect(senderColorKey('weldhost@example.com')).toBe('weldhost@example.com');
    expect(senderColorKey('<weldhost@example.com>')).toBe('weldhost@example.com');
  });

  it('is a plain name as it is', () => {
    expect(senderColorKey('WeldHost')).toBe('WeldHost');
  });

  // The bug: the thread coloured an account's own mail from "Name <address>",
  // the account switcher and the compose window from the name alone.
  it('gives an account the same colour in the thread as in the account switcher', () => {
    for (const account of [named, nameless]) {
      const from = mailAccountFrom(account);
      const sender = typeof from === 'string' ? from : `${from.name} <${from.email}>`;
      expect(getAvatarColor(senderColorKey(sender))).toBe(getAvatarColor(mailAccountName(account)));
    }
  });
});
