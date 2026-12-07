/** WeldBound integration: subscribe the respondent to newsletter topics when they tick the consent question. */

import { useState } from 'react';
import {
  boundIntegrationConfigSchema,
  type FormDetail,
  type FormIntegration,
} from '@weldsuite/app-api-client/schemas/weldforms';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useI18n } from '@/lib/i18n/provider';
import { useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { FieldSelect, fieldsOfTypes } from './field-select';
import { IntegrationCard } from './integration-card';
import { useIntegration } from './use-integration';

/** The settings as the author fills them in: a new integration starts empty. */
type Draft = {
  topicIds: string[];
  emailFieldId?: string;
  firstNameFieldId?: string;
  lastNameFieldId?: string;
  consentFieldId?: string;
  consentText: string;
};

const EMAIL_TYPES = ['email', 'contact_info'] as const;
const NAME_TYPES = ['short_text'] as const;
const CONSENT_TYPES = ['yes_no', 'legal'] as const;

function parseConfig(integration: FormIntegration | null): Draft {
  const parsed = boundIntegrationConfigSchema.safeParse(integration?.config ?? {});
  return parsed.success ? parsed.data : { topicIds: [], consentText: '' };
}

export function BoundCard({ form, integration, onBack }: Readonly<{ form: FormDetail; integration: FormIntegration | null; onBack: () => void }>) {
  const { t } = useI18n();
  const ti = t.weldformsResults.integrations;
  const tb = ti.bound;
  const [config, setConfig] = useState<Draft>(() => parseConfig(integration));
  const [enabled, setEnabled] = useState(integration?.enabled ?? true);
  const actions = useIntegration(form.id, integration);
  const topics = useBoundTopics();
  const patch = (next: Partial<Draft>) => setConfig((current) => ({ ...current, ...next }));
  const topicList = (topics.data ?? []).filter((topic) => !topic.archivedAt);

  const toggleTopic = (id: string, on: boolean) =>
    patch({ topicIds: on ? [...config.topicIds, id] : config.topicIds.filter((topicId) => topicId !== id) });

  // The consent text starts as the question's own wording, which is what people read next to the box.
  const chooseConsent = (consentFieldId: string | undefined) => {
    const title = fieldsOfTypes(form.definition, CONSENT_TYPES).find((field) => field.id === consentFieldId)?.title;
    patch({ consentFieldId, ...(title && config.consentText.trim() === '' ? { consentText: title } : {}) });
  };

  const canSave = config.topicIds.length > 0 && !!config.emailFieldId && !!config.consentFieldId && config.consentText.trim() !== '';

  return (
    <IntegrationCard
      appCode="weldbound"
      onBack={onBack}
      title={tb.title}
      description={tb.description}
      removeAction={tb.actionPerson}
      integration={integration}
      enabled={enabled}
      onEnabledChange={setEnabled}
      canSave={canSave}
      saving={actions.saving}
      onSave={() => void actions.save('bound', enabled, config)}
      testing={actions.testing}
      onTest={() => void actions.runTest()}
      removing={actions.removing}
      onRemove={() => void actions.remove()}
    >
      <InfoBanner variant="info">{tb.confirmation}</InfoBanner>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{tb.topics}</legend>
        <p className="text-xs text-muted-foreground">{tb.topicsHint}</p>
        {topicList.length === 0 && !topics.isLoading && <p className="text-sm text-muted-foreground">{tb.noTopics}</p>}
        {topicList.map((topic) => (
          <div key={topic.id} className="flex items-center gap-2">
            <Checkbox
              id={`bound-topic-${topic.id}`}
              checked={config.topicIds.includes(topic.id)}
              onCheckedChange={(checked) => toggleTopic(topic.id, checked === true)}
            />
            <Label htmlFor={`bound-topic-${topic.id}`} className="font-normal">
              {topic.name}
            </Label>
          </div>
        ))}
      </fieldset>

      <FieldSelect
        id="bound-email"
        label={tb.emailField}
        hint={tb.emailFieldHint}
        definition={form.definition}
        types={EMAIL_TYPES}
        value={config.emailFieldId}
        onChange={(emailFieldId) => patch({ emailFieldId })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldSelect
          id="bound-first-name"
          label={tb.firstNameField}
          definition={form.definition}
          types={NAME_TYPES}
          value={config.firstNameFieldId}
          onChange={(firstNameFieldId) => patch({ firstNameFieldId })}
          noneLabel={tb.noName}
        />
        <FieldSelect
          id="bound-last-name"
          label={tb.lastNameField}
          definition={form.definition}
          types={NAME_TYPES}
          value={config.lastNameFieldId}
          onChange={(lastNameFieldId) => patch({ lastNameFieldId })}
          noneLabel={tb.noName}
        />
      </div>

      <FieldSelect
        id="bound-consent"
        label={tb.consentField}
        hint={tb.consentFieldHint}
        definition={form.definition}
        types={CONSENT_TYPES}
        value={config.consentFieldId}
        onChange={chooseConsent}
      />
      <div className="space-y-1.5">
        <Label htmlFor="bound-consent-text">{tb.consentText}</Label>
        <Textarea
          id="bound-consent-text"
          rows={3}
          maxLength={1000}
          value={config.consentText}
          onChange={(event) => patch({ consentText: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">{tb.consentTextHint}</p>
      </div>
    </IntegrationCard>
  );
}
