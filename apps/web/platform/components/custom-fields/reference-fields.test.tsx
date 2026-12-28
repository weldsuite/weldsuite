/** Person, File, Number and Currency fields in a record's side panel, and its read-only list. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/team/member-select', () => ({
  MemberSelect: ({ value, onChange }: { value?: string; onChange: (id: string) => void }) => (
    <button onClick={() => onChange('user_2')}>person {value}</button>
  ),
}));
vi.mock('./file-field', () => ({
  FileFieldControl: ({ onChange }: { onChange: (file: unknown) => void }) => (
    <button onClick={() => onChange(null)}>remove file</button>
  ),
  FileFieldValue: () => null,
}));
vi.mock('@/hooks/use-custom-fields', () => ({
  useCustomFields: () => ({
    isLoading: false,
    data: [
      ['keeper', 'user_ref'],
      ['manual', 'file'],
      ['size', 'number'],
      ['price', 'currency'],
    ].map(([slug, fieldType]) => ({ id: slug, entityType: 'company', name: slug, slug, fieldType, required: false })),
  }),
}));

import { CustomFieldsSidebarSection } from './custom-fields-sidebar-section';

const values = { keeper: 'user_1', manual: { name: 'manual.pdf' }, size: 12500, price: 99.5 };

describe.each(['row', 'stacked'] as const)('the fields, %s', (layout) => {
  it('save a person or a removed file at once, and format amounts', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CustomFieldsSidebarSection entityType="company" values={values} onSave={onSave} hideHeader layout={layout} />);
    expect(screen.getByText('12,500')).toBeInTheDocument();
    expect(screen.getByText('€99.50')).toBeInTheDocument();

    await userEvent.click(screen.getByText('person user_1'));
    expect(onSave).toHaveBeenLastCalledWith({ ...values, keeper: 'user_2' });
    await userEvent.click(screen.getByText('remove file'));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ manual: null }));
  });
});
