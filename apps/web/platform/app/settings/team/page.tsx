
import * as React from 'react';
import { useAuth } from '@/lib/auth';
import { usePermissions } from '@weldsuite/permissions/react';
import { TeamSection, type TeamMember } from '@/components/settings';
import {
  useAllTeamMembers,
  usePendingMembers,
  useRemoveMember,
  useResendInvite,
  invalidateMemberDirectories,
} from '@/hooks/queries/use-team-queries';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from '@/lib/router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { MemberDetailPanel } from '@/components/settings/member-detail-panel';
import { PendingInvitationsSection } from '@/components/settings/pending-invitations-section';
import { AccessDeniedEmptyState } from '@/components/access-denied-empty-state';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import type { Member } from '@weldsuite/core-api-client/schemas/members';
import { SettingsListPageSkeleton } from '@/app/settings/skeletons';

/**
 * Map core-api member response to TeamSection's TeamMember type.
 */
function toTeamMember(member: Member): TeamMember {
  return {
    id: member.id,
    userId: member.userId,
    name: member.name,
    picture: member.picture,
    email: 'email' in member ? (member.email ?? '') : '',
    role: member.role as TeamMember['role'],
    workspaceRole: member.role,
    workspaceRoleId: 'roleId' in member ? member.roleId ?? null : null,
    status: member.status as TeamMember['status'],
    memberType: member.memberType,
    createdAt: 'createdAt' in member ? new Date(member.createdAt) : new Date(),
  };
}

export default function TeamSettingsPage() {
  const { t } = useI18n();
  const st = useTranslations();
  const ts = t.settings.team;
  const { userId } = useAuth();
  const router = useRouter();
  const { can, isOwner, isLoading: permissionsLoading } = usePermissions();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = React.useState('');
  const [deletingMemberId, setDeletingMemberId] = React.useState<string | null>(null);
  const searchParams = useSearchParams();
  const initialMemberId = searchParams.get('member');
  const [selectedMemberId, setSelectedMemberId] = React.useState<string | null>(initialMemberId);

  // Sync selection when the `?member=` query param changes (e.g. arriving via deep link)
  React.useEffect(() => {
    setSelectedMemberId(initialMemberId);
  }, [initialMemberId]);

  const canManageMembers = isOwner || can('team:update');
  const canReadMembers = isOwner || can('team:read');

  // Fetch active members for the main table. memberType: 'all' so external
  // guests are listed alongside internal employees (each row gets its own
  // "Guest" / role badge so they're easy to tell apart). Every page of the
  // API's list, so search, filters and paging cover the whole team.
  const {
    data: members,
    isLoading: loading,
    isError: membersFailed,
    refetch: refetchMembers,
  } = useAllTeamMembers(
    { status: 'ACTIVE', memberType: 'all' },
    { enabled: canReadMembers },
  );

  // Fetch pending invitations for the separate section
  const {
    data: pendingResponse,
    isError: pendingFailed,
    refetch: refetchPending,
  } = usePendingMembers(canReadMembers && canManageMembers);

  const removeMember = useRemoveMember();
  const resendInvite = useResendInvite();

  const allMembers = React.useMemo(
    () => (members ?? []).map(toTeamMember),
    [members],
  );

  const deletingMember = deletingMemberId ? allMembers.find((u) => u.id === deletingMemberId) : null;
  const selectedMember = selectedMemberId ? allMembers.find((u) => u.id === selectedMemberId) ?? null : null;

  const refreshMembers = () => {
    void invalidateMemberDirectories(queryClient);
  };

  const handleViewMember = (memberId: string) => {
    setSelectedMemberId(memberId);
  };

  const handleDeleteMember = () => {
    if (!deletingMemberId) return;

    removeMember.mutate(deletingMemberId, {
      onSuccess: () => {
        toast.success(ts.messages.removed);
        if (selectedMemberId === deletingMemberId) {
          setSelectedMemberId(null);
        }
        setDeletingMemberId(null);
      },
      onError: () => {
        toast.error(ts.messages.removeFailed);
        setDeletingMemberId(null);
      },
    });
  };

  const handleResendInvite = (memberId: string) => {
    resendInvite.mutate(memberId, {
      onSuccess: () => toast.success(ts.messages.inviteResent),
      onError: () => toast.error(ts.messages.inviteResendFailed),
    });
  };

  const handleCancelInvite = (memberId: string) => {
    removeMember.mutate(memberId, {
      onSuccess: () => toast.success(ts.messages.inviteCancelled),
      onError: () => toast.error(ts.messages.inviteCancelFailed),
    });
  };

  if (loading || permissionsLoading) {
    return <SettingsListPageSkeleton />;
  }

  if (!canReadMembers) {
    return (
      <AccessDeniedEmptyState
        description={st('sweep.settings.teamPage.accessDeniedDescription')}
        permission="team:read"
        pageLabel={st('sweep.settings.teamPage.pageLabel')}
      />
    );
  }

  if (membersFailed && !members) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight">{st('sweep.settings.team.title')}</h1>
        <ErrorState onRetry={() => void refetchMembers()} />
      </div>
    );
  }

  return (
    <>
      <TeamSection
        users={allMembers}
        searchQuery={searchQuery}
        canManageMembers={canManageMembers}
        currentUserId={userId}
        onSearchChange={setSearchQuery}
        onViewMember={handleViewMember}
        onDeleteMember={setDeletingMemberId}
        onMemberInvited={refreshMembers}
      />

      {canManageMembers && pendingFailed && !pendingResponse && (
        <div className="mt-8 space-y-4">
          <h2 className="text-lg font-semibold tracking-tight">{ts.pendingInvitations}</h2>
          <ErrorState onRetry={() => void refetchPending()} />
        </div>
      )}

      {canManageMembers && (
        <PendingInvitationsSection
          members={pendingResponse?.data ?? []}
          onResendInvite={handleResendInvite}
          onCancelInvite={handleCancelInvite}
        />
      )}

      <MemberDetailPanel
        member={selectedMember}
        isOpen={!!selectedMember}
        onClose={() => {
          setSelectedMemberId(null);
          if (initialMemberId) router.replace('/settings/team');
        }}
        canManageMembers={canManageMembers}
        onRemoveMember={setDeletingMemberId}
        onMemberUpdated={refreshMembers}
        // Intentionally NOT passing onExpand — the panel toggles between
        // collapsed and expanded entirely via internal state, with the width
        // animating in place. No route navigation = no remount = no reload.
      />
      <ConfirmDialog
        open={!!deletingMemberId}
        onOpenChange={(open) => { if (!open) setDeletingMemberId(null); }}
        title={ts.removeTitle}
        description={ts.removeDescription.replace('{name}', deletingMember?.name || deletingMember?.email || 'this member')}
        confirmLabel={ts.removeButton}
        variant="destructive"
        onConfirm={handleDeleteMember}
      />
    </>
  );
}
