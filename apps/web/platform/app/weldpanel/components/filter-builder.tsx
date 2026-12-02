/**
 * Filters of a query spec: chips for the active ones and a popover form to add
 * one (a column of the visit or page, an event property, a person property, a
 * cohort, and inside a definitions provider with group types: a property of
 * the event's group or the group itself). `FilterChips` alone serves pages
 * whose filters come from clicking a row.
 */

import { useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import {
  PANEL_FILTER_COLUMNS,
  PANEL_FILTER_OPERATORS,
  type PanelFilter,
  type PanelFilterColumn,
  type PanelFilterOperator,
} from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { FilterAddButton, FilterButton } from '@weldsuite/ui/components/filter-button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useWeldPanelCohorts } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';
import { describeFilter, filterKey, isFilterComplete, operatorNeedsValue, parseFilterValue } from '../lib/filters';
import { useDefinitionLabels, usePanelDefinitions } from './definitions';
import { PropertyPicker } from './pickers';

type FilterSource = PanelFilter['source'];

interface FilterChipsProps {
  filters: readonly PanelFilter[];
  onChange: (filters: PanelFilter[]) => void;
  projectId: string;
  /** Classes for the list; defaults to a wrapping row. */
  className?: string;
}

/** The active filters as removable chips, with a "Clear filters" link from two up. */
export function FilterChips({ filters, onChange, projectId, className }: Readonly<FilterChipsProps>) {
  const { t } = useI18n();
  const tf = t.weldpanel.analytics.filters;
  const labels = useDefinitionLabels();
  const needsCohorts = filters.some((f) => f.source === 'cohort');
  const { data: cohorts } = useWeldPanelCohorts(projectId, needsCohorts);
  const names = {
    cohort: (id: string) => cohorts?.find((c) => c.id === id)?.name,
    property: labels.property,
    groupType: (groupType: string) => labels.groupType(groupType, 'singular'),
  };

  if (filters.length === 0) return null;
  return (
    <ul className={className ?? 'flex flex-wrap items-center gap-2'} aria-label={tf.title}>
      {filters.map((filter, index) => {
        const text = describeFilter(filter, tf, names);
        return (
          <li key={filterKey(filter, index)} className="flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pl-3 pr-1 text-sm">
            <span className="max-w-64 truncate">{text}</span>
            <button
              type="button"
              className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label={tf.remove.replace('{filter}', text)}
              onClick={() => onChange(filters.filter((_, i) => i !== index))}
            >
              <X className="size-3" />
            </button>
          </li>
        );
      })}
      {filters.length > 1 && (
        <li>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            {tf.clear}
          </Button>
        </li>
      )}
    </ul>
  );
}

interface FilterFormProps {
  projectId: string;
  allowCohort: boolean;
  onAdd: (filter: PanelFilter) => void;
}

function FilterForm({ projectId, allowCohort, onAdd }: Readonly<FilterFormProps>) {
  const { t } = useI18n();
  const tf = t.weldpanel.analytics.filters;
  const tx = t.weldpanel.explore.filters;
  const { groupTypes } = usePanelDefinitions();
  const [source, setSource] = useState<FilterSource>('column');
  const [column, setColumn] = useState<PanelFilterColumn>('path');
  const [key, setKey] = useState('');
  const [groupType, setGroupType] = useState(groupTypes[0]?.groupType ?? '');
  const [operator, setOperator] = useState<PanelFilterOperator>('eq');
  const [text, setText] = useState('');
  const [cohortId, setCohortId] = useState('');
  const [negate, setNegate] = useState(false);
  const { data: cohorts } = useWeldPanelCohorts(projectId, source === 'cohort');

  function build(): PanelFilter {
    if (source === 'cohort') return { source, cohortId, negate };
    const value = parseFilterValue(text, operator);
    if (source === 'column') return { source, field: column, operator, value };
    if (source === 'group') return { source, groupType, key: key.trim(), operator, value };
    if (source === 'group_key') return { source, groupType, operator, value };
    return { source, key: key.trim(), operator, value };
  }

  const draft = build();
  const complete = isFilterComplete(draft);
  const sources: FilterSource[] = ['column', 'event', 'person'];
  if (allowCohort) sources.push('cohort');
  if (groupTypes.length > 0) sources.push('group', 'group_key');
  const sourceLabel = (s: FilterSource): string => (s === 'group' || s === 'group_key' ? tx.sources[s] : tf.sources[s]);

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) onAdd(draft);
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="weldpanel-filter-source">{tf.source}</Label>
        <Select value={source} onValueChange={(next) => setSource(next as FilterSource)}>
          <SelectTrigger id="weldpanel-filter-source">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map((s) => (
              <SelectItem key={s} value={s}>
                {sourceLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {source === 'column' && (
        <div className="grid gap-1.5">
          <Label htmlFor="weldpanel-filter-field">{tf.field}</Label>
          <Select value={column} onValueChange={(next) => setColumn(next as PanelFilterColumn)}>
            <SelectTrigger id="weldpanel-filter-field">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PANEL_FILTER_COLUMNS.map((c) => (
                <SelectItem key={c} value={c}>
                  {tf.columns[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {(source === 'group' || source === 'group_key') && (
        <div className="grid gap-1.5">
          <Label htmlFor="weldpanel-filter-group-type">{tx.groupType}</Label>
          <Select value={groupType} onValueChange={setGroupType}>
            <SelectTrigger id="weldpanel-filter-group-type">
              <SelectValue placeholder={tx.groupTypePlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {groupTypes.map((g) => (
                <SelectItem key={g.groupType} value={g.groupType}>
                  {g.nameSingular}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {(source === 'event' || source === 'person' || source === 'group') && (
        <div className="grid gap-1.5">
          <Label htmlFor="weldpanel-filter-property">{tf.property}</Label>
          <PropertyPicker
            id="weldpanel-filter-property"
            projectId={projectId}
            value={key}
            onChange={setKey}
            ariaLabel={tf.property}
            placeholder={tf.propertyPlaceholder}
            includeComputed={source === 'event'}
          />
        </div>
      )}

      {source !== 'cohort' ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="weldpanel-filter-operator">{tf.operator}</Label>
            <Select value={operator} onValueChange={(next) => setOperator(next as PanelFilterOperator)}>
              <SelectTrigger id="weldpanel-filter-operator">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PANEL_FILTER_OPERATORS.map((op) => (
                  <SelectItem key={op} value={op}>
                    {tf.operators[op]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {operatorNeedsValue(operator) && (
            <div className="grid gap-1.5">
              <Label htmlFor="weldpanel-filter-value">{tf.value}</Label>
              <Input
                id="weldpanel-filter-value"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={operator === 'in' ? tf.valuesPlaceholder : tf.valuePlaceholder}
                autoComplete="off"
              />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="weldpanel-filter-cohort-mode">{tf.operator}</Label>
            <Select value={negate ? 'not' : 'in'} onValueChange={(next) => setNegate(next === 'not')}>
              <SelectTrigger id="weldpanel-filter-cohort-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in">{tf.cohortIn}</SelectItem>
                <SelectItem value="not">{tf.cohortNotIn}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="weldpanel-filter-cohort">{tf.cohort}</Label>
            {cohorts && cohorts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tf.noCohorts}</p>
            ) : (
              <Select value={cohortId} onValueChange={setCohortId}>
                <SelectTrigger id="weldpanel-filter-cohort">
                  <SelectValue placeholder={tf.cohortPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {(cohorts ?? []).map((cohort) => (
                    <SelectItem key={cohort.id} value={cohort.id}>
                      {cohort.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </>
      )}

      <Button type="submit" size="sm" disabled={!complete}>
        {tf.apply}
      </Button>
    </form>
  );
}

interface FilterBuilderProps {
  projectId: string;
  filters: readonly PanelFilter[];
  onChange: (filters: PanelFilter[]) => void;
  /** Cohort filters are left out where a cohort may not nest (the cohort editor). */
  allowCohort?: boolean;
  /** Smaller trigger for a series or step row. */
  compact?: boolean;
}

/**
 * Chips plus a popover that adds a filter. Its trigger is the library's, as
 * on every list toolbar: "Filter" while none is set, then the dashed "+"
 * after the chips. A series or step row (`compact`) keeps a small "Add filter".
 */
export function FilterBuilder({ projectId, filters, onChange, allowCohort = true, compact = false }: Readonly<FilterBuilderProps>) {
  const { t } = useI18n();
  const tf = t.weldpanel.analytics.filters;
  const [open, setOpen] = useState(false);
  let trigger: ReactNode;
  if (compact) {
    trigger = (
      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
        <Plus className="size-3.5" />
        {tf.add}
      </Button>
    );
  } else if (filters.length > 0) {
    trigger = <FilterAddButton aria-label={tf.add} title={tf.add} />;
  } else {
    trigger = <FilterButton type="button">{t.common.actions.filter}</FilterButton>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterChips filters={filters} onChange={onChange} projectId={projectId} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <FilterForm
            projectId={projectId}
            allowCohort={allowCohort}
            onAdd={(filter) => {
              onChange([...filters, filter]);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
