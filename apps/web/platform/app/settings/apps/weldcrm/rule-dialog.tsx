import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  CRM_RULE_ACTIONS,
  CRM_RULE_MAX_DAYS,
  CRM_RULE_TRIGGERS,
  type CrmRuleAction,
  type CrmRuleTrigger,
  type CrmSignalRule,
} from '@weldsuite/app-api-client/schemas/crm-signals';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { NumberInput } from '@weldsuite/ui/components/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { apiMessage } from '@/app/weldflow/project/[projectId]/close/_lib/api-error';
import { RULE_PLACEHOLDERS } from '@/app/weldcrm/inbox/lib/rule-text';
import { useCrmSignalRulePreview, useSaveCrmSignalRule } from '@/hooks/queries/use-crm-signals-queries';
import { usePipelines } from '@/hooks/queries/use-pipelines-queries';
import { useCustomerStatusOptions } from '@/hooks/queries/use-weldcrm-customer-statuses';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';
import { emptyRuleForm, ruleFormOf, ruleInput, ruleProblems, withTrigger, type RuleForm, type RuleProblem } from './rule-form';
import { useDateFields } from './use-date-fields';

/** "No filter" in a select: Radix refuses an empty value. */
const ANY = '__any__';
const PREVIEW_DELAY_MS = 400;

interface RowProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}

/** A field with its label above and its hint or error below, tied to the control by `describedBy`. */
function Row({ id, label, hint, error, children }: Readonly<RowProps>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, hint: unknown, error: unknown) =>
  [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;

interface PickProps {
  id: string;
  value: string | undefined;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

function Pick({ id, value, onChange, options, placeholder, disabled, invalid, describedBy: description }: Readonly<PickProps>) {
  return (
    <Select value={value ?? ''} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid || undefined} aria-describedby={description}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface FilterProps {
  id: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

function StatusFilter({ id, value, onChange }: Readonly<FilterProps>) {
  const copy = useI18n().t.crmInboxRules.settings;
  const { options } = useCustomerStatusOptions();
  return (
    <Row id={id} label={copy.status}>
      <Pick
        id={id}
        value={value ?? ANY}
        onChange={(next) => onChange(next === ANY ? undefined : next)}
        options={[{ value: ANY, label: copy.anyStatus }, ...options]}
      />
    </Row>
  );
}

function PipelineFilter({ id, value, onChange }: Readonly<FilterProps>) {
  const copy = useI18n().t.crmInboxRules.settings;
  const pipelines = usePipelines().data?.data ?? [];
  return (
    <Row id={id} label={copy.pipeline}>
      <Pick
        id={id}
        value={value ?? ANY}
        onChange={(next) => onChange(next === ANY ? undefined : next)}
        options={[{ value: ANY, label: copy.anyPipeline }, ...pipelines.map(({ id: value, name }) => ({ value, label: name }))]}
      />
    </Row>
  );
}

/** How many records the rule would be about, kept up while someone fills in the form. */
function Preview({ form, name }: Readonly<{ form: RuleForm; name: string }>) {
  const { t, plural } = useI18n();
  const copy = t.crmInboxRules.settings;
  // Only what decides the matches: typing a name or a text asks for nothing.
  const watched = JSON.stringify(ruleInput({ ...form, name: null, subject: '', body: '', enabled: true, action: 'task' }, name));
  const complete = ruleProblems({ ...form, name: null }).length === 0;
  const settled = useDebounce(complete ? watched : null, PREVIEW_DELAY_MS);
  const preview = useCrmSignalRulePreview(settled ? JSON.parse(settled) : null);

  let said = '';
  if (complete && preview.isError) said = copy.matchesFailed;
  else if (complete && preview.data) {
    const { matches, shown } = preview.data;
    said = matches === 0 ? copy.matchesNone : plural(matches, copy.matches);
    if (matches > shown) said += ` ${fillTemplate(copy.matchesMore, { shown })}`;
  } else if (complete) said = copy.checking;

  return (
    <p role="status" className="min-h-9 rounded-md bg-muted px-3 py-2 text-sm">
      {said}
    </p>
  );
}

/** The step the rule suggests, and the workspace's own text for it. */
function StepFields({ id, form, onChange }: Readonly<{ id: string; form: RuleForm; onChange: (changes: Partial<RuleForm>) => void }>) {
  const { t } = useI18n();
  const copy = t.crmInboxRules.settings;
  const { trigger } = form;
  const placeholders = RULE_PLACEHOLDERS[trigger].map((name) => `{${name}}`).join(', ');
  const ownTextHint = fillTemplate(copy.ownTextHint, { fields: placeholders });

  return (
    <>
      <Row id={`${id}-action`} label={copy.action}>
        <Pick
          id={`${id}-action`}
          value={form.action}
          onChange={(next) => onChange({ action: next as CrmRuleAction, subject: '', body: '' })}
          options={CRM_RULE_ACTIONS.map((value) => ({ value, label: t.crmInbox.actions[value] }))}
        />
      </Row>
      {form.action !== 'call' && (
        <Row id={`${id}-subject`} label={form.action === 'email' ? copy.subject : copy.taskTitle} hint={ownTextHint}>
          <Input
            id={`${id}-subject`}
            value={form.subject}
            onChange={(event) => onChange({ subject: event.target.value })}
            placeholder={form.action === 'email' ? t.crmInboxRules.drafts[trigger].subject : t.crmInboxRules.tasks[trigger]}
            maxLength={200}
            aria-describedby={`${id}-subject-hint`}
          />
        </Row>
      )}
      {form.action === 'email' && (
        <Row id={`${id}-body`} label={copy.body} hint={copy.bodyHint}>
          <Textarea
            id={`${id}-body`}
            rows={5}
            value={form.body}
            onChange={(event) => onChange({ body: event.target.value })}
            placeholder={t.crmInboxRules.drafts[trigger].body}
            maxLength={5000}
            aria-describedby={`${id}-body-hint`}
          />
        </Row>
      )}
    </>
  );
}

function RuleFormFields({ rule, start, onClose }: Readonly<{ rule: CrmSignalRule | null; start: CrmRuleTrigger; onClose: () => void }>) {
  const { t } = useI18n();
  const copy = t.crmInboxRules.settings;
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const save = useSaveCrmSignalRule();
  const { fields, isLoading: fieldsLoading } = useDateFields();
  const [form, setForm] = useState<RuleForm>(() => (rule ? ruleFormOf(rule) : emptyRuleForm(start)));
  const [left, setLeft] = useState<ReadonlySet<RuleProblem>>(new Set());
  const [failed, setFailed] = useState<string | null>(null);

  const set = (changes: Partial<RuleForm>) => setForm((current) => ({ ...current, ...changes }));
  // A field says what is wrong once someone left it or tried to save.
  const problems = ruleProblems(form);
  const wrong = (problem: RuleProblem) => left.has(problem) && problems.includes(problem);
  const leave = (problem: RuleProblem) => () => setLeft((current) => new Set(current).add(problem));

  const { trigger } = form;
  const defaultName = copy.triggers[trigger];
  const isDeal = trigger.startsWith('deal_');
  const isQuote = trigger.startsWith('quote_');
  const field = fields.find((candidate) => candidate.id === form.fieldId);
  const aboutCompanies = trigger === 'no_contact' ? form.record === 'company' : trigger === 'date_near' && field?.of === 'company';
  const aboutDeals = isDeal || (trigger === 'date_near' && field?.of === 'opportunity');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problems.length > 0) {
      setLeft(new Set(problems));
      formRef.current?.querySelector<HTMLElement>(`[id="${id}-${problems[0]}"]`)?.focus();
      return;
    }
    setFailed(null);
    try {
      await save.mutateAsync({ id: rule?.id, rule: ruleInput(form, defaultName) });
      toast.success(copy.saved);
      onClose();
    } catch (error) {
      setFailed(apiMessage(error, copy.saveFailed));
    }
  };

  const fieldOptions = fields.map(({ id: value, name, of }) => ({ value, label: `${name} (${copy.fieldOf[of]})` }));
  if (form.fieldId && !field && !fieldsLoading) fieldOptions.push({ value: form.fieldId, label: copy.fieldGone });
  const noFields = !fieldsLoading && fieldOptions.length === 0;
  const daysError = wrong('days') ? fillTemplate(copy.daysInvalid, { max: CRM_RULE_MAX_DAYS }) : undefined;
  const fieldError = wrong('fieldId') && !noFields ? copy.fieldRequired : undefined;
  const amountError = wrong('minAmount') ? copy.minAmountInvalid : undefined;
  const nameError = wrong('name') ? copy.nameRequired : undefined;

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
      <Row id={`${id}-trigger`} label={copy.trigger} hint={rule ? copy.triggerFixed : copy.hints[trigger]}>
        <Pick
          id={`${id}-trigger`}
          value={trigger}
          onChange={(next) => {
            setForm(withTrigger(form, next as CrmRuleTrigger));
            setLeft(new Set());
          }}
          options={CRM_RULE_TRIGGERS.map((value) => ({ value, label: copy.triggers[value] }))}
          disabled={rule !== null}
          describedBy={`${id}-trigger-hint`}
        />
      </Row>

      {trigger === 'no_contact' && (
        <Row id={`${id}-record`} label={copy.record}>
          <Pick
            id={`${id}-record`}
            value={form.record}
            onChange={(next) => set({ record: next as RuleForm['record'], companyStatus: undefined })}
            options={(['company', 'person'] as const).map((value) => ({ value, label: copy.records[value] }))}
            disabled={rule !== null}
          />
        </Row>
      )}
      {trigger === 'date_near' && (
        <Row id={`${id}-fieldId`} label={copy.field} hint={noFields ? copy.noFields : undefined} error={fieldError}>
          <Pick
            id={`${id}-fieldId`}
            value={form.fieldId}
            onChange={(next) => set({ fieldId: next, companyStatus: undefined, pipelineId: undefined, minAmount: undefined })}
            options={fieldOptions}
            placeholder={copy.fieldPlaceholder}
            disabled={rule !== null || noFields}
            invalid={fieldError !== undefined}
            describedBy={describedBy(`${id}-fieldId`, noFields, fieldError)}
          />
        </Row>
      )}

      <Row id={`${id}-days`} label={copy.daysLabel[trigger]} error={daysError}>
        <NumberInput
          id={`${id}-days`}
          value={form.days}
          onValueChange={(days) => set({ days })}
          onBlur={leave('days')}
          min={1}
          max={CRM_RULE_MAX_DAYS}
          required
          aria-invalid={daysError !== undefined}
          aria-describedby={describedBy(`${id}-days`, false, daysError)}
        />
      </Row>

      {aboutCompanies && <StatusFilter id={`${id}-status`} value={form.companyStatus} onChange={(companyStatus) => set({ companyStatus })} />}
      {aboutDeals && <PipelineFilter id={`${id}-pipeline`} value={form.pipelineId} onChange={(pipelineId) => set({ pipelineId })} />}
      {(aboutDeals || isQuote) && (
        <Row id={`${id}-minAmount`} label={copy.minAmount} hint={copy.minAmountHint} error={amountError}>
          <NumberInput
            id={`${id}-minAmount`}
            value={form.minAmount}
            onValueChange={(minAmount) => set({ minAmount })}
            onBlur={leave('minAmount')}
            min={0}
            aria-invalid={amountError !== undefined}
            aria-describedby={describedBy(`${id}-minAmount`, true, amountError)}
          />
        </Row>
      )}

      <Preview form={form} name={defaultName} />

      <StepFields id={id} form={form} onChange={set} />

      <Row id={`${id}-name`} label={copy.name} hint={copy.nameHint} error={nameError}>
        <Input
          id={`${id}-name`}
          value={form.name ?? defaultName}
          onChange={(event) => set({ name: event.target.value })}
          onBlur={leave('name')}
          maxLength={80}
          required
          aria-invalid={nameError !== undefined}
          aria-describedby={describedBy(`${id}-name`, true, nameError)}
        />
      </Row>

      {failed && <InlineError>{failed}</InlineError>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          {copy.cancel}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? copy.saving : copy.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What the dialog is open for: a rule to edit, or a new one that starts with a trigger. */
export type RuleEdit = { rule: CrmSignalRule } | { start: CrmRuleTrigger };

/** Adds or edits one of the workspace's own rules for the Inbox. */
export function RuleDialog({ edit, onClose }: Readonly<{ edit: RuleEdit | null; onClose: () => void }>) {
  const copy = useI18n().t.crmInboxRules.settings;
  const rule = edit && 'rule' in edit ? edit.rule : null;
  return (
    <Dialog open={edit !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? copy.edit : copy.add}</DialogTitle>
          <DialogDescription>{copy.addDescription}</DialogDescription>
        </DialogHeader>
        {edit && <RuleFormFields rule={rule} start={'start' in edit ? edit.start : edit.rule.trigger} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
