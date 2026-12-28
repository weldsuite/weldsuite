/**
 * WeldDesk business hours: the helpdesk's opening hours and holidays, kept in
 * `helpdesk_settings.general.businessHours` via
 * `/api/helpdesk-settings/business-hours`. An SLA policy set to "Helpdesk
 * business hours" counts only the time inside them (`sla-calendar` in the
 * desk domain crate); until they are saved it counts around the clock.
 */

import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Form } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SettingsPage, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { getTranslations } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { useDeskBusinessHours, useSaveDeskBusinessHours } from '@/hooks/queries/use-desk-business-hours-queries';
import { DeskSettingsFormSkeleton } from '@/app/settings/apps/welddesk/skeletons';
import { BusinessHoursFields } from '../business-hours-fields';
import {
  createHoursFormSchema,
  hoursPayload,
  hoursToValues,
  type HoursFormValues,
} from '../sla-policies/sla-form';

export function BusinessHoursSettings() {
  const t = getTranslations('helpdesk').businessHours;
  const sla = getTranslations('helpdesk').slaPolicies;
  const canUpdate = useCan('welddesk:settings:update');
  const { data, isLoading, isError, refetch } = useDeskBusinessHours();
  const save = useSaveDeskBusinessHours();

  const schema = useMemo(
    () =>
      createHoursFormSchema({
        timezoneRequired: sla.validation.timezoneRequired,
        noOpenDay: sla.validation.noOpenDay,
        closeBeforeOpen: sla.validation.closeBeforeOpen,
        holidayDateRequired: sla.validation.holidayDateRequired,
      }),
    [sla],
  );
  const form = useForm<HoursFormValues>({
    resolver: zodResolver(schema),
    defaultValues: hoursToValues(null),
  });

  // `undefined` while loading; `null` once loaded with nothing saved.
  useEffect(() => {
    if (data !== undefined) form.reset(hoursToValues(data));
  }, [data, form]);

  if (isLoading) return <DeskSettingsFormSkeleton />;
  if (isError || data === undefined) return <ErrorState message={t.loadError} onRetry={() => void refetch()} />;

  const onSubmit = form.handleSubmit((values) =>
    save.mutate(hoursPayload(values), {
      onSuccess: () => toast.success(t.saved),
      onError: () => toast.error(t.saveError),
    }),
  );

  return (
    <Form {...form}>
      <SettingsPage
        variant="column"
        title={t.title}
        description={t.description}
        hasChanges={canUpdate && form.formState.isDirty}
        saving={save.isPending}
        onSave={() => void onSubmit()}
        onCancel={() => form.reset(hoursToValues(data))}
        saveLabel={t.save}
      >
        {data === null && (
          <InfoBanner
            variant="warning"
            title={t.notSet.title}
            // The weekday defaults shown are not saved until they are, and unchanged they have no save bar.
            action={
              canUpdate && !form.formState.isDirty ? (
                <Button type="button" variant="outline" size="sm" disabled={save.isPending} onClick={() => void onSubmit()}>
                  {t.notSet.saveShown}
                </Button>
              ) : undefined
            }
          >
            {t.notSet.description}
          </InfoBanner>
        )}
        <SettingsSection title={t.hoursTitle} description={t.hoursDescription}>
          <BusinessHoursFields form={form} t={sla.hours} disabled={!canUpdate} />
        </SettingsSection>
        <p className="text-sm text-muted-foreground">
          {t.slaNote}{' '}
          <Link href="/settings/apps/welddesk/sla-policies" className="font-medium text-foreground underline">
            {t.slaLink}
          </Link>
        </p>
      </SettingsPage>
    </Form>
  );
}
