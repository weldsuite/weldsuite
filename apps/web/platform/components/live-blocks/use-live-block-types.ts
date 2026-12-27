import { useMemo } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import type { LiveBlockType } from '@weldsuite/app-api-client/schemas/live-blocks';
import { useCustomObjects } from '@/hooks/queries/use-custom-objects-queries';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { isAppOffered, isFeatureAvailable } from '@/lib/edition';

/**
 * The live blocks this person can insert: those whose app the workspace has
 * and whose data they may read. A block somebody else inserted always shows,
 * with this person's own access.
 */
export function useLiveBlockTypes(enabled = true): LiveBlockType[] {
  const crmList = useCan('companies:read') && isAppOffered('weldcrm');
  const crm = useIsAppInstalled('weldcrm') && crmList;
  const reports = useCan('panel_reports:read') && isAppOffered('weldpanel') && isFeatureAvailable('panel-analytics');
  const panel = useIsAppInstalled('weldpanel') && reports;
  const spreadsheets = useCan('sheets:read') && isAppOffered('weldsheets');
  const sheets = useIsAppInstalled('weldsheets') && spreadsheets;
  const { data: objects } = useCustomObjects({ status: 'active', enabled });
  const table = sheets || (objects?.length ?? 0) > 0;

  return useMemo(() => {
    const types: LiveBlockType[] = [];
    if (crm) types.push('crmList');
    if (panel) types.push('panelChart');
    if (table) types.push('liveTable');
    return types;
  }, [crm, panel, table]);
}
