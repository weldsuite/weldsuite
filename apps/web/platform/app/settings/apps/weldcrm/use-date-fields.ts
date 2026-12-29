import { useCustomFields, type CustomFieldDefinition } from '@/hooks/queries/use-settings-queries';

export interface DateField {
  id: string;
  name: string;
  of: 'company' | 'person' | 'opportunity';
}

/** The date fields the workspace added to companies, people and deals. */
export function useDateFields(): { fields: DateField[]; isLoading: boolean } {
  const companies = useCustomFields('company');
  const people = useCustomFields('person');
  const deals = useCustomFields('opportunity');
  const dates = (data: CustomFieldDefinition[] | undefined, of: DateField['of']): DateField[] =>
    (data ?? []).filter((field) => field.fieldType === 'date').map((field) => ({ id: field.id, name: field.name, of }));
  return {
    fields: [...dates(companies.data, 'company'), ...dates(people.data, 'person'), ...dates(deals.data, 'opportunity')],
    isLoading: companies.isLoading || people.isLoading || deals.isLoading,
  };
}
