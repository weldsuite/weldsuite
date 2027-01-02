import '@tanstack/react-start/server-only';

import { and, asc, count, desc, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { requireAdmin } from '@/lib/auth';
import { getMasterDb, masterSchema } from '@/lib/db';
import { collecting, DEFAULT_SHARE_BPS } from '@/lib/resellers';

const { partners, partnerMembers, partnerContracts, workspaces } = masterSchema;

/** Every reseller by name, with its owner, its customers and the share in force. */
export async function loadResellersPage() {
  const identity = await requireAdmin();
  const db = getMasterDb();
  const now = new Date();
  const [rows, members, contracts, customers] = await Promise.all([
    db
      .select({
        id: partners.id,
        name: partners.name,
        country: partners.country,
        status: partners.status,
        // Columns the frozen Drizzle schema doesn't have.
        collects: sql<string | null>`collects`,
        mayCollect: sql<boolean>`may_collect`,
        asked: sql<boolean>`collect_requested_at is not null`,
      })
      .from(partners)
      .orderBy(asc(partners.name)),
    db
      .select({ partnerId: partnerMembers.partnerId, email: partnerMembers.email, role: partnerMembers.role })
      .from(partnerMembers)
      .orderBy(asc(partnerMembers.createdAt)),
    db
      .select({ partnerId: partnerContracts.partnerId, share: partnerContracts.revenueShareBps })
      .from(partnerContracts)
      .where(
        and(
          lte(partnerContracts.effectiveFrom, now),
          or(isNull(partnerContracts.effectiveTo), gt(partnerContracts.effectiveTo, now)),
        ),
      )
      .orderBy(desc(partnerContracts.effectiveFrom)),
    db
      .select({ partnerId: workspaces.partnerId, count: count() })
      .from(workspaces)
      .where(and(isNotNull(workspaces.partnerId), isNull(workspaces.deletedAt)))
      .groupBy(workspaces.partnerId),
  ]);

  return {
    resellers: rows.map(({ collects, mayCollect, asked, ...row }) => ({
      ...row,
      collecting: collecting({ collects, mayCollect, asked }),
      mayCollect,
      owner: members.find((member) => member.partnerId === row.id && member.role === 'owner')?.email ?? null,
      shareBps: contracts.find((contract) => contract.partnerId === row.id)?.share ?? DEFAULT_SHARE_BPS,
      customers: customers.find((counted) => counted.partnerId === row.id)?.count ?? 0,
    })),
    canWrite: identity.role !== 'viewer',
  };
}

export type ResellersPageData = Awaited<ReturnType<typeof loadResellersPage>>;
export type ResellerRow = ResellersPageData['resellers'][number];
