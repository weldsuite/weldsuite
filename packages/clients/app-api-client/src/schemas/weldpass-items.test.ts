import { describe, expect, it } from 'vitest';
import type {
  WeldPassItem,
  WeldPassVault,
  WeldPassVaultRole,
} from '../domains/weldpass-passwords';
import {
  canAdministerVault,
  canEditVault,
  buildVaultGroups,
  createItemFormSchema,
  customFieldHref,
  defaultCreateVaultId,
  formatCustomFieldDate,
  emptyItemForm,
  invalidApps,
  filterItems,
  filterVaults,
  formatTotpCode,
  isFiltering,
  isNonMemberView,
  itemToFormValues,
  moveTargets,
  parseAppList,
  safeHref,
  secondsUntil,
  sortVaults,
  toItemInput,
  vaultIdFromPills,
  withVaultPill,
  type FilterPill,
} from './weldpass-items';

function item(overrides: Partial<WeldPassItem>): WeldPassItem {
  return {
    id: 'i1',
    vaultId: 'v1',
    type: 'login',
    title: 'Example',
    subtitle: null,
    url: null,
    host: null,
    hasTotp: false,
    passwordChangedAt: null,
    version: 1,
    createdBy: null,
    updatedBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function vault(
  id: string,
  role: WeldPassVaultRole | null,
  overrides: Partial<WeldPassVault> = {},
): WeldPassVault {
  return {
    id,
    kind: 'shared',
    ownerId: null,
    name: id,
    description: null,
    createdBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    role,
    ...overrides,
  };
}

function pill(field: string, operator: string, value: string, id = `${field}-${value}`): FilterPill {
  return { id, field, operator, value };
}

describe('filterItems', () => {
  const items = [
    item({ id: 'a', title: 'GitHub', subtitle: 'dev@acme.com', host: 'github.com', vaultId: 'v1' }),
    item({ id: 'b', title: 'Bank card', type: 'card', subtitle: '•••• 4242', vaultId: 'v2' }),
    item({ id: 'c', title: 'Wifi code', type: 'note', vaultId: 'v1' }),
    item({
      id: 'd',
      title: 'AWS',
      url: 'https://console.aws.amazon.com',
      host: 'aws.amazon.com',
      vaultId: 'v3',
    }),
  ];
  const ids = (list: WeldPassItem[]) => list.map((i) => i.id);

  it('returns everything, sorted by title, with no filter', () => {
    expect(ids(filterItems(items, {}))).toEqual(['d', 'b', 'a', 'c']);
  });

  it('filters by a "vault is" pill', () => {
    expect(ids(filterItems(items, { pills: [pill('vault', 'is', 'v2')] }))).toEqual(['b']);
  });

  it('filters by a "vault is not" pill', () => {
    expect(ids(filterItems(items, { pills: [pill('vault', 'is not', 'v1')] }))).toEqual(['d', 'b']);
  });

  it('filters by type', () => {
    expect(ids(filterItems(items, { pills: [pill('type', 'is', 'note')] }))).toEqual(['c']);
    expect(ids(filterItems(items, { pills: [pill('type', 'is not', 'login')] }))).toEqual(['b', 'c']);
  });

  it('filters by the template an item was made from', () => {
    const made = [
      ...items,
      item({ id: 'e', title: 'Router', type: 'note', templateId: 'wifi' }),
      item({ id: 'f', title: 'Office', type: 'note', templateId: 'wpl_1' }),
    ];
    expect(ids(filterItems(made, { pills: [pill('template', 'is', 'wifi')] }))).toEqual(['e']);
    expect(ids(filterItems(made, { pills: [pill('template', 'is not', 'wifi')] }))).toEqual([
      'd',
      'b',
      'a',
      'f',
      'c',
    ]);
  });

  it('ignores a pill whose operator or value is not chosen yet', () => {
    expect(filterItems(items, { pills: [pill('vault', '', '')] })).toHaveLength(4);
    expect(filterItems(items, { pills: [pill('vault', 'is', '')] })).toHaveLength(4);
    expect(filterItems(items, { pills: [pill('vault', '', 'v1')] })).toHaveLength(4);
  });

  it('ignores pills for fields it does not know', () => {
    expect(filterItems(items, { pills: [pill('colour', 'is', 'red')] })).toHaveLength(4);
  });

  it('requires every pill on the same field to hold', () => {
    const pills = [pill('vault', 'is not', 'v1'), pill('vault', 'is not', 'v2')];
    expect(ids(filterItems(items, { pills }))).toEqual(['d']);
  });

  it('matches title, username, host and url case-insensitively', () => {
    expect(ids(filterItems(items, { query: 'GITHUB' }))).toEqual(['a']);
    expect(ids(filterItems(items, { query: 'dev@acme' }))).toEqual(['a']);
    expect(ids(filterItems(items, { query: 'amazon' }))).toEqual(['d']);
    expect(ids(filterItems(items, { query: '4242' }))).toEqual(['b']);
  });

  it('requires every word of the query to match', () => {
    expect(ids(filterItems(items, { query: 'github acme' }))).toEqual(['a']);
    expect(filterItems(items, { query: 'github bank' })).toEqual([]);
  });

  it('ignores a blank query', () => {
    expect(filterItems(items, { query: '   ' })).toHaveLength(4);
  });

  it('combines pills and query', () => {
    const pills = [pill('vault', 'is', 'v1'), pill('type', 'is', 'login')];
    expect(ids(filterItems(items, { pills, query: 'git' }))).toEqual(['a']);
  });

  it('does not mutate the input', () => {
    const copy = [...items];
    filterItems(items, {});
    expect(items).toEqual(copy);
  });
});

describe('isFiltering', () => {
  it('is true for a search or a complete pill only', () => {
    expect(isFiltering({})).toBe(false);
    expect(isFiltering({ query: '  ' })).toBe(false);
    expect(isFiltering({ pills: [pill('vault', '', '')] })).toBe(false);
    expect(isFiltering({ query: 'x' })).toBe(true);
    expect(isFiltering({ pills: [pill('type', 'is', 'card')] })).toBe(true);
  });
});

describe('the vault pill and the ?vault= link', () => {
  const make = (vaultId: string) => pill('vault', 'is', vaultId, 'vault-link');

  it('reads the vault from the first complete "vault is" pill', () => {
    expect(vaultIdFromPills([])).toBeUndefined();
    expect(vaultIdFromPills([pill('vault', 'is not', 'v1')])).toBeUndefined();
    expect(vaultIdFromPills([pill('vault', 'is', '')])).toBeUndefined();
    expect(vaultIdFromPills([pill('type', 'is', 'card'), pill('vault', 'is', 'v2')])).toBe('v2');
  });

  it('puts the linked vault in front of the other pills, replacing an older one', () => {
    const typePill = pill('type', 'is', 'card');
    expect(withVaultPill([typePill], 'v1', make)).toEqual([make('v1'), typePill]);
    expect(withVaultPill([pill('vault', 'is', 'v9'), typePill], 'v1', make)).toEqual([
      make('v1'),
      typePill,
    ]);
  });

  it('removes the vault pill when the link has none, keeping the rest', () => {
    const typePill = pill('type', 'is', 'card');
    const unfinished = pill('vault', '', '');
    expect(withVaultPill([pill('vault', 'is', 'v1'), typePill, unfinished], undefined, make)).toEqual([
      typePill,
      unfinished,
    ]);
  });

  it('keeps "vault is not" pills, which the link cannot express', () => {
    const exclude = pill('vault', 'is not', 'v3');
    expect(withVaultPill([exclude], 'v1', make)).toEqual([make('v1'), exclude]);
  });
});

describe('buildVaultGroups', () => {
  const vaults = [
    vault('z', 'editor', { name: 'Zeta' }),
    vault('p', 'manager', { kind: 'personal', name: 'stored name' }),
    vault('a', 'viewer', { name: 'alpha' }),
  ];
  const label = (v: WeldPassVault) => (v.kind === 'personal' ? 'Personal' : v.name);

  it('lists the personal vault first, then shared vaults by name', () => {
    const groups = buildVaultGroups(vaults, label);
    expect(groups.map((g) => g.label)).toEqual(['Personal', 'alpha', 'Zeta']);
    expect(groups.map((g) => g.sortOrder)).toEqual([0, 1, 2]);
  });

  it('puts each item in the group of its vault', () => {
    const groups = buildVaultGroups(vaults, label);
    const inGroup = (id: string, vaultId: string) =>
      groups.find((g) => g.id === id)?.filter({ vaultId });
    expect(inGroup('a', 'a')).toBe(true);
    expect(inGroup('a', 'z')).toBe(false);
    expect(inGroup('p', 'p')).toBe(true);
  });
});

describe('filterVaults', () => {
  const vaults = [
    vault('z', 'editor', { name: 'Zeta', description: 'Finance logins' }),
    vault('p', 'manager', { kind: 'personal', name: 'stored name' }),
    vault('a', 'viewer', { name: 'alpha' }),
  ];
  const label = (v: WeldPassVault) => (v.kind === 'personal' ? 'Personal' : v.name);

  it('matches the shown name, not the stored one, and the description', () => {
    expect(filterVaults(vaults, 'person', label).map((v) => v.id)).toEqual(['p']);
    expect(filterVaults(vaults, 'stored', label)).toEqual([]);
    expect(filterVaults(vaults, 'finance', label).map((v) => v.id)).toEqual(['z']);
  });

  it('returns every vault, personal first, for a blank query', () => {
    expect(filterVaults(vaults, '  ', label).map((v) => v.id)).toEqual(['p', 'a', 'z']);
  });
});

describe('vault roles', () => {
  it('lets editors and managers write, but not viewers or non-members', () => {
    expect(canEditVault(vault('a', 'viewer'))).toBe(false);
    expect(canEditVault(vault('a', 'editor'))).toBe(true);
    expect(canEditVault(vault('a', 'manager'))).toBe(true);
    expect(canEditVault(vault('a', null))).toBe(false);
    expect(canEditVault(undefined)).toBe(false);
  });

  it('lets a manager or a workspace admin administer a shared vault', () => {
    expect(canAdministerVault(vault('a', 'manager'), false)).toBe(true);
    expect(canAdministerVault(vault('a', 'editor'), false)).toBe(false);
    expect(canAdministerVault(vault('a', null), false)).toBe(false);
    expect(canAdministerVault(vault('a', null), true)).toBe(true);
    expect(canAdministerVault(vault('a', 'viewer'), true)).toBe(true);
  });

  it('never lets anyone administer a personal vault', () => {
    expect(canAdministerVault(vault('p', 'manager', { kind: 'personal' }), true)).toBe(false);
  });

  it('recognises the admin-not-a-member view', () => {
    expect(isNonMemberView(vault('a', null))).toBe(true);
    expect(isNonMemberView(vault('a', 'viewer'))).toBe(false);
    expect(isNonMemberView(undefined)).toBe(false);
  });

  it('sorts the personal vault first, then shared vaults by name', () => {
    const sorted = sortVaults([
      vault('z', 'editor', { name: 'Zeta' }),
      vault('p', 'manager', { kind: 'personal', name: 'Whatever' }),
      vault('a', 'editor', { name: 'alpha' }),
    ]);
    expect(sorted.map((v) => v.id)).toEqual(['p', 'a', 'z']);
  });
});

describe('moveTargets', () => {
  const vaults = [
    vault('p', 'manager', { kind: 'personal' }),
    vault('ed', 'editor'),
    vault('view', 'viewer'),
    vault('admin', null),
    vault('mgr', 'manager'),
  ];

  it('offers only vaults the caller can edit, minus the current one', () => {
    expect(moveTargets(vaults, 'p').map((v) => v.id)).toEqual(['ed', 'mgr']);
    expect(moveTargets(vaults, 'ed').map((v) => v.id)).toEqual(['p', 'mgr']);
  });
});

describe('defaultCreateVaultId', () => {
  const vaults = [
    vault('p', 'manager', { kind: 'personal' }),
    vault('ed', 'editor'),
    vault('view', 'viewer'),
  ];

  it('prefers the selected vault when it is writable', () => {
    expect(defaultCreateVaultId(vaults, 'ed')).toBe('ed');
  });

  it('falls back to the personal vault for a read-only or unknown selection', () => {
    expect(defaultCreateVaultId(vaults, 'view')).toBe('p');
    expect(defaultCreateVaultId(vaults, 'nope')).toBe('p');
    expect(defaultCreateVaultId(vaults, null)).toBe('p');
  });

  it('falls back to the first writable vault without a personal one', () => {
    expect(defaultCreateVaultId([vault('view', 'viewer'), vault('ed', 'editor')], null)).toBe('ed');
  });

  it('returns undefined when nothing is writable', () => {
    expect(defaultCreateVaultId([vault('view', 'viewer')], null)).toBeUndefined();
  });
});

describe('two-factor helpers', () => {
  it('counts whole seconds up to the expiry and never goes negative', () => {
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    expect(secondsUntil('2026-01-01T00:00:12.200Z', now)).toBe(13);
    expect(secondsUntil('2026-01-01T00:00:00.000Z', now)).toBe(0);
    expect(secondsUntil('2025-12-31T23:59:00.000Z', now)).toBe(0);
    expect(secondsUntil('not a date', now)).toBe(0);
  });

  it('groups a code for reading', () => {
    expect(formatTotpCode('123456')).toBe('123 456');
    expect(formatTotpCode('12345678')).toBe('1234 5678');
    expect(formatTotpCode('123')).toBe('123');
  });
});

describe('item form', () => {
  const schema = createItemFormSchema({ titleRequired: 'Title is required' });

  it('requires a title and reports the translated message', () => {
    const result = schema.safeParse(emptyItemForm('login', 'v1'));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe('Title is required');
  });

  it('says how long a text may be, in the form’s own words', () => {
    const messages = { titleRequired: 't', tooLong: (max: number) => `Maximaal ${max} tekens.` };
    const tooLong = { ...emptyItemForm('login', 'v1'), title: 'x'.repeat(201) };
    expect(createItemFormSchema(messages).safeParse(tooLong).error?.issues[0]?.message).toBe('Maximaal 200 tekens.');
    expect(schema.safeParse(tooLong).error?.issues[0]?.message).toBe('Use at most 200 characters.');
  });

  it('accepts an empty login apart from the title', () => {
    const values = { ...emptyItemForm('login', 'v1'), title: 'Acme' };
    expect(schema.safeParse(values).success).toBe(true);
  });

  it('builds a login with only login fields and a null URL when blank', () => {
    const input = toItemInput({
      ...emptyItemForm('login', 'v1'),
      title: ' Acme ',
      username: 'me',
      password: 'secret',
      cardholder: 'Left over',
    });
    expect(input).toEqual({
      type: 'login',
      title: 'Acme',
      url: null,
      fields: { username: 'me', password: 'secret', totp: '', notes: '' },
      templateId: null,
      customFields: [],
    });
  });

  it('builds a note and a card', () => {
    expect(toItemInput({ ...emptyItemForm('note', 'v1'), title: 'N', content: 'hello' })).toEqual({
      type: 'note',
      title: 'N',
      fields: { content: 'hello' },
      templateId: null,
      customFields: [],
    });
    expect(
      toItemInput({ ...emptyItemForm('card', 'v1'), title: 'C', number: '4242', expiry: '08/29' }),
    ).toEqual({
      type: 'card',
      title: 'C',
      fields: { cardholder: '', number: '4242', expiry: '08/29', cvc: '', notes: '' },
      templateId: null,
      customFields: [],
    });
  });

  it('round-trips a revealed login through the form', () => {
    const fields = { username: 'me', password: 'pw', totp: 'JBSWY3DPEHPK3PXP', notes: 'n' };
    const values = itemToFormValues(
      { type: 'login', vaultId: 'v9', title: 'Acme', url: 'https://acme.test' },
      fields,
    );
    expect(values.vaultId).toBe('v9');
    expect(toItemInput(values)).toEqual({
      type: 'login',
      title: 'Acme',
      url: 'https://acme.test',
      fields,
      templateId: null,
      customFields: [],
    });
  });

  it('round-trips custom fields and the template', () => {
    const values = itemToFormValues(
      {
        type: 'login',
        vaultId: 'v1',
        title: 'db-1',
        url: null,
        templateId: 'server',
        customFields: [
          { id: 'hostname', label: 'Hostname', kind: 'text', value: '10.0.0.1' },
          { id: 'k1', label: 'Root', kind: 'hidden', value: 's3cret' },
        ],
      },
      { username: 'admin', password: 'pw', totp: '', notes: '' },
    );
    expect(values.templateId).toBe('server');
    expect(toItemInput({ ...values, customFields: [...values.customFields] })).toMatchObject({
      templateId: 'server',
      customFields: [
        { id: 'hostname', label: 'Hostname', kind: 'text', value: '10.0.0.1' },
        { id: 'k1', label: 'Root', kind: 'hidden', value: 's3cret' },
      ],
    });
  });

  it('reads a field kind it does not know as text', () => {
    const values = itemToFormValues(
      {
        type: 'note',
        vaultId: 'v1',
        title: 'N',
        url: null,
        customFields: [{ id: 'a', label: 'Later kind', kind: 'barcode', value: 'x' }],
      },
      { content: '' },
    );
    expect(values.customFields[0]?.kind).toBe('text');
  });

  it('requires a label and a YYYY-MM-DD date in custom fields', () => {
    const custom = createItemFormSchema({
      titleRequired: 't',
      fieldLabelRequired: 'Label please',
      dateInvalid: 'Date please',
    });
    const base = { ...emptyItemForm('note', 'v1'), title: 'N' };
    const noLabel = custom.safeParse({
      ...base,
      customFields: [{ id: 'a', label: ' ', kind: 'text', value: '' }],
    });
    expect(noLabel.success).toBe(false);
    if (!noLabel.success) expect(noLabel.error.issues[0]?.message).toBe('Label please');

    const badDate = custom.safeParse({
      ...base,
      customFields: [{ id: 'a', label: 'Expires', kind: 'date', value: '12/2028' }],
    });
    expect(badDate.success).toBe(false);
    if (!badDate.success) expect(badDate.error.issues[0]?.message).toBe('Date please');

    expect(
      custom.safeParse({
        ...base,
        customFields: [{ id: 'a', label: 'Expires', kind: 'date', value: '2028-12-01' }],
      }).success,
    ).toBe(true);
  });

  it('trims custom field labels and refuses two fields with one id', () => {
    const base = { ...emptyItemForm('note', 'v1'), title: 'N' };
    expect(
      toItemInput({
        ...base,
        customFields: [{ id: 'a', label: '  Port ', kind: 'text', value: ' 22 ' }],
      }).customFields,
    ).toEqual([{ id: 'a', label: 'Port', kind: 'text', value: ' 22 ' }]);
    expect(() =>
      toItemInput({
        ...base,
        customFields: [
          { id: 'a', label: 'One', kind: 'text', value: '' },
          { id: 'a', label: 'Two', kind: 'text', value: '' },
        ],
      }),
    ).toThrow();
  });

  it('prefills a note and a card', () => {
    const note = itemToFormValues(
      { type: 'note', vaultId: 'v1', title: 'N', url: null },
      { content: 'text' },
    );
    expect(note.content).toBe('text');

    const card = itemToFormValues(
      { type: 'card', vaultId: 'v1', title: 'C', url: null },
      { cardholder: 'A B', number: '4242', expiry: '08/29', cvc: '123', notes: '' },
    );
    expect(card.cardholder).toBe('A B');
    expect(card.cvc).toBe('123');
  });
});

describe('customFieldHref', () => {
  it('links URLs, email addresses and phone numbers only', () => {
    expect(customFieldHref('url', 'example.com')).toBe('https://example.com/');
    expect(customFieldHref('url', 'javascript:alert(1)')).toBeNull();
    expect(customFieldHref('email', 'a@b.test')).toBe('mailto:a@b.test');
    expect(customFieldHref('email', 'not an address')).toBeNull();
    expect(customFieldHref('phone', '+31 (0)20 123 4567')).toBe('tel:+310201234567');
    expect(customFieldHref('text', 'https://example.com')).toBeNull();
    expect(customFieldHref('url', '  ')).toBeNull();
  });
});

describe('safeHref', () => {
  it('adds https to a bare host and keeps http(s) URLs', () => {
    expect(safeHref('example.com/login')).toBe('https://example.com/login');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
  });

  it('refuses other schemes and blanks', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('ftp://example.com')).toBeNull();
    expect(safeHref('   ')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe("a login's Android apps", () => {
  const login = {
    ...emptyItemForm('login', 'v1'),
    title: 'Bank',
    username: 'me',
    password: 'pw',
  };

  it('are sent only when there are some, so a login without apps seals the same text', () => {
    const without = toItemInput(login);
    expect(without.fields).not.toHaveProperty('apps');
    expect(JSON.stringify(without.fields)).toBe(
      JSON.stringify({ username: 'me', password: 'pw', totp: '', notes: '' }),
    );

    const withApps = toItemInput({ ...login, apps: ['com.example.bank'] });
    expect(withApps.fields).toEqual({
      username: 'me',
      password: 'pw',
      totp: '',
      notes: '',
      apps: ['com.example.bank'],
    });
  });

  it('survive an edit made on a form that does not show them', () => {
    const values = itemToFormValues(
      { type: 'login', vaultId: 'v1', title: 'Bank', url: null },
      { username: 'me', password: 'pw', totp: '', notes: '', apps: ['com.example.bank'] },
    );
    expect(values.apps).toEqual(['com.example.bank']);
    expect(toItemInput({ ...values, password: 'new' }).fields).toMatchObject({
      apps: ['com.example.bank'],
    });
  });

  it('are refused by the API schema when they are not package names', () => {
    expect(() => toItemInput({ ...login, apps: ['not a package'] })).toThrow();
    expect(() => toItemInput({ ...login, apps: ['bank'] })).toThrow();
    expect(invalidApps(['com.example.bank', 'bank', 'nl.bank_app.v2', '1com.x'])).toEqual([
      'bank',
      '1com.x',
    ]);
  });

  it('are typed one per line, with commas and spaces tolerated', () => {
    expect(parseAppList(' com.a.b\ncom.c.d, com.a.b ;\n\n org.e.f ')).toEqual([
      'com.a.b',
      'com.c.d',
      'org.e.f',
    ]);
    expect(parseAppList('   ')).toEqual([]);
  });
});

describe('formatCustomFieldDate', () => {
  it('formats the calendar day without moving it across time zones', () => {
    expect(formatCustomFieldDate('2026-01-01', 'en-GB')).toBe('1 Jan 2026');
    expect(formatCustomFieldDate('2026-12-31', 'en-US')).toBe('Dec 31, 2026');
  });

  it('shows anything that is not a real YYYY-MM-DD date as typed', () => {
    expect(formatCustomFieldDate('2026-02-30', 'en-GB')).toBe('2026-02-30');
    expect(formatCustomFieldDate('next week', 'en-GB')).toBe('next week');
    expect(formatCustomFieldDate('', 'en-GB')).toBe('');
  });
});
