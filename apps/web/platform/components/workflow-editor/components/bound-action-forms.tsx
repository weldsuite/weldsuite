import { useId, type ReactNode } from 'react';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import type { VariableGroup } from '@weldsuite/ui/components/workflow-canvas/parts/variable-picker';
import { useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { FormFieldIdProvider } from '../lib/editor-field-context';
import { VariableInput } from './localized-variable-input';

/** Props every step form of the editor receives (see `VARIABLE_STEP_FORMS` in action-config-form.tsx). */
export interface BoundStepFormProps {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: Array<{ id: string; name: string; type: string }>;
  workflowVariables?: Array<{ name: string; type?: string }>;
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}

/** The Select's value for "no topic chosen": the default topic (subscribe) or every topic (unsubscribe). */
const NO_TOPIC = '__none__';

function Field({ label, description, required, children }: Readonly<{ label: string; description?: string; required?: boolean; children: ReactNode }>) {
  const fieldId = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={fieldId} className="flex items-center gap-1 text-xs">
        {label}
        {required && <span className="text-red-500">*</span>}
      </Label>
      <FormFieldIdProvider value={fieldId}>{children}</FormFieldIdProvider>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}

/** Reads a string config value. */
function text(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  return typeof value === 'string' ? value : '';
}

/** Sets an optional text field, or removes the key when it is emptied. */
function withOptionalText(config: Record<string, unknown>, key: string, value: string): Record<string, unknown> {
  const next = { ...config };
  if (value.trim() === '') delete next[key];
  else next[key] = value;
  return next;
}

/** The topic picker: an empty choice (the default topic, or all topics) and the workspace's topics. */
function TopicSelect({
  config,
  onChange,
  noneLabel,
}: Readonly<{ config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void; noneLabel: string }>) {
  const { t } = useI18n();
  const tb = t.weldconnect.actionConfigForm.bound;
  const topics = useBoundTopics();
  const list = (topics.data ?? []).filter((topic) => !topic.archivedAt);
  return (
    <Field label={tb.topic}>
      <Select value={text(config, 'topicId') || NO_TOPIC} onValueChange={(value) => onChange(withOptionalText(config, 'topicId', value === NO_TOPIC ? '' : value))}>
        <SelectTrigger aria-label={tb.topic}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_TOPIC}>{noneLabel}</SelectItem>
          {list.map((topic) => (
            <SelectItem key={topic.id} value={topic.id}>
              {topic.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** `bound.subscribe`: subscribe an address to a WeldBound topic, as the workflow's owner. */
export function BoundSubscribeForm({ config, onChange, triggerType, steps = [], workflowVariables = [], extraVariableGroups, excludeGroups }: Readonly<BoundStepFormProps>) {
  const { t } = useI18n();
  const tb = t.weldconnect.actionConfigForm.bound;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const doubleOptInId = useId();
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{tb.ownerHint}</p>
      <Field label={tb.email} required>
        <VariableInput value={text(config, 'email')} onChange={(value) => onChange({ ...config, email: value })} placeholder={tb.emailPlaceholder} {...variableProps} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={tb.firstName}>
          <VariableInput value={text(config, 'firstName')} onChange={(value) => onChange(withOptionalText(config, 'firstName', value))} {...variableProps} />
        </Field>
        <Field label={tb.lastName}>
          <VariableInput value={text(config, 'lastName')} onChange={(value) => onChange(withOptionalText(config, 'lastName', value))} {...variableProps} />
        </Field>
      </div>
      <TopicSelect config={config} onChange={onChange} noneLabel={tb.defaultTopic} />
      <Field label={tb.consentNote} description={tb.consentNoteDesc} required>
        <VariableInput
          value={text(config, 'consentNote')}
          onChange={(value) => onChange({ ...config, consentNote: value })}
          placeholder={tb.consentNotePlaceholder}
          multiline
          rows={3}
          {...variableProps}
        />
      </Field>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={doubleOptInId} className="text-xs">
            {tb.doubleOptIn}
          </Label>
          <Switch id={doubleOptInId} checked={config.doubleOptIn !== false} onCheckedChange={(checked) => onChange({ ...config, doubleOptIn: checked })} />
        </div>
        <p className="text-xs text-muted-foreground">{tb.doubleOptInHint}</p>
      </div>
    </div>
  );
}

/** `bound.unsubscribe`: end an address's subscription to a topic, or to every topic. */
export function BoundUnsubscribeForm({ config, onChange, triggerType, steps = [], workflowVariables = [], extraVariableGroups, excludeGroups }: Readonly<BoundStepFormProps>) {
  const { t } = useI18n();
  const tb = t.weldconnect.actionConfigForm.bound;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{tb.ownerHint}</p>
      <Field label={tb.email} required>
        <VariableInput value={text(config, 'email')} onChange={(value) => onChange({ ...config, email: value })} placeholder={tb.emailPlaceholder} {...variableProps} />
      </Field>
      <TopicSelect config={config} onChange={onChange} noneLabel={tb.allTopics} />
    </div>
  );
}
