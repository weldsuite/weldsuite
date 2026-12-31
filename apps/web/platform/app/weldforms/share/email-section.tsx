import { useDeferredValue, useState } from 'react';
import { BellRing, UserX } from 'lucide-react';
import { toast } from 'sonner';
import {
  FORM_INVITATION_STATUSES,
  type FormDetail,
  type FormInvitation,
  type FormInvitationStats,
  type FormInvitationStatus,
} from '@weldsuite/app-api-client/schemas/weldforms';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenuItem } from '@weldsuite/ui/components/dropdown-menu';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Progress } from '@weldsuite/ui/components/progress';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { EntityList, type ActiveFilter, type HeaderColumn } from '@/components/entity-list';
import { EmailsIllustration } from '@/components/objects/_shared/tab-empty-state';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import { useI18n } from '@/lib/i18n/provider';
import { useShiftRangeSelect, type ShiftRangeCheckboxProps } from '@/hooks/use-shift-range-select';
import {
  useFormInvitationStats,
  useFormInvitations,
  useRemindInvitations,
  useRevokeInvitation,
} from '@/hooks/queries/use-weldforms-results-queries';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { errorMessage } from '../results/form-gate';
import { InviteDialog } from './invite-dialog';

const STATUS_TONE: Record<FormInvitationStatus, SoftTone> = {
  sent: 'neutral',
  opened: 'neutral',
  started: 'warning',
  completed: 'success',
  revoked: 'danger',
};

/** The list's columns drop out by its own width, not the window's. */
const COLUMN_WIDTHS = {
  select: 'w-4 shrink-0',
  recipient: 'min-w-0 flex-1',
  status: 'shrink-0 @md:w-[90px]',
  reminders: 'hidden w-[80px] shrink-0 @2xl:block',
  sent: 'hidden w-[110px] shrink-0 @xl:block',
  activity: 'hidden w-[110px] shrink-0 @3xl:block',
} as const;

/** The most recent thing that happened on an invitation. */
export function lastActivity(invitation: FormInvitation): string | null {
  return (
    invitation.completedAt ??
    invitation.startedAt ??
    invitation.openedAt ??
    invitation.sentAt
  );
}

/** Whether an invitation can still be reminded or revoked. */
function remindable(invitation: FormInvitation): boolean {
  return invitation.status !== 'completed' && invitation.status !== 'revoked';
}

/** The status the list is filtered by; a filter still being picked has no value yet. */
function statusOf(filters: ActiveFilter[]): FormInvitationStatus | undefined {
  const value = filters.find((filter) => filter.field === 'status')?.value;
  return FORM_INVITATION_STATUSES.find((status) => status === value);
}

export function EmailSection({ form, shareable }: Readonly<{ form: FormDetail; shareable: boolean }>) {
  const { t } = useI18n();
  if (!form.permissions.send) return <InfoBanner variant="neutral">{t.weldformsResults.share.email.noPermission}</InfoBanner>;
  return <Invitations form={form} shareable={shareable} />;
}

/** How far the invited people are, then who they are. */
function Invitations({ form, shareable }: Readonly<{ form: FormDetail; shareable: boolean }>) {
  const { t, format } = useI18n();
  const te = t.weldformsResults.share.email;
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const [inviteOpen, setInviteOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [revoking, setRevoking] = useState<FormInvitation | null>(null);

  const status = statusOf(filters);
  const list = useFormInvitations(form.id, { ...(status ? { status } : {}), ...(deferredSearch ? { q: deferredSearch } : {}) });
  const stats = useFormInvitationStats(form.id);
  const remind = useRemindInvitations(form.id);
  const revoke = useRevokeInvitation(form.id);

  const { invitations } = list;
  const selectable = invitations.filter(remindable).map((invitation) => invitation.id);
  const setTicked = (ids: string[], on: boolean) =>
    setSelected((current) => (on ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id))));
  const { checkboxProps } = useShiftRangeSelect({ isSelected: (id) => selected.includes(id), setSelected: setTicked });

  async function sendReminders(invitationIds?: string[]) {
    try {
      const res = await remind.mutateAsync(invitationIds ? { invitationIds } : {});
      toast.success(format(te.remindDone, { reminded: res.data.reminded, skipped: res.data.skipped }));
      setSelected([]);
    } catch (err) {
      toast.error(errorMessage(err, te.remindFailed));
    }
  }

  async function confirmRevoke(invitation: FormInvitation) {
    try {
      await revoke.mutateAsync(invitation.id);
      toast.success(te.revokeDone);
      setTicked([invitation.id], false);
    } catch (err) {
      toast.error(errorMessage(err, te.revokeFailed));
    } finally {
      setRevoking(null);
    }
  }

  // Nobody invited yet: nothing to count, search or filter.
  const blank = !list.isLoading && invitations.length === 0 && filters.length === 0 && search === '' && deferredSearch === '';
  const invite = shareable ? { label: te.invite, onClick: () => setInviteOpen(true) } : undefined;
  const headerColumns: HeaderColumn[] = [
    { id: 'select', header: '', width: COLUMN_WIDTHS.select },
    { id: 'recipient', header: te.table.recipient, width: COLUMN_WIDTHS.recipient },
    { id: 'status', header: te.table.status, width: COLUMN_WIDTHS.status },
    { id: 'reminders', header: te.table.reminders, width: COLUMN_WIDTHS.reminders },
    { id: 'sent', header: te.table.sent, width: COLUMN_WIDTHS.sent },
    { id: 'activity', header: te.table.activity, width: COLUMN_WIDTHS.activity },
  ];

  return (
    <>
      {stats.data && stats.data.total > 0 && (
        <InvitationFigures stats={stats.data} canRemind={shareable && !remind.isPending} onRemindAll={() => void sendReminders()} />
      )}

      {list.error ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : (
        <TabListScope>
          <EntityList<FormInvitation>
            items={invitations}
            isLoading={list.isLoading}
            headerColumns={blank ? undefined : headerColumns}
            hideTopBar={blank}
            topBarClassName="px-0 md:px-0"
            mobileToolbarClassName="px-0"
            filters={[{ field: 'status', label: te.table.status, operators: ['is'], options: FORM_INVITATION_STATUSES.map((value) => ({ value, label: te.status[value] })) }]}
            maxFilters={1}
            activeFilters={filters}
            onFiltersChange={setFilters}
            searchPlaceholder={te.searchPlaceholder}
            searchFields={['email']}
            searchQuery={search}
            onSearchChange={setSearch}
            leftActionButtons={
              selected.length > 0 && (
                <>
                  <label className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
                    <Checkbox checked={selectable.every((id) => selected.includes(id)) || 'indeterminate'} onCheckedChange={(checked) => setSelected(checked === true ? selectable : [])} />
                    {te.table.selectAll}
                  </label>
                  <Button type="button" variant="outline" size="sm" disabled={remind.isPending} onClick={() => void sendReminders(selected)}>
                    <BellRing />
                    {format(te.remindSelected, { count: selected.length })}
                  </Button>
                </>
              )
            }
            createButton={invite}
            renderRow={(invitation) => (
              <InvitationRow
                key={invitation.id}
                invitation={invitation}
                selected={selected.includes(invitation.id)}
                onSelectedChange={(on) => setTicked([invitation.id], on)}
                checkboxProps={checkboxProps(invitation.id)}
                onRevoke={() => setRevoking(invitation)}
              />
            )}
            hasMore={list.hasNextPage}
            isLoadingMore={list.isFetchingNextPage}
            onLoadMore={() => void list.fetchNextPage()}
            emptyStateClassName="min-h-0 py-10"
            emptyState={{ icon: <EmailsIllustration />, title: te.emptyTitle, description: te.emptyDescription, action: invite }}
            noResultsState={{ title: te.noResultsTitle, description: te.noResultsDescription }}
          />
        </TabListScope>
      )}

      <InviteDialog formId={form.id} open={inviteOpen} onOpenChange={setInviteOpen} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={te.revokeTitle}
        description={revoking ? format(te.revokeDescription, { email: revoking.email }) : ''}
        variant="destructive"
        confirmLabel={te.revoke}
        cancelLabel={t.weldformsResults.common.cancel}
        loading={revoke.isPending}
        onConfirm={() => {
          if (revoking) void confirmRevoke(revoking);
        }}
      />
    </>
  );
}

/** The counts per stage, and how many are done with the reminder for the rest. */
function InvitationFigures({ stats, canRemind, onRemindAll }: Readonly<{ stats: FormInvitationStats; canRemind: boolean; onRemindAll: () => void }>) {
  const { t, format } = useI18n();
  const te = t.weldformsResults.share.email;
  const progress = format(te.progress, { completed: stats.completed, total: stats.total });
  const figures = ['total', 'sent', 'opened', 'started', 'completed', 'revoked'] as const;

  return (
    <div className="space-y-6 pb-3">
      <FigureRow columns="auto" className="gap-x-12 max-sm:grid max-sm:grid-cols-3 max-sm:gap-x-4" items={figures.map((key) => ({ key, label: te.stats[key], value: stats[key] }))} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-48 flex-1 space-y-1.5">
          <Progress value={(stats.completed / stats.total) * 100} aria-label={progress} />
          <p className="text-sm text-muted-foreground">{progress}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 max-w-full shrink whitespace-normal" disabled={!canRemind} onClick={onRemindAll}>
          <BellRing />
          {te.remindAll}
        </Button>
      </div>
    </div>
  );
}

function InvitationRow({
  invitation,
  selected,
  onSelectedChange,
  checkboxProps,
  onRevoke,
}: Readonly<{
  invitation: FormInvitation;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
  checkboxProps: ShiftRangeCheckboxProps;
  onRevoke: () => void;
}>) {
  const { t, format } = useI18n();
  const te = t.weldformsResults.share.email;
  const { date } = usePreferredDateTime();
  const open = remindable(invitation);
  const activity = lastActivity(invitation);
  const none = t.weldformsResults.common.noValue;

  return (
    <TabListRow
      className="@max-md:gap-2 @max-md:px-0"
      label={invitation.email}
      menuLabel={`${t.common.actions.openMenu}: ${invitation.email}`}
      menu={
        open && (
          <DropdownMenuItem onSelect={onRevoke} className="text-destructive focus:bg-destructive/10 focus:text-destructive">
            <UserX className="mr-0.5 h-4 w-4 text-destructive" />
            {te.revoke}
          </DropdownMenuItem>
        )
      }
    >
      <div className={`${COLUMN_WIDTHS.select} flex`}>
        <Checkbox aria-label={format(te.table.selectRow, { email: invitation.email })} disabled={!open} checked={selected} onCheckedChange={(checked) => onSelectedChange(checked === true)} {...checkboxProps} />
      </div>
      <p className={`${COLUMN_WIDTHS.recipient} truncate text-sm`}>
        <span className="font-medium">{invitation.name ?? invitation.email}</span>
        {invitation.name && <span className="ml-2 text-muted-foreground">{invitation.email}</span>}
      </p>
      <div className={`${COLUMN_WIDTHS.status} flex`}>
        <SoftBadge tone={STATUS_TONE[invitation.status]}>{te.status[invitation.status]}</SoftBadge>
      </div>
      <div className={`${COLUMN_WIDTHS.reminders} text-sm tabular-nums`} title={invitation.lastRemindedAt ? format(te.lastReminded, { date: date(invitation.lastRemindedAt) }) : undefined}>
        {invitation.remindersSent}
      </div>
      <div className={`${COLUMN_WIDTHS.sent} text-sm text-muted-foreground tabular-nums`}>{invitation.sentAt ? date(invitation.sentAt) : none}</div>
      <div className={`${COLUMN_WIDTHS.activity} text-sm text-muted-foreground tabular-nums`}>{activity ? date(activity) : none}</div>
    </TabListRow>
  );
}
