import '@tanstack/react-start/server-only';

import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { getMasterDb, masterSchema } from './db';
import {
  attachWorkspaces,
  likeContains,
  toUserMembershipRow,
  USER_LIST_LIMIT,
  workspaceDeletionState,
  type UserDetail,
  type UserMembershipRow,
  type UserRow,
} from './users';

const { users, userWorkspaces, workspaces, plans, billingAccounts } = masterSchema;

export interface UserListFilters {
  search?: string;
}

/**
 * The newest users matching the search (email, first or last name, the full
 * name, or the exact user id), each with every workspace they belong to or
 * are invited to. Two queries: the page of users, then all their memberships.
 */
export async function listUsers(filters: UserListFilters = {}): Promise<UserRow[]> {
  const db = getMasterDb();
  const search = filters.search?.trim();

  const where = search
    ? or(
        eq(users.id, search),
        ilike(users.email, likeContains(search)),
        // Covers the first and the last name on their own, and "Ada Lovelace".
        ilike(sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`, likeContains(search)),
      )
    : undefined;

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      imageUrl: users.imageUrl,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(USER_LIST_LIMIT);
  if (rows.length === 0) return [];

  const memberships = await db
    .select({
      membershipId: userWorkspaces.id,
      userId: userWorkspaces.userId,
      role: userWorkspaces.role,
      status: userWorkspaces.status,
      workspaceId: workspaces.id,
      workspaceName: workspaces.name,
      planName: plans.name,
      scheduledDeletionAt: workspaces.scheduledDeletionAt,
      deletedAt: workspaces.deletedAt,
    })
    .from(userWorkspaces)
    .innerJoin(workspaces, eq(userWorkspaces.workspaceId, workspaces.id))
    .leftJoin(plans, eq(workspaces.planId, plans.id))
    .where(
      inArray(
        userWorkspaces.userId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(userWorkspaces.createdAt), asc(userWorkspaces.id));

  return attachWorkspaces(
    rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    memberships.map((m) => ({
      userId: m.userId,
      membershipId: m.membershipId,
      workspaceId: m.workspaceId,
      workspaceName: m.workspaceName,
      role: m.role,
      status: m.status,
      planName: m.planName,
      deletionState: workspaceDeletionState(m),
    })),
  );
}

export async function getUserById(id: string): Promise<UserDetail | null> {
  const [row] = await getMasterDb()
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      imageUrl: users.imageUrl,
      jobTitle: users.jobTitle,
      isActive: users.isActive,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!row) return null;
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

/**
 * Every membership of a user, active and pending, with its workspace's plan
 * and its Mollie billing account: live workspaces first, then deleted ones,
 * oldest membership first within each. One query.
 */
export async function listUserMemberships(userId: string): Promise<UserMembershipRow[]> {
  const rows = await getMasterDb()
    .select({
      membershipId: userWorkspaces.id,
      role: userWorkspaces.role,
      status: userWorkspaces.status,
      invitedAt: userWorkspaces.invitedAt,
      joinedAt: userWorkspaces.joinedAt,
      createdAt: userWorkspaces.createdAt,
      workspaceId: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      imageUrl: workspaces.imageUrl,
      planId: workspaces.planId,
      purchasedSeats: workspaces.purchasedSeats,
      subscriptionStatus: workspaces.subscriptionStatus,
      subscriptionCycle: workspaces.subscriptionCycle,
      subscriptionCurrentPeriodEnd: workspaces.subscriptionCurrentPeriodEnd,
      subscriptionCancelAtPeriodEnd: workspaces.subscriptionCancelAtPeriodEnd,
      paidPlanRequired: workspaces.paidPlanRequired,
      trialExpiredAt: workspaces.trialExpiredAt,
      scheduledDeletionAt: workspaces.scheduledDeletionAt,
      deletionRequestedBy: workspaces.deletionRequestedBy,
      deletedAt: workspaces.deletedAt,
      compGrantedAt: workspaces.compGrantedAt,
      compEndsAt: workspaces.compEndsAt,
      compGrantedBy: workspaces.compGrantedBy,
      compReason: workspaces.compReason,
      planName: plans.name,
      planSlug: plans.slug,
      planPriceMonthly: plans.priceMonthly,
      planPriceYearly: plans.priceYearly,
      planCurrency: plans.currency,
      accountId: billingAccounts.id,
      unitAmount: billingAccounts.unitAmount,
      accountCurrency: billingAccounts.currency,
      nextChargeAt: billingAccounts.nextChargeAt,
      pastDueSince: billingAccounts.pastDueSince,
    })
    .from(userWorkspaces)
    .innerJoin(workspaces, eq(userWorkspaces.workspaceId, workspaces.id))
    .leftJoin(plans, eq(workspaces.planId, plans.id))
    .leftJoin(
      billingAccounts,
      and(eq(billingAccounts.workspaceId, workspaces.id), eq(billingAccounts.provider, 'mollie')),
    )
    .where(eq(userWorkspaces.userId, userId))
    .orderBy(sql`${workspaces.deletedAt} is not null`, asc(userWorkspaces.createdAt), asc(userWorkspaces.id));

  return rows.map(toUserMembershipRow);
}

/**
 * Active members per workspace, as the Rust billing counts them for the
 * lowest number of seats (`active_members` in core-billing). One query.
 */
export async function countActiveMembers(workspaceIds: string[]): Promise<Record<string, number>> {
  if (workspaceIds.length === 0) return {};
  const rows = await getMasterDb()
    .select({ workspaceId: userWorkspaces.workspaceId, count: sql<number>`count(*)::int` })
    .from(userWorkspaces)
    .where(and(inArray(userWorkspaces.workspaceId, workspaceIds), eq(userWorkspaces.status, 'ACTIVE')))
    .groupBy(userWorkspaces.workspaceId);
  return Object.fromEntries(rows.map((row) => [row.workspaceId, Number(row.count)]));
}
