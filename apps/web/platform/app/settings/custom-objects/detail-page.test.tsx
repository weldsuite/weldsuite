import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { CustomObject } from '@/hooks/queries/use-custom-objects-queries';
import type { CustomFieldDefinition } from '@/hooks/use-custom-fields';

const m = vi.hoisted(() => ({
  objectId: 'obj_1' as string | undefined,
  object: { data: undefined as unknown, isLoading: false },
  fields: { data: undefined as unknown },
  impact: { data: undefined as unknown, isFetching: false, isError: false, refetch: vi.fn() },
  can: vi.fn((_permission: string) => true),
  push: vi.fn(),
  updateObject: vi.fn(),
  deleteObject: vi.fn(),
  createField: vi.fn(),
  updateField: vi.fn(),
  deleteField: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissionsMaybe: () => ({ isLoading: false, isOwner: false, can: m.can }),
}));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: m.push }),
  useParams: () => (m.objectId === undefined ? null : { objectId: m.objectId }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/use-custom-fields', () => ({ useCustomFields: () => m.fields }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useCreateCustomField: () => ({ mutateAsync: m.createField, isPending: false }),
  useUpdateCustomField: () => ({ mutateAsync: m.updateField, isPending: false }),
  useDeleteCustomField: () => ({ mutateAsync: m.deleteField }),
}));
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({
  useCustomObject: () => m.object,
  useUpdateCustomObject: () => ({ mutateAsync: m.updateObject }),
  useDeleteCustomObject: () => ({ mutateAsync: m.deleteObject }),
  useCustomObjectDeleteImpact: () => m.impact,
}));
vi.mock('./links-section', () => ({ LinksSection: () => <div data-testid="links-section" /> }));
vi.mock('@/app/settings/skeletons', () => ({
  SettingsCustomObjectDetailSkeleton: () => <div data-testid="skeleton" />,
}));
vi.mock('@/app/settings/custom-fields/field-definition-dialog', () => ({
  FieldDefinitionDialog: ({
    open,
    field,
    onSubmit,
  }: {
    open: boolean;
    field: CustomFieldDefinition | null;
    onSubmit: (data: Record<string, unknown>) => Promise<void>;
  }) =>
    open ? (
      <div data-testid="field-dialog">
        {field ? field.name : 'new'}
        <button type="button" onClick={() => void onSubmit({ name: 'Serial' })}>
          submit-field
        </button>
      </div>
    ) : null,
}));
// Radix Select needs pointer APIs jsdom lacks: a native select stands in.
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));

import CustomObjectDetailPage from './detail-page';

const t = en.weldobjects;
const ROW_MENU = 'Open row actions';

function object(overrides: Partial<CustomObject> = {}): CustomObject {
  return {
    id: 'obj_1',
    slug: 'machines',
    entityKey: 'co_machines',
    labelSingular: 'Machine',
    labelPlural: 'Machines',
    description: 'Shop floor',
    icon: 'Wrench',
    color: null,
    status: 'draft',
    titleFieldId: 'fld_1',
    enableEvents: true,
    enableSearch: false,
    enableAgentTools: false,
    enableExternalApi: false,
    listConfig: {},
    sortOrder: 0,
    ...overrides,
  };
}

function field(overrides: Partial<CustomFieldDefinition> = {}): CustomFieldDefinition {
  return { id: 'fld_1', name: 'Name', slug: 'name', fieldType: 'text', required: true, ...overrides } as unknown as CustomFieldDefinition;
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('tab', { name }));
}

beforeEach(() => {
  m.objectId = 'obj_1';
  m.object = { data: object(), isLoading: false };
  m.fields = { data: [] };
  m.impact = { data: { recordCount: 1, fieldCount: 0, linkCount: 0, relationCount: 2 }, isFetching: false, isError: false, refetch: vi.fn() };
  m.can.mockReset().mockReturnValue(true);
  for (const fn of [m.push, m.updateObject, m.deleteObject, m.createField, m.updateField, m.deleteField]) {
    fn.mockReset();
    if (fn !== m.push) fn.mockResolvedValue(undefined);
  }
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});

describe('CustomObjectDetailPage', () => {
  it('shows the skeleton while loading', () => {
    m.object = { data: undefined, isLoading: true };
    render(<CustomObjectDetailPage />);
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
  });

  it('offers a way back when the object does not exist', () => {
    m.object = { data: undefined, isLoading: false };
    m.objectId = undefined;
    render(<CustomObjectDetailPage />);
    expect(screen.getByText(t.settings.notFound)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.settings.backToObjects }));
    expect(m.push).toHaveBeenCalledWith('/settings/custom-objects');
  });

  it('goes back from the header arrow', () => {
    render(<CustomObjectDetailPage />);
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(m.push).toHaveBeenCalledWith('/settings/custom-objects');
  });

  describe('fields tab', () => {
    it('keeps the headers and one line when there are no fields', () => {
      render(<CustomObjectDetailPage />);
      expect(screen.getByText(t.settings.noFieldsTitle)).toBeInTheDocument();
      expect(screen.getByText(t.list.nameColumn)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t.settings.activate })).toBeDisabled();
    });

    it('renders required and title badges and the slug and type', () => {
      m.fields = { data: [field(), field({ id: 'fld_2', name: 'Notes', slug: 'notes', fieldType: 'textarea', required: false })] };
      render(<CustomObjectDetailPage />);
      expect(screen.getByRole('button', { name: 'Name' })).toBeInTheDocument();
      expect(screen.getByText(t.settings.required)).toBeInTheDocument();
      expect(screen.getAllByText(t.settings.titleField)).toHaveLength(1);
      expect(screen.getByText('name · text')).toBeInTheDocument();
      expect(screen.getByText('notes · textarea')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: `${t.settings.fields} (2)` })).toBeInTheDocument();
    });

    it('opens the field dialog for a new field', async () => {
      const user = userEvent.setup();
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: t.settings.addField }));
      expect(screen.getByTestId('field-dialog')).toHaveTextContent('new');
    });

    it('opens the field dialog on a row click', () => {
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Name' }));
      expect(screen.getByTestId('field-dialog')).toHaveTextContent('Name');
    });

    it('opens the field dialog from the Edit menu item', async () => {
      const user = userEvent.setup();
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: t.settings.editField }));
      expect(screen.getByTestId('field-dialog')).toHaveTextContent('Name');
    });

    it('creates a new field and closes the dialog', async () => {
      const user = userEvent.setup();
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: t.settings.addField }));
      await user.click(screen.getByRole('button', { name: 'submit-field' }));
      await waitFor(() => expect(m.createField).toHaveBeenCalledWith({ name: 'Serial', entityType: 'co_machines' }));
      await waitFor(() => expect(screen.queryByTestId('field-dialog')).not.toBeInTheDocument());
    });

    it('updates an existing field', async () => {
      const user = userEvent.setup();
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Name' }));
      await user.click(screen.getByRole('button', { name: 'submit-field' }));
      await waitFor(() => expect(m.updateField).toHaveBeenCalledWith({ id: 'fld_1', data: { name: 'Serial' } }));
    });

    it('reports a failed field save', async () => {
      const user = userEvent.setup();
      m.createField.mockRejectedValue(new Error('Bad field'));
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: t.settings.addField }));
      await user.click(screen.getByRole('button', { name: 'submit-field' }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Bad field'));
    });

    it('uses the generic message for a non-Error field save failure', async () => {
      const user = userEvent.setup();
      m.createField.mockRejectedValue('nope');
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: t.settings.addField }));
      await user.click(screen.getByRole('button', { name: 'submit-field' }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.saveFailed));
    });

    it('deletes a field once confirmed', async () => {
      const user = userEvent.setup();
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: t.detail.delete }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent(t.settings.deleteFieldTitle);
      fireEvent.click(within(dialog).getByRole('button', { name: t.detail.delete }));
      await waitFor(() => expect(m.deleteField).toHaveBeenCalledWith('fld_1'));
    });

    it('reports a failed field delete', async () => {
      const user = userEvent.setup();
      m.deleteField.mockRejectedValue('nope');
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: t.detail.delete }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: t.detail.delete }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.deleteFailed));
    });
  });

  describe('status', () => {
    it('activates a draft object that has fields', async () => {
      m.fields = { data: [field()] };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: t.settings.activate }));
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', status: 'active' }));
    });

    it('disables an active object', async () => {
      m.object = { data: object({ status: 'active' }), isLoading: false };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: t.settings.disable }));
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', status: 'disabled' }));
    });

    it('reports a failed update', async () => {
      m.updateObject.mockRejectedValue(new Error('Nope'));
      m.object = { data: object({ status: 'active' }), isLoading: false };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: t.settings.disable }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Nope'));
    });

    it('uses the generic message for a non-Error update failure', async () => {
      m.updateObject.mockRejectedValue('nope');
      m.object = { data: object({ status: 'active' }), isLoading: false };
      render(<CustomObjectDetailPage />);
      fireEvent.click(screen.getByRole('button', { name: t.settings.disable }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.saveFailed));
    });
  });

  it('shows the relationships section on its tab', async () => {
    const user = userEvent.setup();
    render(<CustomObjectDetailPage />);
    await openTab(user, t.settings.relationships);
    expect(screen.getByTestId('links-section')).toBeInTheDocument();
  });

  describe('settings tab', () => {
    async function openSettings() {
      const user = userEvent.setup();
      m.fields = { data: [field(), field({ id: 'fld_2', name: 'Count', slug: 'count', fieldType: 'number' })] };
      render(<CustomObjectDetailPage />);
      await openTab(user, t.settings.settingsTab);
      return user;
    }

    it('saves the labels, description and icon on blur', async () => {
      const user = await openSettings();
      const singular = screen.getByDisplayValue('Machine');
      await user.clear(singular);
      await user.type(singular, 'Device');
      await user.tab();
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', labelSingular: 'Device' }));

      const plural = screen.getByDisplayValue('Machines');
      await user.clear(plural);
      await user.type(plural, 'Devices');
      await user.tab();
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', labelPlural: 'Devices' }));

      const description = screen.getByDisplayValue('Shop floor');
      await user.clear(description);
      await user.tab();
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', description: null }));

      const icon = screen.getByDisplayValue('Wrench');
      await user.type(icon, 's');
      await user.tab();
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', icon: 'Wrenchs' }));
    });

    it('only offers text-like fields as the title and saves the choice', async () => {
      const user = await openSettings();
      const select = screen.getByRole('combobox');
      expect(within(select).getByRole('option', { name: 'Name' })).toBeInTheDocument();
      expect(within(select).queryByRole('option', { name: 'Count' })).not.toBeInTheDocument();
      await user.selectOptions(select, '');
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', titleFieldId: null }));
    });

    it('toggles an integration', async () => {
      const user = await openSettings();
      const row = screen.getByText(t.settings.integrationSearch).closest('div')?.parentElement as HTMLElement;
      await user.click(within(row).getByRole('switch'));
      await waitFor(() => expect(m.updateObject).toHaveBeenCalledWith({ id: 'obj_1', enableSearch: true }));
    });

    it('deletes the object after showing the impact', async () => {
      m.impact.data = { recordCount: 7, fieldCount: 2, linkCount: 1, relationCount: 3 };
      const user = await openSettings();
      await user.click(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('7 records, 2 fields and 3 relationships');
      fireEvent.click(within(dialog).getByRole('button', { name: t.settings.deleteObjectConfirm }));
      await waitFor(() => expect(m.deleteObject).toHaveBeenCalledWith({ id: 'obj_1', slug: 'machines' }));
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(t.settings.objectDeleted));
      expect(m.push).toHaveBeenCalledWith('/settings/custom-objects');
    });

    it('reports a failed object delete and stays on the page', async () => {
      m.deleteObject.mockRejectedValue(new Error('In use'));
      const user = await openSettings();
      await user.click(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('1 record, 0 fields and 2 relationships');
      fireEvent.click(within(dialog).getByRole('button', { name: t.settings.deleteObjectConfirm }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('In use'));
      expect(m.push).not.toHaveBeenCalled();
    });

    it('uses the generic message for a non-Error object delete failure', async () => {
      m.deleteObject.mockRejectedValue('nope');
      const user = await openSettings();
      await user.click(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: t.settings.deleteObjectConfirm }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.deleteFailed));
    });

    it('waits for the count before it can delete (TASK-976)', async () => {
      m.impact = { ...m.impact, data: undefined, isFetching: true };
      const user = await openSettings();
      await user.click(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent(t.settings.deleteCounting);
      expect(within(dialog).getByRole('button', { name: t.settings.deleteObjectConfirm })).toBeDisabled();
    });

    it('offers to count again when counting failed', async () => {
      m.impact = { ...m.impact, data: undefined, isError: true };
      const user = await openSettings();
      await user.click(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('button', { name: t.settings.deleteObjectConfirm })).toBeDisabled();
      await user.click(within(dialog).getByRole('button', { name: en.common.actions.retry }));
      expect(m.impact.refetch).toHaveBeenCalled();
    });

    it('keeps what is being typed when a save brings the object back (TASK-961)', async () => {
      m.object = { data: object(), isLoading: false };
      const user = userEvent.setup();
      const view = render(<CustomObjectDetailPage />);
      await openTab(user, t.settings.settingsTab);
      const singular = screen.getByDisplayValue('Machine');
      await user.clear(singular);
      await user.type(singular, 'Device');
      const plural = screen.getByDisplayValue('Machines');
      await user.clear(plural);
      await user.type(plural, 'Devi');
      // The first save answers while the plural is still being typed.
      m.object = { data: object({ labelSingular: 'Device', icon: 'Cpu' }), isLoading: false };
      view.rerender(<CustomObjectDetailPage />);
      expect(plural).toHaveValue('Devi');
      expect(singular).toHaveValue('Device');
      expect(screen.getByDisplayValue('Cpu')).toBeInTheDocument();
    });
  });

  it('is for looking only without the rights to change it (TASK-986)', async () => {
    m.can.mockReturnValue(false);
    m.fields = { data: [field()] };
    const user = userEvent.setup();
    render(<CustomObjectDetailPage />);
    expect(screen.getByText(en.settings.readOnlyNotice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.settings.addField })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    await openTab(user, t.settings.settingsTab);
    expect(screen.getByDisplayValue('Machine')).toBeDisabled();
    expect(screen.getByRole('button', { name: t.settings.deleteObject.replace('{object}', 'Machines') })).toBeDisabled();
  });
});
