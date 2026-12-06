/**
 * The dialogs of an opened item: its details and, from there, Edit and Move.
 *
 * The password list, the inside of a vault and the health report each keep the
 * opened item in their own URL (`?item=`) and render this, so an item opens on
 * the page it was clicked on and closing it leaves the person there.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import type {
  WeldPassItem,
  WeldPassRevealedItem,
  WeldPassVault,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import {
  canEditVault,
  moveTargets,
  writableVaults,
} from '@weldsuite/app-api-client/schemas/weldpass-items';
import { usePasswordsT } from '../lib/use-passwords-t';
import { ItemDetailDialog } from './item-detail-dialog';
import { ItemFormDialog } from './item-form-dialog';
import { MoveItemDialog } from './move-item-dialog';

type ItemDialog =
  | { kind: 'edit'; item: WeldPassRevealedItem }
  | { kind: 'move'; item: WeldPassItem }
  | null;

export function OpenItemDialogs({
  item,
  vaults,
  vaultLabel,
  onClose,
}: Readonly<{
  /** The opened item; undefined when none is (or another dialog of the page is up). */
  item: WeldPassItem | undefined;
  /** Every vault the caller can see, in the order pickers list them. */
  vaults: readonly WeldPassVault[];
  vaultLabel: (vault: WeldPassVault) => string;
  /** Clears the opened item. Edit and Move call it too, as they take over from the details. */
  onClose: () => void;
}>) {
  const tp = usePasswordsT();
  const [dialog, setDialog] = useState<ItemDialog>(null);
  const vault = item ? vaults.find((candidate) => candidate.id === item.vaultId) : undefined;

  return (
    <>
      {item && dialog === null && (
        <ItemDetailDialog
          item={item}
          vaultName={vault ? vaultLabel(vault) : ''}
          canEdit={canEditVault(vault)}
          onClose={onClose}
          onEdit={(revealed) => {
            onClose();
            setDialog({ kind: 'edit', item: revealed });
          }}
          onMove={(moving) => {
            onClose();
            setDialog({ kind: 'move', item: moving });
          }}
          onRestored={() => toast.success(tp('history.restored'))}
        />
      )}

      {dialog?.kind === 'edit' && (
        <ItemFormDialog
          vaults={writableVaults(vaults)}
          vaultLabel={vaultLabel}
          defaultVaultId={dialog.item.vaultId}
          item={dialog.item}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            toast.success(tp('form.saved'));
          }}
        />
      )}

      {dialog?.kind === 'move' && (
        <MoveItemDialog
          item={dialog.item}
          targets={moveTargets(vaults, dialog.item.vaultId)}
          vaultLabel={vaultLabel}
          onClose={() => setDialog(null)}
          onMoved={() => {
            setDialog(null);
            toast.success(tp('move.moved'));
          }}
        />
      )}
    </>
  );
}
