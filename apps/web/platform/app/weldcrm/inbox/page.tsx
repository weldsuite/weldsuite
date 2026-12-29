import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  CRM_SIGNAL_VIEWS,
  type CrmSignal,
  type CrmSignalAction,
  type CrmSignalView,
} from '@weldsuite/app-api-client/schemas/crm-signals';
import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { ConversationList, LoadMoreSentinel } from '@/components/shared/conversation-list';
import { useComposeSafe } from '@/contexts/compose-context';
import {
  isSignalTaken,
  useCrmSignalRules,
  useCrmSignals,
  useHandleCrmSignal,
  type CrmSignalStep,
} from '@/hooks/queries/use-crm-signals-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-settings-queries';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter, useSearchParams } from '@/lib/router';
import { FollowUpTaskDialog } from './components/follow-up-task-dialog';
import { InboxFilter } from './components/inbox-filter';
import { NoSignalSelected, type NoSignalState } from './components/no-signal-selected';
import { SignalContextMenu } from './components/signal-menu';
import { SignalPage } from './components/signal-page';
import { signalToConversationItem } from './lib/conversation-items';
import { countInboxFilters, foundOptions, foundQuery, NO_INBOX_FILTER } from './lib/inbox-filter';
import { hasSignalMenu, type SignalActions } from './lib/signal-steps';
import { signalContact, signalCopy, signalDraft, signalSourcePath } from './lib/signal-text';
import { snoozeUntil } from './lib/snooze';
import { useOpenSignal } from './lib/use-open-signal';
import { signalPhone, useSignalCall } from './lib/use-signal-call';

/** The Inbox on a view, with a signal opened: both are in the address, so a reload and Back keep them. */
function inboxHref(view: CrmSignalView, signalId?: string): string {
  const params = new URLSearchParams();
  if (view !== 'open') params.set('view', view);
  if (signalId) params.set('signal', signalId);
  const search = params.toString();
  return search ? `/weldcrm/inbox?${search}` : '/weldcrm/inbox';
}

/**
 * The WeldCRM Inbox, laid out like WeldMail's: the signals on the left, the
 * open one on a page next to them (`?signal=<id>`), with the step it suggests.
 * A step opens the composer, the task form or the phone; the signal is handled
 * once the member really sent, saved or called.
 */
export default function CrmInboxPage() {
  const { t, language } = useI18n();
  const copy = signalCopy(t);
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = CRM_SIGNAL_VIEWS.find((name) => name === searchParams.get('view')) ?? 'open';
  const signalId = searchParams.get('signal') ?? undefined;
  const [filter, setFilter] = useState(NO_INBOX_FILTER);
  const [task, setTask] = useState<CrmSignal | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // A deal opens in its panel over the Inbox.
  useObjectPanelUrlSync('/weldcrm/inbox');
  const options = foundOptions(copy, useCrmSignalRules().data ?? []);
  // Someone else can delete the rule that is chosen.
  const applied = { ...filter, found: options.some((option) => option.value === filter.found) ? filter.found : undefined };
  const query = useCrmSignals({ view, ...foundQuery(applied.found), owner: applied.mine ? 'me' : undefined });
  const { fetchNextPage } = query;
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const { signals, selected, looking, missing } = useOpenSignal(query, signalId);
  const members = useWorkspaceMembers(undefined, 100);
  const memberName = (userId: string | null) => {
    const member = members.data?.data.find((candidate) => candidate.userId === userId);
    return member?.name?.trim() || member?.email || undefined;
  };

  // An email, a call or a save can end long after it began: what is open by then counts, not what was.
  const address = inboxHref(view, signalId);
  const current = useRef(address);
  useEffect(() => {
    current.current = address;
  }, [address]);
  // Whether Back leads to the list: opening a signal from it adds an entry, going from one to the next does not.
  const listBehind = useRef(false);

  const open = (id: string) => {
    if (signalId) {
      router.replace(inboxHref(view, id));
    } else {
      listBehind.current = true;
      router.push(inboxHref(view, id));
    }
  };
  const close = () => {
    if (listBehind.current) {
      listBehind.current = false;
      router.back();
    } else {
      router.replace(inboxHref(view));
    }
  };
  const changeView = (next: CrmSignalView) => {
    listBehind.current = false;
    router.replace(inboxHref(next));
  };
  /** Opens the signal below this one, else the one above, as WeldMail does after archiving; returns where that led. */
  const openNext = (id: string): string => {
    const index = signals.findIndex((signal) => signal.id === id);
    const next = signals[index + 1] ?? signals[index - 1];
    if (next) router.replace(inboxHref(view, next.id));
    else close();
    return inboxHref(view, next?.id);
  };

  const handle = useHandleCrmSignal();
  const compose = useComposeSafe();
  const { call, busy: calling } = useSignalCall();

  /** Saves a change, says so with an undo, and goes on to the next signal when this one was open. */
  const save = (input: CrmSignalStep, said: string) => {
    const from = inboxHref(view, input.id);
    const movedTo = current.current === from ? openNext(input.id) : undefined;
    handle.mutate(input, {
      onSuccess: () => {
        toast.success(said, {
          action:
            input.step === 'reopen'
              ? undefined
              : { label: copy.actions.undo, onClick: () => save({ id: input.id, step: 'reopen' }, copy.toast.reopened) },
        });
        // Keeps the keyboard here when the row or page that had it is gone.
        if (document.activeElement === null || document.activeElement === document.body) rootRef.current?.focus();
      },
      onError: (error) => {
        const taken = isSignalTaken(error);
        toast.error(taken ? copy.toast.taken : copy.toast.failed);
        // Back to it, unless the member has moved on by themselves.
        if (movedTo && !taken && [from, movedTo].includes(current.current)) router.replace(from);
      },
    });
  };
  const acted = (signal: CrmSignal, action: CrmSignalAction) => save({ id: signal.id, step: 'act', action }, copy.toast.acted);

  const email = (signal: CrmSignal) => {
    const to = signalContact(signal, 'email');
    if (!to) return;
    const draft = signalDraft(signal, copy, language);
    if (compose) {
      compose.openCompose({ to, subject: draft.subject, body: draft.html, onSent: () => acted(signal, 'email') });
      return;
    }
    // Without WeldMail the device's mail app opens; only the member knows whether it was sent.
    window.location.href = `mailto:${to}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.text)}`;
  };

  const takeStep = async (signal: CrmSignal, action: Exclude<CrmSignalAction, 'open'>) => {
    if (action === 'email') {
      email(signal);
    } else if (action === 'task') {
      setTask(signal);
      setTaskOpen(true);
    } else {
      const phone = signalPhone(signal);
      if (phone && (await call(phone))) acted(signal, 'call');
    }
  };

  const actions: SignalActions = {
    onStep: (signal, action) => void takeStep(signal, action),
    onDone: (signal) => acted(signal, 'open'),
    onDismiss: (signal) => save({ id: signal.id, step: 'dismiss' }, copy.toast.dismissed),
    onMute: (signal) => save({ id: signal.id, step: 'mute' }, copy.toast.muted),
    onSnooze: (signal, choice) => {
      const until = snoozeUntil(choice);
      save(
        { id: signal.id, step: 'snooze', until: until.toISOString() },
        fillTemplate(copy.toast.snoozed, { date: formatLocalized(until, 'PP') }),
      );
    },
    onPutBack: (signal) => save({ id: signal.id, step: 'reopen' }, copy.toast.reopened),
    sourceHref: (signal) => signalSourcePath(signal, address),
  };

  const filtered = countInboxFilters(applied) > 0;
  const everythingToDo = view === 'open' && !filtered;
  let emptyState: NoSignalState = missing ? 'missing' : 'select';
  if (everythingToDo && query.isSuccess && signals.length === 0) emptyState = 'empty';

  const list = (
    <ConversationList
      items={signals.map((signal) => signalToConversationItem(signal, copy, language, memberName(signal.handledBy)))}
      selectedId={selected?.id}
      getItemUrl={(item) => inboxHref(view, item.id)}
      onItemClick={(item) => open(item.id)}
      avatarInitials={1}
      hideUnreadCount
      hideUnreadDot
      filterContent={<InboxFilter value={applied} options={options} onChange={setFilter} />}
      action={
        <Select value={view} onValueChange={(next) => changeView(next as CrmSignalView)}>
          <SelectTrigger size="sm" aria-label={copy.title} className="h-8 w-auto flex-shrink-0 shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {CRM_SIGNAL_VIEWS.map((name) => (
              <SelectItem key={name} value={name}>
                {copy.views[name]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      contextMenuItems={(item) => {
        const signal = signals.find((candidate) => candidate.id === item.id);
        return signal && hasSignalMenu(signal) ? <SignalContextMenu signal={signal} actions={actions} /> : undefined;
      }}
      isLoading={query.isPending}
      error={query.isError && signals.length === 0 ? t.common.labels.loadError : null}
      errorTitle={copy.loadFailed}
      onRetry={() => void query.refetch()}
      emptyMessage={filtered ? copy.empty.filtered : copy.empty[view]}
      footer={
        query.hasNextPage ? (
          <LoadMoreSentinel label={copy.loadingMore} isLoadingMore={query.isFetchingNextPage} onLoadMore={loadMore} />
        ) : null
      }
    />
  );

  return (
    <div ref={rootRef} tabIndex={-1} className="h-full outline-none" data-testid="crm-inbox">
      <h1 className="sr-only">{copy.title}</h1>
      <ListDetailLayout list={list} isDetailSelected={Boolean(selected)}>
        {selected && (
          <SignalPage
            signal={selected}
            actions={actions}
            handledByName={memberName(selected.handledBy)}
            busy={calling || (handle.isPending && handle.variables?.id === selected.id)}
            onClose={close}
          />
        )}
        {!selected && !looking && (
          <NoSignalSelected
            state={emptyState}
            waiting={everythingToDo ? query.data?.pages[0]?.pagination?.totalCount : undefined}
          />
        )}
      </ListDetailLayout>

      <FollowUpTaskDialog signal={task} open={taskOpen} onOpenChange={setTaskOpen} onCreated={(signal) => acted(signal, 'task')} />
    </div>
  );
}
