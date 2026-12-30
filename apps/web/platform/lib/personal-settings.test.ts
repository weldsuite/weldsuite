import { describe, expect, it } from 'vitest';
import { isBusinessSettingsPath } from './personal-settings';

describe('isBusinessSettingsPath', () => {
  it.each(['/settings/roles', '/settings/roles/role_1', '/settings/api-keys', '/settings/integrations/slack', '/settings/apps/phone-numbers/new-number'])(
    'leaves out %s',
    (path) => expect(isBusinessSettingsPath(path)).toBe(true),
  );

  it.each([
    '/settings',
    '/settings/billing',
    '/settings/plans',
    '/settings/team',
    '/settings/general',
    '/settings/export',
    '/settings/outside-eu',
    '/settings/apps/weldmail',
    '/settings/integrations/google-calendar',
    '/settings/integrations/google-calendar/callback',
    '/settings/integrations/outlook-calendar/callback',
    '/settings/integrations/outlook-mail/callback',
    '/settings/integrations/callback',
  ])('keeps %s', (path) => expect(isBusinessSettingsPath(path)).toBe(false));
});
