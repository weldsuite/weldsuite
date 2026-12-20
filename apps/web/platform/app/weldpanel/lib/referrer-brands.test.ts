import { describe, expect, it } from 'vitest';
import { referrerIcon } from './referrer-brands';

const brand = (value: string) => {
  const icon = referrerIcon(value);
  return icon.kind === 'brand' ? icon.brand : icon.kind;
};

describe('referrerIcon', () => {
  it('reads no referrer as a direct visit', () => {
    expect(referrerIcon('')).toEqual({ kind: 'direct' });
    expect(referrerIcon('  ')).toEqual({ kind: 'direct' });
  });

  it('knows a site under any country domain and subdomain, with or without www', () => {
    for (const host of ['google.com', 'www.google.nl', 'google.co.uk', 'google.com.br', 'GOOGLE.DE']) expect(brand(host)).toBe('google');
    expect(brand('www.bing.com')).toBe('bing');
    expect(brand('old.reddit.com')).toBe('reddit');
    expect(brand('m.youtube.com')).toBe('youtube');
    expect(brand('youtu.be')).toBe('youtube');
    expect(brand('someone.substack.com')).toBe('substack');
    expect(brand('en.wikipedia.org')).toBe('wikipedia');
    expect(brand('https://news.ycombinator.com/item?id=1')).toBe('ycombinator');
  });

  it('puts the narrow rules before the brand they live under', () => {
    expect(brand('gemini.google.com')).toBe('googlegemini');
    expect(brand('googleads.g.doubleclick.net')).toBe('googleads');
    expect(brand('mail.google.com')).toBe('email');
  });

  it('knows the short links and the AI chats', () => {
    expect(brand('t.co')).toBe('x');
    expect(brand('x.com')).toBe('x');
    expect(brand('twitter.com')).toBe('x');
    expect(brand('lnkd.in')).toBe('linkedin');
    expect(brand('l.facebook.com')).toBe('facebook');
    expect(brand('chatgpt.com')).toBe('openai');
    expect(brand('chat.openai.com')).toBe('openai');
    expect(brand('perplexity.ai')).toBe('perplexity');
    expect(brand('claude.ai')).toBe('claude');
  });

  it('reads UTM sources by their name', () => {
    expect(brand('google')).toBe('google');
    expect(brand('LinkedIn')).toBe('linkedin');
    expect(brand('Google Ads')).toBe('googleads');
    expect(brand('product hunt')).toBe('producthunt');
    expect(brand('x')).toBe('x');
    expect(brand('newsletter')).toBe('email');
  });

  it('does not take a name inside another site for the brand', () => {
    expect(brand('x.ai')).toBe('letter');
    expect(brand('googly.com')).toBe('letter');
    expect(brand('notgoogle.com')).toBe('letter');
    expect(brand('google.example.org.uk')).toBe('letter');
  });

  it('gives every other site a tile with its name\'s first letter', () => {
    expect(referrerIcon('yahoo.com')).toEqual({ kind: 'letter', letter: 'Y' });
    expect(referrerIcon('blog.example.co.uk')).toEqual({ kind: 'letter', letter: 'E' });
    expect(referrerIcon('ögonblick.se')).toEqual({ kind: 'letter', letter: 'Ö' });
    expect(referrerIcon('partner campaign')).toEqual({ kind: 'letter', letter: 'P' });
  });
});
