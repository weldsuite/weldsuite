import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';
import {
  useDeleteMailSignature,
  useMailAccounts,
  useMailSignatures,
  useUpdateMailSignature,
} from '@/hooks/queries/use-mail-queries';
import { getTranslations } from '@/lib/i18n';
import { DarkImageOverlay } from '@/app/weldmail/components/dark-image-overlay';
import { sanitizeSignatureHtml } from '@/app/weldmail/lib/signature';
import { SignatureEditorDialog, type SignatureAccountOption } from './signature-editor-dialog';
import { SettingsTabListSkeleton } from '../../skeletons';

/**
 * WeldMail settings → Signatures. Everyone manages their own signatures here;
 * mail admins also manage the ones shared with the whole workspace.
 */
export default function MailSignaturesSettingsPage() {
  const ts = getTranslations('settings').weldmail.signatures;
  const common = getTranslations('common');
  const { can } = usePermissions();
  const canManageShared = can('weldmail:accounts:update');
  const { data, isLoading, isError } = useMailSignatures();
  const { data: accountsData } = useMailAccounts();
  const updateSignature = useUpdateMailSignature();
  const deleteSignature = useDeleteMailSignature();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<MailSignatureRow | null>(null);
  const [deleting, setDeleting] = useState<MailSignatureRow | null>(null);

  const accounts: SignatureAccountOption[] = useMemo(
    () => (accountsData?.data ?? []).map((account) => ({ id: account.id, email: account.email })),
    [accountsData?.data],
  );
  const signatures = data?.data ?? [];
  const byName = (a: MailSignatureRow, b: MailSignatureRow) => a.name.localeCompare(b.name);
  const mine = signatures.filter((s) => s.type === 'personal').sort(byName);
  const shared = signatures.filter((s) => s.type !== 'personal').sort(byName);

  const openEditor = (signature: MailSignatureRow | null) => {
    setEditing(signature);
    setEditorOpen(true);
  };

  const makeDefault = async (signature: MailSignatureRow) => {
    try {
      await updateSignature.mutateAsync({ id: signature.id, isDefault: true });
      toast.success(ts.messages.updated);
    } catch {
      toast.error(ts.messages.saveFailed);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteSignature.mutateAsync(deleting.id);
      toast.success(ts.messages.deleted);
      setDeleting(null);
    } catch {
      toast.error(ts.messages.deleteFailed);
    }
  };

  if (isLoading) return <SettingsTabListSkeleton />;

  const accountLabel = (signature: MailSignatureRow) => {
    const ids = signature.accountIds ?? [];
    if (ids.length === 0) return ts.allAccounts;
    if (ids.length === 1) return accounts.find((a) => a.id === ids[0])?.email ?? ts.accountCount.replace('{count}', '1');
    return ts.accountCount.replace('{count}', String(ids.length));
  };

  const columns: ListTableColumn<MailSignatureRow>[] = [
    {
      id: 'name',
      header: ts.name,
      width: 'min-w-[220px] w-[280px]',
      cell: (signature) => (
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">{signature.name}</span>
            {signature.isDefault && <Badge variant="secondary">{ts.default}</Badge>}
            {(signature.tags ?? []).map((tag) => (
              <Badge key={tag} variant="outline" className="font-normal">
                {tag}
              </Badge>
            ))}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {accountLabel(signature)}
            {signature.type === 'department' &&
              ` · ${ts.peopleCount.replace('{count}', String(signature.userIds?.length ?? 0))}`}
          </p>
        </div>
      ),
    },
    {
      id: 'content',
      header: ts.content,
      width: 'min-w-[240px] flex-1',
      cell: (signature) => <SignaturePreview html={signature.content} />,
    },
  ];

  const renderList = (rows: MailSignatureRow[], editable: boolean) => {
    const actions: ListTableAction<MailSignatureRow>[] = editable
      ? [
          { id: 'edit', label: common.actions.edit, icon: Pencil, onClick: openEditor },
          {
            id: 'default',
            label: ts.makeDefault,
            icon: Star,
            hidden: (signature) => signature.isDefault,
            onClick: (signature) => void makeDefault(signature),
          },
          {
            id: 'delete',
            label: common.actions.delete,
            icon: Trash2,
            variant: 'destructive',
            separatorAbove: true,
            onClick: (signature) => setDeleting(signature),
          },
        ]
      : [];
    return (
      <ListTable
        columns={columns}
        data={rows}
        className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        rowKey={(signature) => signature.id}
        onRowClick={editable ? openEditor : undefined}
        rowLabel={(signature) => `${common.actions.edit} ${signature.name}`}
        actions={actions}
        emptyMessage={<span className="text-sm">{ts.noSignatures}</span>}
        headerWhenEmpty
      />
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-muted-foreground max-w-xl">{ts.description}</p>
        <Button size="sm" onClick={() => openEditor(null)} className="shrink-0" data-testid="signature-new-btn">
          <Plus />
          {ts.newSignature}
        </Button>
      </div>

      {isError && <p className="text-sm text-destructive">{ts.messages.loadFailed}</p>}

      {!isError && signatures.length === 0 && renderList([], true)}

      {mine.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{ts.mine}</h3>
          {renderList(mine, true)}
        </section>
      )}

      {shared.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{ts.shared}</h3>
          {!canManageShared && <p className="text-xs text-muted-foreground">{ts.sharedReadOnly}</p>}
          {renderList(shared, canManageShared)}
        </section>
      )}

      <SignatureEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        signature={editing}
        accounts={accounts}
        canManageShared={canManageShared}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={ts.deleteTitle}
        description={ts.deleteDescription.replace('{name}', deleting?.name ?? '')}
        confirmLabel={getTranslations('common').actions.delete}
        variant="destructive"
        loading={deleteSignature.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function SignaturePreview({ html }: Readonly<{ html: string }>) {
  const previewRef = useRef<HTMLDivElement>(null);
  const preview = useMemo(() => sanitizeSignatureHtml(html), [html]);
  return (
    <div className="relative">
      {/* Sanitized above: the same allowlist compose applies before inserting it. */}
      <div
        ref={previewRef}
        className="max-h-16 overflow-hidden text-sm [&_img]:max-w-full [&_img]:h-auto [&_a]:text-primary [&_a]:underline"
        dangerouslySetInnerHTML={{ __html: preview }}
      />
      <DarkImageOverlay containerRef={previewRef} />
    </div>
  );
}
