import { describe, expect, it } from 'vitest';
import { customFieldKey, declaredCustomFields } from './custom-fields';

describe('declaredCustomFields', () => {
  it('reads the fields a manifest declares and leaves out what is not one', () => {
    const fields = declaredCustomFields({
      customFields: [
        { entityType: 'person', slug: 'height_cm', name: 'Height (cm)', fieldType: 'number' },
        { entityType: 'invoice', slug: 'x', name: 'X', fieldType: 'text' },
        'nonsense',
      ],
    });
    expect(fields.map(customFieldKey)).toEqual(['person.height_cm']);
  });

  it('is empty without a manifest or fields', () => {
    expect(declaredCustomFields(null)).toEqual([]);
    expect(declaredCustomFields({ customFields: 'no' })).toEqual([]);
  });
});
