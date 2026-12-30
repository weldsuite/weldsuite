import { describe, expect, it } from 'vitest';
import type { BrowserPageText } from '@/types/weldsuite-desktop';
import { decodeSharedTabs, detailsFromPage, detailsFromReply, encodeSharedTabs, fillOrigin, savedLines } from './lib';

const texts = {
  pageLine: 'Web page: {title} {url}',
  emailLine: 'From the email “{title}”: {url}',
  sourceLine: 'Opened from “{title}”: {url}',
};

const page: BrowserPageText = {
  url: 'https://www.acme.example/contact',
  title: 'Contact | Acme',
  siteName: 'Acme',
  description: 'Anvils since 1920',
  selection: '',
  text: 'Call us',
  truncated: false,
  emails: ['info@acme.example'],
  phones: ['+31201234567'],
  organization: null,
};

describe('savedLines', () => {
  it('links back to the page and to the email it was opened from', () => {
    const source = { url: 'https://app.example/weldmail/unified/inbox/m1', title: 'Quote {url} $&', app: 'weldmail', messageId: 'm1' };
    expect(savedLines(texts, { url: 'https://acme.example/', title: 'Acme', source }, ' Look at this ')).toEqual([
      'Look at this',
      'Web page: Acme https://acme.example/',
      'From the email “Quote {url} $&”: https://app.example/weldmail/unified/inbox/m1',
    ]);
  });

  it('leaves out an empty comment and a page without a source', () => {
    expect(savedLines(texts, { url: 'https://a.example/', title: 'A', source: null }, ' ')).toEqual(['Web page: A https://a.example/']);
  });
});

describe('fillOrigin', () => {
  it('only allows an encrypted page or this computer', () => {
    expect(fillOrigin('https://acme.example/login?a=1')).toBe('https://acme.example');
    expect(fillOrigin('http://localhost:3000/login')).toBe('http://localhost:3000');
    expect(fillOrigin('http://acme.example/login')).toBeNull();
    expect(fillOrigin('file:///etc/passwd')).toBeNull();
    expect(fillOrigin('nonsense')).toBeNull();
  });
});

describe('company details', () => {
  it('prefers what the site says about its organisation over what is found in the text', () => {
    const details = detailsFromPage(
      {
        ...page,
        organization: {
          name: 'Acme B.V.', phone: '', email: 'sales@acme.example', vatNumber: 'NL1', street: 'Kade 1', postalCode: '1011 AB', city: 'Amsterdam', country: 'NL',
        },
      },
      page.url,
    );
    expect(details).toMatchObject({ name: 'Acme B.V.', website: 'acme.example', email: 'sales@acme.example', phone: '+31201234567', city: 'Amsterdam' });
    expect(detailsFromPage(null, page.url)).toMatchObject({ name: '', website: 'acme.example', email: '' });
  });

  it('reads the JSON in an answer, whatever is around it, and drops what is not text', () => {
    const reply = 'Here you go:\n```json\n{"name": " Acme ", "email": null, "phone": 12, "city": "Utrecht", "website": "evil.example"}\n```';
    expect(detailsFromReply(reply)).toEqual({ name: 'Acme', city: 'Utrecht' });
    expect(detailsFromReply('I could not find a company.')).toBeNull();
    expect(detailsFromReply('{"name": null}')).toBeNull();
    expect(detailsFromReply('{broken}')).toBeNull();
  });
});

describe('shared tabs', () => {
  const group = {
    name: 'Müller & Söhne #1',
    color: 'green',
    record: { type: 'company' as const, id: 'com_1', name: 'Müller' },
    tabs: [{ url: 'https://acme.example/?a=1#b', title: 'Acme “x”' }],
  };

  it('survives the trip through a link', () => {
    const encoded = encodeSharedTabs(group)!;
    const url = new URL(`https://app.example/w/acme/shared-tabs#${encoded}`);
    expect(decodeSharedTabs(url.hash)).toEqual(group);
  });

  it('only takes web addresses from a link', () => {
    const tabs = [...group.tabs, { url: 'javascript:alert(1)', title: 'x' }, { url: 'file:///etc/passwd', title: 'y' }];
    expect(decodeSharedTabs(encodeSharedTabs({ ...group, tabs })!)?.tabs).toEqual(group.tabs);
  });

  it('refuses a link that is broken, empty or has only addresses it does not open', () => {
    expect(decodeSharedTabs('')).toBeNull();
    expect(decodeSharedTabs('#%7B%22name')).toBeNull();
    expect(decodeSharedTabs('#%E0%A4%A')).toBeNull();
    expect(decodeSharedTabs(encodeSharedTabs({ ...group, tabs: [{ url: 'javascript:1', title: '' }] })!)).toBeNull();
  });

  it('makes no link that is too long to send', () => {
    const tabs = Array.from({ length: 31 }, () => group.tabs[0]!);
    expect(encodeSharedTabs({ ...group, tabs })).toBeNull();
    expect(encodeSharedTabs({ ...group, tabs: [{ url: `https://a.example/${'x'.repeat(9000)}`, title: '' }] })).toBeNull();
  });
});
