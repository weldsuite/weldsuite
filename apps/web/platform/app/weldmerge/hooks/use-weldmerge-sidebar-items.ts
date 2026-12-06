import { useCallback } from 'react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useFeatureFlag } from '@/hooks/queries/use-feature-flags-queries';

/** Where the Security entry of the WeldMerge menu leads. */
export const WELDMERGE_SECURITY_HREF = '/weldmerge/security';

/**
 * Takes the Security entry out of the static WeldMerge menu until the
 * `weldmerge-security` flag is on (it is off while loading, so it never
 * flashes). The entry's permission (`merge_security:read`) is checked by the
 * sidebar like every other item's. Outside WeldMerge (`enabled` false) the
 * menu is left alone.
 */
export function useWeldmergeSidebarItems(enabled: boolean) {
  const securityOn = useFeatureFlag('weldmerge-security');

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!enabled || securityOn) return groups;
      return groups.map((group) => ({
        ...group,
        items: group.items.filter((item) => item.href !== WELDMERGE_SECURITY_HREF),
      }));
    },
    [enabled, securityOn],
  );

  return { adjust };
}
