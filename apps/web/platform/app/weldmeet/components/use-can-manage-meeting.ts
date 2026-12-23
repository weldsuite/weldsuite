import { useCallback } from 'react';
import { usePermissions } from '@weldsuite/permissions/react';
import { useAuth } from '@/lib/auth';

/**
 * Whether the user may change a meeting (rename, cancel, delete): its
 * organizer, or a holder of `meetings:scope:all`. The lists and the detail
 * page also show meetings the user was only invited to, and the server refuses
 * those changes for them.
 */
export function useCanManageMeeting() {
  const { userId } = useAuth();
  // Fully qualified key: the history list also renders inside CRM panels.
  const { can } = usePermissions();
  const managesAll = can('weldmeet:meetings:scope:all');
  return useCallback(
    (meeting: { organizerId: string }) => managesAll || (!!userId && meeting.organizerId === userId),
    [managesAll, userId],
  );
}
