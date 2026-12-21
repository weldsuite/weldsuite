// Client-safe types and rules for the Users screens. The server-only readers
// in users-data.ts query the master database (`users`, `user_workspaces`,
// `workspaces`, `plans`, `billing_accounts`) and shape the rows with the
// helpers here; the list and the user page (client components) consume them.

import type { WorkspaceBilling } from './billing-types';
import { listSeatPrice, SEAT_PRICE_CURRENCY } from './seat-price';
import type { WorkspaceDeletionState } from './workspaces-data';

/** How many users the list shows at most, newest first (like the workspaces list). */
export const USER_LIST_LIMIT = 200;

export type MembershipStatus = 'ACTIVE' | 'PENDING';

/** One of a user's workspaces, as the users list shows it. */
export interface UserWorkspaceChip {
  /** `user_workspaces.id`. */
  membershipId: string;
  workspaceId: string;
  workspaceName: string;
  /** `org:owner`, `org:admin`, `org:member`, or a custom role. */
  role: string;
  status: MembershipStatus;
  planName: string | null;
  deletionState: WorkspaceDeletionState;
}

/** A row of the users list: the user and every workspace they belong to or are invited to. */
export interface UserRow {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  /** False once the user was deleted at the identity provider (the row is kept). */
  isActive: boolean;
  createdAt: string;
  /** Live workspaces first, deleted ones last; otherwise oldest membership first. */
  workspaces: UserWorkspaceChip[];
}

/** The user at the top of the user page. */
export interface UserDetail {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  jobTitle: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * A workspace on the user page: its plan and billing as the master database
 * has it, which is everything a plan dialog needs. Extends
 * {@link WorkspaceBilling}, so it goes wherever the workspace page's billing
 * row goes.
 */
export interface UserWorkspace extends WorkspaceBilling {
  name: string;
  slug: string;
  imageUrl: string | null;
  deletionState: WorkspaceDeletionState;
  scheduledDeletionAt: string | null;
  deletedAt: string | null;
  /** True when the workspace has a Mollie `billing_accounts` row (ADR BILL-014). */
  onMollie: boolean;
  /** `billing_accounts.unit_amount`: the net price per seat per cycle, in cents. Null without a Mollie row. */
  unitAmount: number | null;
  /** The Mollie account's currency; EUR without one. */
  currency: string;
  nextChargeAt: string | null;
  pastDueSince: string | null;
  /** The plan's list price per seat for the workspace's cycle, in cents ({@link listSeatPrice}). */
  listPrice: number | null;
}

/** A membership on the user page, with its workspace. */
export interface UserMembershipRow {
  /** `user_workspaces.id`. */
  membershipId: string;
  /** `org:owner`, `org:admin`, `org:member`, or a custom role. */
  role: string;
  status: MembershipStatus;
  invitedAt: string | null;
  joinedAt: string | null;
  createdAt: string;
  workspace: UserWorkspace;
}

/** What users-data.ts reads per membership for the user page, one flat row. */
export interface MembershipRecord {
  membershipId: string;
  role: string;
  status: MembershipStatus;
  invitedAt: Date | null;
  joinedAt: Date | null;
  createdAt: Date;
  workspaceId: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  planId: string | null;
  purchasedSeats: number;
  subscriptionStatus: string | null;
  subscriptionCycle: string | null;
  subscriptionCurrentPeriodEnd: Date | null;
  subscriptionCancelAtPeriodEnd: boolean;
  paidPlanRequired: boolean;
  trialExpiredAt: Date | null;
  scheduledDeletionAt: Date | null;
  deletionRequestedBy: string | null;
  deletedAt: Date | null;
  compGrantedAt: Date | null;
  compEndsAt: Date | null;
  compGrantedBy: string | null;
  compReason: string | null;
  /** The plan's columns; null when the workspace has no plan. */
  planName: string | null;
  planSlug: string | null;
  planPriceMonthly: string | null;
  planPriceYearly: string | null;
  planCurrency: string | null;
  /** The Mollie `billing_accounts` row; `accountId` is null when there is none. */
  accountId: string | null;
  unitAmount: number | null;
  accountCurrency: string | null;
  nextChargeAt: Date | null;
  pastDueSince: Date | null;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Same rule as the workspaces list: deleted wins over a schedule. */
export function workspaceDeletionState(row: {
  deletedAt: Date | null;
  scheduledDeletionAt: Date | null;
}): WorkspaceDeletionState {
  if (row.deletedAt) return 'deleted';
  if (row.scheduledDeletionAt) return 'scheduled';
  return 'active';
}

/** A membership record as the user page shows it. */
export function toUserMembershipRow(r: MembershipRecord): UserMembershipRow {
  const plan =
    r.planSlug === null
      ? null
      : {
          slug: r.planSlug,
          priceMonthly: r.planPriceMonthly ?? '0',
          priceYearly: r.planPriceYearly ?? '0',
          currency: r.planCurrency ?? SEAT_PRICE_CURRENCY,
        };
  const onMollie = r.accountId !== null;

  return {
    membershipId: r.membershipId,
    role: r.role,
    status: r.status,
    invitedAt: iso(r.invitedAt),
    joinedAt: iso(r.joinedAt),
    createdAt: r.createdAt.toISOString(),
    workspace: {
      workspaceId: r.workspaceId,
      name: r.name,
      slug: r.slug,
      imageUrl: r.imageUrl,
      planId: r.planId,
      planName: r.planName,
      purchasedSeats: r.purchasedSeats,
      subscriptionStatus: r.subscriptionStatus,
      subscriptionCycle: r.subscriptionCycle,
      currentPeriodEnd: iso(r.subscriptionCurrentPeriodEnd),
      cancelAtPeriodEnd: r.subscriptionCancelAtPeriodEnd,
      paidPlanRequired: r.paidPlanRequired,
      trialExpiredAt: iso(r.trialExpiredAt),
      // As getWorkspaceBilling: only the trial-expiry policy's schedule.
      paywallDeletionAt: r.deletionRequestedBy ? null : iso(r.scheduledDeletionAt),
      comp: r.compGrantedAt
        ? {
            grantedAt: r.compGrantedAt.toISOString(),
            endsAt: iso(r.compEndsAt),
            grantedBy: r.compGrantedBy,
            reason: r.compReason,
          }
        : null,
      deletionState: workspaceDeletionState(r),
      scheduledDeletionAt: iso(r.scheduledDeletionAt),
      deletedAt: iso(r.deletedAt),
      onMollie,
      unitAmount: onMollie ? r.unitAmount : null,
      currency: (onMollie ? r.accountCurrency : null) ?? SEAT_PRICE_CURRENCY,
      nextChargeAt: onMollie ? iso(r.nextChargeAt) : null,
      pastDueSince: onMollie ? iso(r.pastDueSince) : null,
      listPrice: listSeatPrice(plan, r.subscriptionCycle),
    },
  };
}

/** The seat price the user page shows, in cents per seat per cycle, excl. VAT. */
export interface SeatPriceView {
  amount: number;
  currency: string;
  /** True when the Mollie account charges something other than the plan's list price. */
  custom: boolean;
}

/**
 * A Mollie account's `unit_amount`, marked custom when it differs from the
 * list price; otherwise the list price; null when there is neither (Free, an
 * unpriced plan, no plan).
 */
export function seatPriceView(
  w: Pick<UserWorkspace, 'onMollie' | 'unitAmount' | 'currency' | 'listPrice'>,
): SeatPriceView | null {
  if (w.onMollie && w.unitAmount !== null) {
    return { amount: w.unitAmount, currency: w.currency, custom: w.unitAmount !== w.listPrice };
  }
  if (w.listPrice !== null) return { amount: w.listPrice, currency: SEAT_PRICE_CURRENCY, custom: false };
  return null;
}

/**
 * Puts each user's memberships on their row. Within a user, live workspaces
 * come before deleted ones; otherwise the memberships keep the order they
 * came in.
 */
export function attachWorkspaces(
  rows: readonly Omit<UserRow, 'workspaces'>[],
  memberships: readonly (UserWorkspaceChip & { userId: string })[],
): UserRow[] {
  const byUser = new Map<string, UserWorkspaceChip[]>();
  for (const { userId, ...chip } of memberships) {
    const list = byUser.get(userId);
    if (list) list.push(chip);
    else byUser.set(userId, [chip]);
  }
  return rows.map((row) => {
    const chips = byUser.get(row.id) ?? [];
    return {
      ...row,
      workspaces: [
        ...chips.filter((c) => c.deletionState !== 'deleted'),
        ...chips.filter((c) => c.deletionState === 'deleted'),
      ],
    };
  });
}

/** True when the user is an active member of a workspace that is not deleted. */
export function hasLiveWorkspace(user: Pick<UserRow, 'workspaces'>): boolean {
  return user.workspaces.some((w) => w.status === 'ACTIVE' && w.deletionState !== 'deleted');
}

export interface UserListStats {
  shown: number;
  withWorkspace: number;
  withoutWorkspace: number;
  deactivated: number;
}

/** The stat cards above the users list, over the users it shows. */
export function userListStats(users: readonly UserRow[]): UserListStats {
  const withWorkspace = users.filter(hasLiveWorkspace).length;
  return {
    shown: users.length,
    withWorkspace,
    withoutWorkspace: users.length - withWorkspace,
    deactivated: users.filter((u) => !u.isActive).length,
  };
}

export interface MembershipStats {
  /** Active memberships of workspaces that are not deleted. */
  workspaces: number;
  /** Of those, the ones as owner or admin. */
  manages: number;
  /** Invites not accepted yet, to workspaces that are not deleted. */
  pending: number;
}

/** The stat cards on the user page. Deleted workspaces count for nothing. */
export function membershipStats(memberships: readonly UserMembershipRow[]): MembershipStats {
  const live = memberships.filter((m) => m.workspace.deletionState !== 'deleted');
  const active = live.filter((m) => m.status === 'ACTIVE');
  return {
    workspaces: active.length,
    manages: active.filter((m) => isManagerRole(m.role)).length,
    pending: live.filter((m) => m.status === 'PENDING').length,
  };
}

/** The user page's path. */
export function userHref(id: string): string {
  return `/users/${encodeURIComponent(id)}`;
}

/** "Ada Lovelace", or the email when the user has no name. */
export function userDisplayName(user: Pick<UserRow, 'firstName' | 'lastName' | 'email'>): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return full || user.email;
}

/** "AL" for Ada Lovelace; from the email when there is no name. */
export function userInitials(user: Pick<UserRow, 'firstName' | 'lastName' | 'email'>): string {
  const parts = userDisplayName(user).split(/[\s@._-]+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? (parts[1]?.[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

/**
 * `org:owner` → the `owner` label. A role without a label is capitalised
 * (`org:billing` → "Billing"); an empty one falls through unchanged.
 */
export function membershipRoleLabel(role: string, labels: Readonly<Record<string, string>>): string {
  const bare = role.replace(/^org:/, '');
  if (!bare) return role;
  return labels[bare] ?? bare[0]!.toUpperCase() + bare.slice(1);
}

/** Owners and admins: the roles that may manage a workspace's billing. */
export function isManagerRole(role: string): boolean {
  return role === 'org:owner' || role === 'org:admin';
}

/** A backslash before the matched character (`$&`). */
const LIKE_ESCAPE = String.raw`\$&`;

/**
 * A search term as an ILIKE "contains" pattern. `%`, `_` and `\` are matched
 * literally (backslash is Postgres' default LIKE escape).
 */
export function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, LIKE_ESCAPE)}%`;
}
