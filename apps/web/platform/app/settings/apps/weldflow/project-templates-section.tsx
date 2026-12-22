import { useState, type FormEvent } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { ProjectTemplate } from '@weldsuite/app-api-client/domains/project-closing';
import { useI18n } from '@/lib/i18n/provider';
import { useDeleteProjectTemplate, useProjectTemplates, useUpdateProjectTemplate } from '@/hooks/queries/use-project-closing-queries';
import { apiMessage } from '@/app/weldflow/project/[projectId]/close/_lib/api-error';

function EditTemplateForm({ template, onClose }: Readonly<{ template: ProjectTemplate; onClose: () => void }>) {
  const { t } = useI18n();
  const copy = t.flowClosing.templates.manage;
  const fields = t.flowClosing.templates.saveDialog;
  const update = useUpdateProjectTemplate();
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? '');
  const [shared, setShared] = useState(template.shared);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await update.mutateAsync({ id: template.id, data: { name: name.trim(), description: description.trim() || null, shared } });
      toast.success(copy.updated);
      onClose();
    } catch (error) {
      toast.error(apiMessage(error, copy.updateFailed));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="template-name">{fields.name}</Label>
        <Input id="template-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="template-description">{fields.descriptionLabel}</Label>
        <Textarea id="template-description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </div>
      <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
        <div className="space-y-0.5">
          <Label htmlFor="template-shared">{fields.shared}</Label>
          <p className="text-sm text-muted-foreground">{fields.sharedHint}</p>
        </div>
        <Switch id="template-shared" checked={shared} onCheckedChange={setShared} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
          {t.flowClosing.shared.cancel}
        </Button>
        <Button type="submit" disabled={update.isPending || !name.trim()}>
          {update.isPending ? t.flowClosing.shared.saving : copy.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Settings › Apps › WeldFlow: the saved project templates, to rename, share or delete. */
export function ProjectTemplatesSection() {
  const { t, plural } = useI18n();
  const copy = t.flowClosing.templates.manage;
  const templates = useProjectTemplates();
  const remove = useDeleteProjectTemplate();
  const [editing, setEditing] = useState<ProjectTemplate | null>(null);
  const [deleting, setDeleting] = useState<ProjectTemplate | null>(null);

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(copy.deleted);
      setDeleting(null);
    } catch (error) {
      toast.error(apiMessage(error, copy.deleteFailed));
    }
  };

  const list = () => {
    if (templates.isError) return <InlineError>{copy.loadFailed}</InlineError>;
    if (!templates.data) return <InlineSpinner />;
    if (templates.data.length === 0) return <EmptyText>{copy.empty}</EmptyText>;
    return (
      <ul className="divide-y rounded-lg border">
        {templates.data.map((template) => (
          <li key={template.id} className="flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{template.name}</span>
                {template.shared ? <Badge variant="secondary">{copy.shared}</Badge> : null}
              </p>
              {template.description ? <p className="truncate text-sm text-muted-foreground">{template.description}</p> : null}
              <p className="text-xs text-muted-foreground">
                {plural(template.summary.tasks, copy.tasks)} · {plural(template.usageCount, copy.used)}
              </p>
            </div>
            <Button variant="ghost" size="icon" aria-label={`${copy.edit}: ${template.name}`} onClick={() => setEditing(template)}>
              <Pencil className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={`${copy.delete}: ${template.name}`} onClick={() => setDeleting(template)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <SettingsSection title={copy.title} description={copy.description}>
      {list()}
      <Dialog open={editing !== null} onOpenChange={(open) => (open ? undefined : setEditing(null))}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{copy.edit}</DialogTitle>
            <DialogDescription>{copy.editDescription}</DialogDescription>
          </DialogHeader>
          {editing ? <EditTemplateForm key={editing.id} template={editing} onClose={() => setEditing(null)} /> : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={copy.deleteTitle}
        description={copy.deleteDescription}
        confirmLabel={copy.delete}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </SettingsSection>
  );
}
