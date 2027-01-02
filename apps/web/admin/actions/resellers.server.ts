import '@tanstack/react-start/server-only';

import { and, asc, desc, eq, gt, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { guardWrite, type AdminIdentity } from '@/lib/auth';
import { consoleAuditRow } from '@/lib/audit';
import { inMasterTransaction, masterSchema, type MasterDatabase } from '@/lib/db';
import { adminCopy, fill } from '@/lib/i18n';
import { generateId } from '@/lib/id';
import { DEFAULT_SHARE_BPS, formatKeep, parseCountry, parseOwner, shareFromKeep } from '@/lib/resellers';
import type { ActionResult } from './workspaces';

/**
 * The partners who resell WeldSuite, as staff add and change them (ADR
 * BILL-023), with the rules of `weldsuite admin partners`
 * (`rust/crates/staff-domain/src/partners.rs`). Any admin but a viewer may;
 * each change and its `admin_audit_events` row commit together.
 */

const { partners, partnerMembers, partnerContracts, users, workspaces, adminAuditEvents } = masterSchema;

interface Done {
  name: string;
}

/** Shown to staff; thrown inside a transaction, so what came before it is undone. */
class Refusal extends Error {}

/** The reason every change needs, or null when it is too short. */
function checkedReason(reason: string): string | null {
  const trimmed = reason.trim();
  return trimmed.length >= 3 ? trimmed.slice(0, 500) : null;
}

interface Change {
  partnerId: string;
  name: string;
  action: string;
  details: Record<string, unknown>;
}

/** Runs `work` as one change by the signed-in admin, with its audit row. */
async function change(
  givenReason: string,
  work: (tx: MasterDatabase, identity: AdminIdentity) => Promise<Change>,
): Promise<ActionResult<Done>> {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false, error: guard.error };
  const reason = checkedReason(givenReason);
  if (!reason) return { ok: false, error: adminCopy().staff.errors.reason };
  try {
    return await inMasterTransaction(async (tx) => {
      const made = await work(tx, guard.identity);
      await tx.insert(adminAuditEvents).values(
        consoleAuditRow({
          identity: guard.identity,
          action: made.action,
          outcome: 'success',
          targetType: 'partner',
          workspaceId: null,
          targetId: made.partnerId,
          reason,
          details: { name: made.name, ...made.details },
        }),
      );
      return { ok: true as const, data: { name: made.name } };
    });
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.message };
    throw error;
  }
}

/** The reseller, locked until the transaction ends. */
async function locked(tx: MasterDatabase, id: string) {
  const [row] = await tx
    .select({
      name: partners.name,
      status: partners.status,
      // Columns the frozen Drizzle schema doesn't have.
      mayCollect: sql<boolean>`may_collect`,
      asked: sql<boolean>`collect_requested_at is not null`,
    })
    .from(partners)
    .where(eq(partners.id, id))
    .for('update');
  if (!row) throw new Refusal(adminCopy().resellers.errors.gone);
  return row;
}

/**
 * The account the portal will know the owner by. Where several have the
 * address, the one that is in a workspace and isn't a console account; the
 * account's id says which when that leaves more than one.
 */
async function ownerAccount(tx: MasterDatabase, owner: { email: string } | { id: string }) {
  const t = adminCopy().resellers.errors;
  const typed = 'id' in owner ? owner.id : owner.email;
  const found = await tx
    .select({
      id: users.id,
      email: users.email,
      // `users.id` in full: Drizzle would write a bare "id", which the subquery's own table has too.
      used: sql<boolean>`exists (select 1 from user_workspaces m where m.user_id = users.id)
        and not exists (select 1 from admin_users s where s.console_subject = users.id)`,
    })
    .from(users)
    .where('id' in owner ? eq(users.id, owner.id) : eq(sql`lower(${users.email})`, owner.email))
    .orderBy(asc(users.id));
  const candidates = found.length > 1 ? found.filter((account) => account.used) : found;
  if (found.length === 0) throw new Refusal(fill(t.noAccount, { owner: typed }));
  if (candidates.length !== 1) throw new Refusal(fill(t.severalAccounts, { owner: typed }));
  return { id: candidates[0]!.id, email: candidates[0]!.email.toLowerCase() };
}

/** Makes someone with a WeldSuite account a reseller, keeping `keep` percent of the price. */
export async function addReseller(input: {
  name: string;
  owner: string;
  country: string;
  keep: string;
  reason: string;
}): Promise<ActionResult<Done>> {
  return change(input.reason, async (tx, identity) => {
    const t = adminCopy().resellers.errors;
    const name = input.name.trim();
    if (name === '' || name.length > 255) throw new Refusal(t.name);
    const owner = parseOwner(input.owner);
    if (!owner) throw new Refusal(t.owner);
    const country = parseCountry(input.country);
    if (country === undefined) throw new Refusal(t.country);
    const share = shareFromKeep(input.keep);
    if (share === null) throw new Refusal(t.keep);

    const [taken] = await tx
      .select({ id: partners.id })
      .from(partners)
      .where(eq(sql`lower(${partners.name})`, name.toLowerCase()))
      .limit(1);
    if (taken) throw new Refusal(fill(t.taken, { name }));
    const account = await ownerAccount(tx, owner);

    const partnerId = generateId('ptr');
    const now = new Date();
    await tx.insert(partners).values({ id: partnerId, name, country, billingEmail: account.email });
    await tx.insert(partnerMembers).values({
      id: generateId('ptm'),
      partnerId,
      userId: account.id,
      email: account.email,
      role: 'owner',
      invitedBy: identity.email,
      acceptedAt: now,
    });
    await tx.insert(partnerContracts).values({
      id: generateId('ptc'),
      partnerId,
      effectiveFrom: now,
      currency: 'EUR',
      revenueShareBps: share,
      createdBy: identity.email,
    });
    return {
      partnerId,
      name,
      action: 'partner.create',
      details: { owner: account.email, keeps: formatKeep(share) },
    };
  });
}

/**
 * Sets the part of the price the reseller keeps: a new contract with the other
 * terms of the one in force. A month is settled with the contract at its end,
 * so the whole current month counts with the new share.
 */
export async function setResellerShare(input: {
  id: string;
  keep: string;
  reason: string;
}): Promise<ActionResult<Done>> {
  return change(input.reason, async (tx, identity) => {
    const t = adminCopy().resellers.errors;
    const share = shareFromKeep(input.keep);
    if (share === null) throw new Refusal(t.keep);
    const partner = await locked(tx, input.id);

    const now = new Date();
    const inForce = and(
      eq(partnerContracts.partnerId, input.id),
      lte(partnerContracts.effectiveFrom, now),
      or(isNull(partnerContracts.effectiveTo), gt(partnerContracts.effectiveTo, now)),
    );
    const [current] = await tx
      .select()
      .from(partnerContracts)
      .where(inForce)
      .orderBy(desc(partnerContracts.effectiveFrom))
      .limit(1);
    const before = current?.revenueShareBps ?? DEFAULT_SHARE_BPS;
    if (before === share) throw new Refusal(fill(t.sameShare, { name: partner.name, keep: formatKeep(share) }));

    await tx.update(partnerContracts).set({ effectiveTo: now }).where(inForce);
    await tx.insert(partnerContracts).values({
      ...(current ?? { currency: 'EUR' }),
      id: generateId('ptc'),
      partnerId: input.id,
      effectiveFrom: now,
      effectiveTo: current?.effectiveTo ?? null,
      revenueShareBps: share,
      createdBy: identity.email,
      createdAt: now,
    });
    return {
      partnerId: input.id,
      name: partner.name,
      action: 'partner.share',
      details: { keeps: formatKeep(share), before: formatKeep(before) },
    };
  });
}

/** Suspends a reseller, or ends that. Its customers' workspaces keep working. */
export async function suspendReseller(input: {
  id: string;
  suspend: boolean;
  reason: string;
}): Promise<ActionResult<Done>> {
  return change(input.reason, async (tx) => {
    const partner = await locked(tx, input.id);
    const status = input.suspend ? 'suspended' : 'active';
    if (partner.status === status) throw new Refusal(adminCopy().resellers.errors.changed);
    const now = new Date();
    await tx
      .update(partners)
      .set({ status, statusChangedAt: now, updatedAt: now })
      .where(eq(partners.id, input.id));
    return {
      partnerId: input.id,
      name: partner.name,
      action: input.suspend ? 'partner.suspend' : 'partner.unsuspend',
      details: {},
    };
  });
}

/**
 * Lets a reseller collect from its customers itself. One that asked, and has
 * no customer WeldSuite collects from, does from now on.
 */
export async function approveCollecting(input: { id: string; reason: string }): Promise<ActionResult<Done>> {
  return change(input.reason, async (tx) => {
    const partner = await locked(tx, input.id);
    if (partner.mayCollect) throw new Refusal(adminCopy().resellers.errors.changed);
    const billedByUs = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.partnerId, input.id), isNull(workspaces.deletedAt), ne(workspaces.billingMode, 'partner')))
      .limit(1);
    const applies = partner.asked && billedByUs.length === 0;
    await tx.execute(
      sql`update partners set may_collect = true, collects = case when ${applies} then 'partner' else collects end, updated_at = now() where id = ${input.id}`,
    );
    return { partnerId: input.id, name: partner.name, action: 'partner.collecting.approve', details: { applies } };
  });
}
