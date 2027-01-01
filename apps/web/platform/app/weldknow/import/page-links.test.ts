import { describe, expect, it } from 'vitest';
import { linkedKey, withPageLinks } from './page-links';

describe('linkedKey', () => {
  it.each([
    ['../adr/API-1.md#why', '0/design/api', '0/adr/API-1'],
    ['./Leave%20a1.md', '0/Handbook a1', '0/Leave a1'],
    ['Oak_1.html', '0/S/Oiling_2', '0/S/Oak_1'],
    ['100%.md', '0/a', '0/100%'],
    ['v1.2-notes.md', '0/a', '0/v1.2-notes'],
  ])('%s', (href, from, key) => {
    expect(linkedKey(href, from)).toBe(key);
  });

  it.each(['https://oak.example/a.md', 'mailto:a@b.nl', '/weldknow/page/x', '#top', ''])('leaves %s', (href) => {
    expect(linkedKey(href, '0/a')).toBeNull();
  });
});

describe('withPageLinks', () => {
  const link = (href: string) => ({ type: 'link', href, content: [{ type: 'text', text: 'x' }] });
  const table = (href: string) => [{ type: 'table', content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [link(href)] }] }] } }];

  it('points a link at the page that was made, in a table too', () => {
    expect(withPageLinks(table('b.md'), '0/a', new Map([['0/b', 'kpag_b']]))).toEqual(table('/weldknow/page/kpag_b'));
  });

  it('says nothing changed when no link goes to a page', () => {
    expect(withPageLinks(table('c.md'), '0/a', new Map([['0/b', 'kpag_b']]))).toBeNull();
  });
});
