import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { BusinessSettingsForm } from './business-settings-form';
import { PersonalWorkspaceSettings } from './personal-workspace-settings';

// Alias of /settings/business. The form renders its own page header.
export default function GeneralSettingsPage() {
  const { isPersonal } = usePersonalWorkspace();
  return isPersonal ? <PersonalWorkspaceSettings /> : <BusinessSettingsForm />;
}
