import { useMemo } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { useBoundDomains } from '@/hooks/queries/use-bound-queries';
import { joinEmail, slugify, splitEmail, type CampaignForm } from './form';
import { SettingsLink } from './settings-link';

interface StepProps {
  form: CampaignForm;
  onChange: (patch: Partial<CampaignForm>) => void;
  disabled: boolean;
}

const UTM_FIELDS = ['source', 'medium', 'campaign', 'term', 'content'] as const;

/** Sender (from name, from address on a marketing-ready domain, reply-to), tracking and UTM parameters. */
export function SettingsStep({ form, onChange, disabled }: Readonly<StepProps>) {
  const t = useTranslations();
  const domains = useBoundDomains();
  const ready = useMemo(() => (domains.data ?? []).filter((domain) => domain.marketingReady), [domains.data]);
  const { local, domain } = splitEmail(form.fromEmail);
  const domainIsReady = domain === '' || ready.some((entry) => entry.domain === domain);

  return (
    <div className="max-w-2xl space-y-8">
      <section className="space-y-4" aria-labelledby="weldbound-sender-title">
        <h2 id="weldbound-sender-title" className="text-base font-semibold">
          {t('weldbound.campaigns.settings.senderTitle')}
        </h2>
        <div className="space-y-1.5">
          <Label htmlFor="weldbound-from-name">{t('weldbound.campaigns.settings.fromName')}</Label>
          <Input id="weldbound-from-name" value={form.fromName} maxLength={255} disabled={disabled} onChange={(event) => onChange({ fromName: event.target.value })} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="weldbound-from-local">{t('weldbound.campaigns.settings.fromEmail')}</Label>
          {domains.isError ? (
            <ErrorState message={t('weldbound.campaigns.settings.domainsFailed')} onRetry={() => void domains.refetch()} />
          ) : (
            <div className="flex items-center gap-2">
              <Input
                id="weldbound-from-local"
                value={local}
                disabled={disabled}
                autoComplete="off"
                inputMode="email"
                className="min-w-0 flex-1"
                aria-label={t('weldbound.campaigns.settings.fromLocal')}
                onChange={(event) => onChange({ fromEmail: joinEmail(event.target.value.replaceAll('@', ''), domain) })}
              />
              <span aria-hidden>@</span>
              <Select value={domain} disabled={disabled || domains.isLoading} onValueChange={(next) => onChange({ fromEmail: joinEmail(local, next) })}>
                <SelectTrigger className="min-w-0 flex-1" aria-label={t('weldbound.campaigns.settings.fromDomain')}>
                  <SelectValue placeholder={t('weldbound.campaigns.settings.domainPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {!domainIsReady && (
                    <SelectItem value={domain} disabled>
                      {domain}
                    </SelectItem>
                  )}
                  {ready.map((entry) => (
                    <SelectItem key={entry.id} value={entry.domain}>
                      {entry.domain}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {!domains.isLoading && !domains.isError && ready.length === 0 && (
            <InfoBanner variant="warning">
              {t('weldbound.campaigns.settings.noDomains')} <SettingsLink>{t('weldbound.campaigns.settings.openSettings')}</SettingsLink>
            </InfoBanner>
          )}
          {!domainIsReady && <InfoBanner variant="warning">{t('weldbound.campaigns.settings.domainNotReady', { domain })}</InfoBanner>}
          <p className="text-xs text-muted-foreground">{t('weldbound.campaigns.settings.fromEmailHint')}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="weldbound-reply-to">{t('weldbound.campaigns.settings.replyTo')}</Label>
          <Input id="weldbound-reply-to" type="email" value={form.replyTo} maxLength={255} disabled={disabled} onChange={(event) => onChange({ replyTo: event.target.value })} />
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="weldbound-tracking-title">
        <h2 id="weldbound-tracking-title" className="text-base font-semibold">
          {t('weldbound.campaigns.settings.trackingTitle')}
        </h2>
        {([
          ['trackOpens', 'weldbound-track-opens', t('weldbound.campaigns.settings.trackOpens'), t('weldbound.campaigns.settings.trackOpensHint')],
          ['trackClicks', 'weldbound-track-clicks', t('weldbound.campaigns.settings.trackClicks'), t('weldbound.campaigns.settings.trackClicksHint')],
        ] as const).map(([key, id, label, hint]) => (
          <div key={key} className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor={id}>{label}</Label>
              <p className="text-xs text-muted-foreground">{hint}</p>
            </div>
            <Switch id={id} checked={form[key]} disabled={disabled} onCheckedChange={(checked) => onChange({ [key]: checked })} />
          </div>
        ))}
      </section>

      <section className="space-y-4" aria-labelledby="weldbound-utm-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="weldbound-utm-title" className="text-base font-semibold">
            {t('weldbound.campaigns.settings.utmTitle')}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !form.trackClicks}
            onClick={() => onChange({ utm: { ...form.utm, source: form.utm.source || 'weldbound', medium: form.utm.medium || 'email', campaign: form.utm.campaign || slugify(form.name) } })}
          >
            {t('weldbound.campaigns.settings.utmSuggest')}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.settings.utmHint')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {UTM_FIELDS.map((field) => (
            <div key={field} className="space-y-1.5">
              <Label htmlFor={`weldbound-utm-${field}`}>{/* i18n-ignore: the UTM parameter name */ `utm_${field}`}</Label>
              <Input
                id={`weldbound-utm-${field}`}
                value={form.utm[field]}
                maxLength={255}
                disabled={disabled}
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => onChange({ utm: { ...form.utm, [field]: event.target.value } })}
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
