import Link from '@/components/link';
import { useId } from 'react';
import { ArrowLeft, Building2, Crown } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardFooter } from '@weldsuite/ui/components/card';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { formatCents, formatDay, statusLabel, statusTone } from '@/lib/billing-format';
import { adminCopy, fill } from '@/lib/i18n';
import { SEAT_PRICE_CURRENCY } from '@/lib/seat-price';
import {
  isManagerRole,
  membershipRoleLabel,
  membershipStats,
  seatPriceView,
  userDisplayName,
  userInitials,
  type UserDetail as UserDetailRow,
  type UserMembershipRow,
  type UserWorkspace,
} from '@/lib/users';
import { cn } from '@/lib/utils';
import { DotBadge, formatDate } from '../../workspaces/workspace-presentation';

export function UserDetail({
  user,
  memberships,
  renderActions,
}: Readonly<{
  user: UserDetailRow;
  memberships: UserMembershipRow[];
  /** The buttons in a workspace card's footer; the footer is left out when this returns nothing. */
  renderActions?: (membership: UserMembershipRow) => React.ReactNode;
}>) {
  const t = adminCopy().users;
  const headingId = useId();
  const name = userDisplayName(user);
  const stats = membershipStats(memberships);

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2 mb-2 text-muted-foreground">
            <Link href="/users">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              {t.allUsers}
            </Link>
          </Button>

          <PageHeading
            title={
              <span className="flex items-center gap-3">
                <Avatar className="h-9 w-9">
                  <AvatarImage src={user.imageUrl ?? undefined} alt="" />
                  <AvatarFallback className="text-xs">{userInitials(user)}</AvatarFallback>
                </Avatar>
                {name}
              </span>
            }
            description={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {name !== user.email && (
                  <>
                    <span className="text-xs">{user.email}</span>
                    <span aria-hidden>·</span>
                  </>
                )}
                <span className="font-mono text-xs">{user.id}</span>
                <span aria-hidden>·</span>
                <span className="text-xs">{fill(t.created, { date: formatDate(user.createdAt, false) })}</span>
                {user.jobTitle && (
                  <>
                    <span aria-hidden>·</span>
                    <span className="text-xs">{user.jobTitle}</span>
                  </>
                )}
              </span>
            }
            actions={
              <Badge variant={user.isActive ? 'success' : 'secondary'}>
                {user.isActive ? t.states.active : t.states.deactivated}
              </Badge>
            }
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <StatCard label={t.detailStats.workspaces} value={stats.workspaces} />
          <StatCard label={t.detailStats.manages} value={stats.manages} />
          <StatCard label={t.detailStats.pending} value={stats.pending} />
        </div>

        <section aria-labelledby={headingId} className="space-y-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden />
            <h2 id={headingId} className="text-sm font-medium">
              {t.workspacesHeading}
              <span className="ml-1.5 text-muted-foreground tabular-nums">({memberships.length})</span>
            </h2>
          </div>

          {memberships.length === 0 ? (
            <Card className="py-10">
              <CardContent className="px-4 text-center text-sm text-muted-foreground">{t.noMemberships}</CardContent>
            </Card>
          ) : (
            <ul className="space-y-3">
              {memberships.map((membership) => (
                <li key={membership.membershipId}>
                  <MembershipCard membership={membership} actions={renderActions?.(membership)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </PageBody>
    </PageContent>
  );
}

/** One membership: the workspace, the user's role in it, and the workspace's plan and billing. */
function MembershipCard({
  membership: m,
  actions,
}: Readonly<{
  membership: UserMembershipRow;
  actions?: React.ReactNode;
}>) {
  const copy = adminCopy();
  const t = copy.users;
  const w = m.workspace;
  const deleted = w.deletionState === 'deleted';
  const comped = w.comp !== null;
  const status = comped ? 'comped' : w.subscriptionStatus;
  const price = seatPriceView(w);
  const interval = w.subscriptionCycle === 'yearly' ? copy.subscription.intervalYear : copy.subscription.intervalMonth;
  const since = memberSince(m);

  return (
    <Card className={cn('gap-4 py-4', deleted && 'bg-muted/30')}>
      <CardContent className="space-y-4 px-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <Link
                href={`/workspaces/${w.workspaceId}`}
                className={cn('truncate text-sm font-medium hover:underline', deleted && 'text-muted-foreground')}
              >
                {w.name}
              </Link>
              <span className="font-mono text-xs text-muted-foreground">{w.slug}</span>
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 text-sm text-foreground">
                {isManagerRole(m.role) && <Crown className="h-3.5 w-3.5 text-amber-500" aria-hidden />}
                {membershipRoleLabel(m.role, t.roles)}
              </span>
              <Badge variant={m.status === 'ACTIVE' ? 'success' : 'warning'}>
                {m.status === 'ACTIVE' ? copy.workspaces.memberStatuses.active : copy.workspaces.memberStatuses.pending}
              </Badge>
              {since && <span>{since}</span>}
            </div>
          </div>
          <DeletionState workspace={w} />
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
          <Field label={copy.subscription.plan}>{w.planName ?? copy.subscription.noPlan}</Field>
          <Field label={copy.subscription.cycle}>{cycleLabel(w.subscriptionCycle)}</Field>
          <Field label={copy.subscription.seats}>
            <span className="tabular-nums">{w.purchasedSeats}</span>
          </Field>
          <Field label={copy.subscription.title}>
            <Badge variant={comped ? 'success' : statusTone(status)}>{statusLabel(copy, status)}</Badge>
            {w.comp && (
              <div className="mt-1 text-xs text-muted-foreground">
                {w.comp.endsAt ? fill(copy.comp.endsOn, { date: formatDay(w.comp.endsAt) }) : copy.comp.noEnd}
              </div>
            )}
            {w.pastDueSince && (
              <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                {fill(copy.mollieBilling.pastDue.since, { date: formatDay(w.pastDueSince) })}
              </div>
            )}
          </Field>
          <Field label={copy.mollieBilling.rows.seatPrice}>
            {price ? (
              <>
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span className="tabular-nums">
                    {fill(copy.subscription.pricePerSeat, {
                      amount: formatCents(price.amount, price.currency),
                      interval,
                    })}
                  </span>
                  {price.custom && <Badge variant="warning">{t.custom}</Badge>}
                </span>
                {price.custom && w.listPrice !== null && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    {fill(t.listPrice, { amount: formatCents(w.listPrice, SEAT_PRICE_CURRENCY) })}
                  </div>
                )}
              </>
            ) : (
              '—'
            )}
          </Field>
          <Field label={w.cancelAtPeriodEnd ? copy.subscription.cancelsOn : copy.subscription.periodEnds}>
            <span className="tabular-nums">{formatDay(w.currentPeriodEnd)}</span>
          </Field>
          {w.onMollie && (
            <Field label={copy.mollieBilling.rows.nextCharge}>
              <span className="tabular-nums">{formatDay(w.nextChargeAt)}</span>
            </Field>
          )}
        </dl>
      </CardContent>
      {actions ? (
        <CardFooter className="justify-end gap-2 border-t px-4 pt-4 [.border-t]:pt-4">{actions}</CardFooter>
      ) : null}
    </Card>
  );
}

/** "Monthly" or "Yearly"; a dash when the workspace never had a cycle. */
function cycleLabel(cycle: string | null): string {
  const t = adminCopy().subscription;
  if (cycle === 'yearly') return t.yearly;
  if (cycle === 'monthly') return t.monthly;
  return '—';
}

/** "Joined 3 Dec 2026", or when a pending member was invited. */
function memberSince(m: UserMembershipRow): string | null {
  const t = adminCopy().users;
  if (m.joinedAt) return fill(t.joined, { date: formatDate(m.joinedAt, false) });
  if (m.invitedAt) return fill(t.invitedOn, { date: formatDate(m.invitedAt, false) });
  return null;
}

/** The workspace's deletion lifecycle, as on the workspaces list. */
function DeletionState({ workspace: w }: Readonly<{ workspace: UserWorkspace }>) {
  const t = adminCopy().workspaces;
  if (w.deletionState === 'deleted') {
    return (
      <div className="text-right">
        <DotBadge tone="secondary">{t.deletionStates.deleted}</DotBadge>
        {w.deletedAt && <div className="mt-1 text-[11px] text-muted-foreground">{formatDate(w.deletedAt, true)}</div>}
      </div>
    );
  }
  if (w.deletionState === 'scheduled') {
    return (
      <div className="text-right">
        <DotBadge tone="warning">{t.deletionStates.scheduled}</DotBadge>
        {w.scheduledDeletionAt && (
          <div className="mt-1 text-[11px] text-muted-foreground">
            {fill(t.deletes, { date: formatDate(w.scheduledDeletionAt, true) })}
          </div>
        )}
      </div>
    );
  }
  return <DotBadge tone="success">{t.deletionStates.active}</DotBadge>;
}

function Field({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function StatCard({ label, value }: Readonly<{ label: string; value: number }>) {
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}
