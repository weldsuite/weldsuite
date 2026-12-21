import type { UserMembershipRow } from '@/lib/users';
import { PlanActions } from './plan-actions';
import { UserDetail } from './user-detail';
import type { UserDetailPageData } from './data';

/**
 * The user page. Each live workspace gets Change plan (and End comp while it
 * is comped) when the admin may write.
 */
export function UserDetailPage({
  user,
  memberships,
  plans,
  canWrite,
  changeable,
  accounts,
  seatsInUse,
}: Readonly<UserDetailPageData>) {
  const allowed = new Set(changeable);
  const renderActions = (membership: UserMembershipRow) => {
    const { workspace } = membership;
    if (!allowed.has(workspace.workspaceId)) return null;
    return (
      <PlanActions
        workspace={{
          workspaceId: workspace.workspaceId,
          name: workspace.name,
          billing: workspace,
          account: accounts[workspace.workspaceId] ?? null,
          inUse: seatsInUse[workspace.workspaceId] ?? 0,
        }}
        plans={plans}
      />
    );
  };

  return <UserDetail user={user} memberships={memberships} renderActions={canWrite ? renderActions : undefined} />;
}
