import { Trash2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useI18n } from '@/lib/i18n/provider';
import { fill } from '../../lib/format';
import type { DraftComment } from './file-diff';

/** A pending line comment, with its remove button. `showPlace` names its file and line, for one shown away from them. */
export function DraftCard({
  draft,
  onRemove,
  showPlace,
}: Readonly<{ draft: DraftComment; onRemove: (id: string) => void; showPlace?: boolean }>) {
  const { t } = useI18n();
  const tr = t.weldmerge.reviewing;
  return (
    <div className="rounded-lg border border-dashed bg-card p-3 text-sm">
      <div className="mb-1 flex items-center gap-2">
        <SoftBadge tone="warning">{tr.draft.pending}</SoftBadge>
        {showPlace && (
          <span className="min-w-0 break-all text-xs text-muted-foreground">
            {fill(tr.conversation.onLine, { path: draft.path, line: draft.line })}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-7 shrink-0"
          aria-label={tr.draft.remove}
          onClick={() => onRemove(draft.id)}
        >
          <Trash2 />
        </Button>
      </div>
      <p className="whitespace-pre-wrap break-words">{draft.body}</p>
    </div>
  );
}
