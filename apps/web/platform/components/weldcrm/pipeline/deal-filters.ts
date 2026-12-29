import type { ActiveFilter } from '@/components/entity-list';

/** What the pipeline board's filters look at. */
export interface FilterableDeal {
  stage: string;
  value: number;
  probability?: number;
  company?: { id: string; name: string };
}

interface AmountRange {
  /** Included. */
  min: number;
  /** Not included, so a value on the edge of two ranges falls in one of them. */
  max: number;
}

/** `1000-10000` or `100000+`, the values of the amount and probability filters. */
function parseRange(value: string): AmountRange | null {
  const match = /^(\d+)(?:-(\d+)|\+)$/.exec(value);
  if (!match) return null;
  return { min: Number(match[1]), max: match[2] === undefined ? Infinity : Number(match[2]) };
}

function isInRange(amount: number, filter: ActiveFilter): boolean | null {
  const range = parseRange(filter.value);
  if (!range) return null;
  // 100% has no range above it: it belongs to the last one.
  if (filter.field === 'probability' && range.max === 100 && amount === 100) return true;
  return amount >= range.min && amount < range.max;
}

/** Whether the deal has the filter's value; null when that cannot be said. */
function hasFilterValue(deal: FilterableDeal, filter: ActiveFilter): boolean | null {
  switch (filter.field) {
    case 'stage':
      return deal.stage === filter.value;
    case 'company':
      return deal.company?.id === filter.value;
    case 'value':
      return isInRange(deal.value || 0, filter);
    case 'probability':
      return isInRange(deal.probability || 0, filter);
    default:
      return null;
  }
}

/** Whether a deal passes one filter. A filter that is not filled in yet lets every deal through. */
export function matchesDealFilter(deal: FilterableDeal, filter: ActiveFilter): boolean {
  if (!filter.operator || !filter.value) return true;
  const matches = hasFilterValue(deal, filter);
  if (matches === null) return true;
  return filter.operator === 'is not' ? !matches : matches;
}

/** The company filter's options: every company with a deal on the board, by name. */
export function dealCompanyOptions(deals: readonly FilterableDeal[]): { value: string; label: string }[] {
  const names = new Map<string, string>();
  for (const { company } of deals) {
    if (company?.id && !names.has(company.id)) names.set(company.id, company.name);
  }
  return [...names]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
