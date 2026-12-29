import * as React from 'react';
import { Plus, X, Check, Search } from 'lucide-react';

import { cn } from '@weldsuite/ui/lib/utils';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { formatDateOnly } from '@weldsuite/ui/lib/date-only';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { useUiLabels, type UiLabels } from '@weldsuite/ui/providers/ui-labels-provider';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterConfig {
  field: string;
  label: string;
  options: FilterOption[];
  filterType?: 'select' | 'text' | 'number' | 'date' | 'boolean';
  searchable?: boolean;
  /**
   * The conditions to offer, when the list can't answer all of the type's (a
   * server filter without "is not"). With one, picking it is skipped.
   */
  operators?: string[];
  getDisplayValue?: (value: string) => string;
}

export interface ActiveFilter {
  id: string;
  field: string;
  operator: string;
  value: string;
}

export interface FilterPillsProps {
  filters: ActiveFilter[];
  filterConfigs: FilterConfig[];
  maxFilters?: number;
  onFiltersChange: (filters: ActiveFilter[]) => void;
}

// ---------------------------------------------------------------------------

function getOperators(config: FilterConfig | undefined, labels: UiLabels['filterPills']['operators']) {
  const operators = getOperatorsForType(config?.filterType, labels);
  return config?.operators ? operators.filter((o) => config.operators?.includes(o.value)) : operators;
}

function getOperatorsForType(
  filterType: FilterConfig['filterType'],
  labels: UiLabels['filterPills']['operators'],
) {
  switch (filterType) {
    case 'text':
      return [
        { value: 'contains', label: labels.contains },
        { value: 'not contains', label: labels.notContains },
        { value: 'is', label: labels.is },
        { value: 'is not', label: labels.isNot },
      ];
    case 'number':
      return [
        { value: 'equals', label: labels.equals },
        { value: 'gt', label: labels.greaterThan },
        { value: 'lt', label: labels.lessThan },
      ];
    case 'date':
      return [
        { value: 'is', label: labels.is },
        { value: 'before', label: labels.before },
        { value: 'after', label: labels.after },
      ];
    case 'boolean':
      return [{ value: 'is', label: labels.is }];
    default:
      return [
        { value: 'is', label: labels.is },
        { value: 'is not', label: labels.isNot },
      ];
  }
}

/** A whole date: typing a year passes through 0002, 0020 and 0202 first. */
function isWholeDate(value: string): boolean {
  return /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value);
}

/**
 * The date of a filter. A day picked in the calendar applies right away; a
 * typed one waits for Enter or Apply, since the field already reports a date
 * after the first digit of the year.
 */
function DateFilterInput({
  initialValue,
  applyLabel,
  onApply,
}: Readonly<{ initialValue: string; applyLabel: string; onApply: (value: string) => void }>) {
  const [draft, setDraft] = React.useState(initialValue);
  const typing = React.useRef(false);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (isWholeDate(draft)) onApply(draft);
      }}
    >
      <Input
        autoFocus
        type="date"
        value={draft}
        onKeyDown={() => {
          typing.current = true;
        }}
        onPointerDown={() => {
          typing.current = false;
        }}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (!typing.current && isWholeDate(next)) onApply(next);
        }}
        className="h-8 text-sm"
      />
      <Button type="submit" size="sm" className="w-full mt-2 h-7 text-xs" disabled={!isWholeDate(draft)}>
        {applyLabel}
      </Button>
    </form>
  );
}

/**
 * Declarative filter pills: renders a chip per active filter (with field →
 * operator → value popovers) and an "Add filter" button/menu.
 *
 * Controlled component — the caller owns `filters` state and reacts to
 * `onFiltersChange`. Typically paired with `ListToolbar`, which embeds this
 * component in its left slot.
 */
export function FilterPills({
  filters,
  filterConfigs,
  maxFilters = 5,
  onFiltersChange,
}: Readonly<FilterPillsProps>) {
  const { filterPills: labels, locale } = useUiLabels();
  const filterIdCounter = React.useRef(0);
  const [filterMenuOpen, setFilterMenuOpen] = React.useState(false);
  const [editingFilterIndex, setEditingFilterIndex] = React.useState<number | null>(null);
  const [editingOperatorIndex, setEditingOperatorIndex] = React.useState<number | null>(null);
  const [textInputValue, setTextInputValue] = React.useState('');
  const [valueSearchQuery, setValueSearchQuery] = React.useState('');

  const addFilter = (field: string) => {
    if (filters.length >= maxFilters) return;
    const newIndex = filters.length;
    const newId = `filter-${++filterIdCounter.current}`;
    const config = filterConfigs.find((c) => c.field === field);
    // Nothing to choose from: go straight to the value.
    const choices = config?.filterType === 'boolean' ? ['is'] : config?.operators;
    const onlyOperator = choices?.length === 1 ? choices[0] : undefined;
    const defaultOperator = onlyOperator ?? '';

    setEditingOperatorIndex(null);
    setEditingFilterIndex(null);
    setTextInputValue('');
    setFilterMenuOpen(false);

    setTimeout(() => {
      onFiltersChange([
        ...filters,
        { id: newId, field, operator: defaultOperator, value: '' },
      ]);
      requestAnimationFrame(() => {
        if (onlyOperator) {
          setEditingFilterIndex(newIndex);
        } else {
          setEditingOperatorIndex(newIndex);
        }
      });
    }, 30);
  };

  const removeFilter = (index: number) => {
    setEditingOperatorIndex(null);
    setEditingFilterIndex(null);
    onFiltersChange(filters.filter((_, i) => i !== index));
  };

  const updateFilterOperator = (index: number, newOperator: string) => {
    const target = filters[index];
    if (!target) return;
    const newFilters = [...filters];
    const updated = { ...target, operator: newOperator };
    newFilters[index] = updated;

    setEditingOperatorIndex(null);
    onFiltersChange(newFilters);

    if (!updated.value) {
      const config = getFilterConfig(updated.field);
      if (config?.filterType === 'text' || config?.filterType === 'number') {
        setTextInputValue('');
      }
      requestAnimationFrame(() => {
        setEditingFilterIndex(index);
      });
    }
  };

  const updateFilterValue = (index: number, newValue: string) => {
    const target = filters[index];
    if (!target) return;
    const newFilters = [...filters];
    newFilters[index] = { ...target, value: newValue };
    onFiltersChange(newFilters);
    setEditingFilterIndex(null);
    setTextInputValue('');
  };

  const getFilterConfig = (field: string) => filterConfigs.find((c) => c.field === field);

  const getFilterDisplayValue = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    if (config?.getDisplayValue) return config.getDisplayValue(filter.value);
    if (config?.filterType === 'boolean') return filter.value === 'true' ? labels.yes : labels.no;
    if (config?.filterType === 'date') {
      return formatDateOnly(filter.value, locale);
    }
    const option = config?.options.find((o) => o.value === filter.value);
    return option?.label || filter.value;
  };

  const getOperatorLabel = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    const operators = getOperators(config, labels.operators);
    return operators.find((o) => o.value === filter.operator)?.label || filter.operator;
  };

  const getPlaceholder = (field: string) => {
    const config = getFilterConfig(field);
    if (config?.filterType === 'text') {
      return fillTemplate(labels.typeValue, { field: config.label.toLocaleLowerCase(locale) });
    }
    if (config?.filterType === 'number') return labels.enterValue;
    return fillTemplate(labels.selectValue, {
      field: config?.label.toLocaleLowerCase(locale) || labels.value,
    });
  };

  const renderValuePopoverContent = (
    filter: ActiveFilter,
    index: number,
    config: FilterConfig | undefined,
  ) => {
    const filterType = config?.filterType || 'select';

    switch (filterType) {
      case 'text':
        return (
          <div className="p-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (textInputValue.trim()) updateFilterValue(index, textInputValue.trim());
              }}
            >
              <Input
                autoFocus
                value={textInputValue}
                onChange={(e) => setTextInputValue(e.target.value)}
                placeholder={getPlaceholder(filter.field)}
                className="h-8 text-sm"
              />
              <Button type="submit" size="sm" className="w-full mt-2 h-7 text-xs">
                {labels.apply}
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
                if (textInputValue.trim()) updateFilterValue(index, textInputValue.trim());
              }}
            >
              <Input
                autoFocus
                type="number"
                value={textInputValue}
                onChange={(e) => setTextInputValue(e.target.value)}
                placeholder={labels.enterValue}
                className="h-8 text-sm"
              />
              <Button type="submit" size="sm" className="w-full mt-2 h-7 text-xs">
                {labels.apply}
              </Button>
            </form>
          </div>
        );

      case 'date':
        return (
          <div className="p-2">
            <DateFilterInput
              initialValue={filter.value}
              applyLabel={labels.apply}
              onApply={(value) => updateFilterValue(index, value)}
            />
          </div>
        );

      case 'boolean':
        return (
          <>
            <button
              onClick={() => updateFilterValue(index, 'true')}
              className="flex items-center justify-between w-full px-2 py-1.5 text-sm text-left hover:bg-muted rounded"
            >
              <span>{labels.yes}</span>
              {filter.value === 'true' && <Check className="h-3.5 w-3.5 text-primary" />}
            </button>
            <button
              onClick={() => updateFilterValue(index, 'false')}
              className="flex items-center justify-between w-full px-2 py-1.5 text-sm text-left hover:bg-muted rounded"
            >
              <span>{labels.no}</span>
              {filter.value === 'false' && <Check className="h-3.5 w-3.5 text-primary" />}
            </button>
          </>
        );

      default: {
        if (!config?.options || config.options.length === 0) {
          return (
            <div className="px-2 py-3 text-sm text-muted-foreground text-center">
              {labels.noOptions}
            </div>
          );
        }
        const filtered = config.searchable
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
                  onChange={(e) => setValueSearchQuery(e.target.value)}
                  placeholder={labels.search}
                  className="flex-1 text-[13px] bg-transparent outline-none placeholder:text-muted-foreground"
                />
              </div>
            )}
            <div className={config.searchable ? 'max-h-[200px] overflow-y-auto p-1' : ''}>
              {filtered.length === 0 ? (
                <div className="px-2 py-3 text-xs text-muted-foreground text-center">
                  {labels.noResults}
                </div>
              ) : (
                filtered.map((option) => (
                  <button
                    key={option.value}
                    onClick={() => {
                      updateFilterValue(index, option.value);
                      setValueSearchQuery('');
                    }}
                    className="flex items-center justify-between w-full px-2 py-1.5 text-sm text-left hover:bg-muted rounded"
                  >
                    <span>{option.label}</span>
                    {filter.value === option.value && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </button>
                ))
              )}
            </div>
          </>
        );
      }
    }
  };

  let filterTrigger: React.ReactNode = null;
  if (filters.length > 0 && filters.length < maxFilters) {
    filterTrigger = (
      <button
        className="flex items-center justify-center h-[32px] w-[30px] border border-dashed border-border rounded-md text-muted-foreground hover:text-foreground hover:border-border"
        aria-label={labels.addFilter}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    );
  } else if (filters.length === 0) {
    filterTrigger = (
      <Button
        variant="outline"
        className="h-8 text-sm px-3 shadow-none text-muted-foreground"
      >
        {labels.filter}
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {filters.map((filter, index) => {
        const config = getFilterConfig(filter.field);
        const operators = getOperators(config, labels.operators);

        return (
          <div
            key={filter.id}
            className="flex items-center h-[32px] bg-muted/50 rounded-md border border-border text-sm"
          >
            <div className="flex items-center px-2 h-full">
              <span className="text-muted-foreground capitalize">
                {config?.label || filter.field}
              </span>
            </div>

            <div className="h-full w-px bg-border" />

            <Popover
              open={editingOperatorIndex === index}
              onOpenChange={(open) => setEditingOperatorIndex(open ? index : null)}
            >
              <PopoverTrigger asChild>
                <button
                  className={`px-2 h-full hover:bg-muted transition-colors ${
                    filter.operator ? 'text-foreground' : 'text-muted-foreground/60'
                  }`}
                >
                  {filter.operator ? getOperatorLabel(filter) : labels.selectCondition}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto min-w-28 p-1">
                {operators.map((op) => (
                  <button
                    key={op.value}
                    onClick={() => updateFilterOperator(index, op.value)}
                    className="flex items-center justify-between w-full px-2 py-1.5 text-sm text-left hover:bg-muted rounded"
                  >
                    <span>{op.label}</span>
                    {filter.operator === op.value && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </button>
                ))}
              </PopoverContent>
            </Popover>

            <div className="h-full w-px bg-border" />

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
                if (!open) setValueSearchQuery('');
              }}
            >
              <PopoverTrigger asChild>
                <button className="flex items-center px-2 h-full hover:bg-muted transition-colors">
                  {filter.value ? (
                    <span className="text-foreground">{getFilterDisplayValue(filter)}</span>
                  ) : (
                    <span className="text-muted-foreground/60">
                      {getPlaceholder(filter.field)}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className={cn('w-auto min-w-40', config?.searchable ? 'p-0' : 'p-1')}
              >
                {renderValuePopoverContent(filter, index, config)}
              </PopoverContent>
            </Popover>

            <div className="h-full w-px bg-border" />

            <button
              onClick={() => removeFilter(index)}
              className="px-[7px] text-muted-foreground hover:text-foreground hover:bg-muted h-full rounded-r-md transition-colors"
              aria-label={labels.removeFilter}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}

      <Popover open={filterMenuOpen} onOpenChange={setFilterMenuOpen}>
        <PopoverTrigger asChild>
          {filterTrigger}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-40 p-1">
          {filterConfigs.map((config) => (
            <button
              key={config.field}
              onClick={() => addFilter(config.field)}
              className="w-full px-2 py-1.5 text-sm text-left hover:bg-muted rounded"
            >
              {config.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
