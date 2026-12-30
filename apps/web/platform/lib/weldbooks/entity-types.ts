/** Every legal entity type WeldBooks knows (values of `entities.entity_type`). */
export const ENTITY_TYPES = [
  'bv',
  'nv',
  'vof',
  // Belgium
  'cv',
  'commv',
  // Germany
  'ug',
  'gbr',
  'ohg',
  'kg',
  // France
  'eurl',
  'sas',
  'sasu',
  'snc',
  'sci',
  'sole',
  'pvt_ltd',
  'llp',
  'llc',
  's_corp',
  'c_corp',
  'partnership',
  'gmbh',
  'ag',
  'ltd',
  'inc',
  'sarl',
  // Brazil
  'mei',
  'ei',
  'slu',
  'ltda',
  'sa',
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

const BY_JURISDICTION: Record<string, readonly EntityType[]> = {
  NL: ['bv', 'nv', 'vof', 'sole'],
  BE: ['bv', 'nv', 'cv', 'vof', 'commv', 'sole'],
  DE: ['gmbh', 'ug', 'ag', 'gbr', 'ohg', 'kg', 'sole'],
  FR: ['sarl', 'eurl', 'sas', 'sasu', 'sa', 'snc', 'sci', 'sole'],
  IN: ['pvt_ltd', 'llp', 'sole'],
  US: ['llc', 's_corp', 'c_corp', 'partnership', 'sole'],
  BR: ['mei', 'ei', 'slu', 'ltda', 'sa'],
};

export function isEntityType(value: string | null | undefined): value is EntityType {
  return !!value && (ENTITY_TYPES as readonly string[]).includes(value);
}

/**
 * Entity types to offer for a jurisdiction; every type for one WeldBooks has
 * no list for. The current value is always included so it never disappears.
 */
export function entityTypesFor(jurisdictionCode: string | null | undefined, current?: string | null): EntityType[] {
  const list = BY_JURISDICTION[jurisdictionCode?.toUpperCase() ?? ''] ?? ENTITY_TYPES;
  const result: EntityType[] = [...list];
  if (isEntityType(current) && !result.includes(current)) result.push(current);
  return result;
}
