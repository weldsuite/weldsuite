import { useMemo, useState, useSyncExternalStore } from 'react';
import { Check, MoreVertical, Plus, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import type { CommentNode } from '@weldsuite/slides-engine';
import type { RecordCommentMessage } from '@weldsuite/app-api-client';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { RecordChatPanelBar } from '@/app/weldchat/components/record-chat-panel-bar';
import { CommentAuthorAvatar, CommentBody, CommentComposer, type ComposerLabels, type Person } from '@/components/record-comments/comment-parts';
import { fromChatContent } from '@/components/record-comments/mentions';
import { useRecordComments, type RecordCommentsState } from '@/components/record-comments/use-record-comments';
import type { SlidesController } from './model/slides-controller';
import { PanelShell } from './panels/panel-ui';

export type { Person };

/**
 * The comments of the deck, slide by slide. The deck holds where each thread
 * sits (a comment node on a slide, optionally on an element) and whether it is
 * resolved; what is said in it is a thread in the deck's WeldChat chat (ADR
 * CHAT-007), so it also shows in WeldChat and @mentions notify from there.
 */
export function CommentsPanel({ controller: ctl, deckId, people }: { controller: SlidesController; deckId: string; people: Person[] }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const tc = t.weldslides.comments;
  const nodes = ctl.allComments();
  const comments = useRecordComments(
    'presentation',
    deckId,
    nodes.map((n) => n.thread),
  );
  const [showResolved, setShowResolved] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const canComment = ctl.commentsAvailable && ctl.canComment;
  const visible = nodes.filter((n) => showResolved || !n.resolved);
  const labels: ComposerLabels = { placeholder: tc.commentPlaceholder, submit: tc.post, cancel: t.common.actions.cancel, noMatch: tc.mentionNoMatch };

  const post = async (body: string) => {
    const thread = draft;
    if (!thread) return;
    try {
      await comments.start({ id: thread }, body);
    } catch (err) {
      toast.error(tc.failed);
      throw err;
    }
    ctl.addComment(thread);
    setDraft(null);
  };

  const slideNumber = (slideId: string) => ctl.slides().findIndex((s) => s.id === slideId) + 1;

  return (
    <PanelShell title={tc.title} controller={ctl} width="w-80">
      {ctl.slide && (
        <RecordChatPanelBar entityType="presentation" entityId={deckId} channelId={comments.channelId} />
      )}
      <div className="flex items-center gap-2">
        {canComment && (
          <Button size="sm" variant="outline" className="h-8 gap-1" disabled={draft !== null || !ctl.slide} onClick={() => setDraft(crypto.randomUUID())}>
            <Plus className="size-3.5" />
            {ctl.single ? tc.commentOnSelection : tc.commentOnSlide}
          </Button>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
          {tc.showResolved}
        </label>
      </div>
      {comments.isError && <p className="text-sm text-destructive">{tc.loadFailed}</p>}
      {draft && canComment && (
        <div className="rounded-lg border bg-card p-3 shadow-sm">
          <CommentComposer people={people} labels={labels} autoFocus onSubmit={post} onCancel={() => setDraft(null)} />
        </div>
      )}
      {!draft && visible.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{tc.empty}</p>}
      <ul className="flex flex-col gap-3">
        {visible.map((node) => (
          <li key={node.id}>
            <ThreadCard
              controller={ctl}
              node={node}
              label={format(tc.onSlide, { number: slideNumber(node.slide) })}
              people={people}
              names={names}
              comments={comments}
              canComment={canComment}
            />
          </li>
        ))}
      </ul>
    </PanelShell>
  );
}

function ThreadCard({
  controller: ctl,
  node,
  label,
  people,
  names,
  comments,
  canComment,
}: {
  controller: SlidesController;
  node: CommentNode;
  label: string;
  people: Person[];
  names: ReadonlyMap<string, string>;
  comments: RecordCommentsState;
  canComment: boolean;
}) {
  const { t } = useI18n();
  const tc = t.weldslides.comments;
  const me = ctl.options.userId;
  const messages = comments.threads.get(node.thread)?.messages ?? [];
  const [replying, setReplying] = useState(false);
  const open = ctl.slideId === node.slide;
  const deletable = node.createdBy === me && messages.every((m) => m.authorId === me);
  const replyLabels: ComposerLabels = { placeholder: tc.replyPlaceholder, submit: tc.reply, cancel: t.common.actions.cancel, noMatch: tc.mentionNoMatch };

  const deleteThread = async () => {
    try {
      await comments.remove(messages.map((m) => m.id));
    } catch {
      toast.error(tc.failed);
      return;
    }
    ctl.deleteComment(node.id);
  };

  return (
    <div className={`rounded-lg border bg-card p-3 text-sm shadow-sm ${open ? 'border-primary/60' : ''} ${node.resolved ? 'opacity-70' : ''}`}>
      <div className="mb-2 flex items-center gap-1">
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left text-xs text-muted-foreground hover:underline"
          onClick={() => {
            ctl.goToSlide(node.slide);
            if (node.target && ctl.p.get(node.target, 'element')) ctl.select([node.target]);
          }}
        >
          {label}
        </button>
        {!node.resolved && canComment && (
          <button type="button" aria-label={tc.resolve} title={tc.resolve} className="rounded p-1 text-primary hover:bg-accent" onClick={() => ctl.setCommentResolved(node.id, true)}>
            <Check className="size-4" />
          </button>
        )}
      </div>
      {messages.length === 0 && <p className="text-xs italic text-muted-foreground">{comments.isLoading ? tc.loading : tc.missing}</p>}
      {messages.map((m, i) => (
        <div key={m.id} className={i > 0 ? 'mt-3 border-t pt-3' : ''}>
          <CommentEntry
            message={m}
            people={people}
            names={names}
            own={m.authorId === me && canComment}
            first={i === 0}
            onDelete={i === 0 ? (deletable ? deleteThread : undefined) : () => void comments.remove([m.id]).catch(() => toast.error(tc.failed))}
            onEdit={(body) =>
              comments.edit(m.id, body).catch((err) => {
                toast.error(tc.failed);
                throw err;
              })
            }
          />
        </div>
      ))}
      {canComment && !node.resolved && messages.length > 0 && (
        <div className="mt-3 border-t pt-3">
          {replying ? (
            <CommentComposer
              people={people}
              labels={replyLabels}
              autoFocus
              onCancel={() => setReplying(false)}
              onSubmit={async (body) => {
                try {
                  await comments.reply({ id: node.thread }, body);
                } catch (err) {
                  toast.error(tc.failed);
                  throw err;
                }
                setReplying(false);
              }}
            />
          ) : (
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setReplying(true)}>
              {tc.reply}
            </Button>
          )}
        </div>
      )}
      {node.resolved && canComment && (
        <Button size="sm" variant="ghost" className="mt-2 h-7 gap-1 px-2" onClick={() => ctl.setCommentResolved(node.id, false)}>
          <RotateCcw className="size-3.5" />
          {tc.reopen}
        </Button>
      )}
    </div>
  );
}

/** One message of a thread; `first`: the thread's first comment, which deletes the thread. */
function CommentEntry({
  message,
  people,
  names,
  own,
  first,
  onDelete,
  onEdit,
}: {
  message: RecordCommentMessage;
  people: Person[];
  names: ReadonlyMap<string, string>;
  own: boolean;
  first: boolean;
  onDelete?: () => void;
  onEdit: (body: string) => Promise<unknown>;
}) {
  const { t, language } = useI18n();
  const tc = t.weldslides.comments;
  const [editing, setEditing] = useState(false);
  const labels: ComposerLabels = { placeholder: tc.commentPlaceholder, submit: tc.save, cancel: t.common.actions.cancel, noMatch: tc.mentionNoMatch };
  const when = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.createdAt));
  return (
    <div>
      <div className="flex items-start gap-2">
        <CommentAuthorAvatar message={message} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{own ? tc.you : message.authorName || tc.someone}</div>
          <div className="text-xs text-muted-foreground">
            {when}
            {message.isEdited ? ` · ${tc.edited}` : ''}
          </div>
        </div>
        {own && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={tc.edit} className="rounded p-1 hover:bg-accent">
                <MoreVertical className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditing(true)}>{tc.edit}</DropdownMenuItem>
              {onDelete && <DropdownMenuItem onSelect={onDelete}>{first ? tc.deleteThread : tc.delete}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {editing ? (
        <div className="mt-2">
          <CommentComposer
            people={people}
            labels={labels}
            initial={fromChatContent(message.content)}
            autoFocus
            onSubmit={async (body) => {
              await onEdit(body);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <div className="mt-1.5">
          <CommentBody content={message.content} names={names} />
        </div>
      )}
    </div>
  );
}
