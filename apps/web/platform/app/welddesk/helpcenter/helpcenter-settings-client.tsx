'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { BookOpen, Loader2, Trash2, CheckCircle, AlertCircle, ExternalLink, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  useUpdateHelpcenterSettings,
  useEnableHelpcenter,
  useHelpcenterDomains,
  useHelpcenterHostDomains,
  useAddHelpcenterDomain,
  useVerifyHelpcenterDomain,
  useDeleteHelpcenterDomain,
} from '@/hooks/queries/use-helpdesk-queries';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { EmptyStateIllustration } from '@/components/entity-list';
import { copyText } from '@/lib/clipboard';
import { isFeatureAvailable } from '@/lib/edition';
import { Link } from '@/lib/router';

export interface HelpcenterSettingsData {
  id?: string;
  isEnabled?: number;
  siteName?: string | null;
  logo?: string | null;
  logoDark?: string | null;
  favicon?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  heroTitle?: string | null;
  heroSubtitle?: string | null;
  showSearch?: number;
  showCategories?: number;
  /** Sign-in with an emailed code, the request form and My requests (0/1). */
  portalEnabled?: number | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  ogImage?: string | null;
  footerText?: string | null;
  socialLinks?: Record<string, string> | null;
  customCss?: string | null;
  googleAnalyticsId?: string | null;
  defaultSubdomain?: string | null;
  customDomain?: string | null;
}

export interface HelpcenterDomain {
  id: string;
  domain: string;
  isVerified: boolean;
}

interface Props {
  initialSettings: HelpcenterSettingsData | null;
}

/** Minimal, card-less settings section: heading + divider, matching the other app settings tabs. */
function Section({ title, description, children }: Readonly<{ title: string; description?: string; children: ReactNode }>) {
  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export function HelpcenterSettingsClient({ initialSettings }: Readonly<Props>) {
  const { t } = useI18n();
  const st = useTranslations();
  const th = t.helpdesk.helpcenterSettings;
  const [settings, setSettings] = useState<HelpcenterSettingsData>(initialSettings || {});
  const [hasChanges, setHasChanges] = useState(false);
  const [selectedHostDomainId, setSelectedHostDomainId] = useState('');
  const [subdomain, setSubdomain] = useState('help');

  // The platform persists the query cache and serves it stale-while-revalidate,
  // so `initialSettings` arrives stale on first paint and is replaced once the
  // background refetch settles. Adopt the fresh server value when it changes —
  // unless the user has unsaved edits in the form — so a saved/enabled state
  // isn't frozen to the stale cached value.
  useEffect(() => {
    if (initialSettings && !hasChanges) {
      setSettings(initialSettings);
    }
  }, [initialSettings, hasChanges]);

  const updateMutation = useUpdateHelpcenterSettings();
  const enableMutation = useEnableHelpcenter();
  const customDomainsAvailable = isFeatureAvailable('helpcenter-custom-domains');
  const { data: domains, isLoading: domainsLoading } = useHelpcenterDomains();
  const { data: hostDomains } = useHelpcenterHostDomains();
  const addDomainMutation = useAddHelpcenterDomain();
  const verifyDomainMutation = useVerifyHelpcenterDomain();
  const deleteDomainMutation = useDeleteHelpcenterDomain();

  const isEnabled = settings.isEnabled === 1;
  const portalEnabled = settings.portalEnabled === 1;
  // A custom domain is only stored once it verified; until then the default subdomain serves.
  const helpcenterHost = settings.customDomain || settings.defaultSubdomain || null;

  const updateField = <K extends keyof HelpcenterSettingsData>(field: K, value: HelpcenterSettingsData[K]) => {
    setSettings((prev) => ({ ...prev, [field]: value }));
    setHasChanges(true);
  };

  const handleEnable = async () => {
    try {
      const result = await enableMutation.mutateAsync({});
      setSettings((prev) => ({
        ...prev,
        isEnabled: 1,
        defaultSubdomain: result.data?.domain,
      }));
      toast.success(th.helpCenterEnabled);
    } catch {
      toast.error(th.failedToEnableHelpCenter);
    }
  };

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync({
        siteName: settings.siteName,
        logo: settings.logo,
        logoDark: settings.logoDark,
        favicon: settings.favicon,
        primaryColor: settings.primaryColor,
        accentColor: settings.accentColor,
        heroTitle: settings.heroTitle,
        heroSubtitle: settings.heroSubtitle,
        showSearch: settings.showSearch,
        showCategories: settings.showCategories,
        portalEnabled: settings.portalEnabled === 1 ? 1 : 0,
        metaTitle: settings.metaTitle,
        metaDescription: settings.metaDescription,
        ogImage: settings.ogImage,
        footerText: settings.footerText,
        socialLinks: settings.socialLinks,
        customCss: settings.customCss,
        googleAnalyticsId: settings.googleAnalyticsId,
      });
      setHasChanges(false);
      toast.success(th.settingsSaved);
    } catch {
      toast.error(th.failedToSaveSettings);
    }
  };

  const handleAttachHostDomain = async () => {
    if (!selectedHostDomainId) return;
    try {
      await addDomainMutation.mutateAsync({
        hostDomainId: selectedHostDomainId,
        subdomain: subdomain.trim() || 'help',
      });
      setSelectedHostDomainId('');
      setSubdomain('help');
      toast.success(th.domainAttached);
    } catch {
      toast.error(th.failedToAddDomain);
    }
  };

  const handleVerifyDomain = async (id: string) => {
    try {
      await verifyDomainMutation.mutateAsync(id);
      toast.success(th.domainVerified);
    } catch {
      toast.error(th.domainVerificationFailed);
    }
  };

  const handleDeleteDomain = async (id: string) => {
    try {
      await deleteDomainMutation.mutateAsync(id);
      toast.success(th.domainRemoved);
    } catch {
      toast.error(th.failedToRemoveDomain);
    }
  };

  // Setup / enable screen
  if (!isEnabled) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center px-4 h-[53px] border-b border-gray-200 dark:border-border bg-white dark:bg-background flex-shrink-0">
          <h2 className="text-base font-medium text-gray-900 dark:text-foreground">{th.setupTitle}</h2>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
          <EmptyStateIllustration>
            <BookOpen className="h-12 w-12 text-gray-300 dark:text-muted-foreground" />
          </EmptyStateIllustration>
          <h3 className="text-[15px] font-semibold text-foreground mb-1.5">{th.enableTitle}</h3>
          <p className="text-sm text-muted-foreground max-w-[360px] leading-relaxed mb-4">{th.enableDesc}</p>
          <Button onClick={handleEnable} disabled={enableMutation.isPending}>
            {enableMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {th.enableButton}
          </Button>
        </div>
      </div>
    );
  }

  // Settings UI (enabled)
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-3 px-4 h-[53px] border-b border-gray-200 dark:border-border bg-white dark:bg-background flex-shrink-0">
        <h2 className="text-base font-medium text-gray-900 dark:text-foreground">{th.settingsTitle}</h2>
        <div className="ml-auto flex items-center gap-2">
          {settings.defaultSubdomain && (
            <a
              href={`https://${settings.defaultSubdomain}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="outline" size="sm" className="h-8">
                <ExternalLink className="h-3.5 w-3.5 mr-1" />
                {th.visitLink}
              </Button>
            </a>
          )}
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!hasChanges || updateMutation.isPending}
            className="h-8 px-3.5 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 hover:bg-gray-800 dark:hover:bg-gray-200"
          >
            {updateMutation.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {th.saveChanges}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 max-w-3xl space-y-8">

      {/* General */}
      <Section title={th.sectionGeneral}>
        <div className="space-y-2">
          <Label>{th.siteName}</Label>
          <Input
            value={settings.siteName || ''}
            onChange={(e) => updateField('siteName', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.siteNamePlaceholder')}
          />
        </div>
        <div className="space-y-2">
          <Label>{th.heroTitle}</Label>
          <Input
            value={settings.heroTitle || ''}
            onChange={(e) => updateField('heroTitle', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.heroTitlePlaceholder')}
          />
        </div>
        <div className="space-y-2">
          <Label>{th.heroSubtitle}</Label>
          <Input
            value={settings.heroSubtitle || ''}
            onChange={(e) => updateField('heroSubtitle', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.heroSubtitlePlaceholder')}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border px-4 py-3">
          <Label>{th.showSearchBar}</Label>
          <Switch
            checked={settings.showSearch === 1}
            onCheckedChange={(checked) => updateField('showSearch', checked ? 1 : 0)}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border px-4 py-3">
          <Label>{th.showCategories}</Label>
          <Switch
            checked={settings.showCategories === 1}
            onCheckedChange={(checked) => updateField('showCategories', checked ? 1 : 0)}
          />
        </div>
      </Section>

      {/* Sign-in and requests */}
      <Section title={th.sectionPortal}>
        <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
          <div>
            <Label htmlFor="helpcenter-portal-enabled">{th.portalEnabled}</Label>
            <p className="text-xs text-muted-foreground mt-0.5">{th.portalEnabledDesc}</p>
          </div>
          <Switch
            id="helpcenter-portal-enabled"
            checked={portalEnabled}
            onCheckedChange={(checked) => updateField('portalEnabled', checked ? 1 : 0)}
          />
        </div>
        {portalEnabled && (
          <div className="space-y-3">
            {helpcenterHost && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">{th.portalPages}</p>
                {[
                  { label: th.portalNewRequest, url: `https://${helpcenterHost}/requests/new` },
                  { label: th.portalMyRequests, url: `https://${helpcenterHost}/requests` },
                ].map((page) => (
                  <div key={page.url} className="flex items-center justify-between gap-2 rounded-lg border px-4 py-2">
                    <div className="min-w-0">
                      <p className="text-sm">{page.label}</p>
                      <a
                        href={page.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block font-mono text-xs text-muted-foreground truncate hover:text-foreground"
                      >
                        {page.url}
                      </a>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyText(page.url, () => toast.success(th.copiedToClipboard))}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {th.portalTicketTypesHint}{' '}
              <Link href="/settings/apps/welddesk/ticket-types" className="text-foreground underline underline-offset-2">
                {th.portalTicketTypesLink}
              </Link>
            </p>
          </div>
        )}
      </Section>

      {/* Branding */}
      <Section title={th.sectionBranding}>
        <div className="space-y-2">
          <Label>{th.logoUrl}</Label>
          <Input
            value={settings.logo || ''}
            onChange={(e) => updateField('logo', e.target.value)}
            placeholder="https://..."
          />
        </div>
        <div className="space-y-2">
          <Label>{th.logoDarkUrl}</Label>
          <Input
            value={settings.logoDark || ''}
            onChange={(e) => updateField('logoDark', e.target.value)}
            placeholder="https://..."
          />
        </div>
        <div className="space-y-2">
          <Label>{th.faviconUrl}</Label>
          <Input
            value={settings.favicon || ''}
            onChange={(e) => updateField('favicon', e.target.value)}
            placeholder="https://..."
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>{th.primaryColor}</Label>
            <div className="flex items-center gap-2">
              <Input
                type="color"
                value={settings.primaryColor || '#0070f3'}
                onChange={(e) => updateField('primaryColor', e.target.value)}
                className="h-9 w-14 p-1"
              />
              <Input
                value={settings.primaryColor || ''}
                onChange={(e) => updateField('primaryColor', e.target.value)}
                placeholder="#0070f3"
                className="flex-1"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>{th.accentColor}</Label>
            <div className="flex items-center gap-2">
              <Input
                type="color"
                value={settings.accentColor || '#7c3aed'}
                onChange={(e) => updateField('accentColor', e.target.value)}
                className="h-9 w-14 p-1"
              />
              <Input
                value={settings.accentColor || ''}
                onChange={(e) => updateField('accentColor', e.target.value)}
                placeholder="#7c3aed"
                className="flex-1"
              />
            </div>
          </div>
        </div>
      </Section>

      {/* Domains */}
      <Section title={th.sectionDomains} description={th.domainsDesc}>
        {/* Default subdomain */}
        {settings.defaultSubdomain && (
          <div className="flex items-center justify-between rounded-lg border px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle className="h-4 w-4 text-green-500 flex-shrink-0" />
              <span className="font-mono text-sm truncate">{settings.defaultSubdomain}</span>
              <span className="text-xs text-muted-foreground">{th.defaultLabel}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                copyText(`https://${settings.defaultSubdomain}`, () => toast.success(th.copiedToClipboard));
              }}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        {/* Custom domains: Global only (a Cloudflare zone record and the Vercel-hosted help center) */}
        {customDomainsAvailable && (
        <>
        {!domainsLoading && domains?.map((domain: HelpcenterDomain) => (
          <div key={domain.id} className="flex items-center justify-between rounded-lg border px-4 py-3">
            <div className="flex items-center gap-2">
              {domain.isVerified ? (
                <CheckCircle className="h-4 w-4 text-green-500" />
              ) : (
                <AlertCircle className="h-4 w-4 text-yellow-500" />
              )}
              <span className="font-mono text-sm">{domain.domain}</span>
              {!domain.isVerified && (
                <span className="text-xs text-yellow-600">{th.pendingVerification}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!domain.isVerified && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleVerifyDomain(domain.id)}
                  disabled={verifyDomainMutation.isPending}
                >
                  {th.verifyButton}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleDeleteDomain(domain.id)}
                disabled={deleteDomainMutation.isPending}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          </div>
        ))}

        {/* DNS instructions for unverified domains */}
        {domains?.some((d: HelpcenterDomain) => !d.isVerified) && (
          <div className="rounded-lg border border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950/20 p-4 text-sm space-y-2">
            <p className="font-medium">{th.dnsRequired}</p>
            <p className="text-muted-foreground">
              {th.dnsRequiredDesc} <code className="bg-muted px-1 py-0.5 rounded">cname.vercel-dns.com</code>
            </p>
          </div>
        )}

        {/* WeldHost one-click attach */}
        <div className="space-y-3">
          <div>
            <p className="font-medium text-sm">{th.attachFromWeldHost}</p>
            <p className="text-xs text-muted-foreground">{th.attachFromWeldHostDesc}</p>
          </div>
          {hostDomains && hostDomains.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[200px] space-y-1">
                <Label className="text-xs">{th.sectionDomains}</Label>
                <Select value={selectedHostDomainId} onValueChange={setSelectedHostDomainId}>
                  <SelectTrigger>
                    <SelectValue placeholder={th.selectDomainPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {hostDomains.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.fullDomain}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-32 space-y-1">
                <Label className="text-xs">{th.subdomainLabel}</Label>
                <Input value={subdomain} onChange={(e) => setSubdomain(e.target.value)} placeholder={st('sweep.welddesk.helpcenterSettings.subdomainPlaceholder')} />
              </div>
              <Button onClick={handleAttachHostDomain} disabled={addDomainMutation.isPending || !selectedHostDomainId}>
                {addDomainMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {th.attachButton}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{th.noWeldHostDomains}</p>
          )}
          {selectedHostDomainId && (
            <p className="text-xs text-muted-foreground">
              {(() => {
                const d = hostDomains?.find((h) => h.id === selectedHostDomainId);
                return d ? `${(subdomain.trim() || 'help')}.${d.fullDomain}` : null;
              })()}
            </p>
          )}
        </div>
        </>
        )}
      </Section>

      {/* SEO */}
      <Section title={th.sectionSeo}>
        <div className="space-y-2">
          <Label>{th.metaTitle}</Label>
          <Input
            value={settings.metaTitle || ''}
            onChange={(e) => updateField('metaTitle', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.metaTitlePlaceholder')}
          />
        </div>
        <div className="space-y-2">
          <Label>{th.metaDescription}</Label>
          <Textarea
            value={settings.metaDescription || ''}
            onChange={(e) => updateField('metaDescription', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.metaDescriptionPlaceholder')}
            rows={3}
          />
        </div>
        <div className="space-y-2">
          <Label>{th.ogImageUrl}</Label>
          <Input
            value={settings.ogImage || ''}
            onChange={(e) => updateField('ogImage', e.target.value)}
            placeholder="https://..."
          />
        </div>
      </Section>

      {/* Advanced */}
      <Section title={th.sectionAdvanced}>
        <div className="space-y-2">
          <Label>{th.customCss}</Label>
          <Textarea
            value={settings.customCss || ''}
            onChange={(e) => updateField('customCss', e.target.value)}
            placeholder=".hero { background: linear-gradient(...); }" // i18n-ignore: CSS sample
            rows={5}
            className="font-mono text-sm"
          />
        </div>
        <div className="space-y-2">
          <Label>{th.googleAnalyticsId}</Label>
          <Input
            value={settings.googleAnalyticsId || ''}
            onChange={(e) => updateField('googleAnalyticsId', e.target.value)}
            placeholder="G-XXXXXXXXXX" // i18n-ignore: Google Analytics id format
          />
        </div>
        <div className="space-y-2">
          <Label>{th.footerText}</Label>
          <Textarea
            value={settings.footerText || ''}
            onChange={(e) => updateField('footerText', e.target.value)}
            placeholder={st('sweep.welddesk.helpcenterSettings.footerTextPlaceholder')}
            rows={2}
          />
        </div>
      </Section>
      </div>
    </div>
  );
}
