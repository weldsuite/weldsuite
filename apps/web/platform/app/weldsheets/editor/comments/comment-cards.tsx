import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Check, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { formatA1 } from "@weldsuite/sheets-engine";
import type { RecordCommentMessage } from "@weldsuite/app-api-client";
import { Button } from "@weldsuite/ui/components/button";
import { useI18n } from "@/lib/i18n/provider";
import {
  CARD_ACTION,
  CommentCard,
  CommentMessage,
  DraftCommentCard,
  type CommentMessageLabels,
} from "@/components/record-comments/comment-card";
import {
  CommentComposer,
  type ComposerLabels,
  type Person,
} from "@/components/record-comments/comment-parts";
import {
  useRecordComments,
  type RecordCommentsState,
} from "@/components/record-comments/use-record-comments";
import {
  addThread,
  newCommentId,
  removeThread,
  setResolved,
  threadsOf,
  type Thread,
} from "../model/comments";
import type { SheetController } from "../model/sheet-controller";

export type { Person };

type Strings = ReturnType<typeof useI18n>["t"]["weldsheets"]["comments"];

/** Typing goes back to the grid (its cell editor is its keyboard). */
function focusGrid(): void {
  document
    .querySelector<HTMLTextAreaElement>("textarea[data-sheet-editor]")
    ?.focus({ preventScroll: true });
}

/**
 * The comment card beside the active cell, as in Google Sheets: the cell's
 * thread with its replies and a reply box, or the card of a new comment
 * (Ctrl+Alt+M, the menu). The grid places it (`FloatingCommentCard`).
 *
 * The workbook says where each thread is and whether it is resolved; what is
 * said in it is a thread in the sheet's WeldChat chat (ADR CHAT-007), so a
 * comment also shows in WeldChat, and @mentions notify from there.
 */
export function CommentCards({
  controller,
  sheetId,
  people,
}: {
  controller: SheetController;
  sheetId: string;
  people: Person[];
}) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const tc = t.weldsheets.comments;
  // Every thread of the workbook, so the chat keeps them all live while the cards come and go.
  const threads = controller.engine.workbook.sheets.flatMap((tab) =>
    threadsOf(tab),
  );
  const comments = useRecordComments(
    "sheet",
    sheetId,
    threads.map((thread) => thread.comment.id),
  );
  const names = useMemo(
    () => new Map(people.map((p) => [p.id, p.name])),
    [people],
  );
  const loadFailed = comments.isError;
  useEffect(() => {
    if (loadFailed) toast.error(tc.loadFailed);
  }, [loadFailed, tc.loadFailed]);

  // A press on the grid (its cells, the cell being typed in) picks the cell's card; one anywhere else but on the card, or in a menu opened from it, lets go of it.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (
        !(e.target instanceof Element) ||
        e.target.closest(
          '[data-comment-card], [role="menu"], [data-radix-popper-content-wrapper]',
        )
      )
        return;
      if (e.target.closest('[data-sheet-grid]')) controller.repickThread();
      else controller.letGoOfThread();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [controller]);

  const draft = controller.commentDraft;
  if (draft)
    return (
      <DraftCard
        controller={controller}
        draft={draft}
        people={people}
        comments={comments}
      />
    );
  const picked = controller.pickedThread();
  if (!picked) return null;
  return (
    <ThreadCard
      key={picked.comment.id}
      controller={controller}
      thread={picked}
      people={people}
      names={names}
      comments={comments}
    />
  );
}

/** Where a comment goes: "Sales!B3". */
function cellLabel(
  controller: SheetController,
  tabId: string,
  cell: { row: number; col: number },
): string {
  return `${controller.engine.workbook.getSheet(tabId)?.name ?? ""}!${formatA1(cell.row, cell.col)}`;
}

function DraftCard({
  controller,
  draft,
  people,
  comments,
}: {
  controller: SheetController;
  draft: NonNullable<SheetController["commentDraft"]>;
  people: Person[];
  comments: RecordCommentsState;
}) {
  const { t } = useI18n();
  const tc = t.weldsheets.comments;
  const author = controller.options.author ?? { id: "", name: "" };
  const labels: ComposerLabels = {
    placeholder: tc.placeholder,
    submit: tc.comment,
    cancel: tc.cancel,
    noMatch: tc.noMatch,
  };
  const cancel = () => {
    controller.cancelComment();
    focusGrid();
  };
  const post = async (body: string) => {
    const cell = { row: draft.row, col: draft.col };
    const id = newCommentId();
    try {
      await comments.start(
        { id, label: cellLabel(controller, draft.tabId, cell) },
        body,
      );
    } catch (err) {
      toast.error(tc.failed);
      throw err;
    }
    addThread(controller, id, cell, author.id, draft.tabId);
    controller.cancelComment();
  };
  return (
    <DraftCommentCard
      me={author}
      youLabel={tc.you}
      cancelLabel={tc.cancel}
      onCancel={cancel}
    >
      <FocusOn signal={1}>
        <CommentComposer
          people={people}
          labels={labels}
          autoFocus
          onSubmit={post}
          onCancel={cancel}
          cancelButton={false}
        />
      </FocusOn>
    </DraftCommentCard>
  );
}

function ThreadCard({
  controller,
  thread,
  people,
  names,
  comments,
}: {
  controller: SheetController;
  thread: Thread;
  people: Person[];
  names: ReadonlyMap<string, string>;
  comments: RecordCommentsState;
}) {
  const { t } = useI18n();
  const tc = t.weldsheets.comments;
  const { comment } = thread;
  const me = controller.options.author?.id ?? "";
  const canComment = controller.mayComment;
  const cell = comment.cell
    ? cellLabel(controller, thread.tabId, comment.cell)
    : tc.cellDeleted;
  const messages = comments.threads.get(comment.id)?.messages ?? [];
  // A thread goes as a whole only while nobody else has said anything in it.
  const deletable =
    comment.authorId === me && messages.every((m) => m.authorId === me);
  const labels: ComposerLabels = {
    placeholder: tc.replyPlaceholder,
    submit: tc.reply,
    cancel: tc.cancel,
    noMatch: tc.noMatch,
  };
  const messageLabels = useMessageLabels(tc);

  // Ctrl+Alt+M (or the menu) on this cell: the reply box.
  const [replySignal, setReplySignal] = useState(0);
  const requested = controller.replyRequested;
  useEffect(() => {
    if (!requested) return;
    controller.replyRequested = false;
    setReplySignal((n) => n + 1);
  }, [controller, requested]);

  /** Lets go of the card, and typing goes on in the grid. */
  const letGo = () => {
    controller.letGoOfThread();
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    focusGrid();
  };

  const deleteThread = async () => {
    try {
      await comments.remove(messages.map((m) => m.id));
    } catch {
      toast.error(tc.failed);
      return;
    }
    removeThread(controller, thread);
    focusGrid();
  };
  /** A reply goes alone; the first comment goes with its thread, when it may. */
  const onDeleteOf = (m: RecordCommentMessage, first: boolean) => {
    if (!first)
      return () =>
        void comments.remove([m.id]).catch(() => toast.error(tc.failed));
    return deletable ? deleteThread : undefined;
  };

  return (
    // Escape lets go of the card and goes back to the grid (a menu opened from it closes by itself).
    <CommentCard className="shadow-md hover:shadow-md" onLetGo={letGo}>
      <div className="mb-2 flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {cell}
        </span>
        {!comment.resolved && canComment && (
          <button
            type="button"
            aria-label={tc.resolve}
            title={tc.resolve}
            className={`rounded-md p-1 text-blue-600 hover:bg-accent ${CARD_ACTION}`}
            onClick={(e) => {
              e.stopPropagation();
              // Resolved, the card goes, as in Google Sheets; picking the cell again shows it with Reopen.
              setResolved(controller, thread, true);
              letGo();
            }}
          >
            <Check className="size-4" />
          </button>
        )}
      </div>
      {messages.length === 0 && (
        <p className="text-xs italic text-muted-foreground">
          {comments.isLoading ? tc.loading : tc.missing}
        </p>
      )}
      {/* A resolved thread's messages fade; the card itself stays solid over the cells. */}
      <div className={comment.resolved ? "opacity-70" : undefined}>
        {messages.map((m, i) => (
          <CommentMessage
            key={m.id}
            className={i === 0 ? undefined : "pt-[10px]"}
            message={m}
            people={people}
            names={names}
            labels={messageLabels}
            mine={m.authorId === me}
            canEdit={m.authorId === me && canComment}
            first={i === 0}
            onDelete={onDeleteOf(m, i === 0)}
            onEdit={(body) =>
              comments.edit(m.id, body).catch((err) => {
                toast.error(tc.failed);
                throw err;
              })
            }
          />
        ))}
      </div>
      {canComment && !comment.resolved && (
        <div
          className="mt-3 border-t pt-3"
          onClick={(e) => e.stopPropagation()}
        >
          <FocusOn signal={replySignal}>
            <CommentComposer
              people={people}
              labels={labels}
              onCancel={letGo}
              cancelButton={false}
              keepTextOnEscape
              onSubmit={async (body) => {
                try {
                  await comments.reply({ id: comment.id, label: cell }, body);
                } catch (err) {
                  toast.error(tc.failed);
                  throw err;
                }
              }}
            />
          </FocusOn>
        </div>
      )}
      {comment.resolved && canComment && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2 h-7 gap-1 px-2"
          onClick={(e) => {
            e.stopPropagation();
            setResolved(controller, thread, false);
          }}
        >
          <RotateCcw className="size-3.5" />
          {tc.reopen}
        </Button>
      )}
    </CommentCard>
  );
}

function useMessageLabels(tc: Strings): CommentMessageLabels {
  return useMemo(
    () => ({
      you: tc.you,
      someone: tc.someone,
      edited: tc.edited,
      edit: tc.edit,
      delete: tc.delete,
      deleteThread: tc.deleteThread,
      composer: {
        placeholder: tc.placeholder,
        submit: tc.save,
        cancel: tc.cancel,
        noMatch: tc.noMatch,
      },
    }),
    [tc],
  );
}

/**
 * Puts the caret at the end of the box inside, each time `signal` changes
 * (not while it is 0). The grid keeps (or takes back) focus after the key or
 * the menu that asked for the box, so it focuses again once that has settled.
 */
function FocusOn({
  signal,
  children,
}: {
  signal: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!signal) return;
    const focus = (first: boolean) => {
      const el = ref.current?.querySelector("textarea");
      if (!el) return;
      if (document.activeElement !== el) el.focus();
      else if (!first) return;
      el.setSelectionRange(el.value.length, el.value.length);
    };
    focus(true);
    const frame = requestAnimationFrame(() => focus(false));
    return () => cancelAnimationFrame(frame);
  }, [signal]);
  return <div ref={ref}>{children}</div>;
}
