import { describe, expect, it } from 'vitest';
import { appStoreListing } from '@weldsuite/permissions/app-store';
import { selectListedApps, type AvailableApp } from './use-settings-queries';

const fromServer = (code: string): AvailableApp => ({
  code,
  name: code,
  description: 'What an older catalog said',
  icon: '',
  category: 'sales',
  provider: 'WeldSuite',
  verified: true,
  isInstalled: false,
  websiteUrl: 'https://weldsuite.com/crm',
  contactUrl: 'mailto:support@weldsuite.com',
  screenshots: [],
});

describe('the App Store list as the platform shows it', () => {
  // The pictures ship with the platform, and a server on an older catalog
  // sends old links or none: this build's listing wins.
  it("takes an app's description, links and pictures from this build's listing", () => {
    const listing = appStoreListing('weldcrm');
    const [crm] = selectListedApps([fromServer('weldcrm')]);
    expect(crm.description).toBe(listing?.description);
    expect(crm.websiteUrl).toBe(listing?.websiteUrl);
    expect(crm.contactUrl).toBe('mailto:support@weldsuite.eu');
    expect(crm.screenshots).toEqual(listing?.screenshots.map((shot) => ({ url: shot.url, altText: shot.alt })));
    expect(crm.isInstalled).toBe(false);
  });

  it('leaves an app the listing does not know as the server sent it', () => {
    const custom = fromServer('acme-portal');
    expect(selectListedApps([custom])).toEqual([custom]);
  });
});
