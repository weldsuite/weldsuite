import { describe, expect, it } from 'vitest';
import { APP_STORE, appStoreListing } from './app-store';

describe('the App Store listing', () => {
  it('finds an app by its code, and nothing for a code it does not list', () => {
    expect(appStoreListing('weldcrm')?.name).toBe('WeldCRM');
    expect(appStoreListing('weldnothing')).toBeUndefined();
  });

  // Missing here, a new workspace can't install it (TASK-1415).
  it('lists WeldStash', () => {
    expect(appStoreListing('weldstash')?.path).toBe('/weldstash');
  });

  it('lists every app once', () => {
    const codes = APP_STORE.map((app) => app.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('links every app to weldsuite.eu and its support address', () => {
    for (const app of APP_STORE) {
      const links = [app.websiteUrl, app.documentationUrl].filter((link): link is string => link !== null);
      for (const link of links) expect(link, app.code).toMatch(/^https:\/\/(help\.)?weldsuite\.eu(\/|$)/);
      expect(app.contactUrl, app.code).toBe('mailto:support@weldsuite.eu');
    }
  });

  it('shows every app with three or four pictures from the platform, each described', () => {
    for (const app of APP_STORE) {
      expect(app.screenshots.length, app.code).toBeGreaterThanOrEqual(3);
      expect(app.screenshots.length, app.code).toBeLessThanOrEqual(4);
      app.screenshots.forEach((shot, index) => {
        expect(shot.url).toBe(`/app-store/${app.code}/${index + 1}.webp`);
        expect(shot.alt.trim(), shot.url).not.toBe('');
      });
    }
  });
});
