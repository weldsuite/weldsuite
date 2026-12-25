import { useState } from 'react';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { usePhotoMonths, usePhotoMutations } from '@/hooks/queries/use-photo-queries';
import { useI18n } from '@/lib/i18n/provider';
import { PageBar } from '../components/page-bar';
import { PhotoBrowser } from '../components/photo-browser';

const TRASH = { view: 'trash' } as const;

/** What the person threw away, until it is deleted for good. */
export default function PhotoTrashPage() {
  const { t } = useI18n();
  const texts = t.weldphotos.trash;
  const canDelete = useCan('photos:delete');
  const { data: months } = usePhotoMonths(TRASH);
  const { emptyTrash } = usePhotoMutations();
  const [asking, setAsking] = useState(false);
  const filled = (months?.length ?? 0) > 0;
  return (
    <>
      <PhotoBrowser
        filter={TRASH}
        bar={
          <PageBar title={t.navigation.moduleSidebar.weldphotos.trash}>
            {canDelete && filled && (
              <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
                <Trash2 />
                {texts.empty}
              </Button>
            )}
          </PageBar>
        }
        intro={filled ? <p className="pb-4 text-sm text-muted-foreground">{texts.hint}</p> : null}
        empty={{ icon: Trash2, ...t.weldphotos.empty.trash }}
      />
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={texts.emptyTitle}
        description={texts.purgeDescription}
        confirmLabel={texts.empty}
        variant="destructive"
        onConfirm={async () => {
          await emptyTrash.mutateAsync().catch(() => toast.error(t.weldphotos.errors.save));
          setAsking(false);
        }}
      />
    </>
  );
}
