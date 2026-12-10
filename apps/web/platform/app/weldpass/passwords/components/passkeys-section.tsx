/**
 * A login's passkeys (ADR PASS-013), shown once the item is revealed. The
 * server keeps each key and signs with it; nothing here is secret, so this is
 * only a list. Editors and up can delete one, which the site then no longer
 * accepts from WeldPass.
 */

import { useId, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import type { WeldPassPasskey } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { useDeleteWeldPassPasskey } from '@/hooks/queries/use-weldpass-passwords-queries';
import { TimeAgo, errorMessage } from '../../components/shared';
import { usePasswordsT } from '../lib/use-passwords-t';

export function PasskeysSection({
  passkeys,
  canEdit,
  onDeleted,
  onError,
}: Readonly<{
  passkeys: WeldPassPasskey[];
  canEdit: boolean;
  onDeleted: (passkeyId: string) => void;
  onError: (message: string) => void;
}>) {
  const tp = usePasswordsT();
  const headingId = useId();
  const deletePasskey = useDeleteWeldPassPasskey();
  const [pending, setPending] = useState<WeldPassPasskey | null>(null);

  if (passkeys.length === 0) return null;

  async function remove(passkey: WeldPassPasskey) {
    try {
      await deletePasskey.mutateAsync({
        vaultId: passkey.vaultId,
        itemId: passkey.itemId,
        passkeyId: passkey.id,
      });
      onDeleted(passkey.id);
    } catch (err) {
      onError(errorMessage(err, tp('passkeys.deleteFailed')));
    } finally {
      setPending(null);
    }
  }

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h3 id={headingId} className="text-sm font-medium">
        {tp('passkeys.title')}
      </h3>
      <ul className="divide-y rounded-md border">
        {passkeys.map((passkey) => {
          const showDisplayName =
            passkey.userDisplayName && passkey.userDisplayName !== passkey.userName;
          return (
            <li key={passkey.id} className="flex items-start gap-3 px-3 py-2 text-sm">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{passkey.rpId}</p>
                <p className="truncate text-muted-foreground">
                  {passkey.userName}
                  {showDisplayName && ` (${passkey.userDisplayName})`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {tp('passkeys.created')} <TimeAgo value={passkey.createdAt} />
                  <span aria-hidden> · </span>
                  {passkey.lastUsedAt ? (
                    <>
                      {tp('passkeys.lastUsed')} <TimeAgo value={passkey.lastUsedAt} />
                    </>
                  ) : (
                    tp('passkeys.neverUsed')
                  )}
                </p>
              </div>
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setPending(passkey)}
                  aria-label={tp('passkeys.deleteFor', { site: passkey.rpId, user: passkey.userName })}
                >
                  {tp('passkeys.delete')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={tp('passkeys.deleteTitle', { site: pending?.rpId ?? '' })}
        description={tp('passkeys.deleteDescription', { site: pending?.rpId ?? '' })}
        confirmLabel={tp('passkeys.delete')}
        cancelLabel={tp('common.cancel')}
        variant="destructive"
        onConfirm={() => (pending ? remove(pending) : undefined)}
      />
    </section>
  );
}
