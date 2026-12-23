import { describe, expect, it } from 'vitest';
import { feedErrorMessage, parseFeedUrl, readFeedSettings } from './feed-settings';

describe('parseFeedUrl', () => {
  it('takes a web address, with or without spaces around it', () => {
    expect(parseFeedUrl(' https://status.example.com/history.rss ')?.host).toBe('status.example.com');
    expect(parseFeedUrl('http://example.com/feed')?.host).toBe('example.com');
  });

  it('refuses what the server refuses', () => {
    for (const text of ['', '  ', undefined, 'status.example.com', 'ftp://example.com/feed', 'https://me:secret@example.com/feed']) {
      expect(parseFeedUrl(text)).toBeNull();
    }
  });
});

describe('readFeedSettings', () => {
  it('reads the trigger itself, then its config', () => {
    expect(readFeedSettings({ type: 'feed', feedUrl: 'https://a/f', feedItems: 'new_and_updated' })).toEqual({
      feedUrl: 'https://a/f',
      feedItems: 'new_and_updated',
    });
    expect(readFeedSettings({ type: 'feed', config: { feedUrl: 'https://b/f' } })).toEqual({
      feedUrl: 'https://b/f',
      feedItems: 'new',
    });
    // An address that was cleared in the panel stays cleared.
    expect(readFeedSettings({ type: 'feed', feedUrl: '', config: { feedUrl: 'https://b/f' } }).feedUrl).toBe('');
    expect(readFeedSettings(undefined)).toEqual({ feedUrl: '', feedItems: 'new' });
  });
});

describe('feedErrorMessage', () => {
  const strings = {
    invalid_url: 'invalid',
    unreachable: 'no answer',
    http_status: 'error {status}',
    too_large: 'too large',
    not_a_feed: 'not a feed',
    unknown: 'unknown',
  };

  it('puts a code in words', () => {
    expect(feedErrorMessage('not_a_feed', strings)).toBe('not a feed');
    expect(feedErrorMessage('http_status:404', strings)).toBe('error 404');
    expect(feedErrorMessage('something_new', strings)).toBe('unknown');
    expect(feedErrorMessage('constructor', strings)).toBe('unknown');
  });
});
