// How the Domain Pricing page reads the catalogue (Drizzle's pg-proxy driver:
// the real query builder, against rows the test hands back) and the price
// list (the internal API stubbed).

import { getTableColumns } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as master from '@weldsuite/db/schema/master';
import type { AdminIdentity } from './auth';

const fake = vi.hoisted(() => ({
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  rows: [] as unknown[][],
  internal: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('./internal-api', () => ({ callInternalApi: (...args: unknown[]) => fake.internal(...args) }));
vi.mock('./db', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  const masterSchema = await import('@weldsuite/db/schema/master');
  const db = drizzle(
    async (sql: string, params: unknown[]) => {
      fake.queries.push({ sql, params });
      return { rows: fake.rows };
    },
    { schema: masterSchema },
  );
  return { masterSchema, getMasterDb: () => db };
});

const { listCatalogueRows, listDomainPricing, loadRegistrarPrices } = await import('./domain-pricing-data');
const { en } = await import('@weldsuite/i18n/locales/en');

/** A `select *` row, in the table's column order, as Postgres sends it. */
function tableRow(values: Record<string, unknown>): unknown[] {
  return Object.keys(getTableColumns(master.hostDomainPricing)).map((key) => values[key] ?? null);
}

const staff: AdminIdentity = { userId: 'usr_staff', email: 'staff@example.test', name: null, role: 'admin', isSuperAdmin: false };

beforeEach(() => {
  fake.queries = [];
  fake.rows = [];
  fake.internal.mockReset();
});

describe('listDomainPricing', () => {
  it('reads the catalogue by TLD and hands the page plain values', async () => {
    fake.rows = [
      tableRow({
        id: 'dp_com',
        tld: 'com',
        registrationPrice: '10.00',
        renewalPrice: '12.00',
        transferPrice: '9.00',
        currency: 'EUR',
        isActive: true,
        isPopular: true,
        markupAmount: null,
        markupPercent: '20.00',
        registrar: 'realtimeregister',
        createdAt: '2026-12-17 10:00:00',
        updatedAt: '2026-12-17 10:00:00',
      }),
      tableRow({
        id: 'dp_nl',
        tld: 'nl',
        registrationPrice: '8.00',
        renewalPrice: '8.00',
        transferPrice: '8.00',
        currency: 'EUR',
        isActive: false,
        isPopular: null,
        markupAmount: 150,
        createdAt: '2026-12-17 10:00:00',
        updatedAt: '2026-12-17 11:30:00',
      }),
    ];
    const rows = await listDomainPricing();
    expect(fake.queries[0]!.sql).toMatch(/from "domain_pricing" order by "domain_pricing"\."tld" asc$/);
    expect(rows).toEqual([
      {
        id: 'dp_com',
        tld: 'com',
        registrationPrice: '10.00',
        renewalPrice: '12.00',
        transferPrice: '9.00',
        currency: 'EUR',
        isActive: true,
        isPopular: true,
        markupAmount: null,
        markupPercent: '20.00',
        registrar: 'realtimeregister',
        updatedAt: '2026-12-17T10:00:00.000Z',
      },
      expect.objectContaining({ id: 'dp_nl', isActive: false, isPopular: false, markupAmount: 150, markupPercent: null }),
    ]);
  });
});

describe('listCatalogueRows', () => {
  it('reads what an import compares the price list with', async () => {
    fake.rows = [['dp_com', 'com', '10.00', '12.00', '9.00', 'EUR']];
    await expect(listCatalogueRows()).resolves.toEqual([
      { id: 'dp_com', tld: 'com', registrationPrice: '10.00', renewalPrice: '12.00', transferPrice: '9.00', currency: 'EUR' },
    ]);
    expect(fake.queries[0]!.sql).toMatch(/^select "id", "tld", "registration_price", "renewal_price", "transfer_price", "currency" from "domain_pricing"$/);
  });
});

describe('loadRegistrarPrices', () => {
  const list = { currency: 'EUR', ote: true, prices: [{ tld: 'com', currency: 'EUR', registration: 1000, renewal: 1200, transfer: null }] };

  it('asks the server for the list as the signed-in admin', async () => {
    fake.internal.mockResolvedValue({ ok: true, data: list });
    await expect(loadRegistrarPrices(staff)).resolves.toEqual({ ok: true, data: list });
    expect(fake.internal).toHaveBeenCalledWith('GET', '/internal/host/registrar-prices', {
      identity: staff,
      copy: en.admin.licence.errors,
    });
  });

  it("hands the server's refusal back as it came", async () => {
    const refusal = { ok: false, code: 'SERVICE_UNAVAILABLE', error: 'Realtime Register is not configured' };
    fake.internal.mockResolvedValue(refusal);
    await expect(loadRegistrarPrices(staff)).resolves.toEqual(refusal);
  });

  it('refuses an answer that is not a price list', async () => {
    fake.internal.mockResolvedValue({ ok: true, data: { prices: 'none' } });
    await expect(loadRegistrarPrices(staff)).resolves.toEqual({
      ok: false,
      code: 'NOT_UNDERSTOOD',
      error: en.admin.licence.errors.notUnderstood,
    });
  });
});
