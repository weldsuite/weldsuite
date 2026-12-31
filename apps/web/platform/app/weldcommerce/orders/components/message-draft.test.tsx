import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());

import { mailtoHref } from './message-draft';

describe('a drafted message without WeldMail', () => {
  it('becomes a mailto link that keeps the address readable and escapes the rest', () => {
    expect(mailtoHref({ to: 'kim@example.com', subject: 'Order 1001 & more', body: 'Hi\nKim?' })).toBe(
      'mailto:kim@example.com?subject=Order%201001%20%26%20more&body=Hi%0AKim%3F',
    );
    // An address cannot add fields of its own to the mail.
    expect(mailtoHref({ to: 'a@b.nl?bcc=x@y.nl', subject: '', body: '' })).toBe('mailto:a@b.nl%3Fbcc%3Dx@y.nl?subject=&body=');
    expect(mailtoHref({ to: null, subject: 's', body: 'b' })).toBe('mailto:?subject=s&body=b');
  });
});
