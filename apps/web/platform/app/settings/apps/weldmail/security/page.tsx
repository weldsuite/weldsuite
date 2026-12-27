import { useId, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { MAIL_PROTECTION_LEVELS, type MailProtectionLevel } from '@weldsuite/app-api-client/schemas/mail-security';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { useMailSecuritySettings, useUpdateMailSecuritySettings } from '@/hooks/queries/use-mail-security-queries';
import { useCurrentMember } from '@/hooks/use-current-member';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsTabFormSkeleton } from '../../skeletons';

/** How strictly WeldMail checks the workspace's incoming mail for phishing. Admins and owners change it. */
export default function MailSecuritySettingsPage() {
  const { t } = useI18n();
  const copy = t.settings.weldmail.security;
  const settings = useMailSecuritySettings();
  const { data: member } = useCurrentMember();

  if (settings.isError) {
    return <ErrorState message={copy.loadFailed} onRetry={() => void settings.refetch()} />;
  }
  if (!settings.data) return <SettingsTabFormSkeleton sections={1} />;

  const canEdit = member?.role === 'OWNER' || member?.role === 'ADMIN';
  return <ProtectionForm saved={settings.data.phishingProtection} canEdit={canEdit} />;
}

function ProtectionForm({ saved, canEdit }: Readonly<{ saved: MailProtectionLevel; canEdit: boolean }>) {
  const { t } = useI18n();
  const copy = t.settings.weldmail.security;
  const update = useUpdateMailSecuritySettings();
  const id = useId();
  // Null until the person picks one, so a change by somebody else shows up.
  const [picked, setPicked] = useState<MailProtectionLevel | null>(null);
  const level = picked ?? saved;

  const save = (event: FormEvent) => {
    event.preventDefault();
    update.mutate(
      { phishingProtection: level },
      {
        onSuccess: () => {
          setPicked(null);
          toast.success(copy.saved);
        },
        onError: (error) => {
          toast.error(error.message || copy.saveFailed);
        },
      },
    );
  };

  return (
    <SettingsSection title={copy.title} description={copy.description}>
      <form onSubmit={save} className="max-w-2xl space-y-4">
        <RadioGroup
          value={level}
          onValueChange={(value) => setPicked(value as MailProtectionLevel)}
          disabled={!canEdit || update.isPending}
          aria-label={copy.title}
          className="gap-4"
        >
          {MAIL_PROTECTION_LEVELS.map((option) => (
            <div key={option} className="flex items-start gap-3">
              <RadioGroupItem
                value={option}
                id={`${id}-${option}`}
                aria-describedby={`${id}-${option}-hint`}
                className="mt-0.5"
              />
              <div className="space-y-1">
                <label htmlFor={`${id}-${option}`} className="text-sm font-medium">
                  {copy.levels[option].label}
                </label>
                <p id={`${id}-${option}-hint`} className="text-sm text-muted-foreground">
                  {copy.levels[option].hint}
                </p>
              </div>
            </div>
          ))}
        </RadioGroup>
        {canEdit ? (
          <Button type="submit" disabled={level === saved || update.isPending}>
            {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {copy.save}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{copy.adminOnly}</p>
        )}
      </form>
    </SettingsSection>
  );
}
