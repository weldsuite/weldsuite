import type { FieldValues, Path, UseFormRegisterReturn, UseFormReturn } from 'react-hook-form';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Switch } from '@weldsuite/ui/components/switch';
import { Badge } from '@weldsuite/ui/components/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { ClearPickerItem, PickerCheck, PickerFooter, PickerScrollArea } from '@weldsuite/ui/components/picker-menu';
import { ChevronDown, Plus } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Link } from '@/lib/router';
import { MemberSelect } from '@/components/team/member-select';
import { cn } from '@/lib/utils';
import { stripWorkspacePrefix } from '@/lib/workspace-url';
import { useI18n } from '@/lib/i18n/provider';
import type { CustomFieldDefinition } from '@/hooks/queries/use-settings-queries';
import { getFieldSpec } from './registry';
import type { TemplateFieldOption, TemplateFieldSpec, TemplateInputType } from './types';
import { useTemplateFieldLabel } from './use-template-field-label';
import type { TemplatePickerTemplate } from './use-template-picker';

/** What the stock `Input` of a text field is given. */
export type TemplateTextInputProps = UseFormRegisterReturn & {
  id: string;
  autoFocus: boolean;
  placeholder?: string;
  maxLength?: number;
};

interface Props<T extends FieldValues> {
  entityType: string;
  /** Slugs to render in order. From `useTemplatePicker`. */
  visibleSlugs: string[];
  /** Custom-field definitions keyed by raw slug (no `cf:` prefix). */
  customFieldBySlug: Record<string, CustomFieldDefinition>;
  /** RHF form — fields are registered directly against their slugs. */
  form: UseFormReturn<T>;
  templateId: string;
  setTemplateId: (id: string) => void;
  templates: TemplatePickerTemplate[];
  /** Label for the default (no-template) tab. Defaults to "Default". */
  defaultTabLabel?: string;
  /**
   * Text fields whose control the host form draws itself (a name with
   * suggestions, say), by slug. The label stays the renderer's.
   */
  inputBySlug?: Record<string, (props: TemplateTextInputProps) => ReactNode>;
}

function htmlInputType(t: TemplateInputType): string {
  switch (t) {
    case 'email':
      return 'email';
    case 'number':
      return 'number';
    case 'phone':
      return 'tel';
    case 'url':
    case 'text':
    case 'textarea':
    default:
      return 'text';
  }
}

/** One field: its label above its control. `min-w-0` lets a long value truncate inside its column. */
const FIELD_CLASS = 'min-w-0 space-y-2';
/** A field that keeps the whole row in the two-column layout. */
const FULL_ROW_CLASS = '@md:col-span-2';

const NO_OPTIONS: TemplateFieldOption[] = [];
function useNoOptions(): TemplateFieldOption[] {
  return NO_OPTIONS;
}

/**
 * A built-in field that picks from a list: a workspace member (`member`), or
 * one of the choices its catalog entry supplies (`select`, the same searchable
 * picker as the record panels). The value is a string under the field's slug;
 * empty means not set.
 */
function PickerFieldInput<T extends FieldValues>({
  spec,
  label,
  form,
}: Readonly<{ spec: TemplateFieldSpec; label: string; form: UseFormReturn<T> }>) {
  const translate = useTranslations();
  // The catalog's own hook. A spec is a constant, so the hook never changes.
  const useOptions = spec.useOptions ?? useNoOptions;
  const options = useOptions();
  const [open, setOpen] = useState(false);
  const name = spec.slug as Path<T>;
  const current = form.watch(name) as unknown;
  const value = typeof current === 'string' ? current : '';
  const placeholder = translate('sweep.entities.setFieldPlaceholder', { label });
  const setValue = (next: string) => form.setValue(name, next as never, { shouldDirty: true });

  if (spec.inputType === 'member') {
    return (
      <MemberSelect
        id={spec.slug}
        value={value}
        onChange={setValue}
        allowClear={spec.clearable !== false}
        placeholder={placeholder}
      />
    );
  }

  // A value that is no longer a choice (a status since removed) still shows.
  const display = options.find((o) => o.value === value)?.label ?? value;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={spec.slug}
          type="button"
          variant="ghost"
          className="border-input flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm font-normal shadow-none"
        >
          <span className={display ? 'truncate' : 'text-muted-foreground truncate'}>{display || placeholder}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder={translate('sweep.entities.searchEllipsisPlaceholder')} />
          <CommandList className="max-h-none overflow-visible">
            <PickerScrollArea>
              <CommandEmpty>{translate('sweep.entities.noResults')}</CommandEmpty>
              <CommandGroup>
                {options.map((opt) => (
                  <CommandItem
                    key={opt.value}
                    value={opt.label}
                    onSelect={() => {
                      setValue(opt.value);
                      setOpen(false);
                    }}
                  >
                    <span className="truncate">{opt.label}</span>
                    <PickerCheck selected={opt.value === value} />
                  </CommandItem>
                ))}
              </CommandGroup>
            </PickerScrollArea>
            {value ? (
              <PickerFooter>
                <ClearPickerItem
                  label={translate('sweep.entities.clear')}
                  onSelect={() => {
                    setValue('');
                    setOpen(false);
                  }}
                />
              </PickerFooter>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Custom-field types that can't be entered in a create form (set them from the record panel). */
const UNSUPPORTED_CUSTOM_FIELD_TYPES = new Set(['file', 'user_ref', 'entity_ref']);

/**
 * One typed input for a custom-field definition. Values land under
 * `customFields.<slug>` in the RHF form: text-like types as strings, number /
 * currency / rating as numbers, boolean as a boolean, multi-select as a string[].
 */
function CustomFieldInput<T extends FieldValues>({
  def,
  form,
}: Readonly<{ def: CustomFieldDefinition; form: UseFormReturn<T> }>) {
  const name = `customFields.${def.slug}` as Path<T>;
  const id = `cf-${def.slug}`;
  const options = def.options ?? [];
  const current = form.watch(name) as unknown;

  switch (def.fieldType) {
    case 'textarea':
      return <Textarea id={id} rows={3} {...form.register(name)} />;
    case 'number':
    case 'currency':
    case 'rating':
      return (
        <Input
          id={id}
          type="number"
          step={def.fieldType === 'currency' ? '0.01' : undefined}
          {...form.register(name, {
            setValueAs: (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? undefined : Number(v)),
          })}
        />
      );
    case 'date':
      return <Input id={id} type="date" {...form.register(name)} />;
    case 'email':
      return <Input id={id} type="email" {...form.register(name)} />;
    case 'phone':
      return <Input id={id} type="tel" {...form.register(name)} />;
    case 'boolean':
      return (
        <div>
          <Switch
            id={id}
            checked={current === true}
            onCheckedChange={(checked) =>
              form.setValue(name, checked as never, { shouldDirty: true })
            }
          />
        </div>
      );
    case 'single_select':
      return (
        <Select
          value={typeof current === 'string' && current ? current : undefined}
          onValueChange={(v) => form.setValue(name, v as never, { shouldDirty: true })}
        >
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'multi_select': {
      const selected = Array.isArray(current) ? (current as string[]) : [];
      return (
        <div id={id} className="flex flex-wrap gap-1.5">
          {options.map((opt) => {
            const isSelected = selected.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isSelected}
                onClick={() =>
                  form.setValue(
                    name,
                    (isSelected ? selected.filter((v) => v !== opt.value) : [...selected, opt.value]) as never,
                    { shouldDirty: true },
                  )
                }
              >
                <Badge variant={isSelected ? 'default' : 'outline'} className="cursor-pointer">
                  {opt.label}
                </Badge>
              </button>
            );
          })}
        </div>
      );
    }
    default:
      return <Input id={id} {...form.register(name)} />;
  }
}

/**
 * A tab link into Settings through the router (no page reload) that remembers
 * the page, so the Settings back button returns to this dialog's page.
 */
function SettingsTabLink(props: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        try {
          sessionStorage.setItem('settings-return-url', stripWorkspacePrefix(globalThis.location.pathname) || '/');
        } catch {
          // Storage blocked: the Settings back button falls back to its default.
        }
      }}
    />
  );
}

/**
 * Renders the template-aware portion of a quick-add dialog:
 *   1. An Attio-style horizontal tab strip at the top — "Default" tab plus
 *      one tab per template (only rendered when ≥1 template exists).
 *   2. The dynamic field list — built-in fields driven by the registry,
 *      custom fields driven by `customFieldBySlug`.
 *
 * The host dialog supplies the RHF form and is responsible for the surround
 * (DialogHeader, footer, submit handler, etc.).
 */
export function TemplateFieldsRenderer<T extends FieldValues>({
  entityType,
  visibleSlugs,
  customFieldBySlug,
  form,
  templateId,
  setTemplateId,
  templates,
  defaultTabLabel,
  inputBySlug,
}: Readonly<Props<T>>) {
  const { t } = useI18n();
  const to = t.settings.objectTemplates;
  const fieldLabel = useTemplateFieldLabel();
  const activeTab = templateId || 'none';

  const tabs: PageTab[] = [
    { id: 'none', label: defaultTabLabel ?? to.defaultTab },
    ...templates.map((tpl) => ({ id: tpl.id, label: tpl.name })),
  ];

  // With no templates yet, offer a shortcut tab into settings to create one.
  if (templates.length === 0) {
    tabs.push({
      id: '__add_template',
      label: to.addTemplate,
      icon: Plus,
      href: `/settings/object-templates?type=${entityType}`,
    });
  }

  return (
    <>
      <PageTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(id) => setTemplateId(id === 'none' ? '' : id)}
        linkComponent={SettingsTabLink}
        className="mb-5"
      />

      {/* Two columns where the form is wide enough. A container query, not a
          viewport one: the form also sits in narrow pickers, where it stays
          one column. Fields keep their DOM order, so Tab reads row by row. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
          {visibleSlugs.map((slug, idx) => {
            if (slug.startsWith('cf:')) {
              const cfSlug = slug.slice(3);
              const def = customFieldBySlug[cfSlug];
              if (!def || UNSUPPORTED_CUSTOM_FIELD_TYPES.has(def.fieldType)) return null;
              const wide = def.fieldType === 'textarea' || def.fieldType === 'multi_select';
              return (
                <div key={slug} className={cn(FIELD_CLASS, wide && FULL_ROW_CLASS)}>
                  <Label htmlFor={`cf-${cfSlug}`}>
                    {def.name}
                    {def.required ? ' *' : ''}
                  </Label>
                  <CustomFieldInput def={def} form={form} />
                </div>
              );
            }

            const spec = getFieldSpec(entityType, slug);
            if (!spec) return null;
            const label = fieldLabel(spec);
            const wide = spec.wide || spec.inputType === 'textarea';

            if (spec.inputType === 'select' || spec.inputType === 'member') {
              return (
                <div key={slug} className={cn(FIELD_CLASS, wide && FULL_ROW_CLASS)}>
                  <Label htmlFor={slug}>
                    {label}
                    {spec.required ? ' *' : ''}
                  </Label>
                  <PickerFieldInput spec={spec} label={label} form={form} />
                </div>
              );
            }

            const commonProps = {
              id: slug,
              autoFocus: idx === 0,
              placeholder: spec.placeholder,
              maxLength: spec.maxLength,
              ...form.register(slug as Path<T>),
            };
            const renderInput = inputBySlug?.[slug];
            let control = <Input type={htmlInputType(spec.inputType)} {...commonProps} />;
            if (spec.inputType === 'textarea') control = <Textarea rows={3} {...commonProps} />;

            return (
              <div key={slug} className={cn(FIELD_CLASS, wide && FULL_ROW_CLASS)}>
                <Label htmlFor={slug}>
                  {label}
                  {spec.required ? ' *' : ''}
                </Label>
                {renderInput ? renderInput(commonProps) : control}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

