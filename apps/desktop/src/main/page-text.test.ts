// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_PAGE_TEXT, readPageText } from './page-text';

/** As it runs in a page: rebuilt from its source, so nothing outside its own body works. */
const read = new Function(`return (${readPageText.toString()});`)() as typeof readPageText;

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  // jsdom has no layout, so no innerText.
  Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get(this: HTMLElement) { return this.textContent; } });
});

describe('readPageText', () => {
  it('reads what a company says about itself', () => {
    document.head.innerHTML = `
      <title> Acme  BV </title>
      <meta name="description" content="We make anvils">
      <script type="application/ld+json">not json</script>
      <script type="application/ld+json">{"@graph":[{"@type":"WebSite","name":"x"},{"@type":["Organization"],"name":"Acme BV","telephone":"+31 20 1","vatID":"NL001","address":{"streetAddress":"Dam 1","postalCode":"1012 JS","addressLocality":"Amsterdam","addressCountry":{"name":"NL"}}}]}</script>`;
    document.body.innerHTML = '<a href="mailto:info@acme.example?subject=x">Mail</a><a href="MAILTO:info@acme.example">Again</a><a href="tel:+31201">Call</a>';
    expect(read(MAX_PAGE_TEXT)).toMatchObject({
      title: 'Acme BV',
      description: 'We make anvils',
      emails: ['info@acme.example'],
      phones: ['+31201'],
      organization: { name: 'Acme BV', phone: '+31 20 1', vatNumber: 'NL001', city: 'Amsterdam', country: 'NL' },
    });
  });

  it('takes the page’s main part, and says when it cut the text', () => {
    document.body.innerHTML = `<nav>Menu</nav><main>${'word '.repeat(200)}</main>`;
    const page = read(100);
    expect(page.text).toHaveLength(100);
    expect(page.text).not.toContain('Menu');
    expect(page).toMatchObject({ truncated: true, organization: null });
  });
});
