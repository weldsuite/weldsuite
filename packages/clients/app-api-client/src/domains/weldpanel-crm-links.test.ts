import { describe, expect, it } from 'vitest';
import { createWeldPanelCrmLinksApi } from './weldpanel-crm-links';
import { RESPONSE, recordingApi, type DomainCase } from './recording-api.test-helper';
import { panelCrmCompanyActivityQuerySchema, panelCrmLinkSchema, panelCrmProfileQuerySchema } from '../schemas/weldpanel-crm-links';

type Client = ReturnType<typeof createWeldPanelCrmLinksApi>;

const user = { projectId: 'wpp_1', kind: 'person', key: 'u 1' } as const;
const group = { projectId: 'wpp_1', kind: 'group', groupType: 'company', key: 'acme' } as const;

const cases: DomainCase<Client>[] = [
  {
    name: "reads a user's record by its profile",
    call: (c) => c.getProfileLink(user),
    expected: { method: 'GET', path: '/panel/crm-links/profile?projectId=wpp_1&kind=person&key=u+1', body: undefined },
  },
  {
    name: 'links a group to a company',
    call: (c) => c.linkProfile({ ...group, crmId: 'cmp_1' }),
    expected: { method: 'PUT', path: '/panel/crm-links/profile', body: { ...group, crmId: 'cmp_1' } },
  },
  {
    name: 'turns an automatic match down',
    call: (c) => c.rejectMatch({ ...user, crmId: 'per_1' }),
    expected: { method: 'POST', path: '/panel/crm-links/profile/reject', body: { ...user, crmId: 'per_1' } },
  },
  {
    name: "clears a group's link",
    call: (c) => c.clearProfileLink(group),
    expected: {
      method: 'DELETE',
      path: '/panel/crm-links/profile?projectId=wpp_1&kind=group&groupType=company&key=acme',
      body: undefined,
    },
  },
  {
    name: "reads a WeldCRM person's users, escaping the id",
    call: (c) => c.personActivity('per/1'),
    expected: { method: 'GET', path: '/panel/crm-links/people/per%2F1', body: undefined },
  },
  {
    name: "reads a person's usage in the viewer's time zone",
    call: (c) => c.personUsage('per/1', { timezone: 'Europe/Amsterdam' }),
    expected: { method: 'GET', path: '/panel/crm-links/people/per%2F1/usage?timezone=Europe%2FAmsterdam', body: undefined },
  },
  {
    name: "reads a company's groups over the days asked for",
    call: (c) => c.companyActivity('cmp_1', { days: 90 }),
    expected: { method: 'GET', path: '/panel/crm-links/companies/cmp_1?days=90', body: undefined },
  },
  {
    name: "reads a company's groups with the server's default period",
    call: (c) => c.companyActivity('cmp_1'),
    expected: { method: 'GET', path: '/panel/crm-links/companies/cmp_1', body: undefined },
  },
];

describe('WeldPanel CRM links client', () => {
  it.each(cases)('$name', async ({ call, expected }) => {
    const { api, calls } = recordingApi();
    expect(await call(createWeldPanelCrmLinksApi(api))).toBe(RESPONSE);
    expect(calls).toEqual([expected]);
  });
});

describe('WeldPanel CRM link schemas', () => {
  const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
    result.error?.issues.map((issue) => [issue.path.join('.'), issue.message]) ?? [];

  it('take a user without a type and a group with one', () => {
    expect(panelCrmProfileQuerySchema.safeParse(user).success).toBe(true);
    expect(panelCrmLinkSchema.safeParse({ ...group, crmId: 'cmp_1' }).success).toBe(true);
  });

  it('want a type for a group and none for a user', () => {
    expect(issues(panelCrmProfileQuerySchema.safeParse({ ...group, groupType: undefined }))).toEqual([
      ['groupType', 'A group needs its type'],
    ]);
    expect(issues(panelCrmLinkSchema.safeParse({ ...user, groupType: 'company', crmId: 'per_1' }))).toEqual([
      ['groupType', 'Only a group has a type'],
    ]);
  });

  it('refuse a group key with control characters', () => {
    expect(issues(panelCrmProfileQuerySchema.safeParse({ ...group, key: 'acme\u0007' }))).toEqual([['key', 'Not a valid group key']]);
    expect(issues(panelCrmProfileQuerySchema.safeParse({ ...group, key: 'acme\u007f' }))).toEqual([['key', 'Not a valid group key']]);
  });

  it('look back 30 days unless asked, between a week and a year', () => {
    expect(panelCrmCompanyActivityQuerySchema.parse({})).toEqual({ days: 30 });
    expect(panelCrmCompanyActivityQuerySchema.parse({ days: '90' })).toEqual({ days: 90 });
    expect(panelCrmCompanyActivityQuerySchema.safeParse({ days: 6 }).success).toBe(false);
    expect(panelCrmCompanyActivityQuerySchema.safeParse({ days: 366 }).success).toBe(false);
  });
});
