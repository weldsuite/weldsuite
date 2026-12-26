
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { cn } from '@weldsuite/ui/lib/utils';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { Check, Loader2, Search } from 'lucide-react';
import {
  FilterAddButton,
  FilterButton,
  FilterMenuItem,
  FilterPill,
  FilterPillButton,
  FilterPillDivider,
  FilterPillLabel,
  FilterPillRemove,
} from '@weldsuite/ui/components/filter-button';
import type { ActiveFilter, FilterConfig } from './types';
import type { MeetLabels } from '../../labels/meet-labels';
import { formatLabel } from '../../tools/labels';
import { useMeetLabels, useMeetLocale, withLabelOverrides } from '../../providers/meet-labels-provider';

type OperatorNames = MeetLabels['filterPills']['operators'];

interface FilterPillsProps {
  filters: ActiveFilter[];
  filterConfigs: FilterConfig[];
  maxFilters?: number;
  onFiltersChange: (filters: ActiveFilter[]) => void;
  /**
   * Translated operator labels keyed by operator value ('is', 'is not',
   * 'contains', ...). Operators without an entry keep the `MeetLabelsProvider`'s
   * name (`filterPills.operators`), so existing consumers need not pass anything.
   */
  operatorLabels?: Partial<Record<string, string>>;
  /** Overrides of the `MeetLabelsProvider`'s `filterPills` strings. */
  labels?: {
    /** The button that starts a new filter. */
    filter?: string;
    /** Placeholder of an operator that has not been picked yet. */
    selectCondition?: string;
  };
}

/** The operators a field offers: its type's, narrowed to `config.operators` when set. */
function allowedOperators(config: FilterConfig | undefined) {
  const allowed = config?.operators;
  return getBaseOperatorsForType(config?.filterType).filter((op) => !allowed || allowed.includes(op.value));
}

function getOperatorsForType(
  config: FilterConfig | undefined,
  operatorNames: OperatorNames,
  operatorLabels?: FilterPillsProps['operatorLabels'],
) {
  return allowedOperators(config).map((op) => ({
    value: op.value,
    label: operatorLabels?.[op.value] ?? operatorNames[op.name],
  }));
}

/** The one operator a field allows, when it allows only one (booleans, or `operators` of length 1). */
function soleOperator(config: FilterConfig | undefined): string | null {
  const operators = allowedOperators(config);
  return operators.length === 1 ? operators[0]!.value : null;
}

/** A filter type's operators: the stored value and its name in `filterPills.operators`. */
function getBaseOperatorsForType(
  filterType?: FilterConfig['filterType'],
): { value: string; name: keyof OperatorNames }[] {
  switch (filterType) {
    case 'text':
      return [
        { value: 'contains', name: 'contains' },
        { value: 'not contains', name: 'notContains' },
        { value: 'is', name: 'is' },
        { value: 'is not', name: 'isNot' },
      ];
    case 'number':
      return [
        { value: 'equals', name: 'equals' },
        { value: 'gt', name: 'greaterThan' },
        { value: 'lt', name: 'lessThan' },
      ];
    case 'date':
      return [
        { value: 'is', name: 'is' },
        { value: 'before', name: 'before' },
        { value: 'after', name: 'after' },
      ];
    case 'boolean':
      return [{ value: 'is', name: 'is' }];
    default:
      return [
        { value: 'is', name: 'is' },
        { value: 'is not', name: 'isNot' },
      ];
  }
}

/**
 * Filter pills row. The interaction model is:
 *
 *   1. Click "Filter" → field-picker popover opens at the Filter button.
 *   2. Click a field   → pill is added IMMEDIATELY (with placeholder
 *                        operator + value) and the pill's own operator
 *                        popover auto-opens directly under "Select
 *                        condition" on the new pill.
 *   3. Click operator  → operator popover closes, the pill's value
 *                        popover auto-opens under "Select value".
 *   4. Click value     → value popover closes, the pill is complete.
 *
 *   Boolean fields skip step 3's operator picker (operator pre-set to
 *   "is") and jump straight from step 1 to step 4's value picker.
 *
 * Two subtle pitfalls — both fixed here:
 *
 *   A) Wizard close-animation wiggle. After the field click, the wizard
 *      trigger ("Filter" button) is replaced in the layout by a small
 *      "+" button placed AFTER the new pill. While Radix played its
 *      exit animation on the wizard popover, the popover briefly
 *      followed the moving trigger to the right edge of the row before
 *      the operator popover opened on the pill. Killed via
 *      `data-[state=closed]:!animate-none data-[state=closed]:!duration-0`
 *      on the wizard PopoverContent — it unmounts in one frame.
 *
 *   B) Auto-opened operator popover dismissed-on-open. The same click
 *      that picks the field continues bubbling after the operator
 *      popover opens. Radix's dismissable layer subscribes when the
 *      popover opens, sees the still-bubbling click, decides it's
 *      outside, and closes the popover. We sidestep this by deferring
 *      the open into a `setTimeout(0)` scheduled directly from the
 *      click handler — by the time it fires, the click event has fully
 *      finished bubbling. We also `preventDefault` on the wizard
 *      popover's `onCloseAutoFocus` so closing the wizard doesn't yank
 *      focus back to the trigger and steal it from the operator popover.
 */
export function FilterPills({
  filters,
  filterConfigs,
  maxFilters = 5,
  onFiltersChange,
  operatorLabels,
  labels: labelsProp,
}: Readonly<FilterPillsProps>) {
  const l = withLabelOverrides(useMeetLabels().filterPills, labelsProp);
  const locale = useMeetLocale();
  const filterIdCounterRef = useRef(0);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [editingFilterIndex, setEditingFilterIndex] = useState<number | null>(null);
  const [editingOperatorIndex, setEditingOperatorIndex] = useState<number | null>(null);
  const [textInputValue, setTextInputValue] = useState('');
  const [valueSearchQuery, setValueSearchQuery] = useState('');

  // Reset transient menu inputs whenever the field-picker menu closes.
  useEffect(() => {
    if (filterMenuOpen) return;
    setTextInputValue('');
    setValueSearchQuery('');
  }, [filterMenuOpen]);

  const getFilterConfig = (field: string) =>
    filterConfigs.find((c) => c.field === field);

  const getFilterDisplayValue = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    if (config?.getDisplayValue) return config.getDisplayValue(filter.value);
    if (config?.filterType === 'boolean') return filter.value === 'true' ? l.yes : l.no;
    if (config?.filterType === 'date') {
      try {
        return new Date(filter.value).toLocaleDateString(locale);
      } catch {
        return filter.value;
      }
    }
    const option = config?.options.find((o) => o.value === filter.value);
    return option?.label || filter.value;
  };

  const getOperatorLabel = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    const operators = getOperatorsForType(config, l.operators, operatorLabels);
    return (
      operators.find((o) => o.value === filter.operator)?.label || filter.operator
    );
  };

  const getPlaceholder = (field: string) => {
    const config = getFilterConfig(field);
    if (config?.filterType === 'text') return formatLabel(l.typeField, { field: config.label.toLocaleLowerCase(locale) });
    if (config?.filterType === 'number') return l.enterValue;
    return config?.label ? formatLabel(l.selectField, { field: config.label.toLocaleLowerCase(locale) }) : l.selectValue;
  };

  // Step 1 → Step 2: user picked a field in the wizard popover.
  // Add the pill, close the wizard, schedule the auto-open of the
  // pill's operator (or value, for booleans) popover on the NEXT
  // macrotask so the click event has finished bubbling.
  const handlePickField = (field: string) => {
    if (filters.length >= maxFilters) return;
    const config = getFilterConfig(field);
    const newId = `filter-${++filterIdCounterRef.current}`;
    // A field with a single operator (booleans, or `operators` of one) skips the condition step.
    const preset = soleOperator(config);
    const newIndex = filters.length;

    onFiltersChange([
      ...filters,
      { id: newId, field, operator: preset ?? '', value: '' },
    ]);
    setFilterMenuOpen(false);

    setTimeout(() => {
      if (preset) setEditingFilterIndex(newIndex);
      else setEditingOperatorIndex(newIndex);
    }, 0);
  };

  const updateFilterOperator = (index: number, newOperator: string) => {
    const next = [...filters];
    const current = next[index];
    if (!current) return;
    next[index] = { ...current, operator: newOperator };
    onFiltersChange(next);
    setEditingOperatorIndex(null);

    // Step 2 → Step 3: if there's no value yet, auto-open the value
    // popover on the same pill. Same setTimeout(0) trick as Step 1→2
    // so the click that picked the operator finishes bubbling first.
    if (!next[index].value) {
      const config = getFilterConfig(next[index].field);
      if (config?.filterType === 'text' || config?.filterType === 'number') {
        setTextInputValue('');
      }
      setTimeout(() => {
        setEditingFilterIndex(index);
      }, 0);
    }
  };

  const updateFilterValue = (index: number, newValue: string) => {
    const next = [...filters];
    const current = next[index];
    if (!current) return;
    next[index] = { ...current, value: newValue };
    onFiltersChange(next);
    setEditingFilterIndex(null);
    setTextInputValue('');
  };

  const removeFilter = (index: number) => {
    setEditingOperatorIndex(null);
    setEditingFilterIndex(null);
    onFiltersChange(filters.filter((_, i) => i !== index));
  };

  const searchValues = (config: FilterConfig | undefined, query: string) => {
    setValueSearchQuery(query);
    config?.onSearchChange?.(query);
  };

  // Generic value picker — used by each pill's value popover.
  const renderValuePicker = (
    config: FilterConfig | undefined,
    currentValue: string,
    onSelect: (value: string) => void,
    placeholderText: string,
  ) => {
    const filterType = config?.filterType || 'select';

    switch (filterType) {
      case 'text':
        return (
          <div className="p-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (textInputValue.trim()) onSelect(textInputValue.trim());
              }}
            >
              <Input
                autoFocus
                value={textInputValue}
                onChange={(e) => setTextInputValue(e.target.value)}
                placeholder={placeholderText}
                className="h-8 text-sm shadow-none focus-visible:ring-0"
              />
              <Button type="submit" size="sm" className="w-full mt-2 h-8 text-sm">
                {l.apply}
              </Button>
            </form>
          </div>
        );

      case 'number':
        return (
          <div className="p-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (textInputValue.trim()) onSelect(textInputValue.trim());
              }}
            >
              <Input
                autoFocus
                type="number"
                value={textInputValue}
                onChange={(e) => setTextInputValue(e.target.value)}
                placeholder={l.enterValue}
                className="h-8 text-sm shadow-none focus-visible:ring-0"
              />
              <Button type="submit" size="sm" className="w-full mt-2 h-8 text-sm">
                {l.apply}
              </Button>
            </form>
          </div>
        );

      case 'date':
        return (
          <div className="p-2">
            <Input
              autoFocus
              type="date"
              value={currentValue || ''}
              onChange={(e) => {
                if (e.target.value) onSelect(e.target.value);
              }}
              className="h-8 text-sm shadow-none focus-visible:ring-0"
            />
          </div>
        );

      case 'boolean':
        return (
          <>
            <FilterMenuItem onClick={() => onSelect('true')}>
              <span>{l.yes}</span>
              {currentValue === 'true' && <Check className="h-3.5 w-3.5 text-primary" />}
            </FilterMenuItem>
            <FilterMenuItem onClick={() => onSelect('false')}>
              <span>{l.no}</span>
              {currentValue === 'false' && <Check className="h-3.5 w-3.5 text-primary" />}
            </FilterMenuItem>
          </>
        );

      default: {
        // Options searched on the server keep their search box when a search finds nothing.
        if (!config?.options || (config.options.length === 0 && !config.onSearchChange)) {
          return (
            <div className="px-2 py-3 text-sm text-muted-foreground text-center">
              {l.noOptions}
            </div>
          );
        }
        const filtered = config.searchable && !config.onSearchChange
          ? config.options.filter((o) =>
              o.label.toLocaleLowerCase(locale).includes(valueSearchQuery.toLocaleLowerCase(locale)),
            )
          : config.options;

        return (
          <>
            {config.searchable && (
              <div className="flex items-center gap-1.5 px-3 h-[36px] border-b border-border">
                <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0 -translate-y-[0.5px]" />
                <input
                  autoFocus
                  value={valueSearchQuery}
                  onChange={(e) => searchValues(config, e.target.value)}
                  placeholder={l.search}
                  className="flex-1 text-[13px] bg-transparent outline-none placeholder:text-muted-foreground"
                />
              </div>
            )}
            <div className={config.searchable ? 'max-h-[200px] overflow-y-auto p-1' : ''}>
              {filtered.length === 0 ? (
                <div className="px-2 py-3 text-xs text-muted-foreground text-center">
                  {config.isSearching ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : l.noResults}
                </div>
              ) : (
                filtered.map((option) => (
                  <FilterMenuItem
                    key={option.value}
                    onClick={() => {
                      onSelect(option.value);
                      searchValues(config, '');
                    }}
                  >
                    <span>{option.label}</span>
                    {currentValue === option.value && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </FilterMenuItem>
                ))
              )}
            </div>
          </>
        );
      }
    }
  };

  // Nothing to filter by: no Filter button, whose field menu would open empty.
  const canAddFilter = filterConfigs.length > 0;
  let filterTrigger: ReactNode = null;
  if (canAddFilter && filters.length > 0 && filters.length < maxFilters) {
    filterTrigger = <FilterAddButton aria-label={l.filter} />;
  } else if (canAddFilter && filters.length === 0) {
    filterTrigger = <FilterButton>{l.filter}</FilterButton>;
  }

  return (
    <div className="flex items-center gap-2">
      {/* Active filter pills */}
      {filters.map((filter, index) => {
        const config = getFilterConfig(filter.field);
        const operators = getOperatorsForType(config, l.operators, operatorLabels);

        return (
          <FilterPill key={filter.id}>
            <FilterPillLabel>{config?.label || filter.field}</FilterPillLabel>

            <FilterPillDivider />

            {/* Operator popover */}
            <Popover
              open={editingOperatorIndex === index}
              onOpenChange={(open) =>
                setEditingOperatorIndex(open ? index : null)
              }
            >
              <PopoverTrigger asChild>
                <FilterPillButton empty={!filter.operator}>
                  {filter.operator
                    ? getOperatorLabel(filter)
                    : l.selectCondition}
                </FilterPillButton>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto min-w-28 p-1">
                {operators.map((op) => (
                  <FilterMenuItem
                    key={op.value}
                    onClick={() => updateFilterOperator(index, op.value)}
                  >
                    <span>{op.label}</span>
                    {filter.operator === op.value && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </FilterMenuItem>
                ))}
              </PopoverContent>
            </Popover>

            <FilterPillDivider />

            {/* Value popover */}
            <Popover
              open={editingFilterIndex === index}
              onOpenChange={(open) => {
                setEditingFilterIndex(open ? index : null);
                if (
                  open &&
                  (config?.filterType === 'text' || config?.filterType === 'number')
                ) {
                  setTextInputValue(filter.value || '');
                }
                if (!open) searchValues(config, '');
              }}
            >
              <PopoverTrigger asChild>
                <FilterPillButton empty={!filter.value}>
                  {filter.value ? getFilterDisplayValue(filter) : getPlaceholder(filter.field)}
                </FilterPillButton>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className={cn('w-auto min-w-40', config?.searchable ? 'p-0' : 'p-1')}
              >
                {renderValuePicker(
                  config,
                  filter.value,
                  (value) => updateFilterValue(index, value),
                  getPlaceholder(filter.field),
                )}
              </PopoverContent>
            </Popover>

            <FilterPillDivider />

            <FilterPillRemove onClick={() => removeFilter(index)} />
          </FilterPill>
        );
      })}

      {/* Wizard: field picker (Filter / + button) */}
      <Popover open={filterMenuOpen} onOpenChange={setFilterMenuOpen}>
        <PopoverTrigger asChild>
          {filterTrigger}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          // No close animation: the wizard trigger ("Filter"/"+") moves
          // when a pill is added; without this override the closing popover
          // visibly follows the trigger to the right before the operator
          // popover opens on the new pill.
          className="w-auto min-w-40 p-1 data-[state=closed]:!animate-none data-[state=closed]:!duration-0"
          // Don't restore focus to the wizard trigger on close — the
          // operator popover that opens next would lose focus and dismiss
          // itself.
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {filterConfigs.map((config) => (
            <FilterMenuItem
              key={config.field}
              onClick={() => handlePickField(config.field)}
            >
              {config.label}
            </FilterMenuItem>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
