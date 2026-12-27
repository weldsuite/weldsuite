/** WeldHR settings — custom fields tab: the fields HR adds to every employee. */

import { useState } from 'react';
import { Archive, ArchiveRestore, EllipsisVertical, Loader2, Pencil, Plus, TextCursorInput, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { HrCustomField } from '@weldsuite/app-api-client/domains/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { SortableList } from '@weldsuite/ui/components/sortable-list';
import {
  useDeleteHrCustomField,
  useHrCustomFieldUsage,
  useHrCustomFields,
  useReorderHrCustomFields,
  useUpdateHrCustomField,
} from '@/hooks/queries/use-weldhr-queries';
import { useI18n } from '@/lib/i18n/provider';
import { HR_FIELD_ICON } from '../../components/custom-fields/custom-field-rows';
import { errorMessage } from '../../components/shared';
import { CustomFieldDialog } from './custom-field-dialog';

type Open = { kind: 'form'; field: HrCustomField | null } | { kind: 'delete'; field: HrCustomField };

/** The fields in the order just dropped, until the server's list has it too. */
function inOrder(fields: HrCustomField[], ids: readonly string[] | undefined): HrCustomField[] {
  if (!ids) return fields;
  const place = (field: HrCustomField) => {
    const index = ids.indexOf(field.id);
    return index === -1 ? ids.length : index;
  };
  return [...fields].sort((a, b) => place(a) - place(b));
}

export function CustomFieldsTab() {
  const t = useTranslations();
  const { can } = usePermissions();
  const canManage = can('employees:manage');
  const { data, isLoading, error } = useHrCustomFields();
  const reorder = useReorderHrCustomFields();
  const archive = useArchiveField();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  const fields = data ?? [];
  const live = inOrder(
    fields.filter((field) => !field.archived),
    reorder.isPending ? reorder.variables : undefined,
  );
  const archived = fields.filter((field) => field.archived);

  async function saveOrder(next: HrCustomField[]) {
    try {
      await reorder.mutateAsync(next.map((field) => field.id));
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.common.saveFailed')));
    }
  }

  const row = (field: HrCustomField) => (
    <FieldRow
      field={field}
      canManage={canManage}
      onEdit={() => setOpen({ kind: 'form', field })}
      onArchive={() => void archive(field, !field.archived)}
      onDelete={() => setOpen({ kind: 'delete', field })}
    />
  );
  const addButton = canManage ? (
    <Button size="sm" onClick={() => setOpen({ kind: 'form', field: null })}>
      <Plus />
      {t('weldhr.customFields.settings.add')}
    </Button>
  ) : null;

  if (isLoading) return <PageLoader fullScreen={false} className="min-h-[120px] pb-0" />;
  return (
    <div className="space-y-6">
      {error && <ErrorBanner error={errorMessage(error, t('weldhr.common.loadFailed'))} />}
      {!error && live.length === 0 && (
        <EmptyState
          icon={TextCursorInput}
          title={t('weldhr.customFields.settings.emptyTitle')}
          description={t('weldhr.customFields.settings.emptyDescription')}
          action={addButton}
        />
      )}
      {live.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">{t('weldhr.customFields.settings.intro')}</p>
            <div className="shrink-0">{addButton}</div>
          </div>
          <SortableList
            items={live}
            getId={(field) => field.id}
            onReorder={(next) => void saveOrder(next)}
            disabled={!canManage || live.length < 2}
            handleLabel={(field) => t('weldhr.customFields.settings.reorderHandle', { name: field.name })}
            renderItem={row}
          />
        </div>
      )}
      {archived.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-medium">{t('weldhr.customFields.settings.archivedTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('weldhr.customFields.settings.archivedHint')}</p>
          </div>
          <ul className="grid gap-2">
            {archived.map((field) => (
              <li key={field.id} className="rounded-lg border bg-muted/30 p-3">
                {row(field)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {open?.kind === 'form' && <CustomFieldDialog field={open.field} fields={fields} onClose={close} />}
      {open?.kind === 'delete' && <DeleteFieldDialog field={open.field} onClose={close} />}
    </div>
  );
}

/** Archives a field, or puts it back, and says so. True when it worked. */
function useArchiveField() {
  const t = useTranslations();
  const update = useUpdateHrCustomField();
  return async (field: HrCustomField, archived: boolean): Promise<boolean> => {
    try {
      await update.mutateAsync({ id: field.id, archived });
      toast.success(t(`weldhr.customFields.settings.${archived ? 'archivedToast' : 'restoredToast'}`, { name: field.name }));
      return true;
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.common.saveFailed')));
      return false;
    }
  };
}

/** "Visible to: manager, employee", or "HR only". */
function useAudienceText() {
  const t = useTranslations();
  return ({ access }: HrCustomField): string => {
    const audiences = [
      access.manager !== 'none' && t('weldhr.customFields.settings.audienceManager'),
      access.employee !== 'none' && t('weldhr.customFields.settings.audienceEmployee'),
      access.others !== 'none' && t('weldhr.customFields.settings.audienceOthers'),
    ].filter((audience) => audience !== false);
    if (audiences.length === 0) return t('weldhr.customFields.settings.hrOnly');
    return t('weldhr.customFields.settings.visibleTo', { audiences: audiences.join(', ') });
  };
}

function FieldRow({
  field,
  canManage,
  onEdit,
  onArchive,
  onDelete,
}: Readonly<{ field: HrCustomField; canManage: boolean; onEdit: () => void; onArchive: () => void; onDelete: () => void }>) {
  const t = useTranslations();
  const audienceText = useAudienceText();
  const Icon = HR_FIELD_ICON[field.fieldType];
  return (
    <div className="flex items-center gap-3">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words text-sm font-medium">{field.name}</span>
          {field.group && <Badge variant="secondary">{field.group}</Badge>}
          {field.required && <Badge variant="outline">{t('weldhr.customFields.settings.required')}</Badge>}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(`weldhr.customFields.types.${field.fieldType}`)} · {audienceText(field)}
        </p>
      </div>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('weldhr.customFields.settings.actionsFor', { name: field.name })}
            >
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!field.archived && (
              <DropdownMenuItem onClick={onEdit}>
                <Pencil />
                {t('weldhr.common.edit')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onArchive}>
              {field.archived ? <ArchiveRestore /> : <Archive />}
              {t(`weldhr.customFields.settings.${field.archived ? 'restore' : 'archive'}`)}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 />
              {t('weldhr.common.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** Says how many employees lose something, and offers to archive the field instead. */
function DeleteFieldDialog({ field, onClose }: Readonly<{ field: HrCustomField; onClose: () => void }>) {
  const t = useTranslations();
  const { t: tt, plural } = useI18n();
  const usage = useHrCustomFieldUsage(field.id);
  const deleteField = useDeleteHrCustomField();
  const archive = useArchiveField();
  const [archiving, setArchiving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = deleteField.isPending || archiving;
  // When the count can't be read, assume there is something to lose.
  const filled = usage.data !== 0;

  function consequence(): string {
    if (usage.data === undefined) return t('weldhr.customFields.settings.deleteUnknown');
    if (usage.data === 0) return t('weldhr.customFields.settings.deleteEmpty');
    return plural(usage.data, tt.weldhr.customFields.settings.deleteFilled);
  }

  async function confirm() {
    setFailure(null);
    try {
      await deleteField.mutateAsync(field.id);
      toast.success(t('weldhr.customFields.settings.deletedToast', { name: field.name }));
      onClose();
    } catch (err) {
      setFailure(errorMessage(err, t('weldhr.common.deleteFailed')));
    }
  }

  async function archiveInstead() {
    setArchiving(true);
    const done = await archive(field, true);
    setArchiving(false);
    if (done) onClose();
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent role="alertdialog">
        <DialogHeader>
          <DialogTitle>{t('weldhr.customFields.settings.deleteTitle', { name: field.name })}</DialogTitle>
          <DialogDescription aria-busy={usage.isLoading}>{consequence()}</DialogDescription>
        </DialogHeader>
        {filled && !field.archived && (
          <p className="text-sm text-muted-foreground">{t('weldhr.customFields.settings.deleteArchiveHint')}</p>
        )}
        <ErrorBanner error={failure} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t('weldhr.common.cancel')}
          </Button>
          {filled && !field.archived && (
            <Button type="button" variant="outline" onClick={() => void archiveInstead()} disabled={busy}>
              {t('weldhr.customFields.settings.archiveInstead')}
            </Button>
          )}
          <Button type="button" variant="destructive" onClick={() => void confirm()} disabled={busy || usage.isLoading}>
            {deleteField.isPending && <Loader2 className="animate-spin" />}
            {t('weldhr.common.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
