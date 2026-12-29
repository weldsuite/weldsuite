/** What the import wizard of a custom object sends, and which rows it takes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { CustomFieldDefinition } from '@/lib/api/domains/settings';
import type { CustomObject } from '@/hooks/queries/use-custom-objects-queries';

interface WizardProps {
  requireOneOf: string[];
  onImportBatch: (records: Record<string, unknown>[]) => Promise<unknown>;
}
const env = vi.hoisted(() => ({ wizard: vi.fn(), send: vi.fn() }));
vi.mock('@/components/import/import-entities-dialog', () => ({
  ImportEntitiesDialog: (props: WizardProps) => {
    env.wizard(props);
    return null;
  },
}));
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({
  useImportCustomObjectRecords: () => ({ mutateAsync: env.send }),
}));

import { ObjectImportDialog } from './object-import-dialog';

const options = [{ value: 'in_use', label: 'In use' }, { value: 'sold', label: 'Sold' }];
const field = (slug: string, fieldType: string, required = false) =>
  ({ id: slug, slug, name: slug, fieldType, required, options }) as unknown as CustomFieldDefinition;
const object = { id: 'o1', slug: 'machines', labelPlural: 'Machines' } as CustomObject;

function wizard(fields: CustomFieldDefinition[]): WizardProps {
  render(
    <I18nProvider initialLanguage="en">
      <ObjectImportDialog open onOpenChange={() => {}} object={object} fields={fields} />
    </I18nProvider>,
  );
  return env.wizard.mock.lastCall![0] as WizardProps;
}

beforeEach(() => {
  vi.clearAllMocks();
  env.send.mockResolvedValue({ created: 1, errors: [] });
});

describe('importing records of a custom object', () => {
  it('sends the value of an option for its label, and leaves unknown text for the server to refuse', async () => {
    const { onImportBatch } = wizard([field('model', 'text'), field('state', 'single_select'), field('tags', 'multi_select')]);
    await onImportBatch([
      { customFields: { model: 'Sold', state: ' in USE ', tags: ['Sold', 'IN_USE'] } },
      { customFields: { state: 'broken' } },
    ]);
    expect(env.send).toHaveBeenCalledWith([
      { fields: { model: 'Sold', state: 'in_use', tags: ['sold', 'in_use'] } },
      { fields: { state: 'broken' } },
    ]);
  });

  it('reports the rows that were refused beside those that were made', async () => {
    env.send.mockResolvedValue({ created: 1, errors: [{ row: 2, message: 'Invalid option' }] });
    const { onImportBatch } = wizard([field('model', 'text')]);
    expect(await onImportBatch([{ customFields: { model: 'A' } }, { customFields: { model: 'B' } }])).toEqual({
      imported: 1,
      updated: 0,
      failed: 1,
      total: 2,
      errors: [{ row: 2, ref: '', error: 'Invalid option' }],
    });
  });

  it('needs a required field in a row, or any field when none is required', () => {
    expect(wizard([field('model', 'text', true), field('serial', 'text')]).requireOneOf).toEqual(['cf:model']);
    expect(wizard([field('model', 'text'), field('serial', 'text')]).requireOneOf).toEqual(['cf:model', 'cf:serial']);
  });
});
