// The Domain Pricing page's writes (actions/domain-pricing.server.ts) through
// Drizzle's pg-proxy driver: the real query builder, against rows the test
// hands back. The price list and the catalogue it is compared with are stubbed.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogueRow, RegistrarPrice } from './domain-pricing-import';
import type { InternalApiResult } from './internal-api';
import type { RegistrarPriceList } from './domain-pricing-import';

type Guard = { ok: true; identity: Record<string, unknown> } | { ok: false; error: string };

const fake = vi.hoisted(() => {
  const state = {
    guard: { ok: true, identity: {} } as Guard,
    queries: [] as Array<{ sql: string; params: unknown[] }>,
    priceList: { ok: false, code: 'UNSET', error: 'unset' } as unknown,
    catalogue: [] as unknown[],
    /** What each `insert into "domain_pricing" … returning` answers. */
    inserted: [] as unknown[][],
    /** What each `update "domain_pricing" … returning` answers. */
    updated: [] as unknown[][],
  };
  const rowsFor = (sql: string): unknown[][] => {
    if (sql.startsWith('insert into "domain_pricing"')) return state.inserted;
    if (sql.startsWith('update "domain_pricing"')) return state.updated;
    return [];
  };
  return { state, rowsFor };
});

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ guardWrite: async () => fake.state.guard }));
vi.mock('@/lib/domain-pricing-data', () => ({
  loadRegistrarPrices: vi.fn(async () => fake.state.priceList),
  listCatalogueRows: vi.fn(async () => fake.state.catalogue),
}));
vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const masterSchema = await import('@weldsuite/db/schema/master');
  const db = drizzle(
    async (sql: string, params: unknown[]) => {
      fake.state.queries.push({ sql, params });
      return { rows: fake.rowsFor(sql) };
    },
    { schema: masterSchema },
  );
  return {
    masterSchema,
    getMasterDb: () => db,
    inMasterTransaction: (work: (tx: typeof db) => Promise<unknown>) => work(db),
  };
});

import {
  applyDomainPricingMarkup,
  createDomainPricing,
  importDomainPricing,
  updateDomainPricingMarkup,
  updateDomainPricingRenewal,
} from '@/actions/domain-pricing.server';
import { loadRegistrarPrices } from '@/lib/domain-pricing-data';
import { en } from '@weldsuite/i18n/locales/en';

const copy = en.host.adminPricing;
const staff = { userId: 'usr_staff', email: 'staff@example.test', name: null, role: 'admin', isSuperAdmin: false };
const readOnly = 'Your account has read-only access';

const price = (tld: string, registration: number, renewal: number | null = null): RegistrarPrice => ({
  tld,
  currency: 'EUR',
  registration,
  renewal,
  transfer: registration,
});
const listed = (prices: RegistrarPrice[], ote = false): InternalApiResult<RegistrarPriceList> => ({
  ok: true,
  data: { currency: 'EUR', ote, prices },
});
const known = (tld: string, registrationPrice: string, currency = 'EUR'): CatalogueRow => ({
  id: `dp_${tld}`,
  tld,
  registrationPrice,
  renewalPrice: '15.00',
  transferPrice: registrationPrice,
  currency,
});

const writes = () => fake.state.queries.filter((q) => !q.sql.startsWith('select'));
const ofTable = (table: string) => writes().filter((q) => q.sql.includes(`"${table}"`));
const auditDetails = () => {
  const [audit] = ofTable('admin_audit_events');
  const details = audit!.params.find((p) => typeof p === 'string' && p.startsWith('{'));
  return JSON.parse(details as string) as Record<string, unknown>;
};

beforeEach(() => {
  fake.state.guard = { ok: true, identity: staff };
  fake.state.queries = [];
  fake.state.priceList = listed([]);
  fake.state.catalogue = [];
  fake.state.inserted = [['dp_new']];
  fake.state.updated = [['dp_com', 'com']];
  vi.mocked(loadRegistrarPrices).mockClear();
});

describe('importDomainPricing', () => {
  it('adds new TLDs on sale, updates changed ones, skips matching ones and audits the import', async () => {
    fake.state.priceList = listed([price('com', 1200), price('nl', 800, 900), price('org', 1000)], true);
    fake.state.catalogue = [known('com', '11.00'), known('org', '10.00')];

    const result = await importDomainPricing();
    expect(result).toEqual({ ok: true, data: { fetched: 3, inserted: 1, updated: 1, unchanged: 1, ote: true } });
    expect(loadRegistrarPrices).toHaveBeenCalledWith(staff);

    const [insert] = ofTable('domain_pricing').filter((q) => q.sql.startsWith('insert'));
    expect(insert!.sql).toMatch(/on conflict \("tld"\) do nothing/);
    expect(insert!.params).toEqual(expect.arrayContaining(['nl', '8.00', '9.00', 'EUR', true, 'realtimeregister']));

    const [update] = ofTable('domain_pricing').filter((q) => q.sql.startsWith('update'));
    expect(update!.sql).toContain('"registration_price" = $1');
    expect(update!.sql).not.toContain('"renewal_price"');
    expect(update!.params).toEqual(expect.arrayContaining(['12.00', 'EUR', 'dp_com']));

    const [audit] = ofTable('admin_audit_events');
    expect(audit!.params).toEqual(
      expect.arrayContaining(['domain_pricing', 'catalogue', 'domain_pricing.import', 'staff@example.test']),
    );
    expect(auditDetails()).toEqual({ fetched: 3, inserted: 1, updated: 1, unchanged: 1, ote: true, currency: 'EUR' });
  });

  it('puts a popular TLD in the popular category', async () => {
    fake.state.priceList = listed([price('io', 3000)]);
    await importDomainPricing();
    const [insert] = ofTable('domain_pricing');
    expect(insert!.params).toEqual(expect.arrayContaining(['io', 'popular']));
  });

  it('replaces the renewal price of a row priced in another currency', async () => {
    fake.state.priceList = listed([price('com', 1200, 1300)]);
    fake.state.catalogue = [known('com', '11.00', 'USD')];
    await importDomainPricing();
    const [update] = ofTable('domain_pricing');
    expect(update!.sql).toContain('"renewal_price"');
    expect(update!.params).toEqual(expect.arrayContaining(['13.00', 'EUR']));
  });

  it('inserts a long list in chunks and counts what each chunk added', async () => {
    fake.state.priceList = listed(Array.from({ length: 85 }, (_, i) => price(`t${i}`, 1000)));
    const result = await importDomainPricing();
    expect(ofTable('domain_pricing')).toHaveLength(2);
    expect(result).toMatchObject({ ok: true, data: { fetched: 85, inserted: 2 } });
  });

  it('says so and writes nothing when everything already matches', async () => {
    fake.state.priceList = listed([price('com', 1100)]);
    fake.state.catalogue = [known('com', '11.00')];
    const result = await importDomainPricing();
    expect(result).toMatchObject({ ok: true, data: { inserted: 0, updated: 0, unchanged: 1 } });
    expect(ofTable('domain_pricing')).toEqual([]);
    expect(ofTable('admin_audit_events')).toHaveLength(1);
  });

  it('refuses a viewer before asking the server for the list', async () => {
    fake.state.guard = { ok: false, error: readOnly };
    expect(await importDomainPricing()).toEqual({ ok: false, error: readOnly });
    expect(loadRegistrarPrices).not.toHaveBeenCalled();
    expect(fake.state.queries).toEqual([]);
  });

  it("explains why the list could not be read, in the console's words where it has them", async () => {
    const refusal = async (code: string, error: string) => {
      fake.state.priceList = { ok: false, code, error };
      return importDomainPricing();
    };
    expect(await refusal('SERVICE_UNAVAILABLE', 'Realtime Register is not configured')).toEqual({
      ok: false,
      error: copy.notConfigured,
    });
    expect(await refusal('NOT_CONFIGURED', 'The admin API is not configured')).toEqual({
      ok: false,
      error: en.admin.licence.errors.apiNotConfigured,
    });
    expect(await refusal('REGISTRAR_UNAVAILABLE', 'timeout')).toEqual({
      ok: false,
      error: `${copy.pricelistFailed}: timeout`,
    });
    expect(await refusal('NOT_UNDERSTOOD', 'Odd answer')).toEqual({ ok: false, error: 'Odd answer' });
    expect(fake.state.queries).toEqual([]);
  });
});

describe('updateDomainPricingMarkup', () => {
  it("sets one TLD's margin and audits it", async () => {
    expect(await updateDomainPricingMarkup('dp_com', { kind: 'percent', value: '20' })).toEqual({
      ok: true,
      data: { id: 'dp_com' },
    });
    const [update] = ofTable('domain_pricing');
    expect(update!.sql).toMatch(/^update "domain_pricing" set "markup_amount" = \$1, "markup_percent" = \$2/);
    expect(update!.params.slice(0, 2)).toEqual([null, '20.00']);
    expect(ofTable('admin_audit_events')[0]!.params).toEqual(
      expect.arrayContaining(['dp_com', 'domain_pricing.markup']),
    );
    expect(auditDetails()).toEqual({ tld: 'com', markupAmount: null, markupPercent: '20.00' });
  });

  it('refuses a viewer and a margin it cannot read, before writing', async () => {
    fake.state.guard = { ok: false, error: readOnly };
    expect(await updateDomainPricingMarkup('dp_com', { kind: 'none', value: '' })).toEqual({ ok: false, error: readOnly });
    fake.state.guard = { ok: true, identity: staff };
    expect(await updateDomainPricingMarkup('dp_com', { kind: 'percent', value: 'abc' })).toEqual({
      ok: false,
      error: copy.markupInvalid,
    });
    expect(await updateDomainPricingMarkup('dp_com', { kind: 'percent', value: '1000' })).toEqual({
      ok: false,
      error: copy.markupOutOfRange,
    });
    expect(fake.state.queries).toEqual([]);
  });

  it('says so, and audits nothing, when the row is gone', async () => {
    fake.state.updated = [];
    expect(await updateDomainPricingMarkup('dp_gone', { kind: 'amount', value: '2' })).toEqual({
      ok: false,
      error: copy.markupNotFound,
    });
    expect(ofTable('admin_audit_events')).toEqual([]);
  });
});

describe('applyDomainPricingMarkup', () => {
  it('sets a margin on the TLDs without one and counts them', async () => {
    fake.state.updated = [['dp_com'], ['dp_nl']];
    expect(await applyDomainPricingMarkup({ kind: 'amount', value: '1,50', onlyEmpty: true })).toEqual({
      ok: true,
      data: { updated: 2 },
    });
    const [update] = ofTable('domain_pricing');
    expect(update!.sql).toContain('where ("domain_pricing"."markup_amount" is null and "domain_pricing"."markup_percent" is null)');
    expect(update!.params.slice(0, 2)).toEqual([150, null]);
    expect(auditDetails()).toEqual({ markupAmount: 150, markupPercent: null, onlyEmpty: true, updated: 2 });
  });

  it('sets it on every TLD when asked', async () => {
    fake.state.updated = [['dp_com']];
    await applyDomainPricingMarkup({ kind: 'none', value: '' });
    const [update] = ofTable('domain_pricing');
    expect(update!.sql).not.toContain('where');
    expect(auditDetails()).toMatchObject({ onlyEmpty: false, updated: 1 });
  });

  it('refuses a viewer and an unknown kind of margin', async () => {
    fake.state.guard = { ok: false, error: readOnly };
    expect(await applyDomainPricingMarkup({ kind: 'percent', value: '5' })).toEqual({ ok: false, error: readOnly });
    fake.state.guard = { ok: true, identity: staff };
    expect(await applyDomainPricingMarkup({ kind: 'tiered', value: '5' })).toEqual({
      ok: false,
      error: copy.markupInvalid,
    });
    expect(fake.state.queries).toEqual([]);
  });
});

describe('updateDomainPricingRenewal', () => {
  it("sets one TLD's renewal price and audits it", async () => {
    expect(await updateDomainPricingRenewal('dp_com', { renewalPrice: '14,5' })).toEqual({
      ok: true,
      data: { id: 'dp_com' },
    });
    const [update] = ofTable('domain_pricing');
    expect(update!.sql).toMatch(/^update "domain_pricing" set "renewal_price" = \$1/);
    expect(update!.params[0]).toBe('14.50');
    expect(auditDetails()).toEqual({ tld: 'com', renewalPrice: '14.50' });
  });

  it('refuses a viewer and a price it cannot read', async () => {
    fake.state.guard = { ok: false, error: readOnly };
    expect(await updateDomainPricingRenewal('dp_com', { renewalPrice: '10' })).toEqual({ ok: false, error: readOnly });
    fake.state.guard = { ok: true, identity: staff };
    expect(await updateDomainPricingRenewal('dp_com', { renewalPrice: '-1' })).toEqual({
      ok: false,
      error: copy.priceInvalid,
    });
    expect(await updateDomainPricingRenewal('dp_com', { renewalPrice: '100000000' })).toEqual({
      ok: false,
      error: copy.priceOutOfRange,
    });
    expect(fake.state.queries).toEqual([]);
  });

  it('says so when the row is gone', async () => {
    fake.state.updated = [];
    expect(await updateDomainPricingRenewal('dp_gone', { renewalPrice: '10' })).toEqual({
      ok: false,
      error: copy.renewNotFound,
    });
    expect(ofTable('admin_audit_events')).toEqual([]);
  });
});

describe('createDomainPricing', () => {
  const input = { tld: '.Shop', registrationPrice: '20', renewalPrice: '25.5', transferPrice: '20' };

  it('adds a TLD in euros, on sale, and audits it', async () => {
    fake.state.inserted = [['dp_shop', 'shop']];
    expect(await createDomainPricing(input)).toEqual({ ok: true, data: { id: 'dp_shop', tld: 'shop' } });
    const [insert] = ofTable('domain_pricing');
    expect(insert!.sql).toMatch(/on conflict \("tld"\) do nothing/);
    expect(insert!.params).toEqual(
      expect.arrayContaining(['shop', '20.00', '25.50', 'EUR', true, 'realtimeregister']),
    );
    expect(auditDetails()).toEqual({
      tld: 'shop',
      registrationPrice: '20.00',
      renewalPrice: '25.50',
      transferPrice: '20.00',
      currency: 'EUR',
    });
  });

  it('refuses a TLD that is already in the catalogue', async () => {
    fake.state.inserted = [];
    expect(await createDomainPricing(input)).toEqual({ ok: false, error: copy.createDuplicate });
    expect(ofTable('admin_audit_events')).toEqual([]);
  });

  it('refuses a viewer, a bad TLD and each bad price before writing', async () => {
    fake.state.guard = { ok: false, error: readOnly };
    expect(await createDomainPricing(input)).toEqual({ ok: false, error: readOnly });
    fake.state.guard = { ok: true, identity: staff };
    expect(await createDomainPricing({ ...input, tld: 'not a tld' })).toEqual({
      ok: false,
      error: copy.createTldInvalid,
    });
    expect(await createDomainPricing({ ...input, registrationPrice: 'x' })).toEqual({
      ok: false,
      error: copy.priceInvalid,
    });
    expect(await createDomainPricing({ ...input, renewalPrice: '' })).toEqual({ ok: false, error: copy.priceInvalid });
    expect(await createDomainPricing({ ...input, transferPrice: '123456789' })).toEqual({
      ok: false,
      error: copy.priceOutOfRange,
    });
    expect(fake.state.queries).toEqual([]);
  });
});
