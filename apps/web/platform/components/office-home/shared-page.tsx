import { useMemo } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useAllDriveFolders, useSharedWithMe } from '@/hooks/queries/use-drive-queries';
import { useI18n } from '@/lib/i18n/provider';
import { sharedFiles } from './folders';
import type { OfficeApp, OfficeAppFile } from './office-app';
import { OfficeList } from './office-list';
import { OfficeListSkeleton } from './skeletons';

/** An app's files that other people shared with this person, on their own or with the folder they are in, as WeldDrive has them. */
export function OfficeSharedPage<T extends OfficeAppFile>({ app }: Readonly<{ app: OfficeApp<T> }>) {
  const { t } = useI18n();
  // Nobody shares with the preview: it has no WeldDrive to ask.
  const preview = !!usePreviewMode();
  const canReadFolders = useCan('folders:read');
  const files = app.useEveryFile();
  const shared = useSharedWithMe(!preview);
  const folders = useAllDriveFolders(!preview && canReadFolders);
  const mine = useMemo(
    () => (files.data && shared.data ? sharedFiles(files.data, shared.data, folders.data?.data ?? []) : []),
    [files.data, shared.data, folders.data],
  );

  if (files.isLoading || shared.isLoading || folders.isLoading) return <OfficeListSkeleton />;

  return (
    <OfficeList
      app={app}
      files={mine}
      failed={(files.isError && !files.data) || (shared.isError && !shared.data)}
      onRetry={() => void Promise.all([files.refetch(), shared.refetch()])}
      empty={{ title: t.common.officeFiles.sharedEmptyTitle, description: t.common.officeFiles.sharedEmptyDescription }}
    />
  );
}
