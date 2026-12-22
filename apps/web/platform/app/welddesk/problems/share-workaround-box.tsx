import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Loader2, Reply, StickyNote, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  useShareDeskProblemWorkaround,
  type DeskProblem,
  type DeskProblemShareVisibility,
} from '@/hooks/queries/use-desk-problem-queries';
import { deskLinkErrorMessage, deskLinkRefusal } from '@/hooks/queries/use-desk-link-queries';

const VISIBILITIES: readonly DeskProblemShareVisibility[] = ['note', 'reply'];
const VISIBILITY_ICON: Record<DeskProblemShareVisibility, typeof StickyNote> = { note: StickyNote, reply: Reply };

interface ShareWorkaroundBoxProps {
  problem: DeskProblem;
  /** What the box starts with: the workaround as it stands in the pane, saved or not. */
  initialText: string;
  me: { id: string | null; name: string };
  onClose: () => void;
}

/**
 * "Share workaround with linked tickets" as WeldMail's reply box, in the place
 * of the action bar: an internal note or a reply as its mode, the text, how
 * many open tickets get it and the Share button (Ctrl+Enter).
 */
export function ShareWorkaroundBox({ problem, initialText, me, onClose }: Readonly<ShareWorkaroundBoxProps>) {
  const t = getTranslations('deskProblems');
  const share = useShareDeskProblemWorkaround();
  const [visibility, setVisibility] = useState<DeskProblemShareVisibility>('note');
  const [text, setText] = useState(initialText);
  const recipients = problem.openIncidentCount;
  const ModeIcon = VISIBILITY_ICON[visibility];
  const modeLabel = { note: t.share.note, reply: t.share.reply };
  const modeHint = { note: t.share.noteHint, reply: t.share.replyHint };
  const canSend = recipients > 0 && text.trim() !== '' && !share.isPending;

  let recipientsText = t.share.recipients.replace('{count}', String(recipients));
  if (recipients === 1) recipientsText = t.share.recipientsOne;
  if (recipients === 0) recipientsText = t.share.recipientsNone;

  const send = () => {
    if (!canSend) return;
    share.mutate(
      { id: problem.id, body: text.trim(), visibility },
      {
        onSuccess: (res) => {
          const { delivered, skipped } = res.data;
          const done = (visibility === 'note' ? t.share.sharedNote : t.share.sharedReply).replace('{count}', String(delivered));
          toast.success(done);
          if (skipped > 0) toast.warning(t.share.skipped.replace('{count}', String(skipped)));
          onClose();
        },
        onError: (err) => {
          const reason = deskLinkRefusal(err);
          const known = reason ? (t.refusals as Record<string, string>)[reason] : undefined;
          toast.error(known ?? deskLinkErrorMessage(err) ?? t.share.failed);
        },
      },
    );
  };

  return (
    <div
      className="flex flex-shrink-0 items-start gap-3 border-t border-gray-200 bg-white px-3 py-3 dark:border-border dark:bg-background md:px-4"
      data-testid="desk-problem-share"
    >
      <MemberAvatar
        userId={me.id ?? undefined}
        name={me.name}
        className="size-7 flex-shrink-0"
        fallbackClassName="text-white text-sm font-medium"
        fallbackStyle={{ backgroundColor: getAvatarColor(me.name) }}
        alt={me.name}
      />
      <form
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-sm has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-[3px] has-[textarea:focus-visible]:ring-ring/50"
        aria-label={t.share.title}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        noValidate
      >
        <div className="flex items-center gap-2 py-1.5 pl-2 pr-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" type="button" className="h-8 gap-1.5" data-testid="desk-problem-share-mode">
                <ModeIcon className="size-4" aria-hidden />
                <span className="text-sm">{modeLabel[visibility]}</span>
                <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              <DropdownMenuRadioGroup value={visibility} onValueChange={(value) => setVisibility(value as DeskProblemShareVisibility)}>
                {VISIBILITIES.map((candidate) => {
                  const Icon = VISIBILITY_ICON[candidate];
                  return (
                    <DropdownMenuRadioItem key={candidate} value={candidate} className="items-start">
                      <Icon className="mt-0.5" aria-hidden />
                      <span className="min-w-0">
                        <span className="block">{modeLabel[candidate]}</span>
                        <span className="block text-xs text-muted-foreground">{modeHint[candidate]}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:block">{modeHint[visibility]}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto size-7 flex-shrink-0 text-muted-foreground"
            onClick={onClose}
            title={t.share.cancel}
            aria-label={t.share.cancel}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <label htmlFor="desk-share-text" className="sr-only">
          {t.share.textLabel}
        </label>
        {/* The box around it shows the focus ring: the borderless field itself has none. */}
        <Textarea
          id="desk-share-text"
          autoFocus
          value={text}
          maxLength={20_000}
          placeholder={t.share.textPlaceholder}
          className="min-h-28 max-h-[40vh] resize-none rounded-none border-0 bg-transparent px-4 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Ctrl+Enter (Cmd+Enter on a Mac) shares, as WeldMail sends.
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          aria-describedby="desk-share-recipients"
        />
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <p
            id="desk-share-recipients"
            className={cn('min-w-0 text-xs', recipients === 0 ? 'text-amber-600 dark:text-amber-500' : 'text-muted-foreground')}
          >
            {recipientsText}
          </p>
          <Button
            type="submit"
            size="sm"
            className="ml-1 flex-shrink-0 !px-3"
            disabled={!canSend}
            title="Ctrl+Enter" // i18n-ignore: keyboard shortcut
            data-testid="desk-problem-share-send"
          >
            {share.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {t.share.submit}
          </Button>
        </div>
      </form>
    </div>
  );
}
