/**
 * An opened item's dialogs, as the password list and the health report show
 * them: the details first, and Edit or Move taking over from there. Both clear
 * the opened item, so closing them leaves the person on the page they were on.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  WeldPassItem,
  WeldPassRevealedItem,
  WeldPassVault,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';

const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: toastSuccess } }));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

const vault: WeldPassVault = {
  id: 'pvt_1',
  kind: 'shared',
  ownerId: null,
  name: 'Engineering',
  description: null,
  createdBy: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  role: 'editor',
};
const personal: WeldPassVault = { ...vault, id: 'pvt_me', kind: 'personal', name: 'stored name' };
const readOnly: WeldPassVault = { ...vault, id: 'pvt_ro', name: 'Finance', role: 'viewer' };

const item: WeldPassItem = {
  id: 'pit_1',
  vaultId: 'pvt_1',
  type: 'login',
  title: 'GitHub',
  subtitle: 'octocat',
  url: 'https://github.com',
  host: 'github.com',
  hasTotp: false,
  passwordChangedAt: null,
  version: 1,
  createdBy: null,
  updatedBy: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};
const revealed = { ...item, fields: { username: 'octocat', password: 'hunter2' } } as WeldPassRevealedItem;

// The details carry a button per way out; the forms say what they were given.
vi.mock('./item-detail-dialog', () => ({
  ItemDetailDialog: (props: {
    item: WeldPassItem;
    vaultName: string;
    canEdit: boolean;
    onClose: () => void;
    onEdit: (revealed: WeldPassRevealedItem) => void;
    onMove: (item: WeldPassItem) => void;
    onRestored: () => void;
  }) => (
    <div data-testid="detail" data-vault={props.vaultName} data-can-edit={String(props.canEdit)}>
      {props.item.id}
      <button type="button" onClick={props.onClose}>close</button>
      <button type="button" onClick={() => props.onEdit(revealed)}>edit</button>
      <button type="button" onClick={() => props.onMove(props.item)}>move</button>
      <button type="button" onClick={props.onRestored}>restored</button>
    </div>
  ),
}));

vi.mock('./item-form-dialog', () => ({
  ItemFormDialog: (props: {
    vaults: WeldPassVault[];
    defaultVaultId: string;
    item?: WeldPassRevealedItem;
    onClose: () => void;
    onSaved: () => void;
  }) => (
    <div
      data-testid="edit"
      data-item={props.item?.id}
      data-vault={props.defaultVaultId}
      data-vaults={props.vaults.map((v) => v.id).join(',')}
    >
      <button type="button" onClick={props.onClose}>cancel edit</button>
      <button type="button" onClick={props.onSaved}>save</button>
    </div>
  ),
}));

vi.mock('./move-item-dialog', () => ({
  MoveItemDialog: (props: {
    item: WeldPassItem;
    targets: WeldPassVault[];
    onClose: () => void;
    onMoved: () => void;
  }) => (
    <div
      data-testid="move"
      data-item={props.item.id}
      data-targets={props.targets.map((v) => v.id).join(',')}
    >
      <button type="button" onClick={props.onClose}>cancel move</button>
      <button type="button" onClick={props.onMoved}>moved</button>
    </div>
  ),
}));

import { OpenItemDialogs } from './open-item-dialogs';

const vaults = [personal, vault, readOnly];
const vaultLabel = (v: WeldPassVault) => (v.kind === 'personal' ? 'Personal' : v.name);

afterEach(() => {
  cleanup();
  toastSuccess.mockClear();
});

function renderDialogs(opened: WeldPassItem | undefined) {
  const onClose = vi.fn();
  const view = render(
    <OpenItemDialogs item={opened} vaults={vaults} vaultLabel={vaultLabel} onClose={onClose} />,
  );
  return { onClose, view };
}

describe('OpenItemDialogs', () => {
  it('shows nothing while no item is open', () => {
    renderDialogs(undefined);
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.queryByTestId('edit')).toBeNull();
    expect(screen.queryByTestId('move')).toBeNull();
  });

  it('shows the opened item with its vault and whether it can be edited', () => {
    const { onClose } = renderDialogs(item);
    const detail = screen.getByTestId('detail');
    expect(detail.textContent).toContain('pit_1');
    expect(detail.dataset.vault).toBe('Engineering');
    expect(detail.dataset.canEdit).toBe('true');

    fireEvent.click(screen.getByText('close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('labels a personal vault and reads a viewer vault as not editable', () => {
    renderDialogs({ ...item, vaultId: 'pvt_me' });
    expect(screen.getByTestId('detail').dataset.vault).toBe('Personal');
    cleanup();

    renderDialogs({ ...item, vaultId: 'pvt_ro' });
    expect(screen.getByTestId('detail').dataset.canEdit).toBe('false');
    cleanup();

    renderDialogs({ ...item, vaultId: 'pvt_gone' });
    expect(screen.getByTestId('detail').dataset.vault).toBe('');
    expect(screen.getByTestId('detail').dataset.canEdit).toBe('false');
  });

  it('hands over to the edit form, into the writable vaults, and says when it saved', () => {
    const { onClose, view } = renderDialogs(item);
    fireEvent.click(screen.getByText('edit'));
    expect(onClose).toHaveBeenCalledTimes(1);

    // The page clears `?item=` in answer to onClose.
    view.rerender(
      <OpenItemDialogs item={undefined} vaults={vaults} vaultLabel={vaultLabel} onClose={onClose} />,
    );
    const form = screen.getByTestId('edit');
    expect(form.dataset.item).toBe('pit_1');
    expect(form.dataset.vault).toBe('pvt_1');
    // Not the viewer's vault.
    expect(form.dataset.vaults).toBe('pvt_me,pvt_1');
    expect(screen.queryByTestId('detail')).toBeNull();

    fireEvent.click(screen.getByText('save'));
    expect(toastSuccess).toHaveBeenCalledWith('weldpass.passwords.form.saved');
    expect(screen.queryByTestId('edit')).toBeNull();
  });

  it('closes the edit form without saving', () => {
    renderDialogs(item);
    fireEvent.click(screen.getByText('edit'));
    fireEvent.click(screen.getByText('cancel edit'));
    expect(screen.queryByTestId('edit')).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('hands over to the move dialog, offering the other writable vaults', () => {
    const { onClose } = renderDialogs(item);
    fireEvent.click(screen.getByText('move'));
    expect(onClose).toHaveBeenCalledTimes(1);

    const move = screen.getByTestId('move');
    expect(move.dataset.item).toBe('pit_1');
    expect(move.dataset.targets?.split(',')).not.toContain('pvt_1');

    fireEvent.click(screen.getByText('moved'));
    expect(toastSuccess).toHaveBeenCalledWith('weldpass.passwords.move.moved');
    expect(screen.queryByTestId('move')).toBeNull();
  });

  it('closes the move dialog without moving', () => {
    renderDialogs(item);
    fireEvent.click(screen.getByText('move'));
    fireEvent.click(screen.getByText('cancel move'));
    expect(screen.queryByTestId('move')).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('says when an earlier version was restored', () => {
    renderDialogs(item);
    fireEvent.click(screen.getByText('restored'));
    expect(toastSuccess).toHaveBeenCalledWith('weldpass.passwords.history.restored');
  });
});
