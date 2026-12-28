import { useCallback } from 'react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useFeatureFlag } from '@/hooks/queries/use-feature-flags-queries';
import { usePathname } from '@/lib/router';

const WELDMERGE_INBOX_PATH = '/weldmerge';

/** Where the Security entry of the WeldMerge menu leads. */
export const WELDMERGE_SECURITY_HREF = '/weldmerge/security';

/**
 * Takes the Security entry out of the static WeldMerge menu until the
 * `weldmerge-security` flag is on (it is off while loading, so it never
 * flashes). The entry's permission (`merge_security:read`) is checked by the
 * sidebar like every other item's. Outside WeldMerge (`enabled` false) the
 * menu is left alone. The inbox shows as open only on the inbox itself.
 */
export function useWeldmergeSidebarItems(enabled: boolean) {
  const securityOn = useFeatureFlag('weldmerge-security');
  const pathname = usePathname();

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!enabled) return groups;
      return groups.map((group) => ({
        ...group,
        items: group.items
          .filter((item) => securityOn || item.href !== WELDMERGE_SECURITY_HREF)
          // The inbox is only `/weldmerge` itself, not the parent of every page without an entry of its own.
          .map((item) => (item.href === WELDMERGE_INBOX_PATH ? { ...item, isActive: pathname === WELDMERGE_INBOX_PATH } : item)),
      }));
    },
    [enabled, securityOn, pathname],
  );

  return { adjust };
}
