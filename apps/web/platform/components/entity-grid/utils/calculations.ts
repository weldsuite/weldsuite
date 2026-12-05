import {
  Hash,
  Ban,
  CircleCheck,
  Calculator,
  BarChart3,
  CheckSquare,
  Percent,
  GaugeCircle,
  Square,
  Copy,
} from 'lucide-react';
import { getLocale, getTranslations } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { FieldType, CalculationOption } from '../types';

// Get default width for a field type
export function getDefaultWidthForFieldType(type: FieldType): number {
  switch (type) {
    case 'checkbox':
      return 100;
    case 'text':
      return 200;
    case 'number':
      return 120;
    case 'email':
      return 220;
    case 'phone':
      return 150;
    case 'single-select':
      return 150;
    case 'multi-select':
      return 200;
    case 'currency':
      return 120;
    case 'date':
      return 140;
    case 'url':
      return 200;
    case 'percent':
      return 100;
    case 'location':
      return 180;
    case 'company':
      return 280;
    case 'rating':
      return 120;
    default:
      return 150;
  }
}

// Get default value for a field type
export function getDefaultValueForFieldType(type: FieldType): unknown {
  switch (type) {
    case 'checkbox':
      return false;
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
      return '';
    case 'number':
    case 'currency':
    case 'percent':
      return 0;
    case 'date':
      return null;
    case 'single-select':
      return null;
    case 'multi-select':
      return [];
    case 'location':
      return { city: '', state: '', country: '' };
    case 'rating':
      return 0;
    default:
      return '';
  }
}

// Get calculation options for a field type
export function getCalculationOptions(fieldType: FieldType): CalculationOption[] {
  const c = getTranslations('platformShell').entityGrid.calculations;
  const commonOptions: CalculationOption[] = [
    { value: 'count', label: c.count, icon: Hash },
    { value: 'count_empty', label: c.count_empty, icon: Ban },
    { value: 'count_not_empty', label: c.count_not_empty, icon: CircleCheck },
    { value: 'count_duplicates', label: c.count_duplicates, icon: Copy },
    { value: 'percent_empty', label: c.percent_empty, icon: Percent },
    { value: 'percent_not_empty', label: c.percent_not_empty, icon: Percent },
    { value: 'percent_unique', label: c.percent_unique, icon: Percent },
  ];

  if (fieldType === 'number' || fieldType === 'currency' || fieldType === 'percent') {
    return [
      ...commonOptions,
      { value: 'sum', label: c.sum, icon: Calculator },
      { value: 'average', label: c.average, icon: BarChart3 },
      { value: 'median', label: c.median, icon: GaugeCircle },
    ];
  }

  if (fieldType === 'checkbox') {
    return [
      ...commonOptions,
      { value: 'checked', label: c.checked, icon: CheckSquare },
      { value: 'unchecked', label: c.unchecked, icon: Square },
      { value: 'percent_checked', label: c.percent_checked, icon: Percent },
      { value: 'percent_unchecked', label: c.percent_unchecked, icon: Percent },
    ];
  }

  return commonOptions;
}

// Format currency value
export function formatCurrency(value: number, options?: { compact?: boolean }): string {
  if (options?.compact && Math.abs(value) >= 1000) {
    return `$${(value / 1000).toFixed(1)}K`;
  }
  return `$${value.toLocaleString(getIntlLocale(getLocale()))}`;
}

// Format date value
export function formatDate(
  value: Date | string | null | undefined,
  options?: { format?: 'short' | 'medium' | 'long' }
): string {
  if (!value) return '';

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  const formatOption = options?.format || 'medium';
  const intlLocale = getIntlLocale(getLocale());

  switch (formatOption) {
    case 'short':
      return date.toLocaleDateString(intlLocale, {
        month: 'numeric',
        day: 'numeric',
      });
    case 'medium':
      return date.toLocaleDateString(intlLocale, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    case 'long':
      return date.toLocaleDateString(intlLocale, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    default:
      return date.toLocaleDateString(intlLocale);
  }
}

// Format percent value
export function formatPercent(value: number): string {
  return `${value}%`;
}
