import { CalendarX } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';

/** Instead of a sprint page: the edition has no sprints, or this project has them turned off. */
export function SprintsUnavailable({
  projectId,
  available,
  className,
}: Readonly<{ projectId: string; available: boolean; className?: string }>) {
  const { t } = useI18n();
  const copy = t.flowAgileSprints.page;
  if (!available) return <EmptyState icon={CalendarX} title={copy.unavailable} className={className} />;
  return (
    <EmptyState
      icon={CalendarX}
      title={copy.turnedOffTitle}
      description={copy.turnedOffDescription}
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={`/weldflow/project/${projectId}/settings`}>{copy.openSettings}</Link>
        </Button>
      }
      className={className}
    />
  );
}
