import '@tanstack/react-start/server-only';

import { and, eq, isNull } from 'drizzle-orm';
import { guardWrite, type AdminIdentity } from '@/lib/auth';
import { consoleAuditRow } from '@/lib/audit';
import { inMasterTransaction, masterSchema, type MasterDatabase } from '@/lib/db';
import { listCatalogueRows, loadRegistrarPrices } from '@/lib/domain-pricing-data';
import { CATALOGUE_CURRENCY, planPriceImport } from '@/lib/domain-pricing-import';
import { parseMarkupInput, parsePriceMajor, parseTldInput, type MarkupPatch } from '@/lib/domain-pricing-markup';
import { adminCopy, adminPricingCopy } from '@/lib/i18n';
import { generateId } from '@/lib/id';
import type { ActionResult } from './workspaces';

/**
 * The Domain Pricing page's writes to the master `domain_pricing` catalogue,
 * which WeldHost's search, checkout and renewals price domains from. The
 * console writes the rows itself, each change in one transaction with its
 * `admin_audit_events` entry (`domain_pricing.*`). Only the import reaches
 * the server, which reads Realtime Register's price list with its key.
 */

const { hostDomainPricing, adminAuditEvents } = masterSchema;

const INSERT_CHUNK = 80;
/** An import or a margin on many rows is about the catalogue, not one row. */
const CATALOGUE = 'catalogue';

export interface ImportDomainPricingResult {
  fetched: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Realtime Register's test environment answered. */
  ote: boolean;
}

function audit(
  tx: MasterDatabase,
  identity: AdminIdentity,
  action: string,
  targetId: string,
  details: Record<string, unknown>,
) {
  return tx.insert(adminAuditEvents).values(
    consoleAuditRow({
      identity,
      action,
      outcome: 'success',
      targetType: 'domain_pricing',
      workspaceId: null,
      targetId,
      details,
    }),
  );
}

function invalidMarkup(code: 'invalid' | 'out_of_range'): string {
  const copy = adminPricingCopy();
  return code === 'out_of_range' ? copy.markupOutOfRange : copy.markupInvalid;
}

function invalidPrice(code: 'invalid' | 'out_of_range'): string {
  const copy = adminPricingCopy();
  return code === 'out_of_range' ? copy.priceOutOfRange : copy.priceInvalid;
}

/** Why the price list could not be read, in the console's words where it has them. */
function priceListError(code: string, error: string): string {
  const copy = adminPricingCopy();
  if (code === 'SERVICE_UNAVAILABLE') return copy.notConfigured;
  if (code === 'NOT_CONFIGURED') return adminCopy().licence.errors.apiNotConfigured;
  if (code === 'REGISTRAR_UNAVAILABLE') return `${copy.pricelistFailed}: ${error}`;
  return error;
}

/** Import Realtime Register's price list (`lib/domain-pricing-import.ts` says what changes). */
export async function importDomainPricing(): Promise<ActionResult<ImportDomainPricingResult>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const list = await loadRegistrarPrices(guard.identity);
  if (!list.ok) return { ok: false, error: priceListError(list.code, list.error) };

  const plan = planPriceImport(list.data.prices, await listCatalogueRows());

  return inMasterTransaction(async (tx) => {
    let inserted = 0;
    for (let i = 0; i < plan.insert.length; i += INSERT_CHUNK) {
      const created = await tx
        .insert(hostDomainPricing)
        .values(
          plan.insert.slice(i, i + INSERT_CHUNK).map((row) => ({
            id: generateId('dp'),
            tld: row.tld,
            category: row.isPopular ? 'popular' : null,
            registrationPrice: row.registrationPrice,
            renewalPrice: row.renewalPrice,
            transferPrice: row.transferPrice,
            currency: row.currency,
            isActive: true,
            isPopular: row.isPopular,
            registrar: 'realtimeregister',
          })),
        )
        .onConflictDoNothing({ target: hostDomainPricing.tld })
        .returning({ id: hostDomainPricing.id });
      inserted += created.length;
    }

    let updated = 0;
    for (const row of plan.update) {
      const changed = await tx
        .update(hostDomainPricing)
        .set({
          registrationPrice: row.registrationPrice,
          transferPrice: row.transferPrice,
          currency: row.currency,
          ...(row.renewalPrice ? { renewalPrice: row.renewalPrice } : {}),
          updatedAt: new Date(),
        })
        .where(eq(hostDomainPricing.id, row.id))
        .returning({ id: hostDomainPricing.id });
      updated += changed.length;
    }

    const result: ImportDomainPricingResult = {
      fetched: list.data.prices.length,
      inserted,
      updated,
      unchanged: plan.unchanged,
      ote: list.data.ote,
    };
    await audit(tx, guard.identity, 'domain_pricing.import', CATALOGUE, { ...result, currency: list.data.currency });
    return { ok: true as const, data: result };
  });
}

/** One TLD's margin. */
export async function updateDomainPricingMarkup(
  id: string,
  input: { kind: string; value: string },
): Promise<ActionResult<{ id: string }>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = parseMarkupInput(input.kind, input.value);
  if (!parsed.ok) return { ok: false, error: invalidMarkup(parsed.code) };

  return inMasterTransaction(async (tx) => {
    const [row] = await tx
      .update(hostDomainPricing)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hostDomainPricing.id, id))
      .returning({ id: hostDomainPricing.id, tld: hostDomainPricing.tld });
    if (!row) return { ok: false as const, error: adminPricingCopy().markupNotFound };
    await audit(tx, guard.identity, 'domain_pricing.markup', row.id, { tld: row.tld, ...parsed.data });
    return { ok: true as const, data: { id: row.id } };
  });
}

/** A margin on every TLD, or on those without one. */
export async function applyDomainPricingMarkup(input: {
  kind: string;
  value: string;
  onlyEmpty?: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = parseMarkupInput(input.kind, input.value);
  if (!parsed.ok) return { ok: false, error: invalidMarkup(parsed.code) };
  const onlyEmpty = Boolean(input.onlyEmpty);

  return inMasterTransaction(async (tx) => {
    const patch: MarkupPatch & { updatedAt: Date } = { ...parsed.data, updatedAt: new Date() };
    const query = tx.update(hostDomainPricing).set(patch);
    const changed = await (onlyEmpty
      ? query.where(and(isNull(hostDomainPricing.markupAmount), isNull(hostDomainPricing.markupPercent)))
      : query
    ).returning({ id: hostDomainPricing.id });
    await audit(tx, guard.identity, 'domain_pricing.markup', CATALOGUE, {
      ...parsed.data,
      onlyEmpty,
      updated: changed.length,
    });
    return { ok: true as const, data: { updated: changed.length } };
  });
}

/** One TLD's renewal price, which renewals charge (plus the margin). */
export async function updateDomainPricingRenewal(
  id: string,
  input: { renewalPrice: string },
): Promise<ActionResult<{ id: string }>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = parsePriceMajor(input.renewalPrice);
  if (!parsed.ok) return { ok: false, error: invalidPrice(parsed.code) };

  return inMasterTransaction(async (tx) => {
    const [row] = await tx
      .update(hostDomainPricing)
      .set({ renewalPrice: parsed.value, updatedAt: new Date() })
      .where(eq(hostDomainPricing.id, id))
      .returning({ id: hostDomainPricing.id, tld: hostDomainPricing.tld });
    if (!row) return { ok: false as const, error: adminPricingCopy().renewNotFound };
    await audit(tx, guard.identity, 'domain_pricing.renewal', row.id, { tld: row.tld, renewalPrice: parsed.value });
    return { ok: true as const, data: { id: row.id } };
  });
}

/** A TLD the price list doesn't have, priced by hand. */
export async function createDomainPricing(input: {
  tld: string;
  registrationPrice: string;
  renewalPrice: string;
  transferPrice: string;
}): Promise<ActionResult<{ id: string; tld: string }>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };

  const copy = adminPricingCopy();
  const tld = parseTldInput(input.tld);
  if (!tld.ok) return { ok: false, error: copy.createTldInvalid };
  const registrationPrice = parsePriceMajor(input.registrationPrice);
  if (!registrationPrice.ok) return { ok: false, error: invalidPrice(registrationPrice.code) };
  const renewalPrice = parsePriceMajor(input.renewalPrice);
  if (!renewalPrice.ok) return { ok: false, error: invalidPrice(renewalPrice.code) };
  const transferPrice = parsePriceMajor(input.transferPrice);
  if (!transferPrice.ok) return { ok: false, error: invalidPrice(transferPrice.code) };

  const values = {
    tld: tld.tld,
    registrationPrice: registrationPrice.value,
    renewalPrice: renewalPrice.value,
    transferPrice: transferPrice.value,
    currency: CATALOGUE_CURRENCY,
  };
  return inMasterTransaction(async (tx) => {
    const [created] = await tx
      .insert(hostDomainPricing)
      .values({ id: generateId('dp'), ...values, isActive: true, registrar: 'realtimeregister' })
      .onConflictDoNothing({ target: hostDomainPricing.tld })
      .returning({ id: hostDomainPricing.id, tld: hostDomainPricing.tld });
    if (!created) return { ok: false as const, error: copy.createDuplicate };
    await audit(tx, guard.identity, 'domain_pricing.create', created.id, values);
    return { ok: true as const, data: created };
  });
}
