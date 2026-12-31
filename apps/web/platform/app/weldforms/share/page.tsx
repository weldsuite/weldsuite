/**
 * Share tab of a form, in sections like the Settings tab: the public link with
 * its QR code, the embed configurator, the prefill / hidden-field URL builder
 * and email invitations. Sharing is switched off with an explanation while the
 * form is a draft, and a suspended or held form says so first.
 */

import { useState } from 'react';
import { useParams } from '@tanstack/react-router';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { useI18n } from '@/lib/i18n/provider';
import { WeldformsShareSkeleton } from '@/app/weldforms/skeletons';
import { SectionedTab, type TabSection } from '../components/sectioned-tab';
import { FormGate } from '../results/form-gate';
import { EmailSection } from './email-section';
import { EmbedSection } from './embed-section';
import { DEFAULT_EMBED_CONFIG, type EmbedConfig, type HiddenFieldValue } from './embed-snippet';
import { LinkSection } from './link-section';
import { PrefillSection } from './prefill-section';

type SectionId = 'link' | 'embed' | 'prefill' | 'email';

export default function ShareTabPage() {
  const { formId = '' } = useParams({ strict: false });
  return <FormGate formId={formId} fallback={<WeldformsShareSkeleton />}>{(form) => <ShareContent key={form.id} form={form} />}</FormGate>;
}

function ShareContent({ form }: Readonly<{ form: FormDetail }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.share;
  const shareable = form.status !== 'draft' && form.publicUrl !== null;
  // Kept here, so they survive a look at another section.
  const [embedConfig, setEmbedConfig] = useState<EmbedConfig>(DEFAULT_EMBED_CONFIG);
  const [prefillRows, setPrefillRows] = useState<HiddenFieldValue[]>([{ name: '', value: '' }]);

  let restriction = '';
  if (form.respondentMode === 'verified_email') restriction = ts.link.restrictionVerified;
  else if (form.respondentMode === 'members') restriction = ts.link.restrictionMembers;

  const sections: TabSection<SectionId>[] = [
    { id: 'link', label: ts.link.title, description: format(ts.link.description, { restriction }) },
    { id: 'embed', label: ts.embed.title, description: ts.embed.description, wide: true },
    { id: 'prefill', label: ts.prefill.title, description: ts.prefill.description },
    { id: 'email', label: ts.email.title, description: ts.email.description, wide: true },
  ];

  return (
    <SectionedTab title={ts.title} sections={sections} notice={<ShareNotice form={form} shareable={shareable} />}>
      {(active) => (
        <>
          {active === 'link' && <LinkSection form={form} shareable={shareable} />}
          {active === 'embed' && <EmbedSection form={form} shareable={shareable} config={embedConfig} onConfigChange={setEmbedConfig} />}
          {active === 'prefill' && <PrefillSection form={form} shareable={shareable} rows={prefillRows} onRowsChange={setPrefillRows} />}
          {active === 'email' && <EmailSection form={form} shareable={shareable} />}
        </>
      )}
    </SectionedTab>
  );
}

/** Why sharing does not work, or not as expected: stopped by staff, still a draft, or closed. */
function ShareNotice({ form, shareable }: Readonly<{ form: FormDetail; shareable: boolean }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.share;
  const { moderation } = form;
  const suspended = moderation?.state === 'suspended';

  return (
    <>
      {moderation && (
        <InfoBanner variant="danger" title={suspended ? ts.moderationSuspendedTitle : ts.moderationHeldTitle}>
          <p>{suspended ? ts.moderationSuspendedDescription : ts.moderationHeldDescription}</p>
          {moderation.reason && <p>{format(ts.moderationReason, { reason: moderation.reason })}</p>}
        </InfoBanner>
      )}
      {!shareable && (
        <InfoBanner variant="warning" title={ts.draftTitle}>
          {ts.draftDescription}
        </InfoBanner>
      )}
      {shareable && form.status === 'closed' && (
        <InfoBanner variant="neutral" title={ts.closedTitle}>
          {ts.closedDescription}
        </InfoBanner>
      )}
    </>
  );
}
