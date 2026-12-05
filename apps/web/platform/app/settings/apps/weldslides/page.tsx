/**
 * Settings → Apps → WeldSlides: the slide size and starting template of new
 * presentations, and what people may share (public links, audiences that join
 * without an account, how large an audience may be).
 */

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { TEMPLATES } from '@weldsuite/slides-engine';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { ToggleRow } from '@/app/weldforms/components/prop-controls';
import { templateName } from '@/app/weldslides/templates';
import { useSlidesSettings, useUpdateSlidesSettings, type SlidesWorkspaceSettings } from '@/hooks/queries/use-presentation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Section } from '../weldforms/settings-section';

/** Slide sizes in points, as the editor's size dialog offers them. */
const SIZES = [
  { id: 'wide', w: 960, h: 540 },
  { id: 'standard', w: 720, h: 540 },
  { id: 'sixteenTen', w: 864, h: 540 },
  { id: 'a4', w: 842, h: 595 },
] as const;

const NO_TEMPLATE = '__none';
const MAX_AUDIENCE = 100_000;

export default function WeldSlidesSettingsPage() {
  const { t } = useI18n();
  const ts = t.weldslides.settings;
  const canManage = useCan('settings:manage');
  const settings = useSlidesSettings();
  const update = useUpdateSlidesSettings();

  if (settings.isLoading) return <PageLoader fullScreen={false} />;
  if (settings.error || !settings.data) {
    return <ErrorState message={ts.loadFailed} onRetry={() => void settings.refetch()} retryLabel={ts.retry} />;
  }
  const current = settings.data;

  const save = (patch: Partial<SlidesWorkspaceSettings>) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(ts.saved),
      onError: () => toast.error(ts.saveFailed),
    });

  const size = SIZES.find((s) => s.w === current.defaultWidth && s.h === current.defaultHeight);
  return (
    <div className="min-w-0">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
          <p className="text-muted-foreground">{ts.description}</p>
        </div>
        {!canManage && <InfoBanner variant="info">{ts.readOnly}</InfoBanner>}

        <Section title={ts.defaults}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={ts.defaultSize} htmlFor="slides-default-size">
              <Select
                value={size ? size.id : 'custom'}
                disabled={!canManage || update.isPending}
                onValueChange={(id) => {
                  const next = SIZES.find((s) => s.id === id);
                  if (next) save({ defaultWidth: next.w, defaultHeight: next.h });
                }}
              >
                <SelectTrigger id="slides-default-size" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SIZES.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {t.weldslides.slideSize.sizes[s.id]}
                    </SelectItem>
                  ))}
                  {!size && (
                    <SelectItem value="custom" disabled>
                      {current.defaultWidth} × {current.defaultHeight}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label={ts.defaultTheme} htmlFor="slides-default-theme">
              <Select
                value={current.defaultTheme || NO_TEMPLATE}
                disabled={!canManage || update.isPending}
                onValueChange={(id) => save({ defaultTheme: id === NO_TEMPLATE ? '' : id })}
              >
                <SelectTrigger id="slides-default-theme" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TEMPLATE}>{ts.defaultThemeNone}</SelectItem>
                  {TEMPLATES.map((info) => (
                    <SelectItem key={info.id} value={info.id}>
                      {templateName(t.weldslides, info)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
        </Section>

        <Section title={ts.sharing}>
          <ToggleRow
            id="slides-public-links"
            label={ts.allowPublicLinks}
            description={ts.allowPublicLinksHint}
            checked={current.allowPublicLinks}
            disabled={!canManage || update.isPending}
            onCheckedChange={(allowPublicLinks) => save({ allowPublicLinks })}
          />
          <ToggleRow
            id="slides-anonymous-audiences"
            label={ts.allowAnonymousAudiences}
            description={ts.allowAnonymousAudiencesHint}
            checked={current.allowAnonymousAudiences}
            disabled={!canManage || update.isPending}
            onCheckedChange={(allowAnonymousAudiences) => save({ allowAnonymousAudiences })}
          />
          <AudienceLimit value={current.audienceLimit} disabled={!canManage || update.isPending} onCommit={(audienceLimit) => save({ audienceLimit })} />
        </Section>
      </div>
    </div>
  );
}

/** A whole number saved when the field is left, so typing does not save at every digit. */
function AudienceLimit({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (value: number) => void }) {
  const { t } = useI18n();
  const ts = t.weldslides.settings;
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Math.min(MAX_AUDIENCE, Math.max(0, Math.round(Number(draft))));
    const next = Number.isFinite(parsed) ? parsed : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <FormField label={ts.audienceLimit} htmlFor="slides-audience-limit" helpText={ts.audienceLimitHint}>
      <Input
        id="slides-audience-limit"
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_AUDIENCE}
        className="max-w-40"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </FormField>
  );
}
