import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { Label } from '@weldsuite/ui/components/label';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  useSocialSettings,
  useUpdateSocialSettings,
  useSocialTimezones,
} from '@/hooks/queries/use-social-queries';
import { toastError } from '@/app/social/lib/feedback';
import { SettingsTabFormSkeleton } from '../skeletons';

const settingsSchema = z.object({
  defaultTimezone: z.string().optional(),
  defaultApprovalRequired: z.boolean().optional(),
  hashtagSuggestions: z.boolean().optional(),
  linkShortening: z.boolean().optional(),
});

type SettingsForm = z.infer<typeof settingsSchema>;

/** WeldSocial's planning defaults (Settings → Apps → WeldSocial → General). */
export function SocialGeneralSettings() {
  const { t } = useI18n();
  const st = useTranslations();
  const { data: settingsData, isLoading } = useSocialSettings();
  const { data: timezonesData } = useSocialTimezones();
  const updateSettings = useUpdateSocialSettings();

  const settings = settingsData?.data;
  const timezones = timezonesData?.data || [];

  const { handleSubmit, setValue, watch, reset, formState } = useForm<SettingsForm>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      defaultTimezone: '',
      defaultApprovalRequired: false,
      hashtagSuggestions: false,
      linkShortening: false,
    },
  });

  useEffect(() => {
    if (settings) {
      reset({
        defaultTimezone: settings.defaultTimezone || '',
        defaultApprovalRequired: settings.defaultApprovalRequired ?? false,
        hashtagSuggestions: settings.hashtagSuggestions ?? false,
        linkShortening: settings.linkShortening ?? false,
      });
    }
  }, [settings, reset]);

  const onSubmit = async (data: SettingsForm) => {
    try {
      await updateSettings.mutateAsync(data as Record<string, unknown>);
      toast.success(t.social.messages.settingsSaved);
    } catch (err) {
      toastError(t.social.messages.settingsSaveFailed, err);
    }
  };

  if (isLoading) {
    return <SettingsTabFormSkeleton />;
  }

  const tz = watch('defaultTimezone');

  return (
    <div className="space-y-6">
      <form id="social-general-settings" onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.social.settings.general}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Default timezone */}
            <div className="space-y-1.5">
              <Label>{t.social.settings.defaultTimezone}</Label>
              <Select value={tz || ''} onValueChange={(v) => setValue('defaultTimezone', v, { shouldDirty: true })}>
                <SelectTrigger>
                  <SelectValue placeholder={st('sweep.miscA.socialSettings.selectTimezone')} />
                </SelectTrigger>
                <SelectContent>
                  {timezones.map((tz: string) => (
                    <SelectItem key={tz} value={tz}>
                      {tz}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Checkboxes */}
            {[
              { field: 'defaultApprovalRequired' as const, label: t.social.settings.requireApproval },
              { field: 'hashtagSuggestions' as const, label: st('sweep.miscA.socialSettings.hashtagSuggestions') },
              { field: 'linkShortening' as const, label: st('sweep.miscA.socialSettings.linkShortening') },
            ].map(({ field, label }) => (
              <div key={field} className="flex items-center gap-2">
                <Checkbox
                  id={field}
                  checked={watch(field) ?? false}
                  onCheckedChange={(v) => setValue(field, Boolean(v), { shouldDirty: true })}
                />
                <Label htmlFor={field}>{label}</Label>
              </div>
            ))}
          </CardContent>
        </Card>

      </form>
      <FloatingSaveBar
        formId="social-general-settings"
        dirty={formState.isDirty}
        saving={updateSettings.isPending}
        onCancel={() => reset()}
        saveLabel={t.social.actions.save}
      />
    </div>
  );
}
