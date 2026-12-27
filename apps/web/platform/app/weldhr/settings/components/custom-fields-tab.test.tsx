import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { HrCustomField } from '@weldsuite/app-api-client/domains/weldhr';
import { renderWithProviders } from '@/app/weldbooks/fixed-assets/test-utils';
import { slugFor, withValues } from './custom-field-dialog';
import { CustomFieldsTab } from './custom-fields-tab';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), reorder: vi.fn() }));
let fields: HrCustomField[] = [];
let usage: number | undefined = 0;

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrCustomFields: () => ({ data: fields, isLoading: false, error: null }),
  useHrCustomFieldUsage: () => ({ data: usage, isLoading: false }),
  useCreateHrCustomField: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateHrCustomField: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteHrCustomField: () => ({ mutateAsync: mocks.remove, isPending: false }),
  useReorderHrCustomFields: () => ({ mutateAsync: mocks.reorder, isPending: false }),
}));

function field(extra: Partial<HrCustomField>): HrCustomField {
  return {
    id: 'cf_1',
    name: 'Shirt size',
    slug: 'shirt_size',
    description: null,
    fieldType: 'single_select',
    options: [{ label: 'L', value: 'l' }],
    config: {},
    required: false,
    group: null,
    sortOrder: 0,
    archived: false,
    access: { manager: 'none', employee: 'none', others: 'none' },
    ...extra,
  };
}

async function openMenu(name: string, item: string) {
  await userEvent.click(screen.getByRole('button', { name: `Actions for "${name}"` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
}

describe('CustomFieldsTab', () => {
  beforeAll(() => {
    // jsdom lacks what Radix's select asks of a pointer.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
  });

  beforeEach(() => {
    vi.clearAllMocks();
    for (const mock of Object.values(mocks)) mock.mockResolvedValue({});
    fields = [];
    usage = 0;
  });

  it('adds a dropdown, for HR only unless they say otherwise', async () => {
    renderWithProviders(<CustomFieldsTab />);
    await userEvent.click(screen.getByRole('button', { name: 'Add field' }));
    const dialog = within(await screen.findByRole('dialog'));

    await userEvent.click(dialog.getByRole('combobox', { name: 'Type' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Dropdown' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    // Says what is missing instead of saving.
    expect(dialog.getByText('Enter a name')).toBeInTheDocument();
    expect(dialog.getByText('Enter a name for this option')).toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();

    await userEvent.type(dialog.getByLabelText('Name'), 'Shirt size');
    await userEvent.type(dialog.getByLabelText('Option 1'), 'L{Enter}XL');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(mocks.create).toHaveBeenCalledWith({
      name: 'Shirt size',
      slug: 'shirt_size',
      fieldType: 'single_select',
      description: null,
      group: null,
      required: false,
      config: {},
      access: { manager: 'none', employee: 'none', others: 'none' },
      options: [
        { label: 'L', value: 'l' },
        { label: 'XL', value: 'xl' },
      ],
    });
  });

  it('renames an option without changing what employees have stored', async () => {
    fields = [field({})];
    renderWithProviders(<CustomFieldsTab />);
    await openMenu('Shirt size', 'Edit');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('combobox', { name: 'Type' })).toBeDisabled();
    await userEvent.clear(dialog.getByLabelText('Option 1'));
    await userEvent.type(dialog.getByLabelText('Option 1'), 'Large');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cf_1', options: [{ label: 'Large', value: 'l' }] }),
    );
  });

  it('deletes an empty field after one question', async () => {
    fields = [field({})];
    renderWithProviders(<CustomFieldsTab />);
    await openMenu('Shirt size', 'Delete');
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(/Nobody has anything in this field/)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Archive instead' })).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith('cf_1');
  });

  it('says how many employees lose something, and offers to archive', async () => {
    fields = [field({})];
    usage = 3;
    renderWithProviders(<CustomFieldsTab />);
    await openMenu('Shirt size', 'Delete');
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(/^3 employees have something in this field/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Archive instead' }));
    expect(mocks.update).toHaveBeenCalledWith({ id: 'cf_1', archived: true });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('lists archived fields apart, to put back', async () => {
    fields = [field({ archived: true })];
    renderWithProviders(<CustomFieldsTab />);
    expect(screen.getByRole('heading', { name: 'Archived' })).toBeInTheDocument();
    await openMenu('Shirt size', 'Restore');
    expect(mocks.update).toHaveBeenCalledWith({ id: 'cf_1', archived: false });
  });

  it('says so when a change could not be saved', async () => {
    fields = [field({})];
    mocks.update.mockRejectedValue(new Error('The server is away'));
    renderWithProviders(<CustomFieldsTab />);
    await openMenu('Shirt size', 'Archive');
    expect(toast.error).toHaveBeenCalledWith('The server is away');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('names who else sees a field', () => {
    fields = [
      field({ access: { manager: 'view', employee: 'edit', others: 'none' } }),
      field({ id: 'cf_2', name: 'Locker', slug: 'locker' }),
    ];
    renderWithProviders(<CustomFieldsTab />);
    expect(screen.getByText(/Visible to: manager, employee/)).toBeInTheDocument();
    expect(screen.getByText(/HR only/)).toBeInTheDocument();
  });
});

describe('slugs and option values', () => {
  it('never takes one that is in use', () => {
    expect(slugFor('Shirt size', [{ slug: 'shirt_size' }, { slug: 'shirt_size_2' }])).toBe('shirt_size_3');
    expect(slugFor('尺码', [])).toBe('field');
    expect(
      withValues([
        { label: 'Large', value: 'xl' },
        { label: 'XL', value: '' },
        { label: '大', value: '' },
      ]),
    ).toEqual([
      { label: 'Large', value: 'xl' },
      { label: 'XL', value: 'xl_2' },
      { label: '大', value: 'option' },
    ]);
  });
});
