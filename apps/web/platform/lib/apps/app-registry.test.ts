import { describe, it, expect } from 'vitest';
import { getAppName } from './app-registry';

describe('getAppName', () => {
  it.each([
    // Canonical codes show the product name, not what the app does.
    ['welddesk', 'Customer Support', 'WeldDesk'],
    ['weldmail', 'Email', 'WeldMail'],
    ['weldflow', 'Project Management', 'WeldFlow'],
    ['weldconnect', 'Automations', 'WeldConnect'],
    // Legacy catalog codes and the old names they still carry.
    ['crm', 'CRM', 'WeldCRM'],
    ['helpdesk', 'Helpdesk', 'WeldDesk'],
    ['host', 'Host', 'WeldHost'],
    ['wms', 'Warehouse', 'WeldStash'],
    ['social', 'Social', 'WeldSocial'],
  ])('%s (%s) → %s', (code, fallback, name) => {
    expect(getAppName(code, fallback)).toBe(name);
  });

  it('falls back for codes that are not first-party apps', () => {
    expect(getAppName('weldagent', 'WeldAgent')).toBe('WeldAgent');
    expect(getAppName('some-user-app', 'My App')).toBe('My App');
  });
});
