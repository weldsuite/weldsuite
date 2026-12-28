import type { OutsideEuService, OutsideEuUse } from '@weldsuite/app-api-client/schemas/outside-eu-services';
import type { TranslationNamespaces } from '@/lib/i18n';

/** `settings.outsideEu`. */
export type OutsideEuStrings = TranslationNamespaces['settings']['outsideEu'];

/** `{name}` placeholders filled in. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replaceAll(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/** The country's name; the code itself for one this build doesn't name. */
export function countryName(strings: OutsideEuStrings, code: string): string {
  return (strings.countries as Record<string, string>)[code] ?? code;
}

/** What leaves the EU, translated; the backend's English for a service this build doesn't know. */
export function serviceData(strings: OutsideEuStrings, service: OutsideEuService): string {
  return (strings.data as Record<string, string>)[service.id] ?? service.data;
}

/** What uses the service, translated; the backend's English for an unknown key. */
export function labelOfUse(strings: OutsideEuStrings, use: OutsideEuUse): string {
  return (strings.uses as Record<string, string>)[use.key] ?? use.label;
}

/** "Switched on by … on …", by who switched it on; null while it is off. */
export function switchedOnText(
  strings: OutsideEuStrings,
  service: OutsideEuService,
  formatDate: (iso: string) => string,
): string | null {
  if (!service.enabled || !service.enabledAt) return null;
  const date = formatDate(service.enabledAt);
  if (service.via === 'move') return fill(strings.enabledByMove, { date });
  if (service.via === 'staff') return fill(strings.enabledByStaff, { date });
  const user = service.enabledByName ?? service.enabledBy;
  return user ? fill(strings.enabledBy, { user, date }) : null;
}

/** The groups the page lists services in, in this order. */
export const SERVICE_CATEGORIES = [
  'communication',
  'productivity',
  'crm',
  'developerTools',
  'ecommerce',
  'domains',
  'security',
  'other',
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

const CATEGORY_OF: Readonly<Record<string, ServiceCategory>> = {
  telnyx: 'communication',
  twilio: 'communication',
  slack: 'communication',
  discord: 'communication',
  'meta-social': 'communication',
  linkedin: 'communication',
  google: 'productivity',
  microsoft: 'productivity',
  notion: 'productivity',
  airtable: 'productivity',
  asana: 'productivity',
  hubspot: 'crm',
  attio: 'crm',
  github: 'developerTools',
  gitlab: 'developerTools',
  atlassian: 'developerTools',
  shopify: 'ecommerce',
  square: 'ecommerce',
  cloudflare: 'domains',
  haveibeenpwned: 'security',
};

/** A service's group; "other" for one a newer backend added. */
export function categoryOf(service: Pick<OutsideEuService, 'id'>): ServiceCategory {
  return CATEGORY_OF[service.id] ?? 'other';
}

/** The services by group, in `SERVICE_CATEGORIES` order, leaving out empty groups. */
export function groupByCategory(
  services: readonly OutsideEuService[],
): Array<{ category: ServiceCategory; services: OutsideEuService[] }> {
  return SERVICE_CATEGORIES.map((category) => ({
    category,
    services: services.filter((s) => categoryOf(s) === category),
  })).filter((group) => group.services.length > 0);
}

/** Whether a service passes one filter pill; a pill without a value lets everything through. */
export function matchesServiceFilter(
  service: OutsideEuService,
  filter: { field: string; operator: string; value?: string | null },
): boolean {
  if (!filter.value) return true;
  let matches: boolean;
  switch (filter.field) {
    case 'status':
      matches = filter.value === 'on' ? service.enabled : !service.enabled;
      break;
    case 'account':
      matches = service.account === filter.value;
      break;
    case 'category':
      matches = categoryOf(service) === filter.value;
      break;
    default:
      return true;
  }
  return filter.operator === 'is not' ? !matches : matches;
}

/** Whether the search text appears in the service's name, company, data or uses (translated). */
export function matchesServiceSearch(strings: OutsideEuStrings, service: OutsideEuService, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [
    service.name,
    service.company,
    countryName(strings, service.country),
    serviceData(strings, service),
    strings.categories[categoryOf(service)],
    ...service.uses.map((use) => labelOfUse(strings, use)),
  ]
    .join(' ')
    .toLocaleLowerCase()
    .includes(q);
}
