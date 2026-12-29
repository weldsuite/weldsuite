import { describe, expect, it } from 'vitest';
import type { HrCustomField, HrEmployeeListItem } from '@weldsuite/app-api-client/domains/weldhr';
import { customFiltersOf, filterConfigOf } from './custom-field-columns';
import { employeeCsvRows } from './export-employees';

const shirt = {
  id: 'cf_1',
  name: 'Shirt size',
  slug: 'shirt',
  fieldType: 'single_select',
  options: [{ label: 'Large', value: 'l' }],
  config: {},
} as HrCustomField;

describe('the filters on custom fields', () => {
  it('asks the server for the pills with a value', () => {
    expect(
      customFiltersOf([
        { id: '1', field: 'department', operator: 'is', value: 'dep_1' },
        { id: '2', field: 'custom:shirt', operator: 'is', value: 'l' },
        { id: '3', field: 'custom:locker', operator: 'contains', value: '' },
      ]),
    ).toEqual(['shirt:l']);
  });

  it('offers only the conditions the server knows, and none for a file', () => {
    expect(filterConfigOf(shirt, [])).toMatchObject({ field: 'custom:shirt', options: shirt.options, operators: ['is'] });
    expect(filterConfigOf({ ...shirt, fieldType: 'text' }, [])).toMatchObject({ filterType: 'text', operators: ['contains'] });
    expect(filterConfigOf({ ...shirt, fieldType: 'file' }, [])).toBeNull();
  });
});

describe('employeeCsvRows', () => {
  it('adds a column per custom field, without overwriting one of the same name', () => {
    const employee = { firstName: 'Ann', customFields: { shirt: 'l', first: 'x' } } as unknown as HrEmployeeListItem;
    const clash = { ...shirt, id: 'cf_2', slug: 'first', name: 'weldhr.employees.create.firstName', fieldType: 'text' } as HrCustomField;
    const [row] = employeeCsvRows([employee], [shirt, clash], (key: string) => key);
    expect(row).toMatchObject({
      'weldhr.employees.create.firstName': 'Ann',
      'Shirt size': 'Large',
      'weldhr.employees.create.firstName (first)': 'x',
    });
  });
});
