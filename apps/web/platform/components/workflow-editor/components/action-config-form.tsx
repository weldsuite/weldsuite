
import { useState, useRef, useCallback, useId, type ComponentType, type ReactNode } from 'react';
import { useCustomFields } from '@/hooks/use-custom-fields';
import { usePipelines, usePipelineStages } from '@/hooks/queries/use-pipelines-queries';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { useCustomerStatusOptions } from '@/hooks/queries/use-weldcrm-customer-statuses';
import { AiUnavailable } from '@/components/ai/ai-unavailable';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Button } from '@weldsuite/ui/components/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { Slider } from '@weldsuite/ui/components/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Badge } from '@weldsuite/ui/components/badge';
import { MemberPickRow, type PickableMember } from './member-pick-row';
import {
  Info,
  Plus,
  X,
  ChevronsUpDown,
  Hash,
  Lock,
  Github,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@weldsuite/ui/components/tooltip';
import { VariableInput } from './localized-variable-input';
import { BoundSubscribeForm, BoundUnsubscribeForm } from './bound-action-forms';
import { MergeCommentForm, MergeCreateIssueForm, MergeUpdateFindingForm, MergeUpdateIssueForm } from './merge-action-forms';
import { FormFieldIdProvider, useFormFieldId, useTriggerRecordFields } from '../lib/editor-field-context';
import type { VariableGroup } from '@weldsuite/ui/components/workflow-canvas/parts/variable-picker';
import { EntityTypeSelect } from '@weldsuite/ui/components/workflow-canvas/parts/entity-type-select';
import { FieldBuilder } from '@weldsuite/ui/components/workflow-canvas/parts/field-builder';
import { FilterBuilder, type FilterCondition } from '@weldsuite/ui/components/workflow-canvas/parts/filter-builder';
import { formatRequestBody, parseRequestBody } from '../lib/request-body';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useAiModelOptions } from '@/hooks/queries/use-ai-settings-queries';
import { AiMetaBadge } from '@/components/ai/ai-meta-badge';
import { useChannels } from '@/hooks/queries/use-weldchat-queries';
import { IntegrationSettingsLink } from '@/app/settings/integrations/workflow/integration-settings-link';
import {
  useWorkflowIntegrations,
  useSlackChannels,
  useGithubRepos,
  useGoogleSpreadsheet,
  useGoogleCalendars,
} from '@/hooks/queries/use-workflow-integration-queries';

// Types for context data
interface EmailAccountOption {
  id: string;
  email: string;
  displayName?: string;
}

interface WorkflowStep {
  id: string;
  name: string;
  type: string;
}

interface WorkflowVariable {
  name: string;
  type?: string;
}

type WorkspaceMember = PickableMember;

/** Props shared by the step forms that offer workflow variables. */
type StepFormProps = Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
}>;

type VariableStepFormProps = StepFormProps &
  Readonly<{
    extraVariableGroups?: VariableGroup[];
    excludeGroups?: string[];
  }>;

interface ActionConfigFormProps {
  actionType: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  // Context data for enhanced forms
  emailAccounts?: EmailAccountOption[];
  workspaceMembers?: WorkspaceMember[];
  workflowSteps?: WorkflowStep[];
  currentStepIndex?: number;
  workflowVariables?: WorkflowVariable[];
  triggerType?: string;
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
  /** Placeholder of the Condition step's field input (defaults to a trigger variable). */
  conditionFieldPlaceholder?: string;
}

// Header rows have no id; give each row object a stable render key so
// removing a row doesn't shift input state onto its neighbour.
const headerRowKeys = new WeakMap<object, string>();
let headerRowKeySeq = 0;

function getHeaderRowKey(row: object): string {
  let key = headerRowKeys.get(row);
  if (!key) {
    headerRowKeySeq += 1;
    key = `header-${headerRowKeySeq}`;
    headerRowKeys.set(row, key);
  }
  return key;
}

// Field wrapper with label and description
function FormField({
  label,
  description,
  required,
  children,
}: Readonly<{
  label: string;
  description?: string;
  required?: boolean;
  children: React.ReactNode;
}>) {
  // Handed to the field's control through context (see localized-variable-input),
  // so clicking the label focuses it and screen readers announce a named field.
  const fieldId = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={fieldId} className="flex items-center gap-1 text-xs">
        {label}
        {required && <span className="text-red-500">*</span>}
        {description && (
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label={description} className="size-4 text-muted-foreground hover:text-foreground">
                  <Info className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-[200px]">
                <p className="text-xs">{description}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </Label>
      <FormFieldIdProvider value={fieldId}>{children}</FormFieldIdProvider>
    </div>
  );
}

// ============================================================================
// Set Attribute Form — set_contact_attribute / set_conversation_attribute
//
// Replaces the raw-JSON fallback for these two steps with a picker over the
// custom field definitions for the entity (plus, for contacts, the built-in
// direct fields the handler maps to real `people` columns). Stores
// `config.attribute` = slug/field name and `config.value`.
// ============================================================================

/** Built-in contact fields the set_contact_attribute handler writes to real
 *  people columns (must mirror DIRECT_FIELDS in the worker handler). */
const CONTACT_DIRECT_FIELDS = ['firstName', 'lastName', 'fullName', 'email', 'phone', 'company'];

function SetAttributeForm({
  config,
  onChange,
  entityType,
  acf,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  entityType: 'person' | 'conversation';
  acf: {
    attribute: string;
    attributeDesc: string;
    attributeValue: string;
    attributeValueDesc: string;
    attributeValuePlaceholder: string;
    /** Not actually in the `actionConfigForm` translation bag today; falls back to blank. */
    loading?: string;
    noAttributeDefinitions: string;
    selectAttribute: string;
    selectValue: string;
  };
}>) {
  const { data: definitions = [], isLoading } = useCustomFields(entityType);
  const current: string = (config.attribute as string | undefined) ?? '';

  // Options: built-in direct fields (contacts only) + custom field slugs. If the
  // saved step carries an attribute not in either list (a legacy free-text
  // value), surface it too so it stays selected and visible.
  const directFields = entityType === 'person' ? CONTACT_DIRECT_FIELDS : [];
  const defSlugs = definitions.map((d) => d.slug);
  const known = new Set<string>([...directFields, ...defSlugs]);
  const legacy = current && !known.has(current) ? [current] : [];

  const selectedDef = definitions.find((d) => d.slug === current);

  let valueInput: ReactNode;
  if (selectedDef?.fieldType === 'boolean') {
    valueInput = (
      <Select
        value={String((config.value as string | undefined) ?? '')}
        onValueChange={(value) => onChange({ ...config, value: value === 'true' })}
      >
        <SelectTrigger>
          <SelectValue placeholder={acf.selectValue} />
        </SelectTrigger>
        <SelectContent>
          {/* i18n-ignore: literal value, not copy */}
          <SelectItem value="true">true</SelectItem>
          {/* i18n-ignore: literal value, not copy */}
          <SelectItem value="false">false</SelectItem>
        </SelectContent>
      </Select>
    );
  } else if (selectedDef?.fieldType === 'single_select' && (selectedDef.options?.length ?? 0) > 0) {
    valueInput = (
      <Select
        value={(config.value as string | undefined) ?? undefined}
        onValueChange={(value) => onChange({ ...config, value })}
      >
        <SelectTrigger>
          <SelectValue placeholder={acf.selectValue} />
        </SelectTrigger>
        <SelectContent>
          {selectedDef.options!.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else {
    valueInput = (
      <Input
        value={(config.value as string | undefined) ?? ''}
        onChange={(e) => onChange({ ...config, value: e.target.value })}
        placeholder={acf.attributeValuePlaceholder}
      />
    );
  }

  return (
    <>
      <FormField label={acf.attribute} required description={acf.attributeDesc}>
        <Select
          value={current || undefined}
          onValueChange={(value) => onChange({ ...config, attribute: value })}
        >
          <SelectTrigger>
            <SelectValue placeholder={isLoading ? acf.loading : acf.selectAttribute} />
          </SelectTrigger>
          <SelectContent>
            {directFields.length > 0 &&
              directFields.map((f) => (
                <SelectItem key={`direct:${f}`} value={f}>
                  {f}
                </SelectItem>
              ))}
            {definitions.map((d) => (
              <SelectItem key={d.id} value={d.slug}>
                {d.name}
              </SelectItem>
            ))}
            {legacy.map((v) => (
              <SelectItem key={`legacy:${v}`} value={v}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!isLoading && definitions.length === 0 && directFields.length === 0 && (
          <p className="text-xs text-muted-foreground">{acf.noAttributeDefinitions}</p>
        )}
      </FormField>

      <FormField label={acf.attributeValue} description={acf.attributeValueDesc}>
        {valueInput}
      </FormField>
    </>
  );
}

// ============================================================================
// Send Email Form - With email account dropdown
// ============================================================================
function SendEmailForm({
  config,
  onChange,
  emailAccounts = [],
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  emailAccounts?: EmailAccountOption[];
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const htmlBodyRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  // The shared placeholder greets `{{contact.firstName}}`, which only exists
  // where the host adds contact variables (CRM sequences). Elsewhere, greet the
  // trigger record's first name when it has one, or nobody.
  const recordFields = useTriggerRecordFields();
  let greeting = '';
  if (extraVariableGroups?.length) greeting = '{{contact.firstName}}';
  else if (recordFields?.some((field) => field.path === 'firstName')) greeting = '{{trigger.record.firstName}}';
  const bodyPlaceholder = (text: string) =>
    greeting ? text.replace('{{contact.firstName}}', greeting) : text.replace(' {{contact.firstName}}', '');

  const wrapSelection = useCallback((tag: string, attr?: string) => {
    const el = htmlBodyRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const text = (config.body as string | undefined) || '';
    const selected = text.substring(start, end);
    const openTag = attr ? `<${tag} ${attr}>` : `<${tag}>`;
    const closeTag = `</${tag}>`;
    const wrapped = `${openTag}${selected}${closeTag}`;
    const newValue = text.substring(0, start) + wrapped + text.substring(end);
    onChange({ ...config, body: newValue, isHtml: true });
    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + wrapped.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }, [config, onChange]);

  const insertAtCursor = useCallback((html: string) => {
    const el = htmlBodyRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const text = (config.body as string | undefined) || '';
    const newValue = text.substring(0, start) + html + text.substring(start);
    onChange({ ...config, body: newValue, isHtml: true });
    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + html.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }, [config, onChange]);

  return (
    <div className="space-y-4">
      <FormField label={acf.fromAccount} description={acf.fromAccountDesc}>
        <Select
          value={(config.from as string | undefined) || '__default__'}
          onValueChange={(value) => onChange({ ...config, from: value === '__default__' ? undefined : value })}
        >
          <SelectTrigger>
            <SelectValue placeholder={acf.useDefaultAccount} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__default__">{acf.useDefaultAccount}</SelectItem>
            {emailAccounts.map((acc) => (
              <SelectItem key={acc.id} value={acc.id}>
                {acc.displayName ? `${acc.displayName} (${acc.email})` : acc.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={acf.to} required>
        <VariableInput
          value={(config.to as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, to: v })}
          placeholder={st('sweep.weldflow.actionConfig.recipientEmailPlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.subject} required>
        <VariableInput
          value={(config.subject as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, subject: v })}
          placeholder={st('sweep.weldflow.actionConfig.emailSubjectPlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.body} required>
        <Tabs defaultValue="html" className="w-full">
          <TabsList className="h-8">
            <TabsTrigger value="html" className="text-xs h-7">{st('sweep.weldflow.actionConfig.htmlTab')}</TabsTrigger>
            <TabsTrigger value="plain" className="text-xs h-7">{st('sweep.weldflow.actionConfig.plainTextTab')}</TabsTrigger>
          </TabsList>
          <TabsContent value="html" className="mt-2">
            <div className="rounded-md border border-input overflow-hidden">
              <VariableInput
                value={(config.body as string | undefined) || ''}
                onChange={(v) => onChange({ ...config, body: v, isHtml: true })}
                placeholder={bodyPlaceholder(st('sweep.weldflow.actionConfig.emailHtmlBodyPlaceholder'))}
                multiline
                rows={6}
                className="border-0 rounded-none focus-visible:ring-0 focus-visible:ring-offset-0"
                triggerType={triggerType}
                steps={steps}
                workflowVariables={workflowVariables}
                extraVariableGroups={extraVariableGroups}
                excludeGroups={excludeGroups}
                inputRef={htmlBodyRef}
              />
              <div className="px-3 py-2 border-t border-border flex items-center gap-1 bg-background">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => wrapSelection('strong')}
                  onMouseDown={(e) => e.preventDefault()}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-accent rounded-md"
                  title={st('sweep.weldflow.actionConfig.bold')}
                >
                  <svg className="h-3.5 w-3.5 text-gray-500 dark:text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" />
                    <path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" />
                  </svg>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => wrapSelection('em')}
                  onMouseDown={(e) => e.preventDefault()}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-accent rounded-md"
                  title={st('sweep.weldflow.actionConfig.italic')}
                >
                  <svg className="h-3.5 w-3.5 text-gray-500 dark:text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="19" y1="4" x2="10" y2="4" />
                    <line x1="14" y1="20" x2="5" y2="20" />
                    <line x1="15" y1="4" x2="9" y2="20" />
                  </svg>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => wrapSelection('u')}
                  onMouseDown={(e) => e.preventDefault()}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-accent rounded-md"
                  title={st('sweep.weldflow.actionConfig.underline')}
                >
                  <svg className="h-3.5 w-3.5 text-gray-500 dark:text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M6 3v7a6 6 0 0 0 6 6 6 6 0 0 0 6-6V3" />
                    <line x1="4" y1="21" x2="20" y2="21" />
                  </svg>
                </Button>
                <div className="w-px h-4 bg-gray-200 dark:bg-border mx-1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => insertAtCursor('<ul>\n  <li></li>\n</ul>')}
                  onMouseDown={(e) => e.preventDefault()}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-accent rounded-md"
                  title={st('sweep.weldflow.actionConfig.bulletList')}
                >
                  <svg className="h-3.5 w-3.5 text-gray-500 dark:text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="8" y1="6" x2="21" y2="6" />
                    <line x1="8" y1="12" x2="21" y2="12" />
                    <line x1="8" y1="18" x2="21" y2="18" />
                    <circle cx="4" cy="6" r="1" fill="currentColor" />
                    <circle cx="4" cy="12" r="1" fill="currentColor" />
                    <circle cx="4" cy="18" r="1" fill="currentColor" />
                  </svg>
                </Button>
                <div className="w-px h-4 bg-gray-200 dark:bg-border mx-1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    const url = prompt(st('sweep.weldflow.actionConfig.enterUrlPrompt'));
                    if (url) wrapSelection('a', `href="${url}"`);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-accent rounded-md"
                  title={st('sweep.weldflow.actionConfig.insertLink')}
                >
                  <svg className="h-3.5 w-3.5 text-gray-500 dark:text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                </Button>
              </div>
            </div>
          </TabsContent>
          <TabsContent value="plain" className="mt-2">
            <VariableInput
              value={(config.body as string | undefined) || ''}
              onChange={(v) => onChange({ ...config, body: v, isHtml: false })}
              placeholder={bodyPlaceholder(st('sweep.weldflow.actionConfig.emailPlainBodyPlaceholder'))}
              multiline
              rows={6}
              triggerType={triggerType}
              steps={steps}
              workflowVariables={workflowVariables}
              extraVariableGroups={extraVariableGroups}
              excludeGroups={excludeGroups}
            />
          </TabsContent>
        </Tabs>
      </FormField>

      <FormField label={acf.cc}>
        <VariableInput
          value={(config.cc as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, cc: v })}
          placeholder={st('sweep.weldflow.actionConfig.ccPlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.bcc}>
        <VariableInput
          value={(config.bcc as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, bcc: v })}
          placeholder={st('sweep.weldflow.actionConfig.bccPlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.includeSignature} description={acf.includeSignatureDesc}>
        <Switch
          checked={config.includeSignature === true}
          onCheckedChange={(checked) => onChange({ ...config, includeSignature: checked })}
          aria-label={acf.includeSignature}
          data-testid="send-email-include-signature"
        />
      </FormField>
    </div>
  );
}

// ============================================================================
// HTTP Request Form
// ============================================================================
function HttpRequestForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const [headers, setHeaders] = useState<Array<{ key: string; value: string }>>(
    config.headers ? Object.entries(config.headers).map(([key, value]) => ({ key, value: String(value) })) : []
  );

  // Kept as typed: text rendered back from the parsed body was reformatted,
  // with the cursor thrown to the end, whenever it became valid JSON.
  const [bodyText, setBodyText] = useState(() => formatRequestBody(config.body));

  const updateHeaders = (newHeaders: Array<{ key: string; value: string }>) => {
    setHeaders(newHeaders);
    const headersObj = newHeaders.reduce((acc, h) => {
      if (h.key) acc[h.key] = h.value;
      return acc;
    }, {} as Record<string, string>);
    onChange({ ...config, headers: headersObj });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.url} required>
        <VariableInput
          value={(config.url as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, url: v })}
          placeholder={st('sweep.weldflow.actionConfig.httpUrlPlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.method} required>
        <Select
          value={(config.method as string | undefined) || 'GET'}
          onValueChange={(value) => onChange({ ...config, method: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="GET">GET</SelectItem>
            <SelectItem value="POST">POST</SelectItem>
            <SelectItem value="PUT">PUT</SelectItem>
            <SelectItem value="PATCH">PATCH</SelectItem>
            {/* i18n-ignore: literal value, not copy */}
            <SelectItem value="DELETE">DELETE</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={acf.headers}>
        <div className="space-y-2">
          {headers.map((header, index) => (
            <div key={getHeaderRowKey(header)} className="flex gap-2">
              <Input
                value={header.key}
                onChange={(e) => {
                  const newHeaders = [...headers];
                  newHeaders[index].key = e.target.value;
                  updateHeaders(newHeaders);
                }}
                placeholder={acf.headerName}
                className="flex-1"
              />
              <Input
                value={header.value}
                onChange={(e) => {
                  const newHeaders = [...headers];
                  newHeaders[index].value = e.target.value;
                  updateHeaders(newHeaders);
                }}
                placeholder={acf.headerValue}
                className="flex-1"
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => updateHeaders(headers.filter((_, i) => i !== index))}
                aria-label={t.common.actions.remove}
                className="h-9 px-2"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => updateHeaders([...headers, { key: '', value: '' }])}
            className="w-full"
          >
            <Plus className="h-4 w-4 mr-0.5" />
            {acf.addHeader}
          </Button>
        </div>
      </FormField>

      {['POST', 'PUT', 'PATCH'].includes(config.method as string) && (
        <FormField label={acf.requestBody}>
          <VariableInput
            value={bodyText}
            onChange={(v) => {
              setBodyText(v);
              onChange({ ...config, body: parseRequestBody(v) });
            }}
            // i18n-ignore: format sample
            placeholder='{"key": "value"}'
            multiline
            rows={6}
            triggerType={triggerType}
            steps={steps}
            workflowVariables={workflowVariables}
          />
        </FormField>
      )}

      <FormField label={acf.contentType}>
        <Select
          value={(config.contentType as string | undefined) || 'application/json'}
          onValueChange={(value) => onChange({ ...config, contentType: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="application/json">application/json</SelectItem>
            <SelectItem value="application/x-www-form-urlencoded">application/x-www-form-urlencoded</SelectItem>
            <SelectItem value="multipart/form-data">multipart/form-data</SelectItem>
            <SelectItem value="text/plain">text/plain</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}

// ============================================================================
// Condition Form - With step dropdowns
// ============================================================================
function ConditionForm({
  config,
  onChange,
  workflowSteps = [],
  currentStepIndex = 0,
  triggerType,
  workflowVariables = [],
  fieldPlaceholder = '{{trigger.data.status}}',
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  workflowSteps?: WorkflowStep[];
  currentStepIndex?: number;
  triggerType?: string;
  workflowVariables?: WorkflowVariable[];
  fieldPlaceholder?: string;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const previousSteps = workflowSteps.slice(0, currentStepIndex);

  return (
    <div className="space-y-4">
      <FormField label={acf.fieldToCheck} required description={acf.fieldToCheckDesc}>
        <VariableInput
          value={(config.field as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, field: v })}
          placeholder={fieldPlaceholder}
          triggerType={triggerType}
          steps={previousSteps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.operator} required>
        <Select
          value={(config.operator as string | undefined) || 'eq'}
          onValueChange={(value) => onChange({ ...config, operator: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="eq">{acf.operators.eq}</SelectItem>
            <SelectItem value="ne">{acf.operators.ne}</SelectItem>
            <SelectItem value="gt">{acf.operators.gt}</SelectItem>
            <SelectItem value="gte">{acf.operators.gte}</SelectItem>
            <SelectItem value="lt">{acf.operators.lt}</SelectItem>
            <SelectItem value="lte">{acf.operators.lte}</SelectItem>
            <SelectItem value="contains">{acf.operators.contains}</SelectItem>
            <SelectItem value="startswith">{acf.operators.startswith}</SelectItem>
            <SelectItem value="endswith">{acf.operators.endswith}</SelectItem>
            <SelectItem value="isEmpty">{acf.operators.isEmpty}</SelectItem>
            <SelectItem value="isNotEmpty">{acf.operators.isNotEmpty}</SelectItem>
            <SelectItem value="in">{acf.operators.in}</SelectItem>
            <SelectItem value="regex">{acf.operators.regex}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      {!['isEmpty', 'isNotEmpty'].includes(config.operator as string) && (
        <FormField label={acf.value} required description={acf.valueDesc}>
          <VariableInput
            value={(config.value as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, value: v })}
            placeholder={st('sweep.weldflow.actionConfig.expectedValuePlaceholder')}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        </FormField>
      )}

      <div className="bg-blue-50 dark:bg-blue-950/30 rounded-lg p-3 flex items-start gap-2">
        <Info className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
        <p className="text-xs text-blue-700 dark:text-blue-300">{acf.conditionBranchesHint}</p>
      </div>
    </div>
  );
}

// ============================================================================
// Delay Form
// ============================================================================
// Offered for a workflow-created customer when the workspace's own statuses
// can't be read (no CRM access). The server defaults to `active`, or the
// workspace's first status once `active` is deleted
// (rust/modules/connect/src/workflow_actions.rs).
const FALLBACK_CUSTOMER_STATUSES = ['active', 'prospect', 'inactive'] as const;

function CreateCustomerForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  // The workspace's company statuses, renamed and custom ones included.
  const { options: workspaceStatuses } = useCustomerStatusOptions();
  const statusOptions =
    workspaceStatuses.length > 0
      ? workspaceStatuses.map((o) => ({ value: o.value, label: o.label }))
      : FALLBACK_CUSTOMER_STATUSES.map((value) => ({ value, label: acf.customerStatuses[value] }));
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const textField = (key: 'name' | 'email' | 'phone' | 'website', label: string, required = false, description?: string) => (
    <FormField label={label} required={required} description={description}>
      <VariableInput
        value={(config[key] as string | undefined) || ''}
        onChange={(v) => onChange({ ...config, [key]: v })}
        placeholder={acf.customerPlaceholders[key]}
        {...variableProps}
      />
    </FormField>
  );

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{acf.customerVariablesHint}</p>
      {textField('name', acf.customerName, true, acf.customerNameDesc)}
      {textField('email', acf.customerEmail)}
      {textField('phone', acf.customerPhone)}
      {textField('website', acf.customerWebsite)}

      <FormField label={acf.customerNotes}>
        <VariableInput
          value={(config.notes as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, notes: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>

      <FormField label={acf.customerStatus} description={acf.customerStatusDesc}>
        <Select
          value={(config.status as string | undefined) || 'active'}
          onValueChange={(value) => onChange({ ...config, status: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {statusOptions.map((status) => (
              <SelectItem key={status.value} value={status.value}>
                {status.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={acf.skipIfEmailExists} description={acf.skipIfEmailExistsDesc}>
        <Switch
          checked={config.skipIfEmailExists !== false}
          onCheckedChange={(checked) => onChange({ ...config, skipIfEmailExists: checked })}
        />
      </FormField>
    </div>
  );
}

type ContactTextField = 'firstName' | 'lastName' | 'email' | 'phone' | 'title' | 'companyId' | 'tags';

/**
 * create_contact / update_contact. The engine sends only filled-in fields,
 * so on update an empty field leaves the contact's value as it is.
 */
function ContactForm({
  config,
  onChange,
  isUpdate = false,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  isUpdate?: boolean;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.contactFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const textField = (key: ContactTextField, description?: string) => (
    <FormField key={key} label={cf.labels[key]} description={description}>
      <VariableInput
        value={(config[key] as string | undefined) || ''}
        onChange={(v) => onChange({ ...config, [key]: v })}
        placeholder={cf.placeholders[key]}
        {...variableProps}
      />
    </FormField>
  );

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{isUpdate ? cf.updateHint : acf.customerVariablesHint}</p>
      {isUpdate && (
        <FormField label={cf.contactToUpdate} required description={cf.contactToUpdateDesc}>
          <VariableInput
            value={(config.contactId as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, contactId: v })}
            placeholder="{{trigger.record.id}}"
            {...variableProps}
          />
        </FormField>
      )}
      {textField('firstName')}
      {textField('lastName')}
      {textField('email', isUpdate ? undefined : cf.nameOrEmailDesc)}
      {textField('phone')}
      {textField('title')}
      {!isUpdate && textField('companyId', cf.companyIdDesc)}
      {textField('tags', cf.tagsDesc)}

      <FormField label={cf.labels.notes}>
        <VariableInput
          value={(config.notes as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, notes: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>

      {!isUpdate && (
        <FormField label={cf.skipIfEmailExists} description={cf.skipIfEmailExistsDesc}>
          <Switch
            checked={config.skipIfEmailExists !== false}
            onCheckedChange={(checked) => onChange({ ...config, skipIfEmailExists: checked })}
          />
        </FormField>
      )}
      <p className="text-xs text-muted-foreground">{cf.ownerPermissionHint}</p>
    </div>
  );
}

type LeadTextField = 'firstName' | 'lastName' | 'email' | 'companyName' | 'title' | 'phone' | 'mobile' | 'website';

/** create_lead. A lead always needs an email (the CRM create route requires one). */
function LeadForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const lf = acf.leadFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const textField = (key: LeadTextField, required = false, description?: string) => (
    <FormField key={key} label={lf.labels[key]} required={required} description={description}>
      <VariableInput
        value={(config[key] as string | undefined) || ''}
        onChange={(v) => onChange({ ...config, [key]: v })}
        placeholder={lf.placeholders[key]}
        {...variableProps}
      />
    </FormField>
  );

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{acf.customerVariablesHint}</p>
      {textField('firstName')}
      {textField('lastName')}
      {textField('email', true, lf.emailDesc)}
      {textField('companyName')}
      {textField('title')}
      {textField('phone')}
      {textField('mobile')}
      {textField('website')}

      <FormField label={lf.labels.source}>
        <VariableInput
          value={(config.source as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, source: v })}
          placeholder={lf.placeholders.source}
          {...variableProps}
        />
      </FormField>

      <FormField label={lf.labels.notes}>
        <VariableInput
          value={(config.notes as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, notes: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{lf.ownerPermissionHint}</p>
    </div>
  );
}

/**
 * Pipeline + stage picker shared by `create_deal` and `move_deal_stage`.
 * Backed by the real pipelines/pipeline-stages queries (the same ones the
 * pipeline board uses) rather than a free-text id, since pipeline/stage ids
 * aren't something a workflow author would otherwise know.
 */
function PipelineStagePicker({
  pipeline,
  stageId,
  onPipelineChange,
  onStageChange,
  labels,
}: Readonly<{
  pipeline: string | undefined;
  stageId: string | undefined;
  /** Has to clear the stage in the same change: a stage belongs to one pipeline. */
  onPipelineChange: (pipeline: string) => void;
  onStageChange: (stageId: string | undefined) => void;
  labels: { pipeline: string; stage: string; selectPipeline: string; selectStage: string; noStages: string };
}>) {
  const { data: pipelinesRes, isLoading: loadingPipelines } = usePipelines();
  const pipelines = pipelinesRes?.data ?? [];
  const { data: stagesRes, isLoading: loadingStages } = usePipelineStages(pipeline);
  const stages = (stagesRes?.data ?? []).slice().sort((a, b) => a.position - b.position);

  return (
    <>
      <FormField label={labels.pipeline}>
        <Select
          value={pipeline || undefined}
          onValueChange={onPipelineChange}
          disabled={loadingPipelines}
        >
          <SelectTrigger>
            <SelectValue placeholder={labels.selectPipeline} />
          </SelectTrigger>
          <SelectContent>
            {pipelines.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label={labels.stage}>
        <Select
          value={stageId || undefined}
          onValueChange={(value) => onStageChange(value)}
          disabled={!pipeline || loadingStages || stages.length === 0}
        >
          <SelectTrigger>
            <SelectValue placeholder={stages.length > 0 ? labels.selectStage : labels.noStages} />
          </SelectTrigger>
          <SelectContent>
            {stages.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </>
  );
}

/** create_deal — creates a CRM opportunity. */
function DealForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const df = acf.dealFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{acf.customerVariablesHint}</p>
      <FormField label={df.labels.name} required>
        <VariableInput
          value={(config.name as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, name: v })}
          placeholder={df.placeholders.name}
          {...variableProps}
        />
      </FormField>
      <FormField label={df.labels.customerId} required description={df.customerIdDesc}>
        <VariableInput
          value={(config.customerId as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, customerId: v })}
          placeholder={df.placeholders.customerId}
          {...variableProps}
        />
      </FormField>
      <FormField label={df.labels.description}>
        <VariableInput
          value={(config.description as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, description: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label={df.labels.amount}>
          <VariableInput
            value={(config.amount as string | undefined) ?? ''}
            onChange={(v) => onChange({ ...config, amount: v })}
            placeholder={df.placeholders.amount}
            {...variableProps}
          />
        </FormField>
        <FormField label={df.labels.currency}>
          <VariableInput
            value={(config.currency as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, currency: v })}
            placeholder={df.placeholders.currency}
            {...variableProps}
          />
        </FormField>
      </div>
      <PipelineStagePicker
        pipeline={config.pipeline as string | undefined}
        stageId={config.stageId as string | undefined}
        onPipelineChange={(pipeline) => onChange({ ...config, pipeline, stageId: undefined })}
        onStageChange={(stageId) => onChange({ ...config, stageId })}
        labels={{
          pipeline: df.labels.pipeline,
          stage: df.labels.stage,
          selectPipeline: df.selectPipeline,
          selectStage: df.selectStage,
          noStages: df.noStages,
        }}
      />
      <FormField label={df.labels.closeDate} description={df.closeDateDesc}>
        <VariableInput
          value={(config.closeDate as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, closeDate: v })}
          placeholder="{{trigger.record.closeDate}}"
          {...variableProps}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{df.ownerPermissionHint}</p>
    </div>
  );
}

/** move_deal_stage — moves a deal onto a different pipeline stage. */
function MoveDealStageForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const mf = acf.moveDealStageFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  return (
    <div className="space-y-4">
      <FormField label={mf.labels.dealId} required description={mf.dealIdDesc}>
        <VariableInput
          value={(config.dealId as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, dealId: v })}
          placeholder="{{trigger.record.id}}"
          {...variableProps}
        />
      </FormField>
      <PipelineStagePicker
        pipeline={config.pipeline as string | undefined}
        stageId={config.stageId as string | undefined}
        onPipelineChange={(pipeline) => onChange({ ...config, pipeline, stageId: undefined })}
        onStageChange={(stageId) => onChange({ ...config, stageId })}
        labels={{
          pipeline: mf.labels.pipeline,
          stage: mf.labels.stage,
          selectPipeline: mf.selectPipeline,
          selectStage: mf.selectStage,
          noStages: mf.noStages,
        }}
      />
      <p className="text-xs text-muted-foreground">{mf.ownerPermissionHint}</p>
    </div>
  );
}

/** Activity types `log_activity` accepts — mirrors `activityType` in `@weldsuite/core-api-client/schemas/activities`. */
const ACTIVITY_TYPE_OPTIONS = [
  'note',
  'call',
  'email',
  'meeting',
  'task',
  'sms',
  'linkedin',
  'demo',
  'presentation',
] as const;

/** log_activity — logs a CRM activity against a contact/company/lead/deal. */
function LogActivityForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const af = acf.activityFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const linkField = (key: 'customerId' | 'contactId' | 'personId' | 'opportunityId') => (
    <FormField key={key} label={af.labels[key]}>
      <VariableInput
        value={(config[key] as string | undefined) || ''}
        onChange={(v) => onChange({ ...config, [key]: v })}
        placeholder={af.placeholders[key]}
        {...variableProps}
      />
    </FormField>
  );

  return (
    <div className="space-y-4">
      <FormField label={af.labels.type} required>
        <Select
          value={(config.type as string | undefined) || 'note'}
          onValueChange={(value) => onChange({ ...config, type: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ACTIVITY_TYPE_OPTIONS.map((type) => (
              <SelectItem key={type} value={type}>
                {af.types[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label={af.labels.subject} required>
        <VariableInput
          value={(config.subject as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, subject: v })}
          placeholder={af.placeholders.subject}
          {...variableProps}
        />
      </FormField>
      <FormField label={af.labels.description}>
        <VariableInput
          value={(config.description as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, description: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>
      <FormField label={af.labels.dueDate}>
        <VariableInput
          value={(config.dueDate as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, dueDate: v })}
          placeholder="{{trigger.record.dueDate}}"
          {...variableProps}
        />
      </FormField>
      {linkField('customerId')}
      {linkField('contactId')}
      {linkField('personId')}
      {linkField('opportunityId')}
      <p className="text-xs text-muted-foreground">{af.ownerPermissionHint}</p>
    </div>
  );
}

/**
 * post_chat_message. The run posts as the workflow itself (never the owner),
 * checked against the SAME two gates chat-api's human send route applies for
 * the owner: `channels:create` plus the owner's access to the channel
 * (public channels are open; a private channel/DM needs the owner to be a
 * member) — see apps/workers/connect-api/src/routes/internal-workflow-actions/index.ts.
 */
function PostChatMessageForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.postChatMessage;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const { data, isLoading } = useChannels();
  const channels = data?.data ?? [];
  const channelId = (config.channelId as string | undefined) || '';

  return (
    <div className="space-y-4">
      <FormField label={cf.channel} required description={cf.channelDesc}>
        <Select
          value={channelId}
          onValueChange={(value) => onChange({ ...config, channelId: value })}
          disabled={isLoading}
        >
          <SelectTrigger>
            <SelectValue placeholder={isLoading ? cf.loadingChannels : cf.selectChannel} />
          </SelectTrigger>
          <SelectContent>
            {channels.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                <span className="inline-flex items-center gap-1.5">
                  {channel.isPrivate ? (
                    <Lock className="h-3 w-3 text-muted-foreground" />
                  ) : (
                    <Hash className="h-3 w-3 text-muted-foreground" />
                  )}
                  {channel.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!isLoading && channels.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">{cf.noChannels}</p>
        )}
      </FormField>

      <FormField label={cf.message} required description={cf.messageDesc}>
        <VariableInput
          value={(config.message as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, message: v })}
          placeholder={cf.messagePlaceholder}
          multiline
          rows={4}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.mentions} description={cf.mentionsDesc}>
        <VariableInput
          value={(config.mentions as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, mentions: v })}
          placeholder={cf.mentionsPlaceholder}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{cf.ownerPermissionHint}</p>
    </div>
  );
}

/**
 * slack.post_message — the first third-party provider step (reference for
 * Google/GitHub; see "Provider pattern" in weldsuite-documentation/plans/weldconnect.md).
 * Connection picker only shown when more than one Slack workspace is
 * connected; the channel picker loads from the chosen connection
 * (conversations.list via connect-api) and is disabled until one is chosen.
 */
function SlackPostMessageForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.slackPostMessage;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  const { data: connectionsData, isLoading: connectionsLoading } = useWorkflowIntegrations({
    type: 'slack',
    status: 'connected',
    limit: 100,
  });
  const connections = connectionsData?.data ?? [];
  const configuredIntegrationId = (config.integrationId as string | undefined) || '';
  // Nothing chosen yet: fall back to the only (or first) connection so the
  // channel picker can load immediately, without writing it into config —
  // the engine applies the exact same default at run time when omitted
  // (resolveIntegration, workflow-worker/src/engine/integrations.ts).
  const effectiveIntegrationId = configuredIntegrationId || connections[0]?.id || '';

  const { data: channelsData, isLoading: channelsLoading } = useSlackChannels(
    effectiveIntegrationId || undefined,
  );
  const channels = channelsData?.data ?? [];
  const channelId = (config.channel as string | undefined) || '';

  return (
    <div className="space-y-4">
      {!connectionsLoading && connections.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          <IntegrationSettingsLink provider="slack" className="underline underline-offset-2">
            {cf.noConnection}
          </IntegrationSettingsLink>
        </p>
      )}

      {connections.length > 1 && (
        <FormField label={cf.connection} required description={cf.connectionDesc}>
          <Select
            value={configuredIntegrationId || connections[0]?.id || ''}
            onValueChange={(value) => onChange({ ...config, integrationId: value, channel: '' })}
          >
            <SelectTrigger>
              <SelectValue placeholder={cf.selectConnection} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label={cf.channel} required description={cf.channelDesc}>
        <Select
          value={channelId}
          onValueChange={(value) => onChange({ ...config, channel: value })}
          disabled={channelsLoading || !effectiveIntegrationId}
        >
          <SelectTrigger>
            <SelectValue placeholder={channelsLoading ? cf.loadingChannels : cf.selectChannel} />
          </SelectTrigger>
          <SelectContent>
            {channels.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                <span className="inline-flex items-center gap-1.5">
                  {channel.isPrivate ? (
                    <Lock className="h-3 w-3 text-muted-foreground" />
                  ) : (
                    <Hash className="h-3 w-3 text-muted-foreground" />
                  )}
                  {channel.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!channelsLoading && effectiveIntegrationId && channels.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">{cf.noChannels}</p>
        )}
        <p className="text-xs text-muted-foreground mt-1">{cf.privateChannelHint}</p>
      </FormField>

      <FormField label={cf.message} required description={cf.messageDesc}>
        <VariableInput
          value={(config.text as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, text: v })}
          placeholder={cf.messagePlaceholder}
          multiline
          rows={4}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.threadTs} description={cf.threadTsDesc}>
        <VariableInput
          value={(config.threadTs as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, threadTs: v })}
          placeholder={cf.threadTsPlaceholder}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

/**
 * Shared repo picker + connection picker for the two `github.*` steps
 * (`app_installation` auth — reuses WeldFlow's existing GitHub App
 * installation, no OAuth connection picker in the usual sense, but the
 * workspace can still have more than one `workflow_integrations` row of type
 * `github` in principle, so the same "only shown when > 1" rule applies).
 */
function useGithubConnectionAndRepos(config: Record<string, unknown>) {
  const { data: connectionsData, isLoading: connectionsLoading } = useWorkflowIntegrations({
    type: 'github',
    status: 'connected',
    limit: 100,
  });
  const connections = connectionsData?.data ?? [];
  const configuredIntegrationId = (config.integrationId as string | undefined) || '';
  const effectiveIntegrationId = configuredIntegrationId || connections[0]?.id || '';

  const { data: reposData, isLoading: reposLoading } = useGithubRepos(effectiveIntegrationId || undefined);
  const repos = reposData?.data ?? [];

  return { connections, connectionsLoading, configuredIntegrationId, effectiveIntegrationId, repos, reposLoading };
}

function GithubRepoField({
  cf,
  config,
  onChange,
  connections,
  connectionsLoading,
  configuredIntegrationId,
  effectiveIntegrationId,
  repos,
  reposLoading,
}: Readonly<{
  cf: {
    noConnection: string;
    connection: string;
    connectionDesc: string;
    selectConnection: string;
    repo: string;
    repoDesc: string;
    selectRepo: string;
    loadingRepos: string;
    noRepos: string;
  };
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  connections: Array<{ id: string; name: string }>;
  connectionsLoading: boolean;
  configuredIntegrationId: string;
  effectiveIntegrationId: string;
  repos: Array<{ id: number; fullName: string; private: boolean }>;
  reposLoading: boolean;
}>) {
  const repoValue = (config.repo as string | undefined) || '';

  return (
    <>
      {!connectionsLoading && connections.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          <IntegrationSettingsLink provider="github" className="underline underline-offset-2">
            {cf.noConnection}
          </IntegrationSettingsLink>
        </p>
      )}

      {connections.length > 1 && (
        <FormField label={cf.connection} required description={cf.connectionDesc}>
          <Select
            value={configuredIntegrationId || connections[0]?.id || ''}
            onValueChange={(value) => onChange({ ...config, integrationId: value, repo: '' })}
          >
            <SelectTrigger>
              <SelectValue placeholder={cf.selectConnection} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label={cf.repo} required description={cf.repoDesc}>
        <Select
          value={repoValue}
          onValueChange={(value) => onChange({ ...config, repo: value })}
          disabled={reposLoading || !effectiveIntegrationId}
        >
          <SelectTrigger>
            <SelectValue placeholder={reposLoading ? cf.loadingRepos : cf.selectRepo} />
          </SelectTrigger>
          <SelectContent>
            {repos.map((repo) => (
              <SelectItem key={repo.id} value={repo.fullName}>
                <span className="inline-flex items-center gap-1.5">
                  {repo.private ? (
                    <Lock className="h-3 w-3 text-muted-foreground" />
                  ) : (
                    <Github className="h-3 w-3 text-muted-foreground" />
                  )}
                  {repo.fullName}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!reposLoading && effectiveIntegrationId && repos.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">{cf.noRepos}</p>
        )}
      </FormField>
    </>
  );
}

/** `github.create_issue` — repo picker + title/body/labels/assignees. */
function GithubCreateIssueForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.githubCreateIssue;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const gh = useGithubConnectionAndRepos(config);

  return (
    <div className="space-y-4">
      <GithubRepoField cf={cf} config={config} onChange={onChange} {...gh} />

      <FormField label={cf.title} required description={cf.titleDesc}>
        <VariableInput
          value={(config.title as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, title: v })}
          placeholder={cf.titlePlaceholder}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.body} description={cf.bodyDesc}>
        <VariableInput
          value={(config.body as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, body: v })}
          placeholder={cf.bodyPlaceholder}
          multiline
          rows={4}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.labels} description={cf.labelsDesc}>
        <VariableInput
          value={(config.labels as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, labels: v })}
          placeholder={cf.labelsPlaceholder}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.assignees} description={cf.assigneesDesc}>
        <VariableInput
          value={(config.assignees as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, assignees: v })}
          placeholder={cf.assigneesPlaceholder}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

/** `github.create_comment` — repo picker + issue/PR number + body. */
function GithubCreateCommentForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.githubCreateComment;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const gh = useGithubConnectionAndRepos(config);

  return (
    <div className="space-y-4">
      <GithubRepoField cf={cf} config={config} onChange={onChange} {...gh} />

      <FormField label={cf.issueNumber} required description={cf.issueNumberDesc}>
        <VariableInput
          value={(config.issueNumber as string | undefined) ?? (config.issueNumber != null ? String(config.issueNumber) : '')}
          onChange={(v) => onChange({ ...config, issueNumber: v })}
          placeholder={cf.issueNumberPlaceholder}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.body} required description={cf.bodyDesc}>
        <VariableInput
          value={(config.body as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, body: v })}
          placeholder={cf.bodyPlaceholder}
          multiline
          rows={4}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

// ============================================================================
// Google provider forms — google_sheets.append_row / update_row,
// gmail.send_email, google_calendar.create_event. Same shape as Slack's
// (SlackPostMessageForm above); see "Provider pattern" in
// weldsuite-documentation/plans/weldconnect.md. All three Google products share one OAuth app
// but connect as separate workflow_integrations rows, so each form queries
// `useWorkflowIntegrations({ type: '<product>', status: 'connected' })`
// independently.
// ============================================================================

/** A `{ "A": "...", "B": "..." }` column mapping, edited as a list of rows. */
function ColumnMappingEditor({
  value,
  onChange,
  labels,
  variableProps,
}: Readonly<{
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  labels: {
    column: string;
    columnPlaceholder: string;
    valuePlaceholder: string;
    addColumn: string;
    removeColumn: string;
  };
  variableProps: {
    triggerType?: string;
    steps?: WorkflowStep[];
    workflowVariables?: WorkflowVariable[];
    extraVariableGroups?: VariableGroup[];
    excludeGroups?: string[];
  };
}>) {
  const rows = Object.entries(value);

  function setRow(index: number, column: string, cellValue: string) {
    const next = [...rows];
    next[index] = [column, cellValue];
    onChange(Object.fromEntries(next.filter(([c]) => c.trim() !== '')));
  }

  function removeRow(index: number) {
    onChange(Object.fromEntries(rows.filter((_, i) => i !== index)));
  }

  return (
    <div className="space-y-2">
      {rows.length === 0 && (
        <div className="flex items-center gap-2">
          <Input
            className="w-16 uppercase"
            maxLength={2}
            placeholder={labels.columnPlaceholder}
            value=""
            onChange={(e) => setRow(0, e.target.value.toUpperCase(), '')}
          />
        </div>
      )}
      {rows.map(([column, cellValue], index) => (
        <div key={index} className="flex items-start gap-2">
          <Input
            className="w-16 uppercase"
            maxLength={2}
            placeholder={labels.columnPlaceholder}
            value={column}
            onChange={(e) => setRow(index, e.target.value.toUpperCase(), String(cellValue ?? ''))}
          />
          <div className="flex-1">
            <VariableInput
              value={String(cellValue ?? '')}
              onChange={(v) => setRow(index, column, v)}
              placeholder={labels.valuePlaceholder}
              {...variableProps}
            />
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={() => removeRow(index)} aria-label={labels.removeColumn}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange({ ...value, '': '' })}
      >
        <Plus className="h-3.5 w-3.5 mr-1" />
        {labels.addColumn}
      </Button>
    </div>
  );
}

interface GoogleSheetsRowLabels {
  connection: string;
  connectionDesc: string;
  selectConnection: string;
  noConnection: string;
  spreadsheet: string;
  spreadsheetDesc: string;
  spreadsheetPlaceholder: string;
  spreadsheetLoading: string;
  spreadsheetError: string;
  sheet: string;
  sheetDesc: string;
  selectSheet: string;
  columnMapping: string;
  columnMappingDesc: string;
  column: string;
  columnPlaceholder: string;
  valuePlaceholder: string;
  addColumn: string;
  removeColumn: string;
  targetMode: string;
  targetByRow: string;
  targetByLookup: string;
  rowNumber: string;
  rowNumberDesc: string;
  lookupColumn: string;
  lookupColumnDesc: string;
  lookupValue: string;
  lookupValueDesc: string;
  ownerHint: string;
}

/** Shared connection + spreadsheet + sheet-tab picker for both Sheets actions. */
function GoogleSheetsLocationFields({
  config,
  onChange,
  cf,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  cf: GoogleSheetsRowLabels;
}>) {
  const { data: connectionsData, isLoading: connectionsLoading } = useWorkflowIntegrations({
    type: 'google_sheets',
    status: 'connected',
    limit: 100,
  });
  const connections = connectionsData?.data ?? [];
  const configuredIntegrationId = (config.integrationId as string | undefined) || '';
  const effectiveIntegrationId = configuredIntegrationId || connections[0]?.id || '';

  // Resolved only once a value is present — no Drive scope is requested, so
  // the "picker" is paste-the-link-or-id, validated + turned into sheet tabs
  // by one connect-api call (services/workflow-integrations/google.ts).
  const spreadsheetInput = (config.spreadsheetId as string | undefined) || '';
  const { data: spreadsheetData, isLoading: spreadsheetLoading, isError: spreadsheetErrored } = useGoogleSpreadsheet(
    effectiveIntegrationId || undefined,
    spreadsheetInput || undefined,
  );
  const sheets = spreadsheetData?.data.sheets ?? [];
  const sheetName = (config.sheetName as string | undefined) || '';

  return (
    <>
      {!connectionsLoading && connections.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          <IntegrationSettingsLink provider="google_sheets" className="underline underline-offset-2">
            {cf.noConnection}
          </IntegrationSettingsLink>
        </p>
      )}
      {connections.length > 1 && (
        <FormField label={cf.connection} required description={cf.connectionDesc}>
          <Select
            value={configuredIntegrationId || connections[0]?.id || ''}
            onValueChange={(value) => onChange({ ...config, integrationId: value, spreadsheetId: '', sheetName: '' })}
          >
            <SelectTrigger>
              <SelectValue placeholder={cf.selectConnection} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label={cf.spreadsheet} required description={cf.spreadsheetDesc}>
        <Input
          value={spreadsheetInput}
          onChange={(e) => onChange({ ...config, spreadsheetId: e.target.value, sheetName: '' })}
          placeholder={cf.spreadsheetPlaceholder}
        />
        {spreadsheetLoading && <p className="text-xs text-muted-foreground mt-1">{cf.spreadsheetLoading}</p>}
        {spreadsheetErrored && <p className="text-xs text-destructive mt-1">{cf.spreadsheetError}</p>}
        {spreadsheetData && <p className="text-xs text-muted-foreground mt-1">{spreadsheetData.data.title}</p>}
      </FormField>

      <FormField label={cf.sheet} description={cf.sheetDesc}>
        {sheets.length > 0 ? (
          <Select value={sheetName || sheets[0]?.title} onValueChange={(value) => onChange({ ...config, sheetName: value })}>
            <SelectTrigger>
              <SelectValue placeholder={cf.selectSheet} />
            </SelectTrigger>
            <SelectContent>
              {sheets.map((s) => (
                <SelectItem key={s.sheetId} value={s.title}>
                  {s.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            value={sheetName}
            onChange={(e) => onChange({ ...config, sheetName: e.target.value })}
            // i18n-ignore: format sample
            placeholder="Sheet1"
          />
        )}
      </FormField>
    </>
  );
}

function GoogleSheetsAppendRowForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const cf = t.weldconnect.actionConfigForm.googleSheetsRow;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const columnMapping = (config.columnMapping as Record<string, unknown> | undefined) || {};

  return (
    <div className="space-y-4">
      <GoogleSheetsLocationFields config={config} onChange={onChange} cf={cf} />
      <FormField label={cf.columnMapping} required description={cf.columnMappingDesc}>
        <ColumnMappingEditor
          value={columnMapping}
          onChange={(next) => onChange({ ...config, columnMapping: next })}
          labels={cf}
          variableProps={variableProps}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

function GoogleSheetsUpdateRowForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const cf = t.weldconnect.actionConfigForm.googleSheetsRow;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const columnMapping = (config.columnMapping as Record<string, unknown> | undefined) || {};
  const targetMode = config.lookupColumn || config.lookupValue ? 'lookup' : 'row';

  return (
    <div className="space-y-4">
      <GoogleSheetsLocationFields config={config} onChange={onChange} cf={cf} />

      <FormField label={cf.targetMode}>
        <Select
          value={targetMode}
          onValueChange={(value) =>
            onChange(
              value === 'row'
                ? { ...config, lookupColumn: '', lookupValue: '' }
                : { ...config, rowNumber: '' },
            )
          }
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="row">{cf.targetByRow}</SelectItem>
            <SelectItem value="lookup">{cf.targetByLookup}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      {targetMode === 'row' ? (
        <FormField label={cf.rowNumber} required description={cf.rowNumberDesc}>
          <Input
            type="number"
            min={1}
            value={(config.rowNumber as string | number | undefined) ?? ''}
            onChange={(e) => onChange({ ...config, rowNumber: e.target.value })}
          />
        </FormField>
      ) : (
        <>
          <FormField label={cf.lookupColumn} required description={cf.lookupColumnDesc}>
            <Input
              className="w-20 uppercase"
              maxLength={2}
              value={(config.lookupColumn as string | undefined) || ''}
              onChange={(e) => onChange({ ...config, lookupColumn: e.target.value.toUpperCase() })}
              placeholder="A"
            />
          </FormField>
          <FormField label={cf.lookupValue} required description={cf.lookupValueDesc}>
            <VariableInput
              value={(config.lookupValue as string | undefined) || ''}
              onChange={(v) => onChange({ ...config, lookupValue: v })}
              {...variableProps}
            />
          </FormField>
        </>
      )}

      <FormField label={cf.columnMapping} required description={cf.columnMappingDesc}>
        <ColumnMappingEditor
          value={columnMapping}
          onChange={(next) => onChange({ ...config, columnMapping: next })}
          labels={cf}
          variableProps={variableProps}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

function GmailSendEmailForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const cf = t.weldconnect.actionConfigForm.gmailSendEmail;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  const { data: connectionsData, isLoading: connectionsLoading } = useWorkflowIntegrations({
    type: 'gmail',
    status: 'connected',
    limit: 100,
  });
  const connections = connectionsData?.data ?? [];
  const configuredIntegrationId = (config.integrationId as string | undefined) || '';
  const isHtml = config.isHtml !== false;

  return (
    <div className="space-y-4">
      {!connectionsLoading && connections.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          <IntegrationSettingsLink provider="gmail" className="underline underline-offset-2">
            {cf.noConnection}
          </IntegrationSettingsLink>
        </p>
      )}
      {connections.length > 1 && (
        <FormField label={cf.connection} required description={cf.connectionDesc}>
          <Select
            value={configuredIntegrationId || connections[0]?.id || ''}
            onValueChange={(value) => onChange({ ...config, integrationId: value })}
          >
            <SelectTrigger>
              <SelectValue placeholder={cf.selectConnection} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label={cf.to} required description={cf.toDesc}>
        <VariableInput
          value={(config.to as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, to: v })}
          placeholder={cf.toPlaceholder}
          {...variableProps}
        />
      </FormField>
      <FormField label={cf.cc}>
        <VariableInput
          value={(config.cc as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, cc: v })}
          {...variableProps}
        />
      </FormField>
      <FormField label={cf.bcc}>
        <VariableInput
          value={(config.bcc as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, bcc: v })}
          {...variableProps}
        />
      </FormField>
      <FormField label={cf.subject} required>
        <VariableInput
          value={(config.subject as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, subject: v })}
          {...variableProps}
        />
      </FormField>
      <FormField label={cf.body} required description={cf.bodyDesc}>
        <VariableInput
          value={(config.body as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, body: v })}
          multiline
          rows={6}
          {...variableProps}
        />
      </FormField>
      <div className="flex items-center gap-2">
        <Switch id="gmail-is-html" checked={isHtml} onCheckedChange={(checked) => onChange({ ...config, isHtml: checked })} />
        <Label htmlFor="gmail-is-html" className="text-xs">
          {cf.isHtml}
        </Label>
      </div>
      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

function GoogleCalendarCreateEventForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const cf = t.weldconnect.actionConfigForm.googleCalendarCreateEvent;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  const { data: connectionsData, isLoading: connectionsLoading } = useWorkflowIntegrations({
    type: 'google_calendar',
    status: 'connected',
    limit: 100,
  });
  const connections = connectionsData?.data ?? [];
  const configuredIntegrationId = (config.integrationId as string | undefined) || '';
  const effectiveIntegrationId = configuredIntegrationId || connections[0]?.id || '';

  const { data: calendarsData, isLoading: calendarsLoading } = useGoogleCalendars(effectiveIntegrationId || undefined);
  const calendars = calendarsData?.data ?? [];
  const calendarId = (config.calendarId as string | undefined) || '';

  return (
    <div className="space-y-4">
      {!connectionsLoading && connections.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          <IntegrationSettingsLink provider="google_calendar" className="underline underline-offset-2">
            {cf.noConnection}
          </IntegrationSettingsLink>
        </p>
      )}
      {connections.length > 1 && (
        <FormField label={cf.connection} required description={cf.connectionDesc}>
          <Select
            value={configuredIntegrationId || connections[0]?.id || ''}
            onValueChange={(value) => onChange({ ...config, integrationId: value, calendarId: '' })}
          >
            <SelectTrigger>
              <SelectValue placeholder={cf.selectConnection} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label={cf.calendar} description={cf.calendarDesc}>
        <Select
          value={calendarId || calendars.find((c) => c.primary)?.id || ''}
          onValueChange={(value) => onChange({ ...config, calendarId: value })}
          disabled={calendarsLoading || !effectiveIntegrationId}
        >
          <SelectTrigger>
            <SelectValue placeholder={calendarsLoading ? cf.loadingCalendars : cf.selectCalendar} />
          </SelectTrigger>
          <SelectContent>
            {calendars.map((cal) => (
              <SelectItem key={cal.id} value={cal.id}>
                {cal.summary}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!calendarsLoading && effectiveIntegrationId && calendars.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">{cf.noCalendars}</p>
        )}
      </FormField>

      <FormField label={cf.title} required>
        <VariableInput
          value={(config.summary as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, summary: v })}
          {...variableProps}
        />
      </FormField>

      <div className="grid grid-cols-2 gap-3">
        <FormField label={cf.start} required description={cf.startDesc}>
          <VariableInput
            value={(config.startDateTime as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, startDateTime: v })}
            placeholder={cf.startPlaceholder}
            {...variableProps}
          />
        </FormField>
        <FormField label={cf.end} required>
          <VariableInput
            value={(config.endDateTime as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, endDateTime: v })}
            {...variableProps}
          />
        </FormField>
      </div>

      <FormField label={cf.timeZone} description={cf.timeZoneDesc}>
        <VariableInput
          value={(config.timeZone as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, timeZone: v })}
          placeholder={cf.timeZonePlaceholder}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.description}>
        <VariableInput
          value={(config.description as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, description: v })}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.attendees} description={cf.attendeesDesc}>
        <VariableInput
          value={(config.attendees as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, attendees: v })}
          placeholder={cf.attendeesPlaceholder}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{cf.ownerHint}</p>
    </div>
  );
}

const TASK_PRIORITIES = ['critical', 'high', 'medium', 'low', 'none'] as const;
const TASK_DUE_DATE_QUICK_PICKS = ['today', 'tomorrow', 'in 3 days', 'in 1 week'] as const;

/** Translation key under `dueDateIn` for each quick pick. */
const TASK_DUE_DATE_QUICK_PICK_LABELS = {
  today: 'today',
  tomorrow: 'tomorrow',
  'in 3 days': 'in3Days',
  'in 1 week': 'in1Week',
} as const satisfies Record<(typeof TASK_DUE_DATE_QUICK_PICKS)[number], string>;

/**
 * create_task (WeldFlow). Runs as the workflow owner, who needs both
 * `tasks:create` and write access to the chosen project (checked at run
 * time by connect-api, not here) — see `ownerPermissionHint` below.
 */
function CreateTaskForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  workspaceMembers = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  workspaceMembers?: WorkspaceMember[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const tf = acf.taskFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const [assigneesOpen, setAssigneesOpen] = useState(false);
  const { data: projectsData, isLoading: projectsLoading } = useProjects({ pageSize: 100 });
  const projects = projectsData?.data ?? [];
  const selectedAssigneeIds: string[] = (config.assigneeIds as string[] | undefined) || [];

  const toggleAssignee = (userId: string) => {
    const next = selectedAssigneeIds.includes(userId)
      ? selectedAssigneeIds.filter((id) => id !== userId)
      : [...selectedAssigneeIds, userId];
    onChange({ ...config, assigneeIds: next });
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{tf.titleVariablesHint}</p>

      <FormField label={acf.taskProject} required description={acf.taskProjectDesc}>
        <Select
          value={(config.projectId as string | undefined) || ''}
          onValueChange={(value) => onChange({ ...config, projectId: value })}
        >
          <SelectTrigger>
            <SelectValue placeholder={acf.taskSelectProject} />
          </SelectTrigger>
          <SelectContent>
            {projects.map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!projectsLoading && projects.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">{acf.taskNoProjects}</p>
        )}
      </FormField>

      <FormField label={tf.labels.title} required>
        <VariableInput
          value={(config.title as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, title: v })}
          placeholder={tf.placeholders.title}
          {...variableProps}
        />
      </FormField>

      <FormField label={tf.labels.description}>
        <VariableInput
          value={(config.description as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, description: v })}
          placeholder={tf.placeholders.description}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>

      <FormField label={tf.labels.assignees} description={tf.assigneesDesc}>
        <Popover open={assigneesOpen} onOpenChange={setAssigneesOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" role="combobox" aria-expanded={assigneesOpen} className="w-full justify-between h-auto min-h-10">
              {selectedAssigneeIds.length === 0 ? (
                <span className="text-muted-foreground">{tf.selectAssignees}</span>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {selectedAssigneeIds.map((userId) => {
                    const member = workspaceMembers.find((m) => m.id === userId);
                    return (
                      <Badge key={userId} variant="secondary" className="text-xs">
                        {member?.name || userId}
                      </Badge>
                    );
                  })}
                </div>
              )}
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[350px] p-0" align="start">
            <Command>
              <CommandInput placeholder={acf.searchUsers} />
              <CommandList>
                <CommandEmpty>{acf.noUsersFound}</CommandEmpty>
                <CommandGroup>
                  {workspaceMembers.map((member) => {
                    const isSelected = selectedAssigneeIds.includes(member.id);
                    return (
                      <CommandItem key={member.id} value={`${member.name} ${member.email}`} onSelect={() => toggleAssignee(member.id)}>
                        <MemberPickRow member={member} isSelected={isSelected} />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </FormField>

      <FormField label={tf.labels.dueDate} description={tf.dueDateDesc}>
        <VariableInput
          value={(config.dueDate as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, dueDate: v })}
          placeholder={tf.placeholders.dueDate}
          {...variableProps}
        />
        <div className="flex flex-wrap gap-1.5 mt-2">
          <span className="text-xs text-muted-foreground self-center mr-1">{tf.dueDateQuickPick}:</span>
          {TASK_DUE_DATE_QUICK_PICKS.map((pick) => (
            <Button
              key={pick}
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => onChange({ ...config, dueDate: pick })}
            >
              {tf.dueDateIn[TASK_DUE_DATE_QUICK_PICK_LABELS[pick]]}
            </Button>
          ))}
        </div>
      </FormField>

      <FormField label={tf.labels.priority}>
        <Select
          value={(config.priority as string | undefined) || 'medium'}
          onValueChange={(value) => onChange({ ...config, priority: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TASK_PRIORITIES.map((priority) => (
              <SelectItem key={priority} value={priority}>
                {tf.priorities[priority]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={tf.labels.labels} description={tf.labelsDesc}>
        <VariableInput
          value={(config.labels as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, labels: v })}
          placeholder={tf.placeholders.labels}
          {...variableProps}
        />
      </FormField>

      <FormField label={tf.labels.stageId} description={tf.stageIdDesc}>
        <VariableInput
          value={(config.stageId as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, stageId: v })}
          placeholder={tf.placeholders.stageId}
          {...variableProps}
        />
      </FormField>

      <p className="text-xs text-muted-foreground">{tf.ownerPermissionHint}</p>
    </div>
  );
}

/**
 * create_conversation (WeldDesk inbox). Opens a conversation agents work in,
 * or, when `externalId` matches one, adds the message to it (reopening it if
 * closed), so repeated alerts stay on one conversation — see
 * apps/workers/workflow-worker/src/engine/actions/desk.ts.
 */
function CreateConversationForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const cf = acf.conversationFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const textInput = (key: 'title' | 'name' | 'email' | 'externalId' | 'priority' | 'tags' | 'teamId' | 'ticketTypeId' | 'state') => (
    <VariableInput
      value={(config[key] as string | undefined) || ''}
      onChange={(v) => onChange({ ...config, [key]: v })}
      placeholder={cf.placeholders[key]}
      {...variableProps}
    />
  );

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{acf.customerVariablesHint}</p>

      <FormField label={cf.labels.title} description={cf.titleDesc}>
        {textInput('title')}
      </FormField>

      <FormField label={cf.labels.message} required description={cf.messageDesc}>
        <VariableInput
          value={(config.message as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, message: v })}
          placeholder={cf.placeholders.message}
          multiline
          rows={4}
          {...variableProps}
        />
      </FormField>

      <FormField label={cf.labels.name} description={cf.nameDesc}>
        {textInput('name')}
      </FormField>

      <FormField label={cf.labels.email} description={cf.emailDesc}>
        {textInput('email')}
      </FormField>

      <FormField label={cf.labels.externalId}>
        {textInput('externalId')}
        <p className="text-xs text-muted-foreground mt-1">{cf.externalIdDesc}</p>
      </FormField>

      <FormField label={cf.labels.priority} description={cf.priorityDesc}>
        {textInput('priority')}
      </FormField>

      <FormField label={cf.labels.tags} description={cf.tagsDesc}>
        {textInput('tags')}
      </FormField>

      <FormField label={cf.labels.teamId} description={cf.teamIdDesc}>
        {textInput('teamId')}
      </FormField>

      <FormField label={cf.labels.ticketTypeId} description={cf.ticketTypeIdDesc}>
        {textInput('ticketTypeId')}
      </FormField>

      <FormField label={cf.labels.state} description={cf.stateDesc}>
        {textInput('state')}
      </FormField>
    </div>
  );
}

const ALERT_SOURCES = ['auto', 'splunk', 'datadog', 'grafana'] as const;
const ALERT_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

/**
 * parse_alert: reads a Splunk, Datadog or Grafana alert (by default the body
 * of the webhook that started the workflow) into ticket fields for the next
 * step — see apps/workers/workflow-worker/src/engine/actions/alerts.ts.
 */
function ParseAlertForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const pf = t.weldconnect.actionConfigForm.parseAlertFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  return (
    <div className="space-y-4">
      <FormField label={pf.labels.payload} description={pf.payloadDesc}>
        <VariableInput
          value={(config.payload as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, payload: v })}
          placeholder={pf.placeholders.payload}
          {...variableProps}
        />
      </FormField>

      <FormField label={pf.labels.source} description={pf.sourceDesc}>
        <Select
          value={(config.source as string | undefined) || 'auto'}
          onValueChange={(v) => onChange({ ...config, source: v })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ALERT_SOURCES.map((source) => (
              <SelectItem key={source} value={source}>
                {pf.sources[source]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={pf.labels.defaultPriority} description={pf.defaultPriorityDesc}>
        <Select
          value={(config.defaultPriority as string | undefined) || 'medium'}
          onValueChange={(v) => onChange({ ...config, defaultPriority: v })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ALERT_PRIORITIES.map((priority) => (
              <SelectItem key={priority} value={priority}>
                {pf.priorities[priority]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>

      <p className="text-xs text-muted-foreground">{pf.outputHint}</p>
    </div>
  );
}

/**
 * read_email: the email that started the workflow (or any other), with the
 * conversation it is in. Runs with the workflow owner's access to WeldMail.
 */
function ReadEmailForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const mf = acf.mailWebFields;

  return (
    <div className="space-y-4">
      <FormField label={acf.emailToRead} description={mf.emailIdDesc} required>
        <VariableInput
          value={(config.emailId as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, emailId: v })}
          placeholder="{{trigger.recordId}}"
          {...{ triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups }}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{mf.readOutputHint}</p>
      <p className="text-xs text-muted-foreground">{mf.ownerHint}</p>
    </div>
  );
}

/** reply_email: answers an email from the mailbox it reached, in the same conversation. */
function ReplyEmailForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const mf = acf.mailWebFields;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };

  return (
    <div className="space-y-4">
      <FormField label={acf.emailToAnswer} description={mf.emailIdDesc} required>
        <VariableInput
          value={(config.emailId as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, emailId: v })}
          placeholder="{{trigger.recordId}}"
          {...variableProps}
        />
      </FormField>
      <FormField label={mf.replySubject} description={mf.replySubjectDesc}>
        <VariableInput
          value={(config.subject as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, subject: v })}
          {...variableProps}
        />
      </FormField>
      <FormField label={acf.replyText} description={mf.replyTextDesc} required>
        <VariableInput
          value={(config.body as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, body: v })}
          multiline
          rows={8}
          {...variableProps}
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{mf.automaticHint}</p>
      <p className="text-xs text-muted-foreground">{mf.ownerHint}</p>
    </div>
  );
}

/** The configured addresses as the text field shows them: one per line. */
function webPageLines(urls: unknown): string {
  return Array.isArray(urls) ? urls.join('\n') : ((urls as string | undefined) ?? '');
}

/** read_web_pages: the text and links of up to eight public web pages. */
function ReadWebPagesForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const mf = acf.mailWebFields;

  return (
    <div className="space-y-4">
      <FormField label={acf.webPages} description={mf.urlsDesc} required>
        <VariableInput
          value={webPageLines(config.urls)}
          onChange={(v) => onChange({ ...config, urls: v })}
          placeholder="https://example.com/pricing"
          multiline
          rows={4}
          {...{ triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups }}
        />
      </FormField>
      <FormField label={mf.maxCharacters} description={mf.maxCharactersDesc}>
        <Input
          type="number"
          min={500}
          max={20000}
          value={(config.maxCharacters as number | undefined) ?? ''}
          placeholder="6000"
          onChange={(event) =>
            onChange({ ...config, maxCharacters: event.target.value ? Number(event.target.value) : undefined })
          }
        />
      </FormField>
      <p className="text-xs text-muted-foreground">{mf.pagesOutputHint}</p>
    </div>
  );
}

type DelayUnit = 'seconds' | 'minutes' | 'hours' | 'days';

/** The largest unit the saved config uses, so an existing delay reopens as entered. */
function initialDelayUnit(config: Record<string, unknown>): DelayUnit {
  if (config.days) return 'days';
  if (config.hours) return 'hours';
  if (config.minutes) return 'minutes';
  return 'seconds';
}

/** The number input of the Delay step: carries the id its `FormField` label points at. */
function DelayAmountInput(props: Readonly<React.ComponentProps<typeof Input>>) {
  return <Input id={useFormFieldId()} {...props} />;
}

function DelayForm({ config, onChange }: Readonly<{ config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void }>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const [unit, setUnit] = useState<DelayUnit>(() => initialDelayUnit(config));
  const currentValue = (config[unit] as number | undefined) || (config.seconds as number | undefined) || 0;

  const handleChange = (value: number, newUnit: DelayUnit) => {
    const newConfig = { ...config };
    delete newConfig.seconds;
    delete newConfig.minutes;
    delete newConfig.hours;
    delete newConfig.days;
    newConfig[newUnit] = value;
    onChange(newConfig);
    setUnit(newUnit);
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.waitDuration} required description={acf.waitDurationDesc}>
        <div className="flex gap-2">
          <DelayAmountInput
            type="number"
            min={0}
            value={currentValue}
            onChange={(e) => handleChange(Number.parseInt(e.target.value) || 0, unit)}
            className="flex-1"
          />
          <Select value={unit} onValueChange={(v) => handleChange(currentValue, v as DelayUnit)}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="seconds">{acf.durationUnits.seconds}</SelectItem>
              <SelectItem value="minutes">{acf.durationUnits.minutes}</SelectItem>
              <SelectItem value="hours">{acf.durationUnits.hours}</SelectItem>
              <SelectItem value="days">{acf.durationUnits.days}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </FormField>
    </div>
  );
}

// ============================================================================
// Log Message Form
// ============================================================================
function LogMessageForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  return (
    <div className="space-y-4">
      <FormField label={acf.message} required>
        <VariableInput
          value={(config.message as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, message: v })}
          placeholder={st('sweep.weldflow.actionConfig.logMessagePlaceholder')}
          multiline
          rows={3}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.logLevel}>
        <Select
          value={(config.level as string | undefined) || 'info'}
          onValueChange={(value) => onChange({ ...config, level: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="debug">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-gray-400" />
                {acf.logLevels.debug}
              </span>
            </SelectItem>
            <SelectItem value="info">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                {acf.logLevels.info}
              </span>
            </SelectItem>
            <SelectItem value="warning">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-yellow-500" />
                {acf.logLevels.warning}
              </span>
            </SelectItem>
            <SelectItem value="error">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500" />
                {acf.logLevels.error}
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}

// ============================================================================
// Transform Data Form
// ============================================================================
function TransformDataForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.inputData} required description={acf.inputDataDesc}>
        <VariableInput
          value={typeof config.input === 'object' ? JSON.stringify(config.input, null, 2) : (config.input as string | undefined) || ''}
          onChange={(v) => {
            try {
              onChange({ ...config, input: JSON.parse(v) });
            } catch {
              onChange({ ...config, input: v });
            }
          }}
          placeholder='{{trigger.data}} or {"key": "value"}'
          multiline
          rows={4}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.transformation} required description={acf.transformationDesc}>
        <Textarea
          value={(config.transformation as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, transformation: e.target.value })}
          // i18n-ignore: format sample
          placeholder="input.items.map(i => ({ id: i.id, total: i.price * i.quantity }))"
          rows={6}
          className="font-mono text-sm"
        />
      </FormField>

      <div className="bg-muted/50 rounded-lg p-3">
        <p className="text-xs text-muted-foreground">
          {/* i18n-ignore: literal value, not copy */}
          <strong>{t.helpdesk.workflowEditor.tipLabel}</strong> {acf.transformTip} <code className="bg-background px-1 rounded">input</code> {t.helpdesk.workflowEditor.variableSuffix}
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// Create/Update Record Form - With FieldBuilder
// ============================================================================
function RecordForm({
  config,
  onChange,
  isUpdate,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps & Readonly<{ isUpdate?: boolean }>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.entityType} required>
        <EntityTypeSelect
          value={(config.entityType as string | undefined) || (config.entity as string | undefined) || ''}
          onChange={(value) => onChange({ ...config, entityType: value, entity: value })}
        />
      </FormField>

      {isUpdate && (
        <FormField label={acf.recordId} required>
          <VariableInput
            value={(config.id as string | undefined) || ''}
            onChange={(v) => onChange({ ...config, id: v })}
            placeholder="{{trigger.data.id}}"
            triggerType={triggerType}
            steps={steps}
            workflowVariables={workflowVariables}
          />
        </FormField>
      )}

      <FormField label={acf.fields} required description={acf.fieldsDesc}>
        <FieldBuilder
          fields={(config.data as Record<string, unknown> | undefined) || {}}
          onChange={(data) => onChange({ ...config, data })}
          entityType={(config.entityType as string | undefined) || (config.entity as string | undefined)}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      {isUpdate && (
        <FormField label={acf.upsert} description={acf.upsertDesc}>
          <div className="flex items-center gap-2">
            <Switch
              checked={(config.upsert as boolean | undefined) || false}
              onCheckedChange={(checked) => onChange({ ...config, upsert: checked })}
            />
            <span className="text-sm text-muted-foreground">
              {config.upsert ? acf.upsertYes : acf.upsertNo}
            </span>
          </div>
        </FormField>
      )}
    </div>
  );
}

// ============================================================================
// Delete Record Form
// ============================================================================
function DeleteRecordForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.entityType} required>
        <EntityTypeSelect
          value={(config.entityType as string | undefined) || (config.entity as string | undefined) || ''}
          onChange={(value) => onChange({ ...config, entityType: value, entity: value })}
        />
      </FormField>

      <FormField label={acf.recordId} required>
        <VariableInput
          value={(config.id as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, id: v })}
          placeholder="{{trigger.data.id}}"
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.softDelete} description={acf.softDeleteDesc}>
        <div className="flex items-center gap-2">
          <Switch
            checked={config.softDelete !== false}
            onCheckedChange={(checked) => onChange({ ...config, softDelete: checked })}
          />
          <span className="text-sm text-muted-foreground">
            {config.softDelete !== false ? acf.softDeleteYes : acf.softDeleteNo}
          </span>
        </div>
      </FormField>

      {config.softDelete === false && (
        <div className="bg-red-50 dark:bg-red-950/30 rounded-lg p-3 flex items-start gap-2">
          <Info className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
          <p className="text-xs text-red-700 dark:text-red-300">
            <strong>{t.helpdesk.workflowEditor.warningLabel}</strong> {acf.permanentDeleteWarning}
          </p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Query Data Form - With FilterBuilder
// ============================================================================
function QueryDataForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.entityType} required>
        <EntityTypeSelect
          value={(config.entityType as string | undefined) || (config.entity as string | undefined) || ''}
          onChange={(value) => onChange({ ...config, entityType: value, entity: value })}
        />
      </FormField>

      <FormField label={acf.filters} description={acf.filtersDesc}>
        <FilterBuilder
          filters={(config.filters as FilterCondition[] | undefined) || []}
          onChange={(filters) => onChange({ ...config, filters })}
          entityType={(config.entityType as string | undefined) || (config.entity as string | undefined)}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.sortBy}>
        <div className="flex gap-2">
          <Input
            value={(config.sortBy as string | undefined) || ''}
            onChange={(e) => onChange({ ...config, sortBy: e.target.value })}
            placeholder={acf.sortByPlaceholder}
            className="flex-1"
          />
          <Select
            value={(config.sortOrder as string | undefined) || 'desc'}
            onValueChange={(v) => onChange({ ...config, sortOrder: v })}
          >
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="asc">{acf.sortOrder.asc}</SelectItem>
              <SelectItem value="desc">{acf.sortOrder.desc}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </FormField>

      <FormField label={acf.limit} description={acf.limitDesc}>
        <Input
          type="number"
          min={1}
          max={1000}
          value={(config.limit as string | undefined) || 100}
          onChange={(e) => onChange({ ...config, limit: Number.parseInt(e.target.value) || 100 })}
        />
      </FormField>
    </div>
  );
}

// ============================================================================
// Loop Form - With step dropdown
// ============================================================================
function LoopForm({
  config,
  onChange,
  workflowSteps = [],
  currentStepIndex = 0,
  triggerType,
  workflowVariables = [],
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  workflowSteps?: WorkflowStep[];
  currentStepIndex?: number;
  triggerType?: string;
  workflowVariables?: WorkflowVariable[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const previousSteps = workflowSteps.slice(0, currentStepIndex);

  return (
    <div className="space-y-4">
      <FormField label={acf.itemsToIterate} required description={acf.itemsToIterateDesc}>
        <VariableInput
          value={(config.items as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, items: v })}
          placeholder="{{trigger.data.items}}"
          triggerType={triggerType}
          steps={previousSteps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <div className="bg-blue-50 dark:bg-blue-950/30 rounded-lg p-3 flex items-start gap-2">
        <Info className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
        <div className="space-y-1.5 text-xs text-blue-700 dark:text-blue-300">
          <p>{acf.loopBodyHint}</p>
          <p>
            {acf.loopTip} <code className="bg-white/50 dark:bg-black/20 px-1 rounded">{acf.loopItemVar}</code> {acf.loopItemDesc}{' '}
            {acf.loopTip} <code className="bg-white/50 dark:bg-black/20 px-1 rounded">{acf.loopIndexVar}</code> {acf.loopIndexDesc}
          </p>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Set Variable Form
// ============================================================================
function SetVariableForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
}: StepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.variableName} required description={acf.variableNameDesc}>
        <Input
          value={(config.name as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, name: e.target.value })}
          placeholder="myVariable"
        />
      </FormField>

      <FormField label={acf.value} required>
        <VariableInput
          value={typeof config.value === 'object' ? JSON.stringify(config.value, null, 2) : String((config.value as string | undefined) ?? '')}
          onChange={(v) => {
            try {
              onChange({ ...config, value: JSON.parse(v) });
            } catch {
              onChange({ ...config, value: v });
            }
          }}
          placeholder="{{trigger.data.total * 1.1}}"
          multiline
          rows={3}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.scope}>
        <Select
          value={(config.scope as string | undefined) || 'execution'}
          onValueChange={(value) => onChange({ ...config, scope: value })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="execution">{acf.variableScopes.execution}</SelectItem>
            <SelectItem value="workflow">{acf.variableScopes.workflow}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}

// ============================================================================
// Send Notification Form
// ============================================================================
function SendNotificationForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  workspaceMembers = [],
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  workspaceMembers?: WorkspaceMember[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const [open, setOpen] = useState(false);
  const selectedUserIds: string[] = (config.userIds as string[] | undefined) || [];

  // Find preceding assign_conversation steps
  const assignSteps = steps.filter((s) => s.type === 'assign_conversation');

  // Current recipient mode: 'assigned_agent' references a preceding assign step, 'manual' uses the member picker
  const recipientMode: string = (config.recipientMode as string | undefined) || (assignSteps.length > 0 ? 'assigned_agent' : 'manual');

  const handleToggleUser = (userId: string) => {
    const newUserIds = selectedUserIds.includes(userId)
      ? selectedUserIds.filter((id) => id !== userId)
      : [...selectedUserIds, userId];
    onChange({ ...config, userIds: newUserIds });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.title} required>
        <VariableInput
          value={(config.title as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, title: v })}
          placeholder={st('sweep.weldflow.actionConfig.notificationTitlePlaceholder')}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.notificationBody}>
        <VariableInput
          value={(config.body as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, body: v })}
          placeholder={st('sweep.weldflow.actionConfig.notificationBodyPlaceholder')}
          multiline
          rows={3}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>

      <FormField label={acf.recipient} required description={acf.recipientDesc}>
        {assignSteps.length > 0 ? (
          <div className="space-y-3">
            <Select
              value={recipientMode}
              onValueChange={(v) => {
                if (v === 'assigned_agent') {
                  // Auto-select the first assign step reference
                  const step = assignSteps[0];
                  onChange({
                    ...config,
                    recipientMode: 'assigned_agent',
                    assignStepRef: step.id,
                    userIds: [`{{steps.${step.id}.assignedUserId}}`],
                  });
                } else {
                  onChange({ ...config, recipientMode: 'manual', assignStepRef: undefined, userIds: [] });
                }
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="assigned_agent">{acf.assignedAgent}</SelectItem>
                <SelectItem value="manual">{acf.specificUsers}</SelectItem>
              </SelectContent>
            </Select>

            {recipientMode === 'assigned_agent' && (
              <div className="space-y-2">
                {assignSteps.length === 1 ? (
                  <p className="text-xs text-muted-foreground">
                    {acf.notifiesAgentIn} <span className="font-medium text-foreground">{assignSteps[0].name || t.helpdesk.workflowEditor.helpdeskActions.assign_conversation.name}</span>
                  </p>
                ) : (
                  <Select
                    value={(config.assignStepRef as string | undefined) || assignSteps[0].id}
                    onValueChange={(stepId) => {
                      onChange({
                        ...config,
                        assignStepRef: stepId,
                        userIds: [`{{steps.${stepId}.assignedUserId}}`],
                      });
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={acf.selectAssignStep} />
                    </SelectTrigger>
                    <SelectContent>
                      {assignSteps.map((s, i) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name || acf.assignConversationStep.replace('{number}', String(i + 1))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {recipientMode === 'manual' && (
              <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    className="w-full justify-between h-auto min-h-10"
                  >
                    {selectedUserIds.length === 0 ? (
                      <span className="text-muted-foreground">{acf.selectUsers}</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {selectedUserIds.slice(0, 3).map((userId) => {
                          const member = workspaceMembers.find((m) => m.id === userId);
                          return (
                            <Badge key={userId} variant="secondary" className="text-xs">
                              {member?.name || userId}
                            </Badge>
                          );
                        })}
                        {selectedUserIds.length > 3 && (
                          <Badge variant="secondary" className="text-xs">
                            {acf.moreBadge.replace('{count}', String(selectedUserIds.length - 3))}
                          </Badge>
                        )}
                      </div>
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[350px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder={acf.searchUsers} />
                    <CommandList>
                      <CommandEmpty>{acf.noUsersFound}</CommandEmpty>
                      <CommandGroup>
                        {workspaceMembers.map((member) => {
                          const isSelected = selectedUserIds.includes(member.id);
                          return (
                            <CommandItem
                              key={member.id}
                              value={`${member.name} ${member.email}`}
                              onSelect={() => handleToggleUser(member.id)}
                            >
                              <MemberPickRow member={member} isSelected={isSelected} />
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
          </div>
        ) : (
          /* No assign step in workflow — show regular member picker */
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                role="combobox"
                aria-expanded={open}
                className="w-full justify-between h-auto min-h-10"
              >
                {selectedUserIds.length === 0 ? (
                  <span className="text-muted-foreground">{acf.selectUsers}</span>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {selectedUserIds.slice(0, 3).map((userId) => {
                      const member = workspaceMembers.find((m) => m.id === userId);
                      return (
                        <Badge key={userId} variant="secondary" className="text-xs">
                          {member?.name || userId}
                        </Badge>
                      );
                    })}
                    {selectedUserIds.length > 3 && (
                      <Badge variant="secondary" className="text-xs">
                        {acf.moreBadge.replace('{count}', String(selectedUserIds.length - 3))}
                      </Badge>
                    )}
                  </div>
                )}
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[350px] p-0" align="start">
              <Command>
                <CommandInput placeholder={acf.searchUsers} />
                <CommandList>
                  <CommandEmpty>{acf.noUsersFound}</CommandEmpty>
                  <CommandGroup>
                    {workspaceMembers.map((member) => {
                      const isSelected = selectedUserIds.includes(member.id);
                      return (
                        <CommandItem
                          key={member.id}
                          value={`${member.name} ${member.email}`}
                          onSelect={() => handleToggleUser(member.id)}
                        >
                          <MemberPickRow member={member} isSelected={isSelected} />
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        )}
        {workspaceMembers.length === 0 && assignSteps.length === 0 && (
          <p className="text-xs text-muted-foreground mt-1">
            {acf.noWorkspaceMembers}
          </p>
        )}
      </FormField>

      <div className="grid grid-cols-2 gap-4">
        <FormField label={acf.category}>
          <Select
            value={(config.category as string | undefined) || 'task'}
            onValueChange={(v) => onChange({ ...config, category: v })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="task">{acf.notificationCategories.task}</SelectItem>
              <SelectItem value="helpdesk">{acf.notificationCategories.helpdesk}</SelectItem>
              <SelectItem value="crm">{acf.notificationCategories.crm}</SelectItem>
              <SelectItem value="projects">{acf.notificationCategories.projects}</SelectItem>
              <SelectItem value="mail">{acf.notificationCategories.mail}</SelectItem>
              <SelectItem value="system">{acf.notificationCategories.system}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>

        <FormField label={acf.severity}>
          <Select
            value={(config.severity as string | undefined) || 'info'}
            onValueChange={(v) => onChange({ ...config, severity: v })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="info">{acf.severities.info}</SelectItem>
              <SelectItem value="success">{acf.severities.success}</SelectItem>
              <SelectItem value="warning">{acf.severities.warning}</SelectItem>
              <SelectItem value="error">{acf.severities.error}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <FormField label={acf.actionUrl} description={acf.actionUrlDesc}>
        <VariableInput
          value={(config.actionUrl as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, actionUrl: v })}
          placeholder="/weldflow/projects/{{trigger.data.projectId}}"
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
        />
      </FormField>
    </div>
  );
}

// ============================================================================
// Main Component
// ============================================================================
// ============================================================================
// Helpdesk Action Forms
// ============================================================================

function AssignConversationForm({ config, onChange, workspaceMembers = [] }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  workspaceMembers?: WorkspaceMember[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.assignmentStrategy} required>
        <Select
          value={(config.strategy as string | undefined) || ''}
          onValueChange={(v) => onChange({ ...config, strategy: v })}
        >
          <SelectTrigger><SelectValue placeholder={acf.selectStrategy} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="specific_agent">{acf.strategies.specific_agent}</SelectItem>
            <SelectItem value="department">{acf.strategies.department}</SelectItem>
            <SelectItem value="round_robin">{acf.strategies.round_robin}</SelectItem>
            <SelectItem value="least_busy">{acf.strategies.least_busy}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      {config.strategy === 'specific_agent' && (
        <FormField label={acf.agent} required>
          <Select
            value={(config.agentId as string | undefined) || ''}
            onValueChange={(v) => {
              const member = workspaceMembers.find(m => m.id === v);
              onChange({ ...config, agentId: v, agentName: member?.name });
            }}
          >
            <SelectTrigger><SelectValue placeholder={acf.selectAgent} /></SelectTrigger>
            <SelectContent>
              {workspaceMembers.map(m => (
                <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      {config.strategy === 'department' && (
        <FormField label={acf.departmentId} required description={acf.departmentIdDesc}>
          <Input
            value={(config.departmentId as string | undefined) || ''}
            onChange={(e) => onChange({ ...config, departmentId: e.target.value })}
            // i18n-ignore: format sample
            placeholder="dept_..."
          />
        </FormField>
      )}
    </div>
  );
}

function TagConversationForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const [tagInput, setTagInput] = useState('');
  const tags: string[] = (config.tags as string[] | undefined) || [];

  const addTag = () => {
    const tag = tagInput.trim();
    if (tag && !tags.includes(tag)) {
      onChange({ ...config, tags: [...tags, tag] });
      setTagInput('');
    }
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.mode}>
        <Select
          value={(config.mode as string | undefined) || 'add'}
          onValueChange={(v) => onChange({ ...config, mode: v })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="add">{acf.tagModes.add}</SelectItem>
            <SelectItem value="remove">{acf.tagModes.remove}</SelectItem>
            <SelectItem value="replace">{acf.tagModes.replace}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={acf.tags} required>
        <div className="flex gap-2">
          <Input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
            placeholder={acf.typeTagAndEnter}
            className="flex-1"
          />
          <Button type="button" variant="outline" size="sm" onClick={addTag}>
            <Plus className="h-3 w-3" />
          </Button>
        </div>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {tags.map(tag => (
              <Badge key={tag} variant="secondary" className="gap-1">
                {tag}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onChange({ ...config, tags: tags.filter((other) => other !== tag) })}
                  aria-label={t.common.actions.remove}
                  className="ml-0.5 hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </Button>
              </Badge>
            ))}
          </div>
        )}
      </FormField>
    </div>
  );
}

function ChangeConversationStatusForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.status} required>
        <Select
          value={(config.status as string | undefined) || ''}
          onValueChange={(v) => onChange({ ...config, status: v })}
        >
          <SelectTrigger><SelectValue placeholder={acf.selectStatus} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">{acf.conversationStatuses.active}</SelectItem>
            <SelectItem value="pending">{acf.conversationStatuses.pending}</SelectItem>
            <SelectItem value="resolved">{acf.conversationStatuses.resolved}</SelectItem>
            <SelectItem value="closed">{acf.conversationStatuses.closed}</SelectItem>
            <SelectItem value="snoozed">{acf.conversationStatuses.snoozed}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      {config.status === 'snoozed' && (
        <FormField label={acf.snoozeDuration} description={acf.snoozeDurationDesc}>
          <Input
            type="number"
            value={(config.snoozeDurationMinutes as string | undefined) || ''}
            onChange={(e) => onChange({ ...config, snoozeDurationMinutes: Number.parseInt(e.target.value) || undefined })}
            placeholder="60"
            min={1}
          />
        </FormField>
      )}
    </div>
  );
}

function ChangePriorityForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <FormField label={acf.priority} required>
      <Select
        value={(config.priority as string | undefined) || ''}
        onValueChange={(v) => onChange({ ...config, priority: v })}
      >
        <SelectTrigger><SelectValue placeholder={acf.selectPriority} /></SelectTrigger>
        <SelectContent>
          <SelectItem value="low">{acf.priorities.low}</SelectItem>
          <SelectItem value="medium">{acf.priorities.medium}</SelectItem>
          <SelectItem value="high">{acf.priorities.high}</SelectItem>
          <SelectItem value="urgent">{acf.priorities.urgent}</SelectItem>
          <SelectItem value="critical">{acf.priorities.critical}</SelectItem>
        </SelectContent>
      </Select>
    </FormField>
  );
}

function SendReplyForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  return (
    <div className="space-y-4">
      <FormField label={acf.message} required description={acf.messageDesc}>
        <Textarea
          value={(config.message as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, message: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.replyMessagePlaceholder')}
          rows={5}
        />
      </FormField>
      <FormField label={acf.authorType} description={acf.authorTypeDesc}>
        <Select
          value={(config.authorType as string | undefined) || 'system'}
          onValueChange={(v) => onChange({ ...config, authorType: v })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="system">{acf.authorTypes.system}</SelectItem>
            <SelectItem value="agent">{acf.authorTypes.agent}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}

function AddInternalNoteForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  return (
    <div className="space-y-4">
      <FormField label={acf.noteContent} required description={acf.noteContentDesc}>
        <Textarea
          value={(config.content as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, content: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.internalNotePlaceholder')}
          rows={4}
        />
      </FormField>
    </div>
  );
}

function CreateTicketFromConversationForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.category}>
        <Select
          value={(config.category as string | undefined) || 'general_inquiry'}
          onValueChange={(v) => onChange({ ...config, category: v })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="technical_support">{acf.ticketCategories.technical_support}</SelectItem>
            <SelectItem value="billing">{acf.ticketCategories.billing}</SelectItem>
            <SelectItem value="sales">{acf.ticketCategories.sales}</SelectItem>
            <SelectItem value="general_inquiry">{acf.ticketCategories.general_inquiry}</SelectItem>
            <SelectItem value="feature_request">{acf.ticketCategories.feature_request}</SelectItem>
            <SelectItem value="bug_report">{acf.ticketCategories.bug_report}</SelectItem>
            <SelectItem value="complaint">{acf.ticketCategories.complaint}</SelectItem>
            <SelectItem value="other">{acf.ticketCategories.other}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField label={acf.priority}>
        <Select
          value={(config.priority as string | undefined) || 'medium'}
          onValueChange={(v) => onChange({ ...config, priority: v })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="low">{acf.priorities.low}</SelectItem>
            <SelectItem value="medium">{acf.priorities.medium}</SelectItem>
            <SelectItem value="high">{acf.priorities.high}</SelectItem>
            <SelectItem value="urgent">{acf.priorities.urgent}</SelectItem>
            <SelectItem value="critical">{acf.priorities.critical}</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
}

function ApplySlaForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.slaPolicyId} required description={acf.slaPolicyIdDesc}>
        <Input
          value={(config.slaId as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, slaId: e.target.value })}
          // i18n-ignore: format sample
          placeholder="sla_..."
        />
      </FormField>
    </div>
  );
}

function TriggerCsatForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  return (
    <div className="space-y-4">
      <FormField label={acf.delayMinutes} description={acf.delayMinutesDesc}>
        <Input
          type="number"
          value={(config.delayMinutes as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, delayMinutes: Number.parseInt(e.target.value) || undefined })}
          placeholder="0"
          min={0}
        />
      </FormField>
    </div>
  );
}

function SendBotMessageForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  return (
    <FormField label={acf.message} required description={acf.messageDesc}>
      <Textarea
        value={(config.message as string | undefined) || ''}
        onChange={(e) => onChange({ ...config, message: e.target.value })}
        placeholder={st('sweep.weldflow.actionConfig.botMessagePlaceholder')}
        rows={4}
      />
    </FormField>
  );
}

function SendChoicesForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const options: Array<{ id: string; label: string; value: string }> = (config.options as Array<{ id: string; label: string; value: string }> | undefined) || [];

  const addOption = () => {
    const newOption = { id: `opt_${Date.now()}`, label: '', value: '' };
    onChange({ ...config, options: [...options, newOption] });
  };

  const updateOption = (index: number, field: 'label' | 'value', val: string) => {
    const updated = options.map((opt, i) => i === index ? { ...opt, [field]: val } : opt);
    onChange({ ...config, options: updated });
  };

  const removeOption = (index: number) => {
    onChange({ ...config, options: options.filter((_, i) => i !== index) });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.promptMessage} required description={acf.promptMessageAboveButtons}>
        <Textarea
          value={(config.message as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, message: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.promptMessagePlaceholder')}
          rows={3}
        />
      </FormField>

      <FormField label={acf.options} required description={acf.optionsAtLeastTwo}>
        <div className="space-y-2">
          {options.map((opt, index) => (
            <div key={opt.id} className="flex items-center gap-2">
              <Input
                value={opt.label}
                onChange={(e) => updateOption(index, 'label', e.target.value)}
                placeholder={acf.buttonLabel}
                className="flex-1"
              />
              <Input
                value={opt.value}
                onChange={(e) => updateOption(index, 'value', e.target.value)}
                placeholder={st('sweep.weldflow.actionConfig.optionValuePlaceholder')}
                className="flex-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeOption(index)}
                aria-label={t.common.actions.remove}
                disabled={options.length <= 2}
                className="shrink-0"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={addOption} className="gap-1">
            <Plus className="h-3 w-3" />
            {acf.addOption}
          </Button>
        </div>
      </FormField>
    </div>
  );
}

function CollectInputForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const fields: Array<{ id: string; label: string; type: string; required: boolean; placeholder?: string }> = (config.fields as Array<{ id: string; label: string; type: string; required: boolean; placeholder?: string }> | undefined) || [];

  const addField = (preset?: { label: string; type: string }) => {
    const newField = {
      id: `fld_${Date.now()}`,
      label: preset?.label || '',
      type: preset?.type || 'text',
      required: true,
      placeholder: '',
    };
    onChange({ ...config, fields: [...fields, newField] });
  };

  const updateField = (index: number, updates: Record<string, unknown>) => {
    const updated = fields.map((f, i) => i === index ? { ...f, ...updates } : f);
    onChange({ ...config, fields: updated });
  };

  const removeField = (index: number) => {
    onChange({ ...config, fields: fields.filter((_, i) => i !== index) });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.promptMessage} required description={acf.promptMessageAboveFields}>
        <Textarea
          value={(config.message as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, message: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.collectInputPromptPlaceholder')}
          rows={3}
        />
      </FormField>

      <FormField label={acf.fields} required description={acf.fieldsAtLeastOne}>
        <div className="space-y-3">
          {fields.map((field, index) => (
            <div key={field.id} className="rounded-md border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Input
                  value={field.label}
                  onChange={(e) => updateField(index, { label: e.target.value })}
                  placeholder={acf.fieldLabel}
                  className="flex-1"
                />
                <Select
                  value={field.type}
                  onValueChange={(v) => updateField(index, { type: v })}
                >
                  <SelectTrigger className="w-[120px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="text">{acf.fieldTypes2.text}</SelectItem>
                    <SelectItem value="email">{acf.fieldTypes2.email}</SelectItem>
                    <SelectItem value="phone">{acf.fieldTypes2.phone}</SelectItem>
                    <SelectItem value="number">{acf.fieldTypes2.number}</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeField(index)}
                  aria-label={t.common.actions.remove}
                  className="shrink-0"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex items-center gap-4">
                <Input
                  value={field.placeholder || ''}
                  onChange={(e) => updateField(index, { placeholder: e.target.value })}
                  placeholder={acf.placeholderText}
                  className="flex-1 text-sm"
                />
                <div className="flex items-center gap-2">
                  <Switch
                    checked={field.required}
                    onCheckedChange={(v) => updateField(index, { required: v })}
                    id={`req-${field.id}`}
                  />
                  <Label htmlFor={`req-${field.id}`} className="text-xs whitespace-nowrap">{acf.required}</Label>
                </div>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => addField()} className="gap-1">
              <Plus className="h-3 w-3" />
              {acf.addFieldButton}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => addField({ label: t.helpdesk.workflowEditor.fieldEmail, type: 'email' })}>
              {acf.emailPreset}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => addField({ label: t.helpdesk.workflowEditor.fieldName, type: 'text' })}>
              {acf.namePreset}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => addField({ label: t.helpdesk.workflowEditor.fieldPhone, type: 'phone' })}>
              {acf.phonePreset}
            </Button>
          </div>
        </div>
      </FormField>
    </div>
  );
}

const CUSTOMER_INFO_FIELDS = [
  { id: 'name', labelKey: 'fieldName', type: 'text' },
  { id: 'email', labelKey: 'fieldEmail', type: 'email' },
  { id: 'phone', labelKey: 'fieldPhone', type: 'phone' },
  { id: 'company', labelKey: 'fieldCompany', type: 'text' },
] as const;

interface CustomerFieldConfig {
  id: string;
  required: boolean;
}

function parseFieldsConfig(raw: unknown): CustomerFieldConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) return [{ id: 'email', required: true }];
  // New format: { id, required }[]
  if (typeof raw[0] === 'object' && 'required' in raw[0]) return raw as CustomerFieldConfig[];
  // Legacy string[]: treat all as optional except email
  if (typeof raw[0] === 'string') return (raw as string[]).map((id) => ({ id, required: id === 'email' }));
  // Legacy full objects from inputs
  return (raw as Array<{ id: string; required?: boolean }>).map((f) => ({ id: f.id, required: f.required ?? f.id === 'email' }));
}

function CollectCustomerInfoForm({ config, onChange }: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const fieldConfigs = parseFieldsConfig(config.fields);
  const selectedIds = new Set(fieldConfigs.map((f) => f.id));

  const toggleField = (fieldId: string) => {
    const isSelected = selectedIds.has(fieldId);
    const next = isSelected
      ? fieldConfigs.filter((f) => f.id !== fieldId)
      : [...fieldConfigs, { id: fieldId, required: false }];
    if (next.length === 0) return;
    onChange({ ...config, fields: next });
  };

  const toggleRequired = (fieldId: string) => {
    const next = fieldConfigs.map((f) =>
      f.id === fieldId ? { ...f, required: !f.required } : f,
    );
    onChange({ ...config, fields: next });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.promptMessage} description={acf.promptMessageAboveFields}>
        <Textarea
          value={(config.message as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, message: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.collectCustomerInfoPromptPlaceholder')}
          rows={3}
        />
      </FormField>

      <FormField label={acf.fieldsToCollect} required description={acf.fieldsToCollectDesc}>
        <div className="space-y-2">
          {CUSTOMER_INFO_FIELDS.map((field) => {
            const isSelected = selectedIds.has(field.id);
            const fc = fieldConfigs.find((f) => f.id === field.id);
            return (
              <div
                key={field.id}
                className={cn(
                  'flex items-center gap-3 rounded-md border p-3 transition-colors',
                  isSelected
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-muted-foreground/30',
                )}
              >
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={() => toggleField(field.id)}
                />
                <div className="flex-1">
                  <span className="text-sm font-medium">{t.helpdesk.workflowEditor[field.labelKey]}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{field.type}</span>
                </div>
                {isSelected && (
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={fc?.required ?? false}
                      onCheckedChange={() => toggleRequired(field.id)}
                      id={`req-${field.id}`}
                    />
                    <Label htmlFor={`req-${field.id}`} className="text-xs whitespace-nowrap">{acf.required}</Label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </FormField>

      <FormField label={acf.skipIfKnown} description={acf.skipIfKnownDesc}>
        <div className="flex items-center gap-2">
          <Switch
            checked={config.skipIfKnown !== false}
            onCheckedChange={(v) => onChange({ ...config, skipIfKnown: v })}
            id="skip-if-known"
          />
          <Label htmlFor="skip-if-known" className="text-xs">{acf.enabled}</Label>
        </div>
      </FormField>
    </div>
  );
}
// ============================================================================
// AI Generate Form — `ai_generate` action (apps/workers/workflow-worker/src/engine/actions/ai.ts).
// Config field names (`prompt`, `systemPrompt`, `model`, `temperature`,
// `maxTokens`) match exactly what the engine reads first.
// ============================================================================
// The model of an AI step. On a Kubernetes install with AI settings the choice is
// the workspace's allowed models for WeldConnect, each with where it is processed
// (`GET /api/ai-settings`); elsewhere (Global) it is the free-text model id it has always been.
const AI_STEP_DEFAULT_MODEL = '__default__';

export function AiStepModelInput({
  value,
  onChange,
  placeholder,
}: Readonly<{ value: string | undefined; onChange: (model: string | undefined) => void; placeholder: string }>) {
  const { t } = useI18n();
  const models = useAiModelOptions('connect');
  if (!models) {
    return <Input value={value || ''} onChange={(e) => onChange(e.target.value || undefined)} placeholder={placeholder} />;
  }
  const selected = value && models.some((m) => m.id === value) ? value : AI_STEP_DEFAULT_MODEL;
  return (
    <Select value={selected} onValueChange={(v) => onChange(v === AI_STEP_DEFAULT_MODEL ? undefined : v)}>
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AI_STEP_DEFAULT_MODEL}>{t.settings.ai.picker.workspaceDefault}</SelectItem>
        {models.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            <span className="flex items-center gap-2">
              {m.label}
              <AiMetaBadge ai={{ provider: m.provider, region: m.region }} hideIcon />
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AiGenerateForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const temperature = typeof config.temperature === 'number' ? config.temperature : 0.7;

  return (
    <div className="space-y-4">
      <FormField label={acf.prompt} description={acf.promptDesc} required>
        <VariableInput
          value={(config.prompt as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, prompt: v })}
          placeholder={st('sweep.weldflow.actionConfig.aiPromptPlaceholder')}
          multiline
          rows={4}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.systemPrompt} description={acf.systemPromptDesc}>
        <Textarea
          value={(config.systemPrompt as string | undefined) || ''}
          onChange={(e) => onChange({ ...config, systemPrompt: e.target.value })}
          placeholder={st('sweep.weldflow.actionConfig.systemPromptPlaceholder')}
          rows={2}
        />
      </FormField>

      <FormField label={acf.model} description={acf.modelDesc}>
        <AiStepModelInput
          value={config.model as string | undefined}
          onChange={(model) => onChange({ ...config, model })}
          placeholder={st('sweep.weldflow.actionConfig.recommendedDefaultPlaceholder')}
        />
      </FormField>

      <FormField label={acf.temperature} description={acf.temperatureDesc}>
        <div className="flex items-center gap-3">
          <Slider
            value={[temperature]}
            onValueChange={([v]) => onChange({ ...config, temperature: v })}
            min={0}
            max={1}
            step={0.1}
            className="flex-1"
          />
          <span className="w-10 text-right text-sm text-muted-foreground">{temperature.toFixed(1)}</span>
        </div>
      </FormField>

      <FormField label={acf.maxTokens} description={acf.maxTokensDesc}>
        <Input
          type="number"
          value={(config.maxTokens as string | undefined) ?? ''}
          onChange={(e) => onChange({ ...config, maxTokens: e.target.value ? Number.parseInt(e.target.value, 10) : undefined })}
          min={1}
          placeholder="1024"
        />
      </FormField>
    </div>
  );
}

// ============================================================================
// AI Classify Form — `ai_classify` action (apps/workers/workflow-worker/src/engine/actions/ai.ts).
// Config field names (`text`, `categories`, `model`) match exactly what the
// engine reads first (`input`/`labels` are back-compat aliases only).
// ============================================================================
function AiClassifyForm({
  config,
  onChange,
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: VariableStepFormProps) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const st = useTranslations();
  const [categoryInput, setCategoryInput] = useState('');
  const categories: string[] = (config.categories as string[] | undefined) || [];

  const addCategory = () => {
    const category = categoryInput.trim();
    if (category && !categories.includes(category)) {
      onChange({ ...config, categories: [...categories, category] });
      setCategoryInput('');
    }
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.textToClassify} description={acf.textToClassifyDesc} required>
        <VariableInput
          value={(config.text as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, text: v })}
          placeholder="{{trigger.data.message}}"
          multiline
          rows={4}
          triggerType={triggerType}
          steps={steps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      </FormField>

      <FormField label={acf.categories} description={acf.categoriesDesc} required>
        <div className="flex gap-2">
          <Input
            value={categoryInput}
            onChange={(e) => setCategoryInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCategory())}
            placeholder={acf.typeCategoryAndEnter}
            className="flex-1"
          />
          <Button type="button" variant="outline" size="sm" onClick={addCategory}>
            <Plus className="h-3 w-3" />
          </Button>
        </div>
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {categories.map((category) => (
              <Badge key={category} variant="secondary" className="gap-1">
                {category}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onChange({ ...config, categories: categories.filter((c) => c !== category) })}
                  aria-label={t.common.actions.remove}
                  className="ml-0.5 hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </Button>
              </Badge>
            ))}
          </div>
        )}
      </FormField>

      <FormField label={acf.model} description={acf.modelDesc}>
        <AiStepModelInput
          value={config.model as string | undefined}
          onChange={(model) => onChange({ ...config, model })}
          placeholder={st('sweep.weldflow.actionConfig.recommendedDefaultPlaceholder')}
        />
      </FormField>
    </div>
  );
}


// ============================================================================
// Approval step (manual_step)
// ============================================================================

/**
 * The approvers an approval step lists. Older steps stored one reviewer as
 * `assignTo: 'specific_user'` + `assigneeId`; the engine still reads that.
 */
function approverIdsOf(config: Record<string, unknown>): string[] {
  if (Array.isArray(config.approverIds)) return config.approverIds.filter((id): id is string => typeof id === 'string');
  return config.assignTo === 'specific_user' && typeof config.assigneeId === 'string' && config.assigneeId
    ? [config.assigneeId]
    : [];
}

/**
 * manual_step — an approval. The run pauses until one of the approvers (or,
 * with none listed, a member who may manage runs) approves or rejects it on
 * the run page; the next steps read the decision as {{steps.<id>.approved}}.
 * Executed by workflow-worker engine/actions/interactive.ts.
 */
function ManualStepForm({
  config,
  onChange,
  workspaceMembers = [],
  triggerType,
  steps = [],
  workflowVariables = [],
  extraVariableGroups,
  excludeGroups,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  workspaceMembers?: WorkspaceMember[];
  triggerType?: string;
  steps?: WorkflowStep[];
  workflowVariables?: WorkflowVariable[];
  extraVariableGroups?: VariableGroup[];
  excludeGroups?: string[];
}>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  const ta = acf.approvalStep;
  const variableProps = { triggerType, steps, workflowVariables, extraVariableGroups, excludeGroups };
  const [approversOpen, setApproversOpen] = useState(false);
  const approverIds = approverIdsOf(config);

  const toggleApprover = (userId: string) => {
    const next = approverIds.includes(userId)
      ? approverIds.filter((id) => id !== userId)
      : [...approverIds, userId];
    // Writing the list retires the legacy single-reviewer fields.
    const rest = Object.fromEntries(
      Object.entries(config).filter(([key]) => key !== 'assignTo' && key !== 'assigneeId'),
    );
    onChange({ ...rest, approverIds: next });
  };

  return (
    <div className="space-y-4">
      <FormField label={acf.manualTitle} description={ta.titleDesc} required>
        <VariableInput
          value={(config.title as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, title: v })}
          placeholder={ta.titlePlaceholder}
          {...variableProps}
        />
      </FormField>

      <FormField label={ta.instructions} description={ta.instructionsDesc}>
        <VariableInput
          value={(config.description as string | undefined) || ''}
          onChange={(v) => onChange({ ...config, description: v })}
          placeholder={ta.instructionsPlaceholder}
          multiline
          rows={3}
          {...variableProps}
        />
      </FormField>

      <FormField label={ta.approvers} description={ta.approversDesc}>
        <Popover open={approversOpen} onOpenChange={setApproversOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" role="combobox" aria-expanded={approversOpen} className="w-full justify-between h-auto min-h-10">
              {approverIds.length === 0 ? (
                <span className="text-muted-foreground">{ta.selectApprovers}</span>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {approverIds.map((userId) => {
                    const member = workspaceMembers.find((m) => m.id === userId);
                    return (
                      <Badge key={userId} variant="secondary" className="text-xs">
                        {member?.name || userId}
                      </Badge>
                    );
                  })}
                </div>
              )}
              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[350px] p-0" align="start">
            <Command>
              <CommandInput placeholder={acf.searchUsers} />
              <CommandList>
                <CommandEmpty>{acf.noUsersFound}</CommandEmpty>
                <CommandGroup>
                  {workspaceMembers.map((member) => {
                    const isSelected = approverIds.includes(member.id);
                    return (
                      <CommandItem key={member.id} value={`${member.name} ${member.email}`} onSelect={() => toggleApprover(member.id)}>
                        <MemberPickRow member={member} isSelected={isSelected} />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </FormField>

      <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
        <p>{ta.waitNote}</p>
        <p>{ta.decisionNote}</p>
      </div>
    </div>
  );
}

type ConfigOnlyForm = ComponentType<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>;

/** Action types whose form needs nothing but the step config and its change handler. */
const CONFIG_ONLY_FORMS = new Map<string, ConfigOnlyForm>([
  ['delay', DelayForm],
  ['wait', DelayForm],
  // Helpdesk actions
  ['tag_conversation', TagConversationForm],
  ['change_conversation_status', ChangeConversationStatusForm],
  ['change_priority', ChangePriorityForm],
  ['send_reply', SendReplyForm],
  ['add_internal_note', AddInternalNoteForm],
  ['create_ticket_from_conversation', CreateTicketFromConversationForm],
  ['apply_sla', ApplySlaForm],
  ['trigger_csat', TriggerCsatForm],
  // Bot actions
  ['send_message', SendBotMessageForm],
  ['send_choices', SendChoicesForm],
  ['collect_input', CollectInputForm],
  ['collect_customer_info', CollectCustomerInfoForm],
]);

/** Action types whose form takes the step config plus the variable-picker inputs. */
const VARIABLE_STEP_FORMS = new Map<string, ComponentType<VariableStepFormProps>>([
  ['create_customer', CreateCustomerForm],
  ['create_lead', LeadForm],
  ['create_deal', DealForm],
  ['move_deal_stage', MoveDealStageForm],
  ['log_activity', LogActivityForm],
  ['post_chat_message', PostChatMessageForm],
  ['slack.post_message', SlackPostMessageForm],
  ['create_conversation', CreateConversationForm],
  ['parse_alert', ParseAlertForm],
  // WeldMail and the web
  ['read_email', ReadEmailForm],
  ['reply_email', ReplyEmailForm],
  ['read_web_pages', ReadWebPagesForm],
  // WeldBound
  ['bound.subscribe', BoundSubscribeForm],
  ['bound.unsubscribe', BoundUnsubscribeForm],
  // WeldMerge
  ['merge.create_issue', MergeCreateIssueForm],
  ['merge.update_issue', MergeUpdateIssueForm],
  ['merge.update_finding', MergeUpdateFindingForm],
  ['merge.comment_on_issue', MergeCommentForm],
  // Re-enabled AI action types (see apps/workers/workflow-worker/src/engine/actions/ai.ts).
  // Only these two — ai_extract/ai_summarize/ai_auto_reply/ai_agent stay unavailable.
  ['ai_generate', AiGenerateForm],
  ['ai_classify', AiClassifyForm],
]);

export function ActionConfigForm({
  actionType,
  config,
  onChange,
  emailAccounts = [],
  workspaceMembers = [],
  workflowSteps = [],
  currentStepIndex = 0,
  workflowVariables = [],
  triggerType,
  extraVariableGroups,
  excludeGroups,
  conditionFieldPlaceholder,
}: Readonly<ActionConfigFormProps>) {
  const { t } = useI18n();
  const acf = t.weldconnect.actionConfigForm;
  // Get previous steps for variable context
  const previousSteps = workflowSteps.slice(0, currentStepIndex);

  const renderForm = () => {
    const ConfigForm = CONFIG_ONLY_FORMS.get(actionType);
    if (ConfigForm) return <ConfigForm config={config} onChange={onChange} />;
    const VariableForm = VARIABLE_STEP_FORMS.get(actionType);
    if (VariableForm) {
      return (
        <VariableForm
          config={config}
          onChange={onChange}
          triggerType={triggerType}
          steps={previousSteps}
          workflowVariables={workflowVariables}
          extraVariableGroups={extraVariableGroups}
          excludeGroups={excludeGroups}
        />
      );
    }

    switch (actionType) {
      case 'send_email':
      case 'email':
        return (
          <SendEmailForm
            config={config}
            onChange={onChange}
            emailAccounts={emailAccounts}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'http_request':
      case 'http':
      case 'webhook':
      case 'api_call':
        return (
          <HttpRequestForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'condition':
      case 'if':
      case 'branch':
        return (
          <ConditionForm
            config={config}
            onChange={onChange}
            workflowSteps={workflowSteps}
            currentStepIndex={currentStepIndex}
            triggerType={triggerType}
            workflowVariables={workflowVariables}
            fieldPlaceholder={conditionFieldPlaceholder}
          />
        );

      case 'log_message':
      case 'log':
      case 'debug':
        return (
          <LogMessageForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'transform_data':
      case 'transform':
        return (
          <TransformDataForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'create_contact':
      case 'update_contact':
        return (
          <ContactForm
            config={config}
            onChange={onChange}
            isUpdate={actionType === 'update_contact'}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'github.create_issue':
        return (
          <GithubCreateIssueForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'github.create_comment':
        return (
          <GithubCreateCommentForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'google_sheets.append_row':
        return (
          <GoogleSheetsAppendRowForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'google_sheets.update_row':
        return (
          <GoogleSheetsUpdateRowForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'gmail.send_email':
        return (
          <GmailSendEmailForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'google_calendar.create_event':
        return (
          <GoogleCalendarCreateEventForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'create_task':
        return (
          <CreateTaskForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            workspaceMembers={workspaceMembers}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      case 'create_record':
        return (
          <RecordForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'update_record':
        return (
          <RecordForm
            config={config}
            onChange={onChange}
            isUpdate
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'delete_record':
        return (
          <DeleteRecordForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'query_data':
      case 'query':
        return (
          <QueryDataForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'loop':
      case 'iterate':
        return (
          <LoopForm
            config={config}
            onChange={onChange}
            workflowSteps={workflowSteps}
            currentStepIndex={currentStepIndex}
            triggerType={triggerType}
            workflowVariables={workflowVariables}
          />
        );

      case 'set_variable':
      case 'assign':
        return (
          <SetVariableForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
          />
        );

      case 'send_notification':
      case 'notification':
        return (
          <SendNotificationForm
            config={config}
            onChange={onChange}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            workspaceMembers={workspaceMembers}
          />
        );

      // Helpdesk actions
      case 'assign_conversation':
        return <AssignConversationForm config={config} onChange={onChange} workspaceMembers={workspaceMembers} />;
      case 'ai_auto_reply':
        // AI has been removed platform-wide — this step type can no longer
        // be configured. <AiAutoReplyForm> is left defined but unreachable.
        return <AiUnavailable variant="inline" />;

      // AI Agent — AI has been removed platform-wide, this step type can no
      // longer be configured. <AiAgentForm> is left defined but unreachable.
      case 'ai_agent':
        return <AiUnavailable variant="inline" />;

      // Human-in-the-loop: an approval
      case 'manual_step':
        return (
          <ManualStepForm
            config={config}
            onChange={onChange}
            workspaceMembers={workspaceMembers}
            triggerType={triggerType}
            steps={previousSteps}
            workflowVariables={workflowVariables}
            extraVariableGroups={extraVariableGroups}
            excludeGroups={excludeGroups}
          />
        );

      // Attribute setters — pick a definition instead of hand-editing JSON.
      case 'set_contact_attribute':
        return <SetAttributeForm config={config} onChange={onChange} entityType="person" acf={acf} />;
      case 'set_conversation_attribute':
        return <SetAttributeForm config={config} onChange={onChange} entityType="conversation" acf={acf} />;

      default:
        // Generic JSON editor as fallback
        return (
          <FormField label={acf.configurationJson}>
            <Textarea
              value={JSON.stringify(config, null, 2)}
              onChange={(e) => {
                try {
                  onChange(JSON.parse(e.target.value));
                } catch {
                  // Invalid JSON, ignore
                }
              }}
              placeholder="{}"
              rows={10}
              className="font-mono text-sm"
            />
          </FormField>
        );
    }
  };

  return <div className="space-y-4">{renderForm()}</div>;
}
