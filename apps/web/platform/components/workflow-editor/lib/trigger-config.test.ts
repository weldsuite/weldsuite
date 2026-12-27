import { describe, expect, it } from 'vitest';
import { flattenTriggerConfig } from './trigger-config';

describe('flattenTriggerConfig', () => {
  it('brings settings kept under config to the top, where the panel reads them', () => {
    expect(flattenTriggerConfig({ type: 'feed', config: { feedUrl: 'https://example.com/rss' } })).toMatchObject({
      type: 'feed',
      feedUrl: 'https://example.com/rss',
    });
  });

  it('keeps what is already there', () => {
    expect(flattenTriggerConfig({ type: 'schedule', cronExpression: '0 9 * * 1', config: { cronExpression: '0 0 * * *' } }))
      .toMatchObject({ cronExpression: '0 9 * * 1' });
    const plain = { type: 'manual' };
    expect(flattenTriggerConfig(plain)).toBe(plain);
  });
});
