import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@weldsuite/ui/components/sheet';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { getTranslations } from '@/lib/i18n';
import { useColleagues } from '../assistant/format';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  useCreateKnowledgePageVersion,
  useKnowledgePageVersions,
  useRestoreKnowledgePageVersion,
  type KnowledgePage,
  type KnowledgePageVersionSummary,
} from '@/hooks/queries/use-knowledge-queries';

interface VersionHistorySheetProps {
  pageId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once a version has been restored on the server, with the page as it is now. */
  onRestored?: (page: KnowledgePage) => void;
  /** Whether the caller may save and restore versions (editor role in the teamspace). */
  canEdit?: boolean;
}

export function VersionHistorySheet({
  pageId,
  open,
  onOpenChange,
  onRestored,
  canEdit = true,
}: Readonly<VersionHistorySheetProps>) {
  const t = getTranslations('weldknow');
  const { dateFnsLocale } = useDateLocale();
  const colleagues = useColleagues();
  const { data, isLoading, isError, refetch } = useKnowledgePageVersions(pageId, open);
  const createVersion = useCreateKnowledgePageVersion();
  const restoreVersion = useRestoreKnowledgePageVersion();

  const [label, setLabel] = useState('');
  const creatingRef = useRef(false);
  const [restoreTarget, setRestoreTarget] = useState<KnowledgePageVersionSummary | null>(null);

  const versions = data?.data ?? [];

  const handleCreate = async () => {
    // Enter reaches this while the button is blocked.
    if (creatingRef.current) return;
    creatingRef.current = true;
    try {
      await createVersion.mutateAsync({ pageId, label: label.trim() || undefined });
      setLabel('');
      toast.success(t.versions.createSuccess);
    } catch {
      toast.error(t.versions.createError);
    } finally {
      creatingRef.current = false;
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget) return;
    try {
      const restored = await restoreVersion.mutateAsync({ pageId, versionId: restoreTarget.id });
      onRestored?.(restored.data);
      toast.success(t.versions.restoreSuccess);
    } catch {
      toast.error(t.versions.restoreError);
    } finally {
      setRestoreTarget(null);
    }
  };

  const versionList = (() => {
    if (isLoading) {
      return (
        <>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </>
      );
    }
    if (isError) {
      return <ErrorState onRetry={() => void refetch()} />;
    }
    if (versions.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center gap-1 py-10 text-center">
          <p className="text-sm font-medium">{t.versions.empty}</p>
          <p className="text-sm text-muted-foreground">{t.versions.emptyDescription}</p>
        </div>
      );
    }
    return versions.map((version) => (
      <div
        key={version.id}
        className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3.5 py-2.5"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {version.label || t.versions.autoSnapshot}
          </p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {[
              formatDistanceToNow(new Date(version.createdAt), { addSuffix: true, locale: dateFnsLocale }),
              colleagues.knows(version.createdById) ? colleagues.name(version.createdById) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {canEdit && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => setRestoreTarget(version)}
          >
            {t.versions.restore}
          </Button>
        )}
      </div>
    ));
  })();

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md flex flex-col">
        <SheetHeader>
          <SheetTitle>{t.versions.title}</SheetTitle>
          <SheetDescription className="sr-only">{t.versions.title}</SheetDescription>
        </SheetHeader>

        {canEdit && (
          <div className="flex items-center gap-2 px-4">
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t.versions.createPlaceholder}
              aria-label={t.versions.createLabel}
              onKeyDown={(e) => {
                // Enter while an input method is composing only confirms the word.
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
            />
            <Button type="button" onClick={handleCreate} disabled={createVersion.isPending} className="shrink-0">
              {t.versions.createButton}
            </Button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4 space-y-2">
          {versionList}
        </div>
      </SheetContent>

      <ConfirmDialog
        open={!!restoreTarget}
        onOpenChange={(o) => !o && setRestoreTarget(null)}
        title={t.versions.restoreTitle}
        description={t.versions.restoreDescription}
        confirmLabel={t.versions.restore}
        cancelLabel={t.common.cancel}
        loading={restoreVersion.isPending}
        onConfirm={handleRestore}
      />
    </Sheet>
  );
}
