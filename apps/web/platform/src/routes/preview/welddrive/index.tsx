import { createFileRoute, useNavigate, useSearch } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';

interface DriveSearch {
  folderId?: string;
  file?: string;
  new?: string;
}

export const Route = createFileRoute('/preview/welddrive/')({
  validateSearch: (search: Record<string, unknown>): DriveSearch => ({
    folderId: (search.folderId as string) || undefined,
    file: (search.file as string) || undefined,
    new: typeof search.new === 'string' || typeof search.new === 'number' ? String(search.new) : undefined,
  }),
  component: DrivePageWrapper,
});

function DrivePageWrapper() {
  const { folderId, file } = useSearch({ from: '/preview/welddrive/' });
  const navigate = useNavigate();
  return (
    <DrivePage
      view="my-drive"
      folderId={folderId}
      fileId={file}
      onFileLinkClosed={() => navigate({ to: '/preview/welddrive', search: { folderId }, replace: true })}
    />
  );
}
