import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { CustomObject, CustomObjectLink } from '@/hooks/queries/use-custom-objects-queries';

const m = vi.hoisted(() => ({
  links: { data: undefined as unknown },
  targets: { data: undefined as unknown },
  create: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({
  useCustomObjectLinks: () => m.links,
  useLinkTargets: () => m.targets,
  useCreateCustomObjectLink: () => ({ mutateAsync: m.create }),
  useDeleteCustomObjectLink: () => ({ mutateAsync: m.remove }),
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

import { LinksSection } from './links-section';

const t = en.weldobjects;
const ROW_MENU = 'Open row actions';

const object = { id: 'obj_1', entityKey: 'co_machines', labelSingular: 'Machine', labelPlural: 'Machines' } as unknown as CustomObject;

function link(overrides: Partial<CustomObjectLink> = {}): CustomObjectLink {
  return {
    id: 'lnk_1',
    slug: 'company',
    sourceEntityKey: 'co_machines',
    targetEntityKey: 'company',
    cardinality: 'many_to_one',
    sourceLabel: 'Machines',
    targetLabel: 'Owner',
    onDelete: 'set_null',
    required: false,
    sortOrder: 0,
    ...overrides,
  };
}

beforeEach(() => {
  m.links = { data: [] };
  m.targets = {
    data: [
      { entityType: 'company', label: 'Company', kind: 'builtin' },
      { entityType: 'co_trucks', label: 'Trucks', kind: 'custom' },
      { entityType: 'co_machines', label: 'Machines', kind: 'custom' },
    ],
  };
  m.create.mockReset();
  m.create.mockResolvedValue(undefined);
  m.remove.mockReset();
  m.remove.mockResolvedValue(undefined);
  m.toast.error.mockReset();
});

describe('LinksSection', () => {
  it('keeps the headers and one line when there are no relationships', () => {
    m.links = { data: undefined };
    render(<LinksSection object={object} />);
    expect(screen.getByText(t.links.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(t.links.cardinalityLabel)).toBeInTheDocument();
    expect(screen.getByText(t.links.onDeleteLabel)).toBeInTheDocument();
  });

  it('renders target, cardinality and delete rule of each link', () => {
    m.links = { data: [link(), link({ id: 'lnk_2', targetEntityKey: 'unknown_key', targetLabel: 'Other' })] };
    render(<LinksSection object={object} />);
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.getByText('Machine → Company')).toBeInTheDocument();
    expect(screen.getByText('Machine → unknown_key')).toBeInTheDocument();
    expect(screen.getAllByText(t.links.cardinality.many_to_one)).toHaveLength(2);
    expect(screen.getAllByText(t.links.onDelete.set_null)).toHaveLength(2);
  });

  it('deletes a relationship once confirmed', async () => {
    const user = userEvent.setup();
    m.links = { data: [link()] };
    render(<LinksSection object={object} />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: t.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Owner');
    fireEvent.click(within(dialog).getByRole('button', { name: t.detail.delete }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith({ objectId: 'obj_1', linkId: 'lnk_1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says so when the delete fails', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue(new Error('Cannot'));
    m.links = { data: [link()] };
    render(<LinksSection object={object} />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: t.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t.detail.delete }));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Cannot'));
  });

  it('uses the generic message for a non-Error delete failure', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue('nope');
    m.links = { data: [link()] };
    render(<LinksSection object={object} />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: t.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t.detail.delete }));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.deleteFailed));
  });

  describe('new relationship dialog', () => {
    async function openDialog() {
      const user = userEvent.setup();
      render(<LinksSection object={object} />);
      await user.click(screen.getByRole('button', { name: t.links.add }));
      const dialog = await screen.findByRole('dialog');
      return { user, dialog };
    }

    it('does not offer the object itself as a target and starts disabled', async () => {
      const { dialog } = await openDialog();
      const [target] = within(dialog).getAllByRole('combobox');
      expect(within(target).queryByText(/Machines/)).not.toBeInTheDocument();
      expect(within(target).getByText(`Trucks · ${t.links.customObject}`)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: t.links.create })).toBeDisabled();
    });

    it('defaults the panel names from the target and creates the link', async () => {
      const { user, dialog } = await openDialog();
      const [target] = within(dialog).getAllByRole('combobox');
      await user.selectOptions(target, 'company');
      const inputs = within(dialog).getAllByRole('textbox');
      expect(inputs[0]).toHaveValue('Company');
      expect(inputs[1]).toHaveValue('Machines');
      await user.click(within(dialog).getByRole('button', { name: t.links.create }));
      await waitFor(() =>
        expect(m.create).toHaveBeenCalledWith({
          objectId: 'obj_1',
          slug: 'company',
          targetEntityKey: 'company',
          cardinality: 'many_to_one',
          sourceLabel: 'Machines',
          targetLabel: 'Company',
          onDelete: 'set_null',
        }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('sends the chosen cardinality and delete rule', async () => {
      const { user, dialog } = await openDialog();
      const [target, cardinality, onDelete] = within(dialog).getAllByRole('combobox');
      await user.selectOptions(target, 'co_trucks');
      await user.selectOptions(cardinality, 'many_to_many');
      await user.selectOptions(onDelete, 'cascade');
      await user.click(within(dialog).getByRole('button', { name: t.links.create }));
      await waitFor(() =>
        expect(m.create).toHaveBeenCalledWith(
          expect.objectContaining({ targetEntityKey: 'co_trucks', cardinality: 'many_to_many', onDelete: 'cascade', slug: 'trucks' }),
        ),
      );
    });

    it('shows the error and stays open when creating fails', async () => {
      m.create.mockRejectedValue(new Error('Duplicate'));
      const { user, dialog } = await openDialog();
      await user.selectOptions(within(dialog).getAllByRole('combobox')[0], 'company');
      await user.click(within(dialog).getByRole('button', { name: t.links.create }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Duplicate'));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('uses the generic message for a non-Error failure', async () => {
      m.create.mockRejectedValue('nope');
      const { user, dialog } = await openDialog();
      await user.selectOptions(within(dialog).getAllByRole('combobox')[0], 'company');
      await user.click(within(dialog).getByRole('button', { name: t.links.create }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(t.errors.saveFailed));
    });

    it('does not create without a target panel name, and closes on cancel', async () => {
      const { user, dialog } = await openDialog();
      await user.selectOptions(within(dialog).getAllByRole('combobox')[0], 'company');
      await user.clear(within(dialog).getAllByRole('textbox')[0]);
      expect(within(dialog).getByRole('button', { name: t.links.create })).toBeDisabled();
      await user.click(within(dialog).getByRole('button', { name: t.form.cancel }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(m.create).not.toHaveBeenCalled();
    });
  });
});
