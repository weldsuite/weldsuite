import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { useAppAccess } from '@/hooks/use-app-access';
import { isFeatureAvailable } from '@/lib/edition';

/**
 * Whether WeldPanel's data shows on WeldCRM records (ADR PANEL-017): WeldPanel is installed, the edition has
 * analytics and the member can read WeldPanel profiles.
 */
export function useProductUsageAccess(): boolean {
  const permissions = usePermissionsMaybe();
  const panel = useAppAccess('weldpanel');
  return (
    !panel.isLoading &&
    panel.isInstalled &&
    isFeatureAvailable('panel-analytics') &&
    (permissions?.can('panel_people:read') ?? false)
  );
}
