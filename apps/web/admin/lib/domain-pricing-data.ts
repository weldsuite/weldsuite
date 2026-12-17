import '@tanstack/react-start/server-only';

import { asc } from 'drizzle-orm';
import type { AdminIdentity } from './auth';
import { getMasterDb, masterSchema } from './db';
import type { CatalogueRow, RegistrarPriceList } from './domain-pricing-import';
import { isRegistrarPriceList } from './domain-pricing-import';
import { adminCopy } from './i18n';
import { callInternalApi, type InternalApiResult } from './internal-api';

/**
 * The master `domain_pricing` catalogue (WeldHost's TLD prices) as the Domain
 * Pricing page reads it, and Realtime Register's price list, which only the
 * server can read: it holds the registrar's key (`/internal/host`).
 */

const { hostDomainPricing } = masterSchema;

export interface DomainPricingRow {
  id: string;
  tld: string;
  registrationPrice: string;
  renewalPrice: string;
  transferPrice: string;
  currency: string;
  isActive: boolean;
  isPopular: boolean;
  markupAmount: number | null;
  markupPercent: string | null;
  registrar: string | null;
  updatedAt: string;
}

export interface DomainPricingStats {
  total: number;
  active: number;
  popular: number;
}

function serialize(row: typeof hostDomainPricing.$inferSelect): DomainPricingRow {
  return {
    id: row.id,
    tld: row.tld,
    registrationPrice: String(row.registrationPrice),
    renewalPrice: String(row.renewalPrice),
    transferPrice: String(row.transferPrice),
    currency: row.currency,
    isActive: row.isActive,
    isPopular: Boolean(row.isPopular),
    markupAmount: row.markupAmount,
    markupPercent: row.markupPercent != null ? String(row.markupPercent) : null,
    registrar: row.registrar,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDomainPricing(): Promise<DomainPricingRow[]> {
  const rows = await getMasterDb().select().from(hostDomainPricing).orderBy(asc(hostDomainPricing.tld));
  return rows.map(serialize);
}

/** What an import compares the price list with. */
export async function listCatalogueRows(): Promise<CatalogueRow[]> {
  const rows = await getMasterDb()
    .select({
      id: hostDomainPricing.id,
      tld: hostDomainPricing.tld,
      registrationPrice: hostDomainPricing.registrationPrice,
      renewalPrice: hostDomainPricing.renewalPrice,
      transferPrice: hostDomainPricing.transferPrice,
      currency: hostDomainPricing.currency,
    })
    .from(hostDomainPricing);
  return rows.map((row) => ({
    ...row,
    registrationPrice: String(row.registrationPrice),
    renewalPrice: String(row.renewalPrice),
    transferPrice: String(row.transferPrice),
  }));
}

/**
 * Realtime Register's price list for WeldSuite's account, in euros, read by
 * the server (`GET /internal/host/registrar-prices`). The server's error code
 * comes back too: `SERVICE_UNAVAILABLE` when it has no registrar settings,
 * `NOT_CONFIGURED` when this console can't reach its internal API.
 */
export async function loadRegistrarPrices(identity: AdminIdentity): Promise<InternalApiResult<RegistrarPriceList>> {
  // The transport's failures read the same on every page that calls the server.
  const errors = adminCopy().licence.errors;
  const result = await callInternalApi<unknown>('GET', '/internal/host/registrar-prices', { identity, copy: errors });
  if (!result.ok) return result;
  if (!isRegistrarPriceList(result.data)) return { ok: false, code: 'NOT_UNDERSTOOD', error: errors.notUnderstood };
  return { ok: true, data: result.data };
}
