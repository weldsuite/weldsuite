import { asText } from '@weldsuite/text';
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { CustomFieldDefinition } from '@/lib/api/domains/settings';

/** How a stored custom-field value reads, the same in every list, panel and page. */

/** A Currency field's currency; amounts are in euro until another one is chosen. */
export function fieldCurrency(def: Pick<CustomFieldDefinition, 'config'>): string {
  const currency = def.config?.currency;
  return typeof currency === 'string' && currency ? currency : 'EUR';
}

export function formatFieldNumber(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString(getIntlLocale(getLocale())) : asText(value);
}

export function formatFieldCurrency(def: Pick<CustomFieldDefinition, 'config'>, value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return asText(value);
  try {
    return new Intl.NumberFormat(getIntlLocale(getLocale()), {
      style: 'currency',
      currency: fieldCurrency(def),
    }).format(number);
  } catch {
    // Not a currency code.
    return asText(value);
  }
}

/** A choice's label; the stored value when the option was removed since. */
export function optionLabel(def: Pick<CustomFieldDefinition, 'options'>, value: unknown): string {
  return def.options?.find((option) => option.value === value)?.label ?? asText(value);
}

/** What a File field stores for an uploaded file. */
export interface StoredFile {
  name: string;
  /** Only an http(s) address: the value can also be written through the API. */
  url: string | null;
}

function webUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, globalThis.location?.origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
const lastSegment = (path: string) => path.split(/[?#]/)[0]!.split('/').filter(Boolean).at(-1) ?? path;

/** The file(s) in a File field's value, which may be an object, a list, an address or a plain name. */
export function storedFiles(value: unknown): StoredFile[] {
  if (Array.isArray(value)) return value.flatMap(storedFiles);
  if (typeof value === 'string') {
    if (!value.trim()) return [];
    const isAddress = /^(https?:\/\/|\/)/i.test(value);
    return [isAddress ? { name: lastSegment(value), url: webUrl(value) } : { name: value, url: null }];
  }
  if (typeof value !== 'object' || value === null) return [];
  const file = value as Record<string, unknown>;
  const address = text(file.url) ?? text(file.fileUrl);
  const path = text(file.key) ?? text(file.fileKey) ?? address;
  const name = text(file.name) ?? text(file.fileName) ?? (path ? lastSegment(path) : undefined);
  return name ? [{ name, url: webUrl(address) }] : [];
}

/** The names of the file(s) in a File field, as one text. */
export function storedFileNames(value: unknown): string {
  return storedFiles(value)
    .map((file) => file.name)
    .join(', ');
}
