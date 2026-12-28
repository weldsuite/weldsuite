import { describe, expect, it } from 'vitest';
import { linkSlug, OBJECT_SLUG_MAX_LENGTH, objectSlug } from './object-slug';

describe('objectSlug', () => {
  it('drops the last words of a long name instead of cutting one in half', () => {
    const slug = objectSlug('Maintenance contracts suppliers');
    expect(slug).toBe('maintenance_contracts');
    expect(slug.length).toBeLessThanOrEqual(OBJECT_SLUG_MAX_LENGTH);
  });

  it('cuts a single word that is too long, and never starts with a digit', () => {
    expect(objectSlug('Donaudampfschifffahrtsgesellschaft')).toHaveLength(OBJECT_SLUG_MAX_LENGTH);
    expect(objectSlug('3D printers')).toBe('o3d_printers');
  });
});

describe('linkSlug', () => {
  it('keeps whole words', () => {
    expect(linkSlug('Linked maintenance contracts of this supplier and its owners')).toBe(
      'linked_maintenance_contracts_of_this_supplier_and',
    );
  });
});
