import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Separator } from '@weldsuite/ui/components/separator';
import { useUpdateWorkspaceSettings, useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { useCurrentMember } from '@/hooks/use-current-member';
import { useOrganization } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsGeneralSkeleton } from '@/app/settings/skeletons';
import { DeleteWorkspaceSection } from './delete-workspace-section';
import { LogoUpload } from './logo-upload';
import { WorkspaceNameSection } from './workspace-name-section';
import { WorkspaceSlugCard } from './workspace-slug-card';

/**
 * Settings › Workspace details of private people: the name, picture and
 * address of their workspace, and deleting it. The company details, contact
 * person and address of `BusinessSettingsForm` are for companies; what is on a
 * private person's invoice is set on the Billing page.
 */
export function PersonalWorkspaceSettings() {
  const { t } = useI18n();
  const ts = t.settings.generalSettings;
  const { data: settings, isLoading } = useWorkspaceSettings();
  const { data: member } = useCurrentMember();
  const { organization } = useOrganization();
  const update = useUpdateWorkspaceSettings();
  const savedPicture = (settings?.data as { logoUrl?: string | null } | undefined)?.logoUrl ?? null;
  const [picture, setPicture] = useState<string | null>(savedPicture);

  useEffect(() => setPicture(savedPicture), [savedPicture]);

  const savePicture = async (logoUrl: string | null) => {
    const before = picture;
    setPicture(logoUrl);
    try {
      await update.mutateAsync({ logoUrl });
      if (logoUrl === null) toast.success(t.settings.messages.settingsSaved);
    } catch {
      setPicture(before);
      toast.error(t.settings.messages.failedToSave);
    }
  };

  if (isLoading) return <SettingsGeneralSkeleton />;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.settings.menu.workspaceDetails}</h1>
        <p className="text-muted-foreground">{ts.personal.description}</p>
      </div>

      <WorkspaceNameSection description={ts.personal.nameDescription} />
      <Separator />
      <LogoUpload
        currentLogoUrl={picture}
        companyName={organization?.name}
        label={ts.personal.picture}
        hint={ts.personal.pictureHint}
        onLogoUploaded={(url) => void savePicture(url)}
        onLogoRemoved={() => void savePicture(null)}
      />
      <Separator />
      <WorkspaceSlugCard />

      {member?.role === 'OWNER' && (
        <>
          <Separator />
          <DeleteWorkspaceSection />
        </>
      )}
    </div>
  );
}
