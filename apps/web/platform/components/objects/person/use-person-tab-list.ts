import { useMemo } from 'react';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { useProductUsageAccess } from '@/components/objects/_shared/use-product-usage-access';
import { isFeatureAvailable } from '@/lib/edition';
import { getLocale, getTranslations } from '@/lib/i18n';
import { personTabs, type PersonTab } from './person-tabs';

/**
 * The tabs of the person panel for this member and edition: the Finance tab (WeldBooks contact page) joins them
 * where the edition has it and the member can read invoices, and the Product usage tab (the person's WeldPanel users)
 * where WeldPanel's data can be shown; their labels are the UI language's.
 */
export function usePersonTabList(): PersonTab[] {
  const permissions = usePermissionsMaybe();
  const showFinance = isFeatureAvailable('books-contact-page') && (permissions?.can('invoices:read') ?? false);
  const showUsage = useProductUsageAccess();
  const locale = getLocale();
  return useMemo(
    () =>
      personTabs(showFinance, showUsage).map((tab) => ({
        ...tab,
        label:
          tab.id === 'finance'
            ? getTranslations('weldbooksContactPage').finance.tab
            : getTranslations('platformShell').objectTabs[tab.id],
      })),
    // The locale is read inside getTranslations: a change of language must rebuild the labels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showFinance, showUsage, locale],
  );
}
