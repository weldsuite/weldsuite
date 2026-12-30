import { describe, expect, it } from 'vitest';
import { adSourceFrom, withAdSource } from './ad-source';

describe('the ad source', () => {
  it('reads the campaign parameters and leaves the rest', () => {
    expect(adSourceFrom('?utm_source=google&utm_campaign=crm-nl&utm_term=&gclid=abc')).toEqual({
      source: 'google',
      campaign: 'crm-nl',
    });
    expect(adSourceFrom('?tab=plans')).toBeUndefined();
    expect(adSourceFrom('')).toBeUndefined();
  });

  it('puts only the campaign parameters on a path', () => {
    expect(withAdSource('/onboarding', '?utm_source=google&utm_term=crm%20systeem&x=1')).toBe(
      '/onboarding?utm_source=google&utm_term=crm+systeem',
    );
    expect(withAdSource('/onboarding', '?x=1')).toBe('/onboarding');
  });
});
