import { formatDistanceToNow } from 'date-fns';
import { FileText, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { useCan } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { interpolate } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useKnowledgeTrash, useRestoreKnowledgePage } from '@/hooks/queries/use-knowledge-queries';
import { WeldKnowTrashSkeleton } from '../skeletons';

/** WeldKnow's deleted pages, each of which can be restored. */
export default function WeldKnowTrashPage() {
  const t = getTranslations('weldknow');
  const router = useRouter();
  const canUpdate = useCan('knowledge:update');
  const { dateFnsLocale } = useDateLocale();
  const { data, isPending, isError, refetch } = useKnowledgeTrash();
  const restorePage = useRestoreKnowledgePage();
  useBreadcrumbs([{ label: t.breadcrumb.home, href: '/weldknow' }, { label: t.trash.title }]);

  if (isPending) return <WeldKnowTrashSkeleton />;

  const handleRestore = async (id: string) => {
    try {
      await restorePage.mutateAsync(id);
      toast.success(t.trash.restoreSuccess);
      router.push(`/weldknow/page/${id}`);
    } catch {
      toast.error(t.trash.restoreError);
    }
  };

  const items = data?.data ?? [];
  let content;
  if (isError) {
    content = <ErrorState onRetry={() => void refetch()} />;
  } else if (items.length === 0) {
    content = <EmptyState icon={Trash2} title={t.trash.empty} description={t.trash.emptyDescription} />;
  } else {
    content = (
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="shrink-0 text-lg leading-none" aria-hidden="true">
                {item.icon || <FileText className="h-4 w-4 text-muted-foreground" />}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.title || t.sidebar.untitled}</p>
                <p className="text-xs text-muted-foreground">
                  {interpolate(t.trash.deletedAt, {
                    date: formatDistanceToNow(new Date(item.deletedAt), { addSuffix: true, locale: dateFnsLocale }),
                  })}
                </p>
              </div>
            </div>
            {canUpdate && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void handleRestore(item.id)}
                disabled={restorePage.isPending}
              >
                {t.trash.restore}
              </Button>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <DashboardPage title={t.trash.title} description={t.trash.description} className="max-w-3xl">
      {content}
    </DashboardPage>
  );
}
