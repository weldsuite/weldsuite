import { describe, expect, it } from 'vitest';

import { llmsTxt, robotsTxt, sitemapXml } from './index';

const origin = 'https://help.example.org';

describe('robotsTxt', () => {
  it('lets every crawler in and points at the sitemap on the same host', () => {
    expect(robotsTxt(origin)).toBe('User-agent: *\nAllow: /\n\nSitemap: https://help.example.org/sitemap.xml\n');
  });
});

describe('sitemapXml', () => {
  it('lists each path once, in order, on the origin', () => {
    expect(sitemapXml(origin, ['/', '/a', '/b', '/a'])).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url><loc>https://help.example.org/</loc></url>',
        '  <url><loc>https://help.example.org/a</loc></url>',
        '  <url><loc>https://help.example.org/b</loc></url>',
        '</urlset>',
        '',
      ].join('\n'),
    );
  });

  it('escapes what XML would read as markup', () => {
    expect(sitemapXml(origin, [`/a?b=1&c='2'<"3">`])).toContain(
      '<loc>https://help.example.org/a?b=1&amp;c=&apos;2&apos;&lt;&quot;3&quot;&gt;</loc>',
    );
  });

  it('is an empty set for no pages', () => {
    expect(sitemapXml(origin, [])).not.toContain('<url>');
  });
});

describe('llmsTxt', () => {
  it('gives the name, the summary, the details and a section of links per group', () => {
    const text = llmsTxt(origin, {
      title: 'Example Help',
      summary: 'Guides for everything.',
      details: 'One guide per task.',
      sections: [
        {
          title: 'Getting started',
          links: [
            { title: 'Overview', href: '/start', description: 'Where to begin.' },
            { title: 'Install', href: '/start/install' },
          ],
        },
        { title: 'Empty', links: [] },
      ],
    });
    expect(text).toBe(
      [
        '# Example Help',
        '',
        '> Guides for everything.',
        '',
        'One guide per task.',
        '',
        '## Getting started',
        '',
        '- [Overview](https://help.example.org/start): Where to begin.',
        '- [Install](https://help.example.org/start/install)',
        '',
      ].join('\n'),
    );
  });

  it('keeps every entry on one line and every label intact', () => {
    const text = llmsTxt(origin, {
      title: 'Two\nlines',
      summary: ' Spaced   out ',
      sections: [
        {
          title: 'Odd\nsection',
          links: [{ title: 'A [bracketed]\ntitle', href: '/odd', description: 'Two\n  lines.' }],
        },
      ],
    });
    expect(text).toBe(
      [
        '# Two lines',
        '',
        '> Spaced out',
        '',
        '## Odd section',
        '',
        String.raw`- [A \[bracketed\] title](https://help.example.org/odd): Two lines.`,
        '',
      ].join('\n'),
    );
  });

  it('escapes backslashes in a label, so one cannot escape the closing bracket', () => {
    const text = llmsTxt(origin, {
      title: 'Help',
      summary: 'Guides.',
      sections: [{ title: 'Paths', links: [{ title: String.raw`C:\temp\ and \[x]`, href: '/paths' }] }],
    });
    expect(text).toContain(String.raw`- [C:\\temp\\ and \\\[x\]](https://help.example.org/paths)` + '\n');
  });
});
