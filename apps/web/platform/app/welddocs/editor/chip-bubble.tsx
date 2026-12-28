import { ExternalLink } from 'lucide-react';
import type { ChipObject } from '@weldsuite/docs-engine';
import { Popover, PopoverContent } from '@weldsuite/ui/components/popover';
import { useI18n } from '@/lib/i18n/provider';
import { useWorkspaceHref } from '@/lib/workspace-url-rewrite';
import { Anchor, type TextAnchor } from './link-popover';
import type { DocController } from './model/doc-controller';
import { recordPath, recordRef } from './model/records';
import { MENU_EDGE_GAP } from './ui';

/** Under a selected record chip: the kind of record and a link that opens it. */
export function ChipBubble({ controller, at, chip, onDismiss }: Readonly<{ controller: DocController; at: TextAnchor; chip: ChipObject; onDismiss: () => void }>) {
  const { t } = useI18n();
  const tr = t.welddocs.records;
  const toHref = useWorkspaceHref();
  const ref = recordRef(chip);
  const path = recordPath(chip);
  if (!ref || !path) return null;
  return (
    <Popover open onOpenChange={(open) => !open && onDismiss()}>
      <Anchor at={at} />
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={MENU_EDGE_GAP}
        className="flex w-auto max-w-sm items-center gap-2 px-3 py-1.5 text-sm"
        // Typing goes on in the document: the bubble never takes focus.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
      >
        <span className="text-muted-foreground">{tr.kinds[ref.kind]}</span>
        <a href={toHref(path)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-primary hover:underline" onClick={() => controller.returnFocus()}>
          {tr.open}
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </PopoverContent>
    </Popover>
  );
}
