/**
 * WeldPass projects — the developer-secrets list, at `/weldpass/projects`.
 * The list is the whole page: its top bar carries search and "New project",
 * and the breadcrumb is the title.
 *
 * Members who can use the password manager but cannot read secrets (the
 * default for regular members) are sent to the passwords page instead of an
 * error state.
 */

import { useState } from 'react';
import { Link, Navigate } from '@tanstack/react-router';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { KeyRound } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { WeldPassProject } from '@weldsuite/app-api-client/domains/weldpass';
import {
  useCreateWeldPassProject,
  useDeleteWeldPassProject,
  useWeldPassProjects,
} from '@/hooks/queries/use-weldpass-queries';
import { PassListSkeleton } from '@/app/weldpass/skeletons';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { formatDateTime } from '@/lib/utils';
import { emptyIcon, usePassBreadcrumbs } from './components/page-kit';
import { errorMessage } from './components/shared';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';

export default function WeldPassProjectsRoute() {
  const { can, isLoading } = usePermissions();

  // The project query needs secrets:read, so it must not mount for a member
  // who only has the password manager.
  if (isLoading) return <PassListSkeleton />;
  if (!can('secrets:read') && can('passwords:use')) {
    return <Navigate to="/weldpass" replace />;
  }
  return <WeldPassProjectsPage />;
}

function WeldPassProjectsPage() {
  const t = useTranslations();
  usePassBreadcrumbs({ label: t('weldpass.projects') });
  const navigate = useRowNavigate();
  const { can } = usePermissions();
  const { data: projects, isLoading, error } = useWeldPassProjects();
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WeldPassProject | null>(null);
  const deleteProject = useDeleteWeldPassProject();

  const canDelete = can('secrets:delete') || can('secrets:manage');
  async function removeProject(project: WeldPassProject) {
    try {
      await deleteProject.mutateAsync(project.id);
      toast.success(t('weldpass.projectList.delete.deleted', { name: project.name }));
      setDeleteTarget(null);
    } catch (err) {
      toast.error(errorMessage(err, t('weldpass.projectList.delete.failed')));
    }
  }
  const canCreate = can('secrets:create') || can('secrets:manage');
  const createButton = canCreate
    ? { label: t('weldpass.projectList.newProject'), onClick: () => setCreating(true) }
    : undefined;

  const columns: ColumnDef<WeldPassProject>[] = [
    {
      id: 'name',
      header: t('weldpass.projectList.table.name'),
      width: 'flex-1 min-w-[160px]',
      render: (project) => (
        <span className="block truncate font-medium">{project.name}</span>
      ),
    },
    {
      id: 'environments',
      header: t('weldpass.projectList.table.environments'),
      // Under the name while the list is too narrow for both.
      width:
        'order-last basis-full empty:hidden @[700px]/list:order-none @[700px]/list:w-[360px] @[700px]/list:shrink-0 @[700px]/list:basis-auto @[700px]/list:empty:block',
      headerClassName: 'hidden @[700px]/list:block',
      render: (project) => project.environments.length === 0 ? null : (
        <div className="flex flex-wrap gap-1">
          {project.environments.map((environment) => (
            <Link
              key={environment.id}
              to="/weldpass/projects/$projectId"
              params={{ projectId: project.id }}
              search={{ env: environment.id }}
              // The badge opens its own environment; the row opens the first.
              onClick={(event) => event.stopPropagation()}
            >
              <Badge variant={environment.isProduction ? 'outline' : 'secondary'}>
                {environment.name} · {environment.secretCount ?? 0}
              </Badge>
            </Link>
          ))}
        </div>
      ),
    },
    {
      id: 'updated',
      header: t('weldpass.projectList.table.updated'),
      width: 'hidden shrink-0 @[920px]/list:block @[920px]/list:w-[200px]',
      render: (project) => (
        <span className="whitespace-nowrap text-sm tabular-nums">
          {formatDateTime(project.updatedAt)}
        </span>
      ),
    },
  ];

  return (
    <>
      <PanelEntityList<WeldPassProject>
        items={projects ?? []}
        isLoading={isLoading}
        error={error}
        columns={columns}
        rowClassName="flex-wrap gap-y-1.5 @[700px]/list:flex-nowrap"
        onRowClick={(project) =>
          void navigate({ to: '/weldpass/projects/$projectId', params: { projectId: project.id } })
        }
        onDelete={canDelete ? setDeleteTarget : undefined}
        searchFields={['name', 'slug', 'description']}
        searchPlaceholder={t('weldpass.projectList.searchPlaceholder')}
        createButton={createButton}
        emptyState={{
          icon: emptyIcon(KeyRound),
          title: t('weldpass.projectList.emptyTitle'),
          description: t('weldpass.projectList.emptyDescription'),
          action: canCreate
            ? { label: t('weldpass.projectList.emptyAction'), onClick: () => setCreating(true) }
            : undefined,
        }}
        noResultsState={{
          title: t('weldpass.projectList.noResultsTitle'),
          description: t('weldpass.projectList.noResultsDescription'),
        }}
      />

      {creating && <CreateProjectDialog onClose={() => setCreating(false)} />}

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('weldpass.projectList.delete.title', { name: deleteTarget?.name ?? '' })}
        description={t('weldpass.projectList.delete.description')}
        confirmLabel={t('weldpass.projectList.delete.confirm')}
        cancelLabel={t('weldpass.projectList.delete.cancel')}
        variant="destructive"
        loading={deleteProject.isPending}
        onConfirm={() => (deleteTarget ? removeProject(deleteTarget) : undefined)}
      />
    </>
  );
}

function CreateProjectDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  const t = useTranslations();
  const createProject = useCreateWeldPassProject();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  async function submit() {
    if (!name.trim()) return;
    setFailure(null);
    try {
      await createProject.mutateAsync({
        name: name.trim(),
        description: description.trim() || null,
      });
      onClose();
    } catch (err) {
      setFailure(errorMessage(err, t('weldpass.projectList.create.failed')));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('weldpass.projectList.create.title')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <ErrorBanner error={failure} />

          <div className="space-y-1.5">
            <Label htmlFor="weldpass-project-name">
              {t('weldpass.projectList.create.name')}
            </Label>
            <Input
              id="weldpass-project-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('weldpass.projectList.create.namePlaceholder')}
              onKeyDown={(event) => event.key === 'Enter' && void submit()}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="weldpass-project-description">
              {t('weldpass.projectList.create.description')}
            </Label>
            <Input
              id="weldpass-project-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('weldpass.projectList.create.descriptionPlaceholder')}
            />
            <p className="text-xs text-muted-foreground">
              {t('weldpass.projectList.create.descriptionHint')}
            </p>
          </div>

          <p className="text-xs text-muted-foreground">
            {t('weldpass.projectList.create.environmentsNote')}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('weldpass.secrets.form.cancel')}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={!name.trim() || createProject.isPending}
          >
            {t('weldpass.projectList.create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
