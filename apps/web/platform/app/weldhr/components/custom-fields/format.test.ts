import { describe, expect, it } from 'vitest';
import { csvHrFieldValue, formatHrFieldValue, hrFieldSections, type HrFieldDefinition } from './format';

const labels = { yes: 'Yes', no: 'No', unknownPerson: 'Unknown person' };

function field(fieldType: HrFieldDefinition['fieldType'], extra: Partial<HrFieldDefinition> = {}): HrFieldDefinition {
  return {
    id: 'cf',
    name: 'Field',
    slug: 'field',
    description: null,
    fieldType,
    options: null,
    config: {},
    required: false,
    group: null,
    sortOrder: 0,
    ...extra,
  };
}

const sizes = { options: [{ label: 'Large', value: 'l' }, { label: 'Extra large', value: 'xl' }] };

describe('formatHrFieldValue', () => {
  it('shows options and people by name', () => {
    expect(formatHrFieldValue(field('single_select', sizes), 'xl', undefined, labels)).toBe('Extra large');
    expect(formatHrFieldValue(field('multi_select', sizes), ['l', 'xl'], undefined, labels)).toBe('Large, Extra large');
    expect(formatHrFieldValue(field('user_ref'), 'user_1', { user_1: 'Ann' }, labels)).toBe('Ann');
    expect(formatHrFieldValue(field('user_ref'), 'user_gone', {}, labels)).toBe('Unknown person');
  });

  it('tells an empty value from an unticked box', () => {
    expect(formatHrFieldValue(field('text'), null, undefined, labels)).toBeNull();
    expect(formatHrFieldValue(field('multi_select', sizes), [], undefined, labels)).toBeNull();
    expect(formatHrFieldValue(field('boolean'), undefined, undefined, labels)).toBe('No');
  });

  it('names a file', () => {
    const file = { name: 'permit.pdf', contentType: 'application/pdf', size: 10 };
    expect(formatHrFieldValue(field('file'), file, undefined, labels)).toBe('permit.pdf');
  });
});

describe('csvHrFieldValue', () => {
  it('keeps numbers and dates as a spreadsheet reads them', () => {
    expect(csvHrFieldValue(field('currency', { config: { currency: 'EUR' } }), 12.5, undefined, labels)).toBe(12.5);
    expect(csvHrFieldValue(field('date'), '2026-03-04T00:00:00.000Z', undefined, labels)).toBe('2026-03-04');
    expect(csvHrFieldValue(field('single_select', sizes), 'l', undefined, labels)).toBe('Large');
    expect(csvHrFieldValue(field('boolean'), undefined, undefined, labels)).toBeNull();
  });
});

describe('hrFieldSections', () => {
  it('puts fields without a section first, and keeps the order of the rest', () => {
    const fields = [
      field('text', { slug: 'a', group: 'Clothing' }),
      field('text', { slug: 'b' }),
      field('text', { slug: 'c', group: 'Parking' }),
      field('text', { slug: 'd', group: 'Clothing' }),
    ];
    expect(hrFieldSections(fields).map(({ name, fields: list }) => [name, list.map((f) => f.slug)])).toEqual([
      [null, ['b']],
      ['Clothing', ['a', 'd']],
      ['Parking', ['c']],
    ]);
  });
});
