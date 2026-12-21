import { useEffect, useId, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundSettings } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { FloatingSaveBar } from '@weldsuite/ui/components/floating-save-bar';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useBoundSettings, useUpdateBoundSettings } from '@/hooks/queries/use-bound-queries';
import { boundErrorMessage } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';
import { localeConfig, pickerLanguages } from '@/lib/i18n/locales';
import { SettingsTabFormSkeleton } from '../skeletons';

const AUTO = '__auto__';

interface GeneralValues {
  fromName: string;
  fromEmail: string;
  replyTo: string;
  postalAddress: string;
  footerText: string;
  brandLogoUrl: string;
  brandColor: string;
  locale: string;
  doubleOptIn: boolean;
  trackOpens: boolean;
  trackClicks: boolean;
}

function toValues(settings: BoundSettings): GeneralValues {
  return {
    fromName: settings.fromName ?? '',
    fromEmail: settings.fromEmail ?? '',
    replyTo: settings.replyTo ?? '',
    postalAddress: settings.postalAddress ?? '',
    footerText: settings.footerText ?? '',
    brandLogoUrl: settings.brandLogoUrl ?? '',
    brandColor: settings.brandColor ?? '',
    locale: settings.locale ?? AUTO,
    doubleOptIn: settings.doubleOptIn,
    trackOpens: settings.trackOpens,
    trackClicks: settings.trackClicks,
  };
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** Sender, postal address, footer, brand, language, consent and tracking defaults. */
export function GeneralTab() {
  const { t } = useI18n();
  const tg = t.weldbound.settings.general;
  const ts = t.weldbound.settings;
  const ids = useId();
  const canUpdate = useCan('bound_settings:update');
  const settings = useBoundSettings();
  const update = useUpdateBoundSettings();

  const schema = useMemo(() => {
    const optionalEmail = z.union([z.literal(''), z.string().trim().max(255).pipe(z.email(tg.validation.email))]);
    return z.object({
      fromName: z.string().trim().max(255),
      fromEmail: optionalEmail,
      replyTo: optionalEmail,
      postalAddress: z.string().trim().max(2000),
      footerText: z.string().trim().max(2000),
      brandLogoUrl: z.union([z.literal(''), z.string().trim().max(2000).regex(/^https:\/\/\S+$/, tg.validation.url)]),
      brandColor: z.union([z.literal(''), z.string().trim().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, tg.validation.color)]),
      locale: z.string(),
      doubleOptIn: z.boolean(),
      trackOpens: z.boolean(),
      trackClicks: z.boolean(),
    });
  }, [tg]);

  const form = useForm<GeneralValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      fromName: '',
      fromEmail: '',
      replyTo: '',
      postalAddress: '',
      footerText: '',
      brandLogoUrl: '',
      brandColor: '',
      locale: AUTO,
      doubleOptIn: true,
      trackOpens: true,
      trackClicks: true,
    },
  });
  const { reset } = form;

  useEffect(() => {
    if (settings.data) reset(toValues(settings.data));
  }, [settings.data, reset]);

  if (settings.isPending) return <SettingsTabFormSkeleton />;
  if (settings.isError) return <ErrorState message={ts.loadFailed} onRetry={() => void settings.refetch()} />;

  const errors = form.formState.errors;
  const missingAddress = settings.data.postalAddress === null || settings.data.postalAddress.trim() === '';

  const submit = form.handleSubmit(async (values) => {
    try {
      await update.mutateAsync({
        fromName: orNull(values.fromName),
        fromEmail: orNull(values.fromEmail),
        replyTo: orNull(values.replyTo),
        postalAddress: orNull(values.postalAddress),
        footerText: orNull(values.footerText),
        brandLogoUrl: orNull(values.brandLogoUrl),
        brandColor: orNull(values.brandColor),
        locale: values.locale === AUTO ? null : values.locale,
        doubleOptIn: values.doubleOptIn,
        trackOpens: values.trackOpens,
        trackClicks: values.trackClicks,
      });
      toast.success(ts.saved);
    } catch (error) {
      toast.error(boundErrorMessage(error, ts.saveFailed));
    }
  });

  return (
    <form id="weldbound-settings" onSubmit={submit} noValidate className="max-w-3xl space-y-10">
      {!canUpdate && <InfoBanner variant="info">{ts.readOnly}</InfoBanner>}

      <fieldset disabled={!canUpdate || update.isPending} className="min-w-0 space-y-10 border-0 p-0">
        <SettingsSection title={tg.sender.title} description={tg.sender.description}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={tg.sender.fromName} htmlFor={`${ids}-from-name`} error={errors.fromName?.message}>
              <Input id={`${ids}-from-name`} autoComplete="off" {...form.register('fromName')} />
            </FormField>
            <FormField
              label={tg.sender.fromEmail}
              htmlFor={`${ids}-from-email`}
              error={errors.fromEmail?.message}
              helpText={tg.sender.fromEmailHelp}
            >
              <Input
                id={`${ids}-from-email`}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(errors.fromEmail)}
                {...form.register('fromEmail')}
              />
            </FormField>
          </div>
          <FormField
            label={tg.sender.replyTo}
            htmlFor={`${ids}-reply-to`}
            error={errors.replyTo?.message}
            helpText={tg.sender.replyToHelp}
          >
            <Input
              id={`${ids}-reply-to`}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(errors.replyTo)}
              className="sm:max-w-sm"
              {...form.register('replyTo')}
            />
          </FormField>
        </SettingsSection>

        <SettingsSection title={tg.address.title} description={tg.address.description}>
          {missingAddress && <InfoBanner variant="warning">{tg.address.missing}</InfoBanner>}
          <FormField label={tg.address.label} htmlFor={`${ids}-address`} error={errors.postalAddress?.message}>
            <Textarea
              id={`${ids}-address`}
              rows={3}
              placeholder={tg.address.placeholder}
              {...form.register('postalAddress')}
            />
          </FormField>
        </SettingsSection>

        <SettingsSection title={tg.footer.title} description={tg.footer.description}>
          <FormField label={tg.footer.label} htmlFor={`${ids}-footer`} error={errors.footerText?.message}>
            <Textarea
              id={`${ids}-footer`}
              rows={2}
              placeholder={tg.footer.placeholder}
              {...form.register('footerText')}
            />
          </FormField>
        </SettingsSection>

        <SettingsSection title={tg.brand.title} description={tg.brand.description}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={tg.brand.logoUrl}
              htmlFor={`${ids}-logo`}
              error={errors.brandLogoUrl?.message}
              helpText={tg.brand.logoUrlHelp}
            >
              <Input
                id={`${ids}-logo`}
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(errors.brandLogoUrl)}
                {...form.register('brandLogoUrl')}
              />
            </FormField>
            <FormField
              label={tg.brand.color}
              htmlFor={`${ids}-color`}
              error={errors.brandColor?.message}
              helpText={tg.brand.colorHelp}
            >
              <Input
                id={`${ids}-color`}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="#2563eb"
                aria-invalid={Boolean(errors.brandColor)}
                {...form.register('brandColor')}
              />
            </FormField>
          </div>
        </SettingsSection>

        <SettingsSection title={tg.locale.title} description={tg.locale.description}>
          <FormField label={tg.locale.label} htmlFor={`${ids}-locale`}>
            <Controller
              control={form.control}
              name="locale"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id={`${ids}-locale`} className="sm:w-64">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={AUTO}>{tg.locale.auto}</SelectItem>
                    {pickerLanguages.map((language) => (
                      <SelectItem key={language} value={language} lang={language}>
                        {localeConfig[language].name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
        </SettingsSection>

        <SettingsSection title={tg.consent.title} description={tg.consent.description}>
          <Controller
            control={form.control}
            name="doubleOptIn"
            render={({ field }) => (
              <SettingRow
                label={tg.consent.doubleOptIn}
                description={tg.consent.doubleOptInHelp}
                htmlFor={`${ids}-doi`}
                descriptionId={`${ids}-doi-help`}
              >
                <Switch
                  id={`${ids}-doi`}
                  aria-describedby={`${ids}-doi-help`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </SettingRow>
            )}
          />
        </SettingsSection>

        <SettingsSection title={tg.tracking.title} description={tg.tracking.description}>
          <Controller
            control={form.control}
            name="trackOpens"
            render={({ field }) => (
              <SettingRow
                label={tg.tracking.opens}
                description={tg.tracking.opensHelp}
                htmlFor={`${ids}-opens`}
                descriptionId={`${ids}-opens-help`}
              >
                <Switch
                  id={`${ids}-opens`}
                  aria-describedby={`${ids}-opens-help`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </SettingRow>
            )}
          />
          <Controller
            control={form.control}
            name="trackClicks"
            render={({ field }) => (
              <SettingRow
                label={tg.tracking.clicks}
                description={tg.tracking.clicksHelp}
                htmlFor={`${ids}-clicks`}
                descriptionId={`${ids}-clicks-help`}
              >
                <Switch
                  id={`${ids}-clicks`}
                  aria-describedby={`${ids}-clicks-help`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </SettingRow>
            )}
          />
        </SettingsSection>
      </fieldset>

      {canUpdate && (
        <FloatingSaveBar
          formId="weldbound-settings"
          dirty={form.formState.isDirty}
          saving={update.isPending}
          onCancel={() => reset()}
          saveLabel={ts.save}
        />
      )}
    </form>
  );
}
