/**
 * An employee's custom fields as rows of a Details list, grouped in the
 * sections HR put them in: on the employee panel and in My HR. Each row saves
 * only its own field, and is read-only where the viewer may not edit.
 */

import { useId, useRef, useState, type ChangeEvent, type ComponentType, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  AlignLeft,
  Calendar,
  ChevronDown,
  Coins,
  Hash,
  Link,
  List,
  Loader2,
  Mail,
  Paperclip,
  Phone,
  Star,
  ToggleLeft,
  Type,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { HrCustomFieldType } from '@weldsuite/app-api-client/schemas/weldhr';
import { asText } from '@weldsuite/text';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { BooleanControl, MultiSelectControl } from '@/components/custom-fields/custom-fields-sidebar-section';
import { RatingControl } from '@/components/custom-fields/rating-control';
import { numberRangeOf } from '@/components/custom-fields/to-grid-columns';
import { numberRangeError } from '@/components/entity-grid/utils/number-range';
import { PropertyRow } from '@/components/objects/_shared/property-row';
import { PanelRow } from '@/components/objects/_shared/record-panel-parts';
import { SelectPropertyRow } from '@/components/objects/_shared/select-property-row';
import { MemberSelect } from '@/components/team/member-select';
import { errorMessage } from '../shared';
import { formatHrFieldValue, hrFieldFile, hrFieldSections, type HrFieldDefinition, type HrFieldLabels } from './format';

export const HR_FIELD_ICON: Record<HrCustomFieldType, ComponentType<{ className?: string }>> = {
  text: Type,
  textarea: AlignLeft,
  number: Hash,
  date: Calendar,
  single_select: ChevronDown,
  multi_select: List,
  boolean: ToggleLeft,
  file: Paperclip,
  user_ref: User,
  email: Mail,
  phone: Phone,
  url: Link,
  currency: Coins,
  rating: Star,
};

/** What hr-api takes: `FILE_TYPES` and `FILE_MAX_BYTES` in rust/modules/hr/src/custom_fields.rs. */
const FILE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
const FILE_MAX_BYTES = 10 * 1024 * 1024;

type Translate = ReturnType<typeof useTranslations>;

export function hrFieldLabels(t: Translate): HrFieldLabels {
  return { yes: t('weldhr.common.yes'), no: t('weldhr.common.no'), unknownPerson: t('weldhr.customFields.values.person') };
}

export interface HrCustomFieldRowsProps {
  fields: readonly HrFieldDefinition[];
  values: Record<string, unknown> | null | undefined;
  /** Names of the members in person fields. */
  people: Record<string, string> | undefined;
  canEdit: (field: HrFieldDefinition) => boolean;
  /** Save one field; `null` clears it. */
  onSave: (slug: string, value: unknown) => Promise<unknown>;
  onUpload: (input: { fieldId: string; file: File }) => Promise<unknown>;
  onDownload: (input: { fieldId: string; fileName: string }) => Promise<unknown>;
}

export function HrCustomFieldRows({ fields, values, canEdit, ...row }: Readonly<HrCustomFieldRowsProps>) {
  const headingId = useId();
  return (
    <>
      {hrFieldSections(fields).map((section, index) => {
        const rows = section.fields.map((field) => (
          <HrFieldRow key={field.id} field={field} value={values?.[field.slug]} editable={canEdit(field)} {...row} />
        ));
        if (section.name === null) return <div key="" className="space-y-1">{rows}</div>;
        const id = `${headingId}-${index}`;
        return (
          <section key={section.name} aria-labelledby={id} className="space-y-1 pt-4">
            <h3 id={id} className="text-sm font-semibold text-foreground">
              {section.name}
            </h3>
            {rows}
          </section>
        );
      })}
    </>
  );
}

type RowProps = Omit<HrCustomFieldRowsProps, 'fields' | 'values' | 'canEdit'> & {
  field: HrFieldDefinition;
  value: unknown;
  editable: boolean;
};

function HrFieldRow({ editable, ...props }: Readonly<RowProps>) {
  if (!editable) return <ReadRow {...props} />;
  return (
    <div>
      <EditRow {...props} />
      {props.field.description && <p className="pb-1 pl-[128px] text-xs text-muted-foreground">{props.field.description}</p>}
    </div>
  );
}

const LINK_TYPES = { email: 'email', phone: 'phone', url: 'url' } as const;

function linkType(type: HrCustomFieldType) {
  return type in LINK_TYPES ? LINK_TYPES[type as keyof typeof LINK_TYPES] : undefined;
}

function ReadRow({ field, value, people, onDownload }: Readonly<Omit<RowProps, 'editable'>>) {
  const t = useTranslations();
  const icon = HR_FIELD_ICON[field.fieldType];
  const file = field.fieldType === 'file' ? hrFieldFile(value) : null;
  return (
    <PanelRow
      icon={icon}
      label={field.name}
      type={linkType(field.fieldType)}
      value={formatHrFieldValue(field, value, people, hrFieldLabels(t))}
      renderValue={renderer(field, file ? () => <FileLink field={field} name={file.name} onDownload={onDownload} /> : undefined)}
      tabular={field.fieldType === 'number' || field.fieldType === 'currency'}
    />
  );
}

/** How a value reads that isn't one plain line; undefined leaves it to the row. */
function renderer(field: HrFieldDefinition, file: (() => ReactNode) | undefined) {
  if (file) return file;
  if (field.fieldType !== 'textarea') return undefined;
  return (text: string | null | undefined) => (
    <span className="min-w-0 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{text}</span>
  );
}

/** The same icon, label and value columns as `PropertyRow`, around an editor of its own. */
function EditorRow({ field, children }: Readonly<{ field: HrFieldDefinition; children: ReactNode }>) {
  const Icon = HR_FIELD_ICON[field.fieldType];
  return (
    <div className="grid min-h-[32px] grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
      <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        <Icon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">{field.name}</span>
      </div>
      <div className="min-w-0 text-sm">{children}</div>
    </div>
  );
}

function EditRow({ field, value, people, onSave, onUpload, onDownload }: Readonly<Omit<RowProps, 'editable'>>) {
  const t = useTranslations();
  const [saving, setSaving] = useState(false);
  const icon = HR_FIELD_ICON[field.fieldType];

  /** False when it wasn't saved, and the user was told why. */
  async function attempt(action: () => Promise<unknown>): Promise<boolean> {
    setSaving(true);
    try {
      await action();
      return true;
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.common.saveFailed')));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function save(next: unknown): Promise<boolean> {
    const empty = next === null || next === '' || (Array.isArray(next) && next.length === 0);
    if (empty && field.required) {
      toast.error(t('weldhr.customFields.values.required', { name: field.name }));
      return false;
    }
    return attempt(() => onSave(field.slug, empty ? null : next));
  }

  async function saveNumber(next: string | null) {
    if (next === null) {
      await save(null);
      return;
    }
    const number = Number(next.replace(',', '.'));
    const problem = Number.isFinite(number)
      ? numberRangeError(number, numberRangeOf(field), t)
      : t('weldhr.customFields.values.numberInvalid');
    if (problem) {
      toast.error(problem);
      return;
    }
    await save(number);
  }

  const text = value === null || value === undefined ? null : asText(value);

  switch (field.fieldType) {
    case 'boolean':
      return (
        <EditorRow field={field}>
          <BooleanControl label={field.name} value={value} isSaving={saving} onChange={(checked) => void save(checked)} />
        </EditorRow>
      );
    case 'rating':
      return (
        <EditorRow field={field}>
          <RatingControl
            def={field}
            value={value}
            isSaving={saving}
            onChange={(stars) => void save(stars === 0 ? null : stars)}
            className="flex items-center gap-0.5"
          />
        </EditorRow>
      );
    case 'multi_select':
      return (
        <EditorRow field={field}>
          <MultiSelectControl
            def={field}
            value={value}
            isSaving={saving}
            onChange={(picked) => void save(picked)}
            className="flex flex-wrap gap-1"
          />
        </EditorRow>
      );
    case 'single_select':
      return (
        <SelectPropertyRow icon={icon} label={field.name} value={text} options={field.options ?? []} onChange={(next) => void save(next)} />
      );
    case 'user_ref':
      return (
        <EditorRow field={field}>
          <MemberSelect
            variant="assignee"
            panelRow
            value={text}
            disabled={saving}
            allowClear={!field.required}
            placeholder={t('sweep.entities.setFieldPlaceholder', { label: field.name })}
            onChange={(userId) => void save(userId)}
          />
        </EditorRow>
      );
    case 'file':
      return (
        <EditorRow field={field}>
          <FileEditor
            field={field}
            name={hrFieldFile(value)?.name ?? null}
            busy={saving}
            onPick={(file) => void attempt(() => onUpload({ fieldId: field.id, file }))}
            onRemove={() => void save(null)}
            onDownload={onDownload}
          />
        </EditorRow>
      );
    case 'number':
    case 'currency':
      return (
        <PropertyRow
          icon={icon}
          label={field.name}
          value={text}
          tabular
          renderValue={() => formatHrFieldValue(field, value, people, hrFieldLabels(t))}
          onSave={saveNumber}
        />
      );
    case 'date':
      return (
        <PropertyRow
          icon={icon}
          label={field.name}
          type="date"
          value={text?.slice(0, 10)}
          renderValue={() => formatHrFieldValue(field, value, people, hrFieldLabels(t))}
          onSave={async (next) => {
            await save(next);
          }}
        />
      );
    default:
      return (
        <PropertyRow
          icon={icon}
          label={field.name}
          // "address" is the row's editor of several lines.
          type={field.fieldType === 'textarea' ? 'address' : linkType(field.fieldType)}
          value={text}
          renderValue={renderer(field, undefined)}
          onSave={async (next) => {
            await save(next);
          }}
        />
      );
  }
}

function FileLink({
  field,
  name,
  onDownload,
}: Readonly<{ field: HrFieldDefinition; name: string; onDownload: HrCustomFieldRowsProps['onDownload'] }>) {
  const t = useTranslations();
  async function download() {
    try {
      await onDownload({ fieldId: field.id, fileName: name });
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.common.loadFailed')));
    }
  }
  return (
    <button
      type="button"
      aria-label={t('weldhr.customFields.values.open', { name })}
      onClick={() => void download()}
      className="min-w-0 truncate rounded text-left text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </button>
  );
}

function FileEditor({
  field,
  name,
  busy,
  onPick,
  onRemove,
  onDownload,
}: Readonly<{
  field: HrFieldDefinition;
  name: string | null;
  busy: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
  onDownload: HrCustomFieldRowsProps['onDownload'];
}>) {
  const t = useTranslations();
  const input = useRef<HTMLInputElement>(null);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // So that picking the same file again counts as a change.
    event.target.value = '';
    if (!file) return;
    if (!FILE_TYPES.includes(file.type)) toast.error(t('weldhr.customFields.values.fileType'));
    else if (file.size > FILE_MAX_BYTES) toast.error(t('weldhr.customFields.values.fileSize'));
    else onPick(file);
  }

  const icon = busy ? <Loader2 className="animate-spin" /> : <Upload />;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <input
        ref={input}
        type="file"
        hidden
        accept={FILE_TYPES.join(',')}
        aria-label={field.name}
        data-testid={`hr-field-file-${field.slug}`}
        onChange={pick}
      />
      {name === null ? (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {icon}
          {t('weldhr.customFields.values.upload')}
        </Button>
      ) : (
        <>
          <FileLink field={field} name={name} onDownload={onDownload} />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="size-7 shrink-0"
            disabled={busy}
            aria-label={t('weldhr.customFields.values.replace')}
            title={t('weldhr.customFields.values.replace')}
            onClick={() => input.current?.click()}
          >
            {icon}
          </Button>
          {!field.required && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-7 shrink-0"
              disabled={busy}
              aria-label={t('weldhr.customFields.values.removeFile')}
              title={t('weldhr.customFields.values.removeFile')}
              onClick={onRemove}
            >
              <X />
            </Button>
          )}
        </>
      )}
    </div>
  );
}
