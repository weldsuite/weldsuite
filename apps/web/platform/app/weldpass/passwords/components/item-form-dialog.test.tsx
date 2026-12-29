/**
 * The add/edit item form with templates (ADR PASS-012): each type offers its
 * own templates under the type choice, picking one adds its fields, each type
 * keeps its template when switching away and back, and saving sends the
 * item's own copy of the fields.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  WeldPassRevealedItem,
  WeldPassTemplate,
  WeldPassVault,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';

const createItem = vi.fn();
const updateItem = vi.fn();
let workspaceTemplates: WeldPassTemplate[] = [];

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/hooks/queries/use-weldpass-passwords-queries', () => ({
  useCreateWeldPassItem: () => ({ mutateAsync: createItem, isPending: false }),
  useUpdateWeldPassItem: () => ({ mutateAsync: updateItem, isPending: false }),
  useWeldPassTemplates: () => ({ data: workspaceTemplates }),
}));

import { ItemFormDialog } from './item-form-dialog';

const p = (key: string) => `weldpass.passwords.${key}`;

const vault: WeldPassVault = {
  id: 'wpv_1',
  kind: 'shared',
  ownerId: null,
  name: 'Team',
  description: null,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  role: 'editor',
};

const vpnTemplate: WeldPassTemplate = {
  id: 'wpl_vpn',
  name: 'VPN',
  icon: 'shield',
  type: 'login',
  fields: [{ id: 'gateway', label: 'Gateway', kind: 'url' }],
  createdBy: null,
  updatedBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
});

beforeEach(() => {
  createItem.mockReset().mockResolvedValue({ data: {} });
  updateItem.mockReset().mockResolvedValue({ data: {} });
  workspaceTemplates = [];
});

function renderForm(item?: WeldPassRevealedItem) {
  const props = {
    vaults: [vault],
    vaultLabel: (v: WeldPassVault) => v.name,
    defaultVaultId: vault.id,
    item,
    onClose: vi.fn(),
    onSaved: vi.fn(),
  };
  render(<ItemFormDialog {...props} />);
  return props;
}

async function pickTemplate(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: p('templates.startFrom') }));
  await user.click(await screen.findByRole('option', { name }));
}

const typeRadio = (type: string) => screen.getByRole('radio', { name: p(`types.${type}`) });
const templatePicker = () => screen.getByRole('combobox', { name: p('templates.startFrom') });

async function offeredTemplates(user: ReturnType<typeof userEvent.setup>) {
  await user.click(templatePicker());
  const names = (await screen.findAllByRole('option')).map((option) => option.textContent);
  await user.keyboard('{Escape}');
  return names;
}

describe('ItemFormDialog', () => {
  it("offers only the chosen type's templates, under the type choice", async () => {
    const user = userEvent.setup();
    renderForm();

    expect(
      typeRadio('card').compareDocumentPosition(templatePicker()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(await offeredTemplates(user)).toEqual([
      p('templates.blank'),
      p('builtInTemplates.server.name'),
      p('builtInTemplates.database.name'),
    ]);

    await user.click(typeRadio('card'));
    expect(await offeredTemplates(user)).toEqual([
      p('templates.blank'),
      p('builtInTemplates.card_pin.name'),
    ]);
  });

  it('starts an item from a built-in template and saves its fields', async () => {
    const user = userEvent.setup();
    const props = renderForm();

    await user.click(typeRadio('note'));
    await pickTemplate(user, p('builtInTemplates.wifi.name'));

    expect(typeRadio('note')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(p('templates.switchHint'))).toBeInTheDocument();
    const labels = screen
      .getAllByRole('textbox', { name: p('customFields.label') })
      .map((input) => (input as HTMLInputElement).value);
    expect(labels).toEqual([
      p('builtInTemplates.wifi.fields.network_name'),
      p('builtInTemplates.wifi.fields.password'),
      p('builtInTemplates.wifi.fields.security'),
    ]);

    await user.type(screen.getByLabelText(p('fields.title')), 'Office wifi');
    await user.type(
      screen.getByLabelText(p('builtInTemplates.wifi.fields.network_name')),
      'acme-guest',
    );
    await user.click(screen.getByRole('button', { name: p('common.save') }));

    await waitFor(() => expect(createItem).toHaveBeenCalledTimes(1));
    const { vaultId, item } = createItem.mock.calls[0][0];
    expect(vaultId).toBe('wpv_1');
    expect(item).toMatchObject({ type: 'note', title: 'Office wifi', templateId: 'wifi' });
    expect(item.customFields).toHaveLength(3);
    expect(item.customFields[0]).toMatchObject({ id: 'network_name', kind: 'text', value: 'acme-guest' });
    expect(props.onSaved).toHaveBeenCalled();
  });

  it("keeps each type's template when switching away and back, and filled-in fields", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(typeRadio('note'));
    await pickTemplate(user, p('builtInTemplates.wifi.name'));
    await user.type(
      screen.getByLabelText(p('builtInTemplates.wifi.fields.network_name')),
      'acme-guest',
    );
    await user.click(typeRadio('card'));

    expect(typeRadio('card')).toHaveAttribute('aria-checked', 'true');
    expect(templatePicker()).toHaveTextContent(p('templates.blank'));
    expect(screen.queryByText(p('templates.switchHint'))).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: p('customFields.label') })).toHaveLength(1);
    expect(screen.getByDisplayValue('acme-guest')).toBeInTheDocument();

    await user.click(typeRadio('note'));

    expect(templatePicker()).toHaveTextContent(p('builtInTemplates.wifi.name'));
    expect(screen.getByText(p('templates.switchHint'))).toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: p('customFields.label') })).toHaveLength(3);
    expect(screen.getByDisplayValue('acme-guest')).toBeInTheDocument();
  });

  it("offers the workspace's own templates", async () => {
    workspaceTemplates = [vpnTemplate];
    const user = userEvent.setup();
    renderForm();

    await user.click(templatePicker());
    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByText(p('templates.groupWorkspace'))).toBeInTheDocument();
    await user.click(within(listbox).getByRole('option', { name: 'VPN' }));

    expect(typeRadio('login')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByDisplayValue('Gateway')).toBeInTheDocument();
  });

  it('asks for a label on a custom field before saving', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(p('fields.title')), 'Router');
    await user.click(screen.getByRole('button', { name: p('customFields.add') }));
    await user.click(screen.getByRole('button', { name: p('common.save') }));

    expect(await screen.findByText(p('customFields.labelRequired'))).toBeInTheDocument();
    expect(createItem).not.toHaveBeenCalled();
  });

  it('edits an item without a template picker and keeps its custom fields', async () => {
    const user = userEvent.setup();
    const props = renderForm({
      id: 'wpi_1',
      vaultId: 'wpv_1',
      type: 'login',
      title: 'Database',
      subtitle: null,
      url: null,
      host: null,
      hasTotp: false,
      passwordChangedAt: null,
      version: 1,
      createdBy: null,
      updatedBy: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      fields: { username: 'admin', password: 'pw', totp: '', notes: '' },
      templateId: 'database',
      customFields: [{ id: 'port', label: 'Port', kind: 'text', value: '5432' }],
    });

    expect(screen.queryByRole('combobox', { name: p('templates.startFrom') })).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('5432')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: p('common.save') }));

    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(1));
    expect(updateItem.mock.calls[0][0]).toMatchObject({
      vaultId: 'wpv_1',
      itemId: 'wpi_1',
      item: {
        templateId: 'database',
        customFields: [{ id: 'port', label: 'Port', kind: 'text', value: '5432' }],
      },
    });
    expect(props.onSaved).toHaveBeenCalled();
  });

  it('says so when saving fails', async () => {
    createItem.mockRejectedValueOnce(new Error('vault is locked'));
    const user = userEvent.setup();
    const props = renderForm();

    await user.type(screen.getByLabelText(p('fields.title')), 'Router');
    await user.click(screen.getByRole('button', { name: p('common.save') }));

    expect(await screen.findByText('vault is locked')).toBeInTheDocument();
    expect(props.onSaved).not.toHaveBeenCalled();
  });

  it('asks before Escape or Cancel throws away what was typed', async () => {
    const user = userEvent.setup();
    const props = renderForm();
    await user.type(screen.getByLabelText(p('fields.title')), 'Router');

    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'common.unsavedChanges.stay' }));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(p('fields.title'))).toHaveValue('Router');

    await user.click(screen.getByRole('button', { name: p('common.cancel') }));
    await user.click(await screen.findByRole('button', { name: 'common.unsavedChanges.leave' }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it('closes an untouched form at once', async () => {
    const props = renderForm();
    await userEvent.setup().keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('says how long a title may be', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByLabelText(p('fields.title')));
    await user.paste('x'.repeat(201));
    await user.click(screen.getByRole('button', { name: p('common.save') }));
    expect(await screen.findByText(p('form.tooLong'))).toBeInTheDocument();
    expect(createItem).not.toHaveBeenCalled();
  });

  it('shows the password, and puts a generated one in the field', async () => {
    const user = userEvent.setup();
    renderForm();
    const password = () => screen.getByLabelText(p('fields.password'), { selector: 'input[name=password]' });
    await user.click(screen.getByRole('button', { name: p('detail.reveal') }));
    expect(password()).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: p('detail.hide') }));
    expect(password()).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: p('generator.open') }));
    await user.click(await screen.findByRole('button', { name: p('generator.use') }));
    expect(password()).toHaveAttribute('type', 'text');
    expect((password() as HTMLInputElement).value).not.toBe('');
    expect(screen.queryByRole('button', { name: p('generator.use') })).not.toBeInTheDocument();
  });
});
