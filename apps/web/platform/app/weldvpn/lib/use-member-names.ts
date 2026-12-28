import { useCallback, useMemo } from 'react';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { useI18n } from '@/lib/i18n/provider';

/** Names the people of the workspace by their user id. */
export function useMemberNames(): (userId: string) => string {
  const { t } = useI18n();
  const members = useWorkspaceMemberDirectory();
  const names = useMemo(() => new Map((members.data?.data ?? []).map((member) => [member.userId, member.name || member.email || member.userId])), [members.data]);
  const loaded = !!members.data;
  const unknown = t.weldvpn.devices.unknown;
  return useCallback((userId) => names.get(userId) ?? (loaded ? unknown : '…'), [names, loaded, unknown]);
}
