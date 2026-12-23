import { useMemo, useRef, useSyncExternalStore } from 'react';
import { MessageSquare } from 'lucide-react';
import { formatA1 } from '@weldsuite/sheets-engine';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Tooltip, TooltipContent, TooltipGroup, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { MemberAvatar } from '@/components/member-avatar';
import { CommentBody, type Person } from '@/components/record-comments/comment-parts';
import { useRecordCommentThreads } from '@/components/record-comments/use-record-comments';
import { useI18n } from '@/lib/i18n/provider';
import { threadsOf, type Thread } from '../model/comments';
import type { SheetController } from '../model/sheet-controller';

/**
 * The comments button in the header: every discussion of the workbook, open
 * ones first, each with who started it, its cell and its first comment.
 * Picking one goes to its cell, where its card opens.
 */
export function CommentsMenu({ controller, sheetId, people }: { controller: SheetController; sheetId: string; people: Person[] }) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const tc = t.weldsheets.comments;
  // What is said in them; the cards beside the cells keep it live.
  const chat = useRecordCommentThreads('sheet', sheetId);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const picked = useRef(false);
  const me = controller.options.author?.id ?? '';

  const threads = controller.engine.workbook.sheets.flatMap((tab) => threadsOf(tab));
  const open = threads.filter((th) => !th.comment.resolved);
  const resolved = threads.filter((th) => th.comment.resolved);

  const item = (thread: Thread) => {
    const { comment } = thread;
    const first = chat.get(comment.id)?.messages[0];
    const authorId = first?.authorId ?? comment.authorId;
    let name = first?.authorName || tc.someone;
    if (authorId === me) name = tc.you;
    const tab = controller.engine.workbook.getSheet(thread.tabId)?.name ?? '';
    const cell = comment.cell ? `${tab}!${formatA1(comment.cell.row, comment.cell.col)}` : tc.cellDeleted;
    return (
      <DropdownMenuItem
        key={comment.id}
        // A discussion whose cell was deleted has nowhere to open; its first comment still shows here.
        disabled={!comment.cell}
        className="items-start gap-2 py-2"
        onSelect={() => {
          picked.current = true;
          controller.openThread(comment.id);
        }}
      >
        <MemberAvatar userId={authorId} name={name} picture={first?.authorAvatar} className="mt-0.5 size-6 shrink-0" fallbackClassName="text-[10px] font-medium" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{cell}</span>
          </div>
          {first && <CommentBody content={first.content} names={names} className="line-clamp-2 text-xs text-muted-foreground" />}
        </div>
      </DropdownMenuItem>
    );
  };

  return (
    <TooltipGroup>
      <Tooltip>
        <DropdownMenu modal={false}>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label={tc.title}>
                <MessageSquare className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <DropdownMenuContent
            align="end"
            // Clear of the screen's edges on a phone.
            collisionPadding={8}
            className="max-h-[min(480px,var(--radix-dropdown-menu-content-available-height))] w-80 overflow-y-auto"
            onCloseAutoFocus={(e) => {
              // A discussion was picked: the keyboard goes to the grid, beside its card.
              if (!picked.current) return;
              picked.current = false;
              e.preventDefault();
              document.querySelector<HTMLTextAreaElement>('textarea[data-sheet-editor]')?.focus({ preventScroll: true });
            }}
          >
            <DropdownMenuLabel>{tc.title}</DropdownMenuLabel>
            {threads.length === 0 && <p className="px-2 pb-2 text-sm text-muted-foreground">{tc.none}</p>}
            {open.map(item)}
            {resolved.length > 0 && (
              <>
                {open.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tc.resolved}</DropdownMenuLabel>
                {resolved.map(item)}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <TooltipContent>{tc.title}</TooltipContent>
      </Tooltip>
    </TooltipGroup>
  );
}
