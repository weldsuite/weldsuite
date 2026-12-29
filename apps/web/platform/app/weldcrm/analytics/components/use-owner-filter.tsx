import { useCallback, useMemo } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { useI18n } from '@/lib/i18n/provider';

/** Seeing everyone's records of one of the types the page counts. */
const SCOPES = ['opportunities:scope:all', 'leads:scope:all', 'activities:scope:all'];

/**
 * The page's owner filter, kept in the address (`?ownerId=`): the numbers of
 * one member's deals and leads, and the activities assigned to them. Someone
 * who sees only their own records gets no control, as there is nobody else to
 * pick; the server never shows them more than their own either way.
 */
export function useOwnerFilter() {
  const { t } = useI18n();
  const labels = t.analytics.weldcrm;
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const permissions = usePermissionsMaybe();
  const seesOthers = SCOPES.some((scope) => permissions?.can(scope));
  const asked = typeof search.ownerId === 'string' && search.ownerId !== '' ? search.ownerId : undefined;
  const ownerId = seesOthers ? asked : undefined;
  const { data: members } = useWorkspaceMemberDirectory(seesOthers);

  const setOwner = useCallback(
    (next: string | undefined) => {
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => ({ ...prev, ownerId: next }),
        replace: true,
      });
    },
    [navigate],
  );

  const options = useMemo(() => {
    const found = (members?.data ?? [])
      .map((member) => ({ value: member.userId, label: member.name || member.email || member.userId }))
      .sort((a, b) => a.label.localeCompare(b.label));
    // An address can name someone who has left; the picker still shows a filter is on.
    if (members && ownerId && !found.some((option) => option.value === ownerId)) {
      found.push({ value: ownerId, label: labels.formerMember });
    }
    return found;
  }, [members, ownerId, labels]);

  const filters = useMemo(() => ({ ownerId }), [ownerId]);
  const control = seesOthers ? (
    <FilterSelect value={ownerId} onChange={setOwner} options={options} allLabel={labels.allOwners} ariaLabel={labels.owner} />
  ) : undefined;
  return { filters, control };
}
