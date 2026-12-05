/**
 * WeldData (Lemlist) filter catalog — hard-coded.
 *
 * The lead database exposes its filters via `GET /database/filters`, but that
 * payload has raw `filterId` codes, no display labels, and option values only
 * for some filters. Rather than render code-named text boxes, we pin a curated
 * catalog here: every filter gets a human label, the correct input affordance,
 * and (for selects) the exact option list the provider accepts.
 *
 * Each entry's `filterId` and select `options` mirror the provider's
 * `/database/filters` response verbatim, so the search payload
 * (`{ filterId, values }`) stays valid. `modes` maps the provider's
 * `mode: ['leads' | 'companies']` onto the platform's person/company tabs.
 *
 * To add or change a filter, edit this list and add its text under
 * `welddata.catalog` in both locale files.
 */
import type { LemlistFilterInputType } from '@weldsuite/app-api-client/schemas/welddata';
import type { TranslationsType } from '@weldsuite/i18n/types';

export type WelddataFilterMode = 'person' | 'company';

export interface WelddataFilterOption {
  value: string;
  label: string;
}

/** Language-independent part of a filter: what the provider accepts. */
export interface WelddataFilterSpec {
  filterId: string;
  /** Input affordance to render. */
  inputType: Extract<LemlistFilterInputType, 'text' | 'number' | 'range' | 'select'>;
  /** Which tabs the filter applies to (person = leads, company = companies). */
  modes: WelddataFilterMode[];
  /** Provider option values for `select` inputs (labels come from the locale files). */
  options?: WelddataFilterOption[];
  /** Bounds for `range` inputs. */
  range?: { min: number; max: number; percentage?: boolean };
  /**
   * Marks a `text` filter as a location field backed by Mapbox autocomplete.
   * `'country'` suggests countries only; `'city'` suggests cities/regions.
   */
  location?: 'country' | 'city';
}

/** A filter with its display text resolved for the active language. */
export interface WelddataFilterDef extends Omit<WelddataFilterSpec, 'options'> {
  /** Short, human label shown above the input. */
  label: string;
  /** Full provider description, surfaced as a tooltip / hint. */
  description?: string;
  /** Placeholder for free-text / number inputs. */
  placeholder?: string;
  /** Options for `select` inputs (value === provider value). */
  options?: WelddataFilterOption[];
}

/** Build select options from a plain provider value list (value === label). */
function opts(values: string[]): WelddataFilterOption[] {
  return values.map((v) => ({ value: v, label: v }));
}

const INDUSTRIES = [
  'Accounting', 'Administration of Justice', 'Advertising Services', 'Airlines and Aviation',
  'Apparel Manufacturing', 'Appliances, Electrical, and Electronics Manufacturing',
  'Architecture and Planning', 'Artists and Writers', 'Building Construction',
  'Business Consulting and Services', 'Capital Markets', 'Chemical Manufacturing',
  'Civic and Social Organizations', 'Civil Engineering',
  'Climate Technology Products Manufacturing', 'Collection Agencies', 'Community Services',
  'Computers and Electronics Manufacturing', 'Credit Intermediation', 'Design Services',
  'E-Learning Providers', 'Economic Programs', 'Electric Power Generation',
  'Electric Power Transmission, Control, and Distribution', 'Engineering Services',
  'Environmental Quality Programs', 'Equipment Rental Services', 'Events Services',
  'Fabricated Metal Products', 'Facilities Services', 'Farming',
  'Food and Beverage Manufacturing', 'Food and Beverage Retail', 'Food and Beverage Services',
  'Forestry and Logging', 'Freight and Package Transportation', 'Fundraising', 'Funds and Trusts',
  'Furniture and Home Furnishings Manufacturing', 'Glass, Ceramics and Concrete Manufacturing',
  'Ground Passenger Transportation', 'Health and Human Services', 'Higher Education',
  'Hospitality', 'Hospitals', 'Household Services', 'Housing and Community Development',
  'Individual and Family Services', 'Insurance', 'IT Services and IT Consulting',
  'Leather Product Manufacturing', 'Legal Services', 'Machinery Manufacturing',
  'Maritime Transportation', 'Media and Telecommunications', 'Medical Equipment Manufacturing',
  'Medical Practices', 'Military and International Affairs', 'Mining',
  'Museums, Historical Sites, and Zoos', 'Musicians', 'Natural Gas Distribution',
  'Non-profit Organizations', 'Nursing Homes and Residential Care Facilities',
  'Office Administration', 'Oil and Coal Product Manufacturing', 'Oil and Gas',
  'Online and Mail Order Retail', 'Paper and Forest Product Manufacturing',
  'Performing Arts and Spectator Sports', 'Personal and Laundry Services',
  'Philanthropic Fundraising Services', 'Photography', 'Pipeline Transportation',
  'Plastics and Rubber Product Manufacturing', 'Postal Services',
  'Primary and Secondary Education', 'Primary Metal Manufacturing', 'Printing Services',
  'Professional Training and Coaching', 'Public Policy Offices', 'Rail Transportation',
  'Ranching and Fisheries', 'Real Estate', 'Recreational Facilities', 'Religious Institutions',
  'Repair and Maintenance', 'Research Services', 'Retail Apparel and Fashion',
  'Retail Appliances, Electrical, and Electronic Equipment', 'Retail Art Dealers',
  'Retail Art Supplies', 'Retail Books and Printed News',
  'Retail Building Materials and Garden Equipment', 'Retail Florists',
  'Retail Furniture and Home Furnishings', 'Retail Gasoline',
  'Retail Health and Personal Care Products', 'Retail Luxury Goods and Jewelry',
  'Retail Motor Vehicles', 'Retail Musical Instruments', 'Retail Office Equipment',
  'Retail Office Supplies and Gifts', 'Retail Recyclable Materials & Used Merchandise',
  'Security and Investigations', 'Services for Renewable Energy', 'Space Research and Technology',
  'Specialty Trade Contractors', 'Sporting Goods Manufacturing', 'Staffing and Recruiting',
  'Technical and Vocational Training', 'Technology, Information and Internet',
  'Telephone Call Centers', 'Textile Manufacturing', 'Tobacco Manufacturing',
  'Translation and Localization', 'Transportation Equipment Manufacturing', 'Travel Arrangements',
  'Truck Transportation', 'Veterinary Services', 'Warehousing and Storage',
  'Water, Waste, Steam, and Air Conditioning Services', 'Wholesale Alcoholic Beverages',
  'Wholesale Apparel and Sewing Supplies', 'Wholesale Appliances, Electrical, and Electronics',
  'Wholesale Building Materials', 'Wholesale Chemical and Allied Products',
  'Wholesale Computer Equipment', 'Wholesale Drugs and Sundries', 'Wholesale Food and Beverage',
  'Wholesale Footwear', 'Wholesale Furniture and Home Furnishings',
  'Wholesale Hardware, Plumbing, Heating Equipment', 'Wholesale Import and Export',
  'Wholesale Luxury Goods and Jewelry', 'Wholesale Machinery', 'Wholesale Metals and Minerals',
  'Wholesale Motor Vehicles and Parts', 'Wholesale Paper Products',
  'Wholesale Petroleum and Petroleum Products', 'Wholesale Photography Equipment and Supplies',
  'Wholesale Raw Farm Products', 'Wholesale Recyclable Materials', 'Wood Product Manufacturing',
  'Writing and Editing',
];

const REGIONS = [
  'Europe', 'Western Europe', 'Southern Europe', 'Northern Europe', 'Eastern Europe', 'Balkans',
  'DACH', 'America', 'North America', 'Central America', 'Caribbean', 'South America', 'Africa',
  'North Africa (Maghreb)', 'West Africa', 'Central Africa', 'East Africa', 'Southern Africa',
  'Asia', 'East Asia', 'Southeast Asia', 'South Asia', 'Central Asia', 'Middle East', 'Oceania',
];

/**
 * The curated filter catalog. Order here is the order shown in the sidebar.
 * Internal/duplicate provider filters (`*ByIds`, LinkedIn slug, exact-match
 * title variant) are intentionally omitted — they aren't user-facing.
 */
export const WELDDATA_FILTERS: WelddataFilterSpec[] = [
  // --- Role & seniority (people) ---------------------------------------------
  {
    filterId: 'currentTitle',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'pastTitle',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'seniority',
    inputType: 'select',
    modes: ['person'],
    options: opts([
      'Entry-Level',
      'Mid-Level (Individual Contributor)',
      'Upper Mid-Level / Experienced IC',
      'People Management / Leadership',
      'Department Leadership',
      'Executive Leadership',
      'Ownership / Firm Leadership',
    ]),
  },
  {
    filterId: 'department',
    inputType: 'select',
    modes: ['person'],
    options: opts([
      'Accounting', 'Administrative', 'Arts and Design', 'Business Development',
      'Community and Social Services', 'Consulting', 'Education', 'Engineering',
      'Entrepreneurship', 'Finance', 'Healthcare Services', 'Human Resources',
      'Information Technology', 'Legal', 'Marketing', 'Media and Communication',
      'Military and Protective Services', 'Operations', 'Other', 'Product Management',
      'Program and Project Management', 'Purchasing', 'Quality Assurance', 'Real Estate',
      'Research', 'Sales', 'Support',
    ]),
  },
  {
    filterId: 'currentPositionTenure',
    inputType: 'select',
    modes: ['person'],
    options: opts([
      'Less than 6 months',
      '6 months to 1 year',
      '1 to 3 years',
      '3 to 5 years',
      'More than 5 years',
    ]),
  },
  {
    filterId: 'yearsOfExperience',
    inputType: 'select',
    modes: ['person'],
    options: opts([
      'less than 1 year',
      '1 to 2 years',
      '2 to 5 years',
      '5 to 10 years',
      'More than 10 years',
    ]),
  },

  // --- Location (people) -----------------------------------------------------
  {
    filterId: 'country',
    inputType: 'text',
    location: 'country',
    modes: ['person'],
  },
  {
    filterId: 'location',
    inputType: 'text',
    location: 'city',
    modes: ['person'],
  },
  {
    filterId: 'region',
    inputType: 'select',
    modes: ['person'],
    options: opts(REGIONS),
  },

  // --- Company (people + companies) ------------------------------------------
  {
    filterId: 'currentCompany',
    inputType: 'text',
    modes: ['person', 'company'],
  },
  {
    filterId: 'pastCompany',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'currentCompanySubIndustry',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts(INDUSTRIES),
  },
  {
    filterId: 'currentCompanyHeadcount',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts(['1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000', '5001-10000', '10001+']),
  },
  {
    filterId: 'currentCompanyCountry',
    inputType: 'text',
    location: 'country',
    modes: ['person', 'company'],
  },
  {
    filterId: 'currentCompanyRegion',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts(REGIONS),
  },
  {
    filterId: 'currentCompanyLocation',
    inputType: 'text',
    location: 'city',
    modes: ['person', 'company'],
  },
  {
    filterId: 'currentCompanyMarket',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts(['B2C', 'B2B', 'B2B/B2C']),
  },
  {
    filterId: 'currentCompanyType',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts([
      'Public Company', 'Privately Held', 'Nonprofit', 'Educational Institution', 'Educational',
      'Partnership', 'Self Employed', 'Self Owned', 'Government Agency', 'Sole Proprietorship',
    ]),
  },
  {
    filterId: 'currentCompanyRevenue',
    inputType: 'select',
    modes: ['company'],
    options: opts([
      '$0 - $500K', '$500K - $1M', '$1M - $3M', '$3M - $5M', '$5M - $10M',
      '$10M - $20M', '$20M - $30M', '$30M+',
    ]),
  },
  {
    filterId: 'currentCompanyFounded',
    inputType: 'range',
    modes: ['person', 'company'],
    range: { min: 1900, max: 2026 },
  },

  // --- Signals & intent ------------------------------------------------------
  {
    filterId: 'currentCompanySizeGrowth',
    inputType: 'range',
    modes: ['person', 'company'],
    range: { min: -100, max: 200, percentage: true },
  },
  {
    filterId: 'currentCompanyTechnologies',
    inputType: 'text',
    modes: ['person', 'company'],
  },
  {
    filterId: 'currentCompanyLastFundingRoundAt',
    inputType: 'select',
    modes: ['person', 'company'],
    options: opts([
      'Less than 1 month',
      '1 month to 3 months',
      '3 months to 6 months',
      'More than 6 months',
    ]),
  },
  {
    filterId: 'keywordInCompany',
    inputType: 'text',
    modes: ['person', 'company'],
  },
  {
    filterId: 'numberOfLeadsPerCompany',
    inputType: 'range',
    modes: ['company'],
    range: { min: 1, max: 1000 },
  },

  // --- Profile (people) ------------------------------------------------------
  {
    filterId: 'skill',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'interest',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'schoolName',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'schoolDegree',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'keyword',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'numberOfConnections',
    inputType: 'select',
    modes: ['person'],
    options: opts(['less than 50', '51-250', '251-500', '500+']),
  },

  // --- Links (advanced) ------------------------------------------------------
  {
    filterId: 'leadLinkedInUrl',
    inputType: 'text',
    modes: ['person'],
  },
  {
    filterId: 'currentCompanyLinkedInUrl',
    inputType: 'text',
    modes: ['person', 'company'],
  },
  {
    filterId: 'currentCompanyWebsiteUrl',
    inputType: 'text',
    modes: ['person', 'company'],
  },
];

type FilterText = { label: string; placeholder?: string; description?: string };

/** The filters applicable to a given tab, in display order, with text in the active language. */
export function filtersForKind(kind: WelddataFilterMode, t: TranslationsType): WelddataFilterDef[] {
  const catalog = t.welddata.catalog;
  const texts = catalog as unknown as Record<string, FilterText | undefined>;
  const optionLabels = catalog.options as Record<string, string | undefined>;
  return WELDDATA_FILTERS.filter((f) => f.modes.includes(kind)).map((f) => {
    const text = texts[f.filterId];
    return {
      ...f,
      label: text?.label ?? f.filterId,
      placeholder: text?.placeholder,
      description: text?.description,
      options: f.options?.map((o) => ({ value: o.value, label: optionLabels[o.value] ?? o.label })),
    };
  });
}
