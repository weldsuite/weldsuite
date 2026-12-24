import { createFileRoute, useNavigate, useSearch } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';
import { WeldDriveSkeleton } from '@/app/welddrive/skeletons';

interface DriveSearch {
  folderId?: string;
  /** A shared link to one file ("Copy link" / Share): it opens in the preview. */
  file?: string;
  /** `?new=folder`: the command palette's "New folder"; `useCreateIntent` starts it. */
  new?: string;
}

export const Route = createFileRoute('/welddrive/')({
  validateSearch: (search: Record<string, unknown>): DriveSearch => ({
    folderId: (search.folderId as string) || undefined,
    file: (search.file as string) || undefined,
    new: typeof search.new === 'string' || typeof search.new === 'number' ? String(search.new) : undefined,
  }),
  component: DrivePageWrapper,
  pendingComponent: WeldDriveSkeleton,
});

function DrivePageWrapper() {
  const { folderId, file } = useSearch({ from: '/welddrive/' });
  const navigate = useNavigate();
  return (
    <DrivePage
      view="my-drive"
      folderId={folderId}
      fileId={file}
      onFolderChange={(next) => navigate({ to: '/welddrive', search: { folderId: next ?? undefined } })}
      onFileLinkClosed={() => navigate({ to: '/welddrive', search: { folderId }, replace: true })}
    />
  );
}
