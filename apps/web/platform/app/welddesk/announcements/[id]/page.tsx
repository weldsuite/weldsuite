import { useParams } from '@/lib/router';
import { DeskAnnouncementFormSkeleton } from '@/app/welddesk/skeletons';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useDeskAnnouncement } from '@/hooks/queries/use-desk-knowledge-queries';
import { isNotFoundError } from '@/lib/api/is-not-found';
import { useI18n } from '@/lib/i18n/provider';
import { AnnouncementForm } from '../announcement-form';

export default function EditAnnouncementPage() {
  const { t } = useI18n();
  const params = useParams();
  const id = params.id as string;
  const query = useDeskAnnouncement(id);

  if (query.data) return <AnnouncementForm key={query.data.id} announcement={query.data} />;
  if (query.isError) {
    return (
      <div className="p-6">
        {isNotFoundError(query.error) ? (
          <ErrorState message={t.helpdesk.announcementsAdmin.notFound} />
        ) : (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }
  return <DeskAnnouncementFormSkeleton />;
}
