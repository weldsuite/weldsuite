import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, X, Check, Search } from 'lucide-react';
import { cn } from '../cn';
import { Button } from '../button';
import { Input } from '../input';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import type { ActiveFilter, FilterConfig } from './types';

/** The words the filter bar shows; pass them in the app's language. */
export interface FilterPillsLabels {
  filter: string;
  addFilter: string;
  removeFilter: string;
  selectCondition: string;
  apply: string;
  yes: string;
  no: string;
  enterValue: string;
  search: string;
  noOptions: string;
  noResults: string;
  /** Placeholder for a value still to pick, from the field's label. */
  selectValue: (field: string) => string;
  /** Placeholder for a value still to type, from the field's label. */
  typeValue: (field: string) => string;
  operators: Record<FilterOperator, string>;
}

export type FilterOperator =
  | 'contains'
  | 'not contains'
  | 'is'
  | 'is not'
  | 'equals'
  | 'gt'
  | 'lt'
  | 'before'
  | 'after';

export const DEFAULT_FILTER_LABELS: FilterPillsLabels = {
  filter: 'Filter',
  addFilter: 'Add filter',
  removeFilter: 'Remove filter',
  selectCondition: 'Select condition',
  apply: 'Apply',
  yes: 'Yes',
  no: 'No',
  enterValue: 'Enter value',
  search: 'Search…',
  noOptions: 'No options available',
  noResults: 'No results',
  selectValue: (field) => `Select ${field.toLowerCase()}`,
  typeValue: (field) => `Type ${field.toLowerCase()}`,
  operators: {
    contains: 'contains',
    'not contains': 'not contains',
    is: 'is',
    'is not': 'is not',
    equals: 'equals',
    gt: 'greater than',
    lt: 'less than',
    before: 'before',
    after: 'after',
  },
};

export interface FilterPillsBarProps {
  filters: ActiveFilter[];
  filterConfigs: FilterConfig[];
  maxFilters?: number;
  onFiltersChange: (filters: ActiveFilter[]) => void;
  /** Overrides for the bar's words; English by default. */
  labels?: Partial<FilterPillsLabels>;
}

const OPERATORS_BY_TYPE: Record<NonNullable<FilterConfig['filterType']>, FilterOperator[]> = {
  text: ['contains', 'not contains', 'is', 'is not'],
  number: ['equals', 'gt', 'lt'],
  date: ['is', 'before', 'after'],
  boolean: ['is'],
  select: ['is', 'is not'],
};

function getOperatorsForType(
  filterType: FilterConfig['filterType'],
  labels: FilterPillsLabels,
): { value: FilterOperator; label: string }[] {
  return OPERATORS_BY_TYPE[filterType ?? 'select'].map((value) => ({
    value,
    label: labels.operators[value],
  }));
}

export function FilterPills({
  filters,
  filterConfigs,
  maxFilters = 5,
  onFiltersChange,
  labels: labelOverrides,
}: Readonly<FilterPillsBarProps>) {
  const labels: FilterPillsLabels = {
    ...DEFAULT_FILTER_LABELS,
    ...labelOverrides,
    operators: { ...DEFAULT_FILTER_LABELS.operators, ...labelOverrides?.operators },
  };
  const filterIdCounterRef = useRef(0);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [editingFilterIndex, setEditingFilterIndex] = useState<number | null>(null);
  const [editingOperatorIndex, setEditingOperatorIndex] = useState<number | null>(null);
  const [textInputValue, setTextInputValue] = useState('');
  const [valueSearchQuery, setValueSearchQuery] = useState('');

  useEffect(() => {
    if (filterMenuOpen) return;
    setTextInputValue('');
    setValueSearchQuery('');
  }, [filterMenuOpen]);

  const getFilterConfig = (field: string) => filterConfigs.find((c) => c.field === field);

  const getFilterDisplayValue = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    if (config?.getDisplayValue) return config.getDisplayValue(filter.value);
    if (config?.filterType === 'boolean') return filter.value === 'true' ? labels.yes : labels.no;
    if (config?.filterType === 'date') {
      try {
        return new Date(filter.value).toLocaleDateString();
      } catch {
        return filter.value;
      }
    }
    const option = config?.options.find((o) => o.value === filter.value);
    return option?.label || filter.value;
  };

  const getOperatorLabel = (filter: ActiveFilter) => {
    const config = getFilterConfig(filter.field);
    const operators = getOperatorsForType(config?.filterType, labels);
    return operators.find((o) => o.value === filter.operator)?.label || filter.operator;
  };

  const getPlaceholder = (field: string) => {
    const config = getFilterConfig(field);
    if (config?.filterType === 'text') return labels.typeValue(config.label);
    if (config?.filterType === 'number') return labels.enterValue;
    return labels.selectValue(config?.label ?? field);
  };

  const handlePickField = (field: string) => {
    if (filters.length >= maxFilters) return;
    const config = getFilterConfig(field);
    const newId = `filter-${++filterIdCounterRef.current}`;
    const isBool = config?.filterType === 'boolean';
    const newIndex = filters.length;

    onFiltersChange([
      ...filters,
      { id: newId, field, operator: isBool ? 'is' : '', value: '' },
    ]);
    setFilterMenuOpen(false);

    setTimeout(() => {
      if (isBool) setEditingFilterIndex(newIndex);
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
          <div className="wui-elist-filter-value-form">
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
                className="wui-elist-filter-input"
              />
              <Button type="submit" size="sm" className="wui-elist-filter-apply">
                {labels.apply}
              </Button>
            </form>
          </div>
        );

      case 'number':
        return (
          <div className="wui-elist-filter-value-form">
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
                placeholder={labels.enterValue}
                className="wui-elist-filter-input"
              />
              <Button type="submit" size="sm" className="wui-elist-filter-apply">
                {labels.apply}
              </Button>
            </form>
          </div>
        );

      case 'date':
        return (
          <div className="wui-elist-filter-value-form">
            <Input
              autoFocus
              type="date"
              value={currentValue || ''}
              onChange={(e) => {
                if (e.target.value) onSelect(e.target.value);
              }}
              className="wui-elist-filter-input"
            />
          </div>
        );

      case 'boolean':
        return (
          <>
            <button
              type="button"
              className="wui-elist-filter-option"
              onClick={() => onSelect('true')}
            >
              <span>{labels.yes}</span>
              {currentValue === 'true' && <Check className="wui-elist-icon wui-elist-icon--sm" />}
            </button>
            <button
              type="button"
              className="wui-elist-filter-option"
              onClick={() => onSelect('false')}
            >
              <span>{labels.no}</span>
              {currentValue === 'false' && <Check className="wui-elist-icon wui-elist-icon--sm" />}
            </button>
          </>
        );

      default: {
        if (!config?.options || config.options.length === 0) {
          return (
            <div className="wui-elist-filter-empty">{labels.noOptions}</div>
          );
        }
        const filtered = config.searchable
          ? config.options.filter((o) =>
              o.label.toLowerCase().includes(valueSearchQuery.toLowerCase()),
            )
          : config.options;

        return (
          <>
            {config.searchable && (
              <div className="wui-elist-filter-search">
                <Search className="wui-elist-icon wui-elist-icon--sm" />
                <input
                  autoFocus
                  value={valueSearchQuery}
                  onChange={(e) => setValueSearchQuery(e.target.value)}
                  placeholder={labels.search}
                  aria-label={labels.search}
                  className="wui-elist-filter-search-input"
                />
              </div>
            )}
            <div className={cn(config.searchable && 'wui-elist-filter-options-scroll')}>
              {filtered.length === 0 ? (
                <div className="wui-elist-filter-empty">{labels.noResults}</div>
              ) : (
                filtered.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="wui-elist-filter-option"
                    onClick={() => {
                      onSelect(option.value);
                      setValueSearchQuery('');
                    }}
                  >
                    <span>{option.label}</span>
                    {currentValue === option.value && (
                      <Check className="wui-elist-icon wui-elist-icon--sm" />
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

  if (filterConfigs.length === 0) return null;

  let addFilterTrigger: ReactNode = null;
  if (filters.length > 0 && filters.length < maxFilters) {
    addFilterTrigger = (
      <button type="button" className="wui-elist-filter-add-icon" aria-label={labels.addFilter}>
        <Plus className="wui-elist-icon wui-elist-icon--sm" />
      </button>
    );
  } else if (filters.length === 0) {
    addFilterTrigger = (
      <Button variant="outline" className="wui-elist-filter-add-btn">
        {labels.filter}
      </Button>
    );
  }

  return (
    <div className={cn('wui-elist-filters', filters.length > 0 && 'wui-elist-filters--active')}>
      {filters.map((filter, index) => {
        const config = getFilterConfig(filter.field);
        const operators = getOperatorsForType(config?.filterType, labels);

        return (
          <div key={filter.id} className="wui-elist-filter-pill">
            <div className="wui-elist-filter-pill__field">
              <span className="wui-elist-filter-pill__field-label">
                {config?.label || filter.field}
              </span>
            </div>

            <div className="wui-elist-filter-pill__divider" aria-hidden />

            <Popover
              open={editingOperatorIndex === index}
              onOpenChange={(open) => setEditingOperatorIndex(open ? index : null)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'wui-elist-filter-pill__segment',
                    filter.operator
                      ? 'wui-elist-filter-pill__segment--filled'
                      : 'wui-elist-filter-pill__segment--placeholder',
                  )}
                >
                  {filter.operator ? getOperatorLabel(filter) : labels.selectCondition}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="wui-elist-filter-popover">
                {operators.map((op) => (
                  <button
                    key={op.value}
                    type="button"
                    className="wui-elist-filter-option"
                    onClick={() => updateFilterOperator(index, op.value)}
                  >
                    <span>{op.label}</span>
                    {filter.operator === op.value && (
                      <Check className="wui-elist-icon wui-elist-icon--sm" />
                    )}
                  </button>
                ))}
              </PopoverContent>
            </Popover>

            <div className="wui-elist-filter-pill__divider" aria-hidden />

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
                <button type="button" className="wui-elist-filter-pill__segment">
                  {filter.value ? (
                    <span className="wui-elist-filter-pill__segment--filled">
                      {getFilterDisplayValue(filter)}
                    </span>
                  ) : (
                    <span className="wui-elist-filter-pill__segment--placeholder">
                      {getPlaceholder(filter.field)}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className={cn(
                  'wui-elist-filter-popover',
                  config?.searchable && 'wui-elist-filter-popover--searchable',
                )}
              >
                {renderValuePicker(
                  config,
                  filter.value,
                  (value) => updateFilterValue(index, value),
                  getPlaceholder(filter.field),
                )}
              </PopoverContent>
            </Popover>

            <div className="wui-elist-filter-pill__divider" aria-hidden />

            <button
              type="button"
              className="wui-elist-filter-pill__remove"
              onClick={() => removeFilter(index)}
              aria-label={labels.removeFilter}
            >
              <X className="wui-elist-icon wui-elist-icon--sm" />
            </button>
          </div>
        );
      })}

      <Popover open={filterMenuOpen} onOpenChange={setFilterMenuOpen}>
        <PopoverTrigger asChild>{addFilterTrigger}</PopoverTrigger>
        <PopoverContent
          align="start"
          className="wui-elist-filter-popover wui-elist-filter-popover--wizard"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {filterConfigs.map((config) => (
            <button
              key={config.field}
              type="button"
              className="wui-elist-filter-option"
              onClick={() => handlePickField(config.field)}
            >
              {config.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
