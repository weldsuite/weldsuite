import { useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import type { MailTemplateRow } from '@weldsuite/app-api-client/domains/mail-templates';
import { useDeleteMailTemplate, useMailTemplates } from '@/hooks/queries/use-mail-queries';
import { getTranslations } from '@/lib/i18n';
import { TemplateEditorDialog } from './template-editor-dialog';
import { SettingsTabListSkeleton } from '../../skeletons';

/**
 * WeldMail settings → Templates. Everyone who writes mail uses the workspace's
 * templates in the composer; making and changing them follows the `templates`
 * permissions.
 */
export default function MailTemplatesSettingsPage() {
  const ts = getTranslations('settings').weldmail.templates;
  const common = getTranslations('common');
  const { can } = usePermissions();
  const canCreate = can('weldmail:templates:create');
  const canUpdate = can('weldmail:templates:update');
  const canDelete = can('weldmail:templates:delete');
  const { data, isLoading, isError } = useMailTemplates();
  const deleteTemplate = useDeleteMailTemplate();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<MailTemplateRow | null>(null);
  const [deleting, setDeleting] = useState<MailTemplateRow | null>(null);

  const openEditor = (template: MailTemplateRow | null) => {
    setEditing(template);
    setEditorOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteTemplate.mutateAsync(deleting.id);
      toast.success(ts.messages.deleted);
      setDeleting(null);
    } catch {
      toast.error(ts.messages.deleteFailed);
    }
  };

  if (isLoading) return <SettingsTabListSkeleton />;

  const templates = [...(data ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const columns: ListTableColumn<MailTemplateRow>[] = [
    {
      id: 'name',
      header: ts.name,
      width: 'min-w-[200px] w-[260px]',
      cell: (template) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{template.name}</span>
          {!template.isActive && <Badge variant="outline">{ts.inactive}</Badge>}
        </div>
      ),
    },
    {
      id: 'subject',
      header: ts.subject,
      width: 'min-w-[220px] flex-1',
      cell: (template) => <span className="block truncate text-sm text-muted-foreground">{template.subject}</span>,
    },
    {
      id: 'used',
      header: ts.used,
      width: 'w-[110px]',
      cell: (template) => (
        <span className="text-sm tabular-nums text-muted-foreground">{template.usageCount ?? 0}</span>
      ),
    },
  ];

  const actions: ListTableAction<MailTemplateRow>[] = [
    ...(canUpdate ? [{ id: 'edit', label: common.actions.edit, icon: Pencil, onClick: openEditor }] : []),
    ...(canDelete
      ? [
          {
            id: 'delete',
            label: common.actions.delete,
            icon: Trash2,
            variant: 'destructive' as const,
            separatorAbove: canUpdate,
            onClick: setDeleting,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="max-w-xl text-sm text-muted-foreground">{ts.description}</p>
        {canCreate && (
          <Button size="sm" onClick={() => openEditor(null)} className="shrink-0" data-testid="template-new-btn">
            <Plus />
            {ts.newTemplate}
          </Button>
        )}
      </div>

      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {ts.messages.loadFailed}
        </p>
      ) : (
        <ListTable
          columns={columns}
          data={templates}
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(template) => template.id}
          onRowClick={canUpdate ? openEditor : undefined}
          rowLabel={(template) => `${common.actions.edit} ${template.name}`}
          actions={actions}
          emptyMessage={<span className="text-sm">{ts.noTemplates}</span>}
          headerWhenEmpty
        />
      )}

      <TemplateEditorDialog open={editorOpen} onOpenChange={setEditorOpen} template={editing} />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={ts.deleteTitle}
        description={ts.deleteDescription.replace('{name}', deleting?.name ?? '')}
        confirmLabel={common.actions.delete}
        variant="destructive"
        loading={deleteTemplate.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
