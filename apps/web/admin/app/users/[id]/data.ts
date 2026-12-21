import '@tanstack/react-start/server-only';

import { requireAdmin } from '@/lib/auth';
import { getMollieBillingAccount, listPlanOptions } from '@/lib/billing-data';
import type { MollieBillingAccount } from '@/lib/billing-types';
import { countActiveMembers, getUserById, listUserMemberships } from '@/lib/users-data';

/**
 * The user page: the user, every membership with its workspace's plan and
 * billing, and what the Change plan dialog needs per live workspace (the plan
 * list, the Mollie account, the active members). Null when there is no such
 * user.
 */
export async function loadUserDetailPage(input: { id: string }) {
  const identity = await requireAdmin();

  const user = await getUserById(input.id);
  if (!user) return null;

  const [memberships, plans] = await Promise.all([listUserMemberships(user.id), listPlanOptions()]);

  // Viewers never get write controls, and a deleted workspace is history only.
  const canWrite = identity.role !== 'viewer';
  const changeable = canWrite
    ? [...new Set(memberships.filter((m) => m.workspace.deletionState !== 'deleted').map((m) => m.workspace.workspaceId))]
    : [];
  const onMollie = new Set(memberships.filter((m) => m.workspace.onMollie).map((m) => m.workspace.workspaceId));

  const [seatsInUse, accountEntries] = await Promise.all([
    countActiveMembers(changeable),
    Promise.all(
      changeable.map(
        async (id) => [id, onMollie.has(id) ? await getMollieBillingAccount(id) : null] as const,
      ),
    ),
  ]);
  const accounts: Record<string, MollieBillingAccount | null> = Object.fromEntries(accountEntries);

  return {
    user,
    memberships,
    plans,
    canWrite,
    /** Workspace ids staff may change the plan of, in membership order. */
    changeable,
    accounts,
    seatsInUse,
  };
}

export type UserDetailPageData = NonNullable<Awaited<ReturnType<typeof loadUserDetailPage>>>;
