import { useMemo } from 'react';
import { useParams } from '@tanstack/react-router';
import { useCan } from '@weldsuite/permissions/react';
import { canAddTo } from '@/app/welddrive/components/drive-items';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useAllDriveFolders } from '@/hooks/queries/use-drive-queries';
import { useI18n } from '@/lib/i18n/provider';
import { folderTrail, subfolders } from './folders';
import type { OfficeApp, OfficeAppFile } from './office-app';
import { OfficeList } from './office-list';
import { folderPath, homePath } from './paths';
import { OfficeListSkeleton } from './skeletons';

/** An app's files in one WeldDrive folder, after the folders in it. A new file goes in the folder too. */
export function OfficeFolderPage<T extends OfficeAppFile>({ app }: Readonly<{ app: OfficeApp<T> }>) {
  const { folderId } = useParams({ strict: false }) as { folderId: string };
  const { t } = useI18n();
  const canCreate = useCan(`${app.resource}:create`);
  const files = app.useEveryFile();
  const { data, isLoading, isError, refetch } = useAllDriveFolders();
  const createBlank = app.useCreateBlank(folderId);
  const trail = useMemo(() => folderTrail(data?.data ?? [], folderId), [data, folderId]);
  const inside = useMemo(() => subfolders(data?.data ?? [], folderId), [data, folderId]);
  const inFolder = useMemo(() => files.data?.filter((file) => file.folderId === folderId) ?? [], [files.data, folderId]);
  const folder = trail.at(-1);
  useBreadcrumbs(
    [{ label: t[app.key].breadcrumb.home, href: homePath(app.key) }, ...trail.map(({ id, name }) => ({ label: name, href: folderPath(app.key, id) }))],
    { enabled: !!folder },
  );

  if (files.isLoading || isLoading) return <OfficeListSkeleton />;
  // Deleted, or no longer shared with this person.
  if (data && !folder) return <p className="px-4 py-16 text-center text-sm text-muted-foreground">{t.common.officeFiles.folderNotFound}</p>;

  return (
    <OfficeList
      // Filters and search start afresh in the next folder.
      key={folderId}
      app={app}
      files={inFolder}
      folders={inside}
      failed={(files.isError && !files.data) || (isError && !data)}
      onRetry={() => void Promise.all([files.refetch(), refetch()])}
      empty={{ title: t.common.officeFiles.folderEmptyTitle, description: t.common.officeFiles.folderEmptyDescription }}
      onCreate={canCreate && canAddTo(folder) ? createBlank : undefined}
    />
  );
}
