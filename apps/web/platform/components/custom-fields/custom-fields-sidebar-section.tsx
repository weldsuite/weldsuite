
import { useEffect, useState, useRef, useCallback } from 'react';
import { DateInput } from '@weldsuite/ui/components/date-input';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  Star,
  Check,
  X,
  ExternalLink,
  Type,
  AlignLeft,
  Hash,
  Mail,
  Phone,
  Link,
  Calendar,
  ToggleLeft,
  ChevronDown,
  List,
  DollarSign,
  Paperclip,
  User,
  Database,
  Braces,
  type LucideIcon,
} from 'lucide-react';
import { useCustomFields } from '@/hooks/use-custom-fields';
import { toast } from 'sonner';
import { numberRangeError } from '@/components/entity-grid/utils/number-range';
import { numberRangeOf } from './to-grid-columns';
import { useTranslations } from '@weldsuite/i18n/client';
import { cn } from '@/lib/utils';
import type { CustomFieldDefinition } from '@/lib/api/domains/settings';
import { asText } from '@weldsuite/text';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { calendarDayInputValue, parseCalendarDay } from '@/lib/calendar-day';
import { MemberSelect } from '@/components/team/member-select';
import { FileFieldControl } from './file-field';
import { formatFieldCurrency, formatFieldNumber } from './field-values';

interface CustomFieldsSidebarSectionProps {
  entityType: string;
  values: Record<string, unknown> | null | undefined;
  /**
   * Persist the full updated customFields blob. The component owns the merge
   * (`{ ...values, [slug]: newValue }`) and hands the result back to the
   * parent, which is responsible for the actual mutation. Give the section the
   * record's id as `key`: it remembers edits that are still being saved.
   */
  onSave: (next: Record<string, unknown>) => Promise<void>;
  /** Optional post-save hook (cache invalidation, toasts). */
  onSaved?: () => void;
  hideHeader?: boolean;
  /**
   * `stacked` (default) — the standalone section look: a "Custom Fields"
   * heading, grouped sub-sections, label-above-value fields.
   *
   * `row` — fold the fields straight into a surrounding Details list. No
   * heading, no group sub-sections, no separator; each field renders as an
   * icon + label + inline value row matching `PropertyRow`, so custom fields
   * read as part of the standard fields rather than a separate category.
   */
  layout?: 'stacked' | 'row';
  /** Show the values without letting the viewer change them. */
  readOnly?: boolean;
}

export function CustomFieldsSidebarSection({
  entityType,
  values,
  onSave,
  onSaved,
  hideHeader,
  layout = 'stacked',
  readOnly = false,
}: Readonly<CustomFieldsSidebarSectionProps>) {
  const t = useTranslations();
  // Shared react-query cache (same key as the list grids' custom columns), so a
  // field added or changed in Settings › Custom Fields shows up in an open
  // record panel too: the settings mutations invalidate this key. The old
  // mount-once fetch kept a panel on the definitions it first saw.
  const { data: fieldDefsData, isLoading } = useCustomFields(entityType, !!entityType);
  const fieldDefs: CustomFieldDefinition[] = fieldDefsData ?? [];

  // Fields `values` does not hold yet. Leaving one field saves it while the next
  // is already being edited; as every save sends all fields, the second would
  // otherwise put the first one's old value back.
  const pendingRef = useRef(new Map<string, { value: unknown; saved: boolean }>());
  useEffect(() => {
    for (const [slug, edit] of pendingRef.current) {
      if (edit.saved) pendingRef.current.delete(slug);
    }
  }, [values]);

  /** False when the value could not be saved. */
  const handleUpdateField = useCallback(async (slug: string, newValue: unknown): Promise<boolean> => {
    const pending = pendingRef.current;
    const edit = { value: newValue, saved: false };
    pending.set(slug, edit);
    try {
      await onSave({
        ...values,
        ...Object.fromEntries([...pending].map(([field, { value }]) => [field, value])),
      });
      edit.saved = true;
      onSaved?.();
      return true;
    } catch {
      if (pending.get(slug) === edit) pending.delete(slug);
      toast.error(t('sweep.entities.updateFieldFailed'));
      return false;
    }
  }, [values, onSave, onSaved, t]);

  if (isLoading || fieldDefs.length === 0) return null;

  // Group fields: ungrouped first, then by group name
  const ungrouped = fieldDefs.filter(d => !d.group);
  const grouped = fieldDefs.filter(d => d.group);
  const groups = [...new Set(grouped.map(d => d.group!))];

  if (layout === 'row') {
    // Flattened into the surrounding Details list — no heading, no group
    // sub-sections, no separator. Groups collapse into a single ordered list
    // so the fields blend in with the standard PropertyRows above them.
    const orderedDefs = [...ungrouped, ...grouped];
    return (
      <div className="space-y-1">
        {orderedDefs.map(def => (
          <EditableCustomField
            key={def.slug}
            def={def}
            value={values?.[def.slug]}
            onUpdate={handleUpdateField}
            readOnly={readOnly}
            layout="row"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!hideHeader && <h3 className="text-sm font-medium text-foreground">{t('sweep.entities.customFieldsHeading')}</h3>}

      {ungrouped.length > 0 && (
        <div className="space-y-2">
          {ungrouped.map(def => (
            <EditableCustomField
              key={def.slug}
              def={def}
              value={values?.[def.slug]}
              onUpdate={handleUpdateField}
            readOnly={readOnly}
            />
          ))}
        </div>
      )}

      {groups.map(group => (
        <div key={group} className="space-y-2">
          <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{group}</span>
          {grouped.filter(d => d.group === group).map(def => (
            <EditableCustomField
              key={def.slug}
              def={def}
              value={values?.[def.slug]}
              onUpdate={handleUpdateField}
            readOnly={readOnly}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

// Field-type → icon, keyed by the canonical `FIELD_TYPES` values from the
// custom-fields settings catalog (see app/settings/custom-fields/entity-types).
// Kept local to avoid importing from a settings page component. Unknown types
// fall back to the generic `Braces` glyph.
const FIELD_TYPE_ICON: Record<string, LucideIcon> = {
  text: Type,
  textarea: AlignLeft,
  number: Hash,
  date: Calendar,
  boolean: ToggleLeft,
  single_select: ChevronDown,
  multi_select: List,
  url: Link,
  email: Mail,
  phone: Phone,
  currency: DollarSign,
  rating: Star,
  file: Paperclip,
  user_ref: User,
  entity_ref: Database,
};

/** Everything the per-layout field renderers need from `EditableCustomField`. */
interface FieldContext {
  def: CustomFieldDefinition;
  value: unknown;
  hasValue: boolean;
  isSaving: boolean;
  isEditing: boolean;
  editValue: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onEditValueChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onStartEdit: () => void;
  onImmediateSave: (value: unknown) => void;
}

const INLINE_INPUT_CLASS =
  'flex-1 min-w-0 text-sm bg-white dark:bg-background border border-gray-200 dark:border-border rounded-[9px] px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-500';

function EditableCustomField({
  def,
  value,
  onUpdate,
  layout = 'stacked',
  readOnly = false,
}: Readonly<{
  def: CustomFieldDefinition;
  value: unknown;
  onUpdate: (slug: string, value: unknown) => Promise<boolean>;
  layout?: 'stacked' | 'row';
  readOnly?: boolean;
}>) {
  const t = useTranslations();
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter, the buttons and leaving the field can follow each other before the
  // next render: only the first one counts.
  const busyRef = useRef(false);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const storedText = def.fieldType === 'date' ? calendarDayInputValue(value) : asText(value ?? '');

  const handleStartEdit = () => {
    busyRef.current = false;
    setEditValue(storedText);
    setIsEditing(true);
  };

  const closeEditor = () => {
    busyRef.current = true;
    setIsEditing(false);
  };

  const handleSave = async () => {
    // Half a date, or no number at all: the input reads as empty, and saving
    // that would clear the field.
    if (busyRef.current || inputRef.current?.validity.badInput) return;
    if (editValue.trim() === storedText.trim()) {
      closeEditor();
      return;
    }
    busyRef.current = true;
    setIsSaving(true);
    try {
      let parsedValue: unknown = editValue.trim();
      if (def.fieldType === 'number' || def.fieldType === 'currency') {
        parsedValue = parsedValue === '' ? null : Number(parsedValue);
        const rangeError = typeof parsedValue === 'number' ? numberRangeError(parsedValue, numberRangeOf(def), t) : null;
        if (rangeError) {
          // Stay in the editor so the value can be corrected.
          busyRef.current = false;
          toast.error(rangeError);
          return;
        }
      }
      if (await onUpdate(def.slug, parsedValue === '' ? null : parsedValue)) {
        closeEditor();
      } else {
        // Not saved: keep what was typed.
        busyRef.current = false;
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    closeEditor();
    setEditValue('');
  };

  const handleImmediateSave = async (newValue: unknown) => {
    setIsSaving(true);
    try {
      await onUpdate(def.slug, newValue);
    } finally {
      setIsSaving(false);
    }
  };

  const ctx: FieldContext = {
    def,
    value,
    hasValue: value != null && value !== '' && !(Array.isArray(value) && value.length === 0),
    // Read-only reuses the controls' disabled state and never enters edit mode.
    isSaving: isSaving || readOnly,
    isEditing,
    editValue,
    inputRef,
    onEditValueChange: setEditValue,
    onSave: () => void handleSave(),
    onCancel: handleCancel,
    onStartEdit: readOnly ? () => {} : handleStartEdit,
    onImmediateSave: handleImmediateSave,
  };

  // Row layout — an icon + label + inline value row matching `PropertyRow`,
  // so custom fields sit inside the Details list rather than in a separate
  // section. The type-specific editors are the same as the stacked variant;
  // only the surrounding shell (label placement) differs.
  return layout === 'row' ? <RowField ctx={ctx} /> : <StackedField ctx={ctx} />;
}

function EditActions({
  isSaving,
  onSave,
  onCancel,
}: Readonly<{ isSaving: boolean; onSave: () => void; onCancel: () => void }>) {
  return (
    <>
      <Button
        variant="ghost"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onSave}
        disabled={isSaving}
        className="p-0.5 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/20 rounded transition-colors"
      >
        <Check className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant="ghost"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onCancel}
        className="p-0.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-secondary rounded transition-colors"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </>
  );
}

/** Inline input + save/cancel buttons for the date and text-like field types. */
function InlineEditor({ ctx, className }: Readonly<{ ctx: FieldContext; className: string }>) {
  const { def, isSaving, editValue, inputRef, onEditValueChange, onSave, onCancel } = ctx;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onSave();
    if (e.key === 'Escape') onCancel();
  };

  let input: React.ReactNode;
  if (def.fieldType === 'date') {
    input = (
      <DateInput
        ref={inputRef}
        defaultValue={editValue}
        onChange={(e) => onEditValueChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={onSave}
        disabled={isSaving}
        className={INLINE_INPUT_CLASS}
      />
    );
  } else {
    const isNumeric = def.fieldType === 'number' || def.fieldType === 'currency';
    input = (
      <input
        ref={inputRef}
        type={isNumeric ? 'number' : 'text'}
        value={editValue}
        onChange={(e) => onEditValueChange(e.target.value)}
        onKeyDown={handleKeyDown}
        // Leaving the field saves it, as in every other field of a record.
        onBlur={onSave}
        disabled={isSaving}
        step={def.fieldType === 'currency' ? '0.01' : undefined}
        min={numberRangeOf(def).min}
        max={numberRangeOf(def).max}
        className={INLINE_INPUT_CLASS}
      />
    );
  }

  return (
    <div className={className}>
      {input}
      <EditActions isSaving={isSaving} onSave={onSave} onCancel={onCancel} />
    </div>
  );
}

export function BooleanControl({
  value,
  isSaving,
  onChange,
  label,
}: Readonly<{ value: unknown; isSaving: boolean; onChange: (checked: boolean) => void; label?: string }>) {
  return <Switch aria-label={label} checked={!!value} disabled={isSaving} onCheckedChange={(checked) => onChange(checked)} />;
}

export function RatingControl({
  def,
  value,
  isSaving,
  onChange,
  className,
}: Readonly<{
  def: Pick<CustomFieldDefinition, 'config'>;
  value: unknown;
  isSaving: boolean;
  onChange: (rating: number) => void;
  className: string;
}>) {
  const maxRating = (def.config as { maxRating?: number } | null)?.maxRating ?? 5;
  const ratingValue = Number(value) || 0;
  return (
    <div className={className}>
      {Array.from({ length: maxRating }, (_, i) => (
        <Button
          key={i}
          type="button"
          variant="ghost"
          disabled={isSaving}
          aria-label={`${i + 1}/${maxRating}`}
          aria-pressed={i < ratingValue}
          onClick={() => onChange(ratingValue === i + 1 ? 0 : i + 1)}
          className="h-auto p-0 focus:outline-none disabled:opacity-50 has-[>svg]:px-0.5"
        >
          <Star
            className={cn(
              'h-4 w-4 transition-colors',
              i < ratingValue
                ? 'fill-yellow-400 text-yellow-400'
                : 'text-muted-foreground/30 hover:text-yellow-300',
            )}
          />
        </Button>
      ))}
    </div>
  );
}

function SingleSelectControl({
  def,
  hasValue,
  value,
  isSaving,
  placeholder,
  onChange,
}: Readonly<{
  def: CustomFieldDefinition;
  hasValue: boolean;
  value: unknown;
  isSaving: boolean;
  placeholder: string;
  onChange: (value: string | null) => void;
}>) {
  const t = useTranslations();
  const options = def.options ?? [];
  return (
    <Select
      value={hasValue ? String(value) : ''}
      disabled={isSaving}
      onValueChange={(v) => onChange(v === '__clear__' ? null : v)}
    >
      <SelectTrigger className="h-7 text-sm">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__clear__">
          <span className="text-muted-foreground">{t('sweep.entities.clear')}</span>
        </SelectItem>
        {options.map(opt => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function MultiSelectControl({
  def,
  value,
  isSaving,
  onChange,
  className,
}: Readonly<{
  def: Pick<CustomFieldDefinition, 'options'>;
  value: unknown;
  isSaving: boolean;
  onChange: (values: string[]) => void;
  className: string;
}>) {
  const options = def.options ?? [];
  const selectedValues = Array.isArray(value) ? (value as string[]) : [];

  const toggleOption = (optionValue: string) => {
    onChange(
      selectedValues.includes(optionValue)
        ? selectedValues.filter(v => v !== optionValue)
        : [...selectedValues, optionValue],
    );
  };

  return (
    <div className={className}>
      {options.map(opt => {
        const isSelected = selectedValues.includes(opt.value);
        return (
          <Button
            key={opt.value}
            type="button"
            variant="ghost"
            disabled={isSaving}
            aria-pressed={isSelected}
            onClick={() => toggleOption(opt.value)}
            className="h-auto p-0 disabled:opacity-50"
          >
            <Badge
              variant={isSelected ? 'default' : 'outline'}
              className="cursor-pointer"
              style={isSelected && opt.color ? { backgroundColor: opt.color, color: '#fff' } : undefined}
            >
              {opt.label}
            </Badge>
          </Button>
        );
      })}
    </div>
  );
}

/** A Person or File field: picking someone, or attaching a file, saves at once. */
function ReferenceControl({ ctx }: Readonly<{ ctx: FieldContext }>) {
  const { def, value, isSaving, onImmediateSave } = ctx;
  return def.fieldType === 'file' ? (
    <FileFieldControl label={def.name} value={value} disabled={isSaving} onChange={onImmediateSave} />
  ) : (
    <MemberSelect
      value={asText(value)}
      disabled={isSaving}
      onChange={(userId) => onImmediateSave(userId || null)}
      className="h-8"
    />
  );
}

const ROW_EDITOR_CLASS = 'flex items-center gap-1.5';
const STACKED_EDITOR_CLASS = 'flex items-center gap-1.5 mt-0.5';

function RowDisplayContent({
  ctx,
  placeholder,
}: Readonly<{ ctx: FieldContext; placeholder: string }>) {
  const { def, value, hasValue } = ctx;
  if (!hasValue) return <span className="text-muted-foreground">{placeholder}</span>;
  if (def.fieldType === 'date') return <span className="tabular-nums">{parseCalendarDay(value)?.toLocaleDateString(getIntlLocale(getLocale()))}</span>;
  return <>{renderDisplayValue(def, value, hasValue)}</>;
}

function RowCell({ ctx, placeholder }: Readonly<{ ctx: FieldContext; placeholder: string }>) {
  const { def, value, hasValue, isSaving, isEditing, onStartEdit, onImmediateSave } = ctx;

  switch (def.fieldType) {
    case 'boolean':
      return <BooleanControl label={def.name} value={value} isSaving={isSaving} onChange={onImmediateSave} />;
    case 'rating':
      return (
        <RatingControl
          def={def}
          value={value}
          isSaving={isSaving}
          onChange={onImmediateSave}
          className="flex items-center gap-0.5"
        />
      );
    case 'single_select':
      return (
        <SingleSelectControl
          def={def}
          hasValue={hasValue}
          value={value}
          isSaving={isSaving}
          placeholder={placeholder}
          onChange={onImmediateSave}
        />
      );
    case 'multi_select':
      return (
        <MultiSelectControl
          def={def}
          value={value}
          isSaving={isSaving}
          onChange={onImmediateSave}
          className="flex flex-wrap gap-1"
        />
      );
    case 'user_ref':
    case 'file':
      return <ReferenceControl ctx={ctx} />;
    default:
      // date, text, textarea, email, phone, url, number, currency
      return isEditing ? (
        <InlineEditor ctx={ctx} className={ROW_EDITOR_CLASS} />
      ) : (
        <div
          className="cursor-text rounded-[9px] px-2 -mx-2 hover:bg-muted/50 transition-colors flex items-center min-h-[32px]"
          role="button"
          tabIndex={0}
          onClick={onStartEdit}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onStartEdit();
            }
          }}
        >
          <RowDisplayContent ctx={ctx} placeholder={placeholder} />
        </div>
      );
  }
}

function RowField({ ctx }: Readonly<{ ctx: FieldContext }>) {
  const t = useTranslations();
  const { def } = ctx;
  const FieldIcon = FIELD_TYPE_ICON[def.fieldType] ?? Braces;
  const placeholder = t('sweep.entities.setFieldPlaceholder', { label: def.name });

  return (
    <div className="grid grid-cols-[120px_1fr_auto] gap-2 items-center group/row min-h-[32px]">
      {/* Field-type icon mirrors the standard PropertyRows so custom fields
          read as part of the Details list rather than a separate, icon-less
          category. */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <FieldIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">{def.name}</span>
      </div>
      <div className="text-sm min-w-0">
        <RowCell ctx={ctx} placeholder={placeholder} />
      </div>
    </div>
  );
}

function LabeledField({ name, children }: Readonly<{ name: string; children: React.ReactNode }>) {
  return (
    <div>
      <span className="text-xs text-muted-foreground">{name}</span>
      {children}
    </div>
  );
}

function StackedDisplayContent({ ctx }: Readonly<{ ctx: FieldContext }>) {
  const { def, value, hasValue } = ctx;
  if (hasValue && def.fieldType === 'date') {
    return <span className="text-sm tabular-nums">{parseCalendarDay(value)?.toLocaleDateString(getIntlLocale(getLocale()))}</span>;
  }
  return <>{renderDisplayValue(def, value, hasValue)}</>;
}

function StackedField({ ctx }: Readonly<{ ctx: FieldContext }>) {
  const { def, value, hasValue, isSaving, isEditing, onStartEdit, onImmediateSave } = ctx;

  switch (def.fieldType) {
    // Boolean toggle — immediate save, no edit mode
    case 'boolean':
      return (
        <div className="flex items-center justify-between rounded -mx-1 px-1 py-0.5">
          <span className="text-xs text-muted-foreground">{def.name}</span>
          <BooleanControl label={def.name} value={value} isSaving={isSaving} onChange={onImmediateSave} />
        </div>
      );
    // Rating — immediate save via clickable stars
    case 'rating':
      return (
        <LabeledField name={def.name}>
          <RatingControl
            def={def}
            value={value}
            isSaving={isSaving}
            onChange={onImmediateSave}
            className="flex items-center gap-0.5 mt-0.5"
          />
        </LabeledField>
      );
    // Single select — immediate save via dropdown
    case 'single_select':
      return (
        <LabeledField name={def.name}>
          <div className="mt-0.5">
            <SingleSelectControl
              def={def}
              hasValue={hasValue}
              value={value}
              isSaving={isSaving}
              placeholder="—"
              onChange={onImmediateSave}
            />
          </div>
        </LabeledField>
      );
    // Multi select — toggle individual options immediately
    case 'multi_select':
      return (
        <LabeledField name={def.name}>
          <MultiSelectControl
            def={def}
            value={value}
            isSaving={isSaving}
            onChange={onImmediateSave}
            className="flex flex-wrap gap-1 mt-1"
          />
        </LabeledField>
      );
    // Person and file: a picker, saved at once
    case 'user_ref':
    case 'file':
      return (
        <LabeledField name={def.name}>
          <div className="mt-0.5">
            <ReferenceControl ctx={ctx} />
          </div>
        </LabeledField>
      );
    default:
      // Date and text-like fields (text, textarea, email, phone, url, number, currency)
      if (isEditing) {
        return (
          <LabeledField name={def.name}>
            <InlineEditor ctx={ctx} className={STACKED_EDITOR_CLASS} />
          </LabeledField>
        );
      }
      return (
        <div
          className="rounded -mx-1 px-1 cursor-text hover:bg-gray-50 dark:hover:bg-secondary/50 transition-colors"
          role="button"
          tabIndex={0}
          onClick={onStartEdit}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onStartEdit();
            }
          }}
        >
          <span className="text-xs text-muted-foreground">{def.name}</span>
          <div className="mt-0.5">
            <StackedDisplayContent ctx={ctx} />
          </div>
        </div>
      );
  }
}

function renderDisplayValue(def: CustomFieldDefinition, value: unknown, hasValue: boolean) {
  if (!hasValue) {
    return <span className="text-sm text-muted-foreground">—</span>;
  }

  switch (def.fieldType) {
    case 'email':
      return (
        <a href={`mailto:${String(value)}`} className="text-sm text-blue-600 hover:underline" onClick={(e) => e.stopPropagation()}>
          {String(value)}
        </a>
      );

    case 'phone':
      return (
        <a href={`tel:${String(value)}`} className="text-sm text-blue-600 hover:underline" onClick={(e) => e.stopPropagation()}>
          {String(value)}
        </a>
      );

    case 'url':
      return (
        <a
          href={String(value)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-blue-600 hover:underline inline-flex items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {String(value)}
          <ExternalLink className="h-3 w-3" />
        </a>
      );

    case 'number':
      return <span className="text-sm">{formatFieldNumber(value)}</span>;

    case 'currency':
      return <span className="text-sm">{formatFieldCurrency(def, value)}</span>;

    default:
      return <span className="text-sm">{String(value)}</span>;
  }
}
