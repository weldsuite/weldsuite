import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Inbox } from 'lucide-react';
import { toast } from 'sonner';
import {
  CRM_SIGNAL_KINDS,
  CRM_SIGNAL_VIEWS,
  type CrmSignal,
  type CrmSignalAction,
  type CrmSignalView,
} from '@weldsuite/app-api-client/schemas/crm-signals';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { Label } from '@weldsuite/ui/components/label';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { Switch } from '@weldsuite/ui/components/switch';
import { usePermissions } from '@weldsuite/permissions/react';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { CrmSignalRowsSkeleton } from '@/app/weldcrm/skeletons';
import { CreateTaskDialog } from '@/components/tasks/create-task-dialog';
import { useObjectPanelUrlSync } from '@/components/object-panel';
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
import { Link } from '@/lib/router';
import { SignalRow } from './components/signal-row';
import { signalContact, signalCopy, signalDraft, signalTaskTitle } from './lib/signal-text';
import { snoozeUntil, type SnoozeChoice } from './lib/snooze';
import { signalPhone, useSignalCall } from './lib/use-signal-call';

/** Marks a rule among the kinds in the filter. */
const RULE_PREFIX = 'rule:';

/** The Settings back button returns here. */
function rememberSettingsReturn() {
  sessionStorage.setItem('settings-return-url', '/weldcrm/inbox');
}

/** Tomorrow, the due date a follow-up task starts with. */
function tomorrow(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

/**
 * The WeldCRM Inbox: what happened around the workspace's customers, each with
 * the step it suggests. A step opens the composer, the task form or the phone;
 * the signal is handled once the member really sent, saved or called.
 */
export default function CrmInboxPage() {
  const { t, language } = useI18n();
  const copy = signalCopy(t);
  const { can } = usePermissions();
  const [view, setView] = useState<CrmSignalView>('open');
  const [found, setFound] = useState<string | undefined>(undefined);
  const [mine, setMine] = useState(false);
  const [task, setTask] = useState<CrmSignal | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);

  // A deal opens in its panel over the Inbox.
  useObjectPanelUrlSync('/weldcrm/inbox');
  const rules = useCrmSignalRules().data ?? [];
  const options = [
    ...CRM_SIGNAL_KINDS.map((value) => ({ value: value as string, label: copy.kinds[value] })),
    ...rules.map((rule) => ({ value: `${RULE_PREFIX}${rule.id}`, label: rule.name })),
  ];
  // Someone else can delete the rule that is chosen.
  const chosen = options.some((option) => option.value === found) ? found : undefined;
  const kind = CRM_SIGNAL_KINDS.find((value) => value === chosen);
  const rule = chosen?.startsWith(RULE_PREFIX) ? chosen.slice(RULE_PREFIX.length) : undefined;
  const query = useCrmSignals({ view, kind, rule, owner: mine ? 'me' : undefined });
  const signals = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);
  const members = useWorkspaceMembers(undefined, 100);
  const memberName = (userId: string | null) => {
    const member = members.data?.data.find((candidate) => candidate.userId === userId);
    return member?.name?.trim() || member?.email || undefined;
  };

  const handle = useHandleCrmSignal();
  const compose = useComposeSafe();
  const { call, busy: calling } = useSignalCall();

  /** Saves a change, says so with an undo, and keeps the keyboard in the list the row left. */
  const save = (input: CrmSignalStep, said: string) => {
    handle.mutate(input, {
      onSuccess: () => {
        toast.success(said, {
          action:
            input.step === 'reopen'
              ? undefined
              : { label: copy.actions.undo, onClick: () => save({ id: input.id, step: 'reopen' }, copy.toast.reopened) },
        });
        if (document.activeElement === null || document.activeElement === document.body) listRef.current?.focus();
      },
      onError: (error) => toast.error(isSignalTaken(error) ? copy.toast.taken : copy.toast.failed),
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

  const snooze = (signal: CrmSignal, choice: SnoozeChoice) => {
    const until = snoozeUntil(choice);
    save(
      { id: signal.id, step: 'snooze', until: until.toISOString() },
      fillTemplate(copy.toast.snoozed, { date: formatLocalized(until, 'PP') }),
    );
  };

  const tabs: PageTab[] = CRM_SIGNAL_VIEWS.map((id) => ({ id, label: copy.views[id] }));
  const filtered = chosen !== undefined || mine;

  let content: ReactNode;
  if (query.isPending) {
    content = <CrmSignalRowsSkeleton />;
  } else if (query.isError) {
    content = <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  } else if (signals.length === 0) {
    content = (
      <div className="p-4">
        <EmptyState
          icon={Inbox}
          title={filtered ? copy.empty.filtered : copy.empty[view]}
          description={!filtered && view === 'open' ? copy.empty.openHint : undefined}
        />
      </div>
    );
  } else {
    content = (
      <>
        <ul ref={listRef} tabIndex={-1} aria-label={`${copy.title}: ${copy.views[view]}`} className="outline-none">
          {signals.map((signal) => (
            <SignalRow
              key={signal.id}
              signal={signal}
              handledByName={memberName(signal.handledBy)}
              busy={calling || (handle.isPending && handle.variables?.id === signal.id)}
              onStep={(target, action) => void takeStep(target, action)}
              onDone={(target) => acted(target, 'open')}
              onDismiss={(target) => save({ id: target.id, step: 'dismiss' }, copy.toast.dismissed)}
              onMute={(row) => save({ id: row.id, step: 'mute' }, copy.toast.muted)}
              onSnooze={snooze}
              onPutBack={(target) => save({ id: target.id, step: 'reopen' }, copy.toast.reopened)}
            />
          ))}
        </ul>
        {query.hasNextPage && (
          <div className="flex justify-center p-3">
            <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex h-full flex-col" data-testid="crm-inbox">
      <div className="space-y-3 px-4 pt-3">
        <div>
          <h1 className="text-lg font-semibold">{copy.title}</h1>
          <p className="text-sm text-muted-foreground">
            {copy.subtitle}
            {can('settings:manage') && (
              <>
                {' '}
                <Link
                  href="/settings/apps/weldcrm?tab=inbox"
                  onClick={rememberSettingsReturn}
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  {copy.rules.manage}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageTabs tabs={tabs} activeTab={view} onTabChange={(id) => setView(id as CrmSignalView)} />
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch id="crm-inbox-mine" checked={mine} onCheckedChange={setMine} />
              <Label htmlFor="crm-inbox-mine" className="text-sm font-normal">
                {copy.mine}
              </Label>
            </div>
            <FilterSelect
              value={chosen}
              onChange={setFound}
              options={options}
              allLabel={copy.allKinds}
              ariaLabel={copy.kindFilter}
            />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>

      <CreateTaskDialog
        open={taskOpen}
        onOpenChange={setTaskOpen}
        defaultTitle={task ? signalTaskTitle(task, copy, language) : ''}
        defaultDueDate={taskOpen ? tomorrow() : undefined}
        record={task ? { companyId: task.company?.id, personId: task.person?.id } : undefined}
        onTaskCreated={() => task && acted(task, 'task')}
      />
    </div>
  );
}
