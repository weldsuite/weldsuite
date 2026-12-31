/** What a page shows around its text: its icon, who keeps it, what the assistant asks about it, and the pages under it. */
import { useMemo, useState } from 'react';
import { ArrowRight, CircleHelp, FileText, SmilePlus, Star } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { EmojiPicker } from '@/app/weldchat/components/emoji-picker';
import { fill } from '@/components/weldagent/visuals/fill';
import { useKnowQuestions } from '@/hooks/queries/use-know-assistant-queries';
import {
  useAddKnowledgeFavorite,
  useKnowledgeFavorites,
  useRemoveKnowledgeFavorite,
  type KnowledgePage,
  type KnowledgePageTreeNode,
  type KnowledgeSpace,
} from '@/hooks/queries/use-knowledge-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useColleagues, useKnowFormat } from '../assistant/format';

/** The page's emoji. Who may write the page changes it by clicking; without one there is a quiet button to add it. */
export function PageIcon({ icon, canEdit, onChange }: Readonly<{ icon: string; canEdit: boolean; onChange: (icon: string | null) => void }>) {
  const copy = useI18n().t.weldknow.page;
  const [open, setOpen] = useState(false);
  if (!canEdit) return icon ? <span className="mb-2 block text-5xl leading-tight">{icon}</span> : null;
  const pick = (next: string | null) => {
    setOpen(false);
    onChange(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {icon ? (
          <button
            type="button"
            aria-label={copy.changeIcon}
            className="-ml-2 mb-2 rounded-lg px-2 py-1 text-5xl leading-tight transition-colors hover:bg-accent focus-visible:bg-accent"
          >
            {icon}
          </button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 mb-1 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/head:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <SmilePlus aria-hidden="true" />
            {copy.addIcon}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <EmojiPicker onSelect={pick} />
        {icon ? (
          <div className="border-t p-1.5">
            <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => pick(null)}>
              {copy.removeIcon}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** Where the page lives, when it last changed and by whom. */
export function PageByline({ page, space }: Readonly<{ page: KnowledgePage; space?: KnowledgeSpace }>) {
  const { t } = useI18n();
  const copy = t.weldknow;
  const { day } = useKnowFormat();
  const colleagues = useColleagues();
  const editor = page.lastEditedBy ?? page.createdBy;
  const place = space?.kind === 'personal' ? copy.space.privateSpaceName : space?.name;
  const changed = colleagues.knows(editor)
    ? fill(copy.page.changedBy, { date: day(page.updatedAt), name: colleagues.name(editor) })
    : fill(copy.page.changedOn, { date: day(page.updatedAt) });
  return <p className="mb-6 text-[13px] text-muted-foreground">{[place, changed].filter(Boolean).join(' · ')}</p>;
}

/** The star in the page's bar: on the sidebar's favorites or off them. */
export function PageStar({ pageId }: Readonly<{ pageId: string }>) {
  const copy = useI18n().t.weldknow;
  const { data } = useKnowledgeFavorites();
  const add = useAddKnowledgeFavorite();
  const remove = useRemoveKnowledgeFavorite();
  const starred = !!data?.data.some((favorite) => favorite.pageId === pageId);
  const label = starred ? copy.sidebar.removeFromFavorites : copy.sidebar.addToFavorites;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-7 w-7"
      aria-label={label}
      title={label}
      aria-pressed={starred}
      disabled={add.isPending || remove.isPending}
      onClick={() => (starred ? remove : add).mutate(pageId, { onError: () => toast.error(copy.page.favoriteError) })}
    >
      <Star className={cn('h-4 w-4', starred && 'fill-yellow-400 text-yellow-400')} />
    </Button>
  );
}

/** A question the assistant has about this very page: one line, with the way to it. */
export function PageQuestion({ pageId }: Readonly<{ pageId: string }>) {
  const copy = useI18n().t.weldknow.page;
  const question = useKnowQuestions().data?.find((item) => item.edits.some((edit) => edit.pageId === pageId));
  if (!question) return null;
  return (
    <Link
      href={`/weldknow/questions?question=${question.id}`}
      className="group mb-6 flex items-center gap-3 rounded-2xl bg-agent-soft px-4 py-3 text-sm"
    >
      <CircleHelp className="size-[18px] shrink-0 text-agent-ink" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{question.text}</span>
        <span className="block text-[13px] text-muted-foreground">{copy.questionHint}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
    </Link>
  );
}

/** The pages right under this one, at the end of its text. */
export function SubPages({ pageId, nodes }: Readonly<{ pageId: string; nodes: readonly KnowledgePageTreeNode[] }>) {
  const copy = useI18n().t.weldknow;
  const children = useMemo(
    () => nodes.filter((node) => node.parentId === pageId).sort((a, b) => a.position - b.position),
    [nodes, pageId],
  );
  if (children.length === 0) return null;
  return (
    <nav aria-label={copy.page.subPages} className="mt-10 border-t pt-6">
      <h2 className="mb-2 text-sm font-medium">{copy.page.subPages}</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {children.map((child) => (
          <li key={child.id}>
            <Link href={`/weldknow/page/${child.id}`} className="flex items-center gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm hover:bg-accent/50">
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-base leading-none text-muted-foreground">
                {child.icon || <FileText className="size-4" />}
              </span>
              <span className="min-w-0 truncate font-medium">{child.title || copy.sidebar.untitled}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
