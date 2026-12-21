import Link from '@/components/link';
import { ArrowLeft, Crown, MailWarning, Search, Users } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import type { WorkspaceMemberRow, WorkspaceRow } from '@/lib/workspaces-data';
import type {
  AuditEventRow,
  CreditsSummary,
  InvoiceRow,
  MollieBillingAccount,
  PaymentRow,
  PlanOption,
  WorkspaceBilling,
} from '@/lib/billing-types';
import { adminCopy, fill, pluralText } from '@/lib/i18n';
import { ActivityTable } from '@/components/billing/activity-table';
import { AppAccessCard } from '@/components/app-access/app-access-card';
import type { ReachUsage } from '@/lib/app-access';
import type { WorkspaceAppAccessEntry } from '@/lib/app-access-data';
import { stateLabels, type OutboundState } from '@/lib/outbound-mail';
import { cn } from '@/lib/utils';
import { StatusBadge, formatDate } from '../workspace-presentation';
import { SubscriptionCard } from './billing/subscription-card';
import { CreditsCard } from './billing/credits-card';
import { HistoryCard } from './billing/history-card';
import { MollieBillingCard } from './billing/mollie-billing-card';

/** `org:admin` → `Admin`. Unknown Clerk roles are capitalised; an empty one falls through unchanged. */
function roleLabel(role: string): string {
  const bare = role.replace(/^org:/, '');
  if (!bare) return role;
  return adminCopy().workspaces.memberRoles[bare] ?? bare[0]!.toUpperCase() + bare.slice(1);
}

function displayName(member: WorkspaceMemberRow): string {
  const full = [member.firstName, member.lastName].filter(Boolean).join(' ').trim();
  return full || member.email;
}

function initials(member: WorkspaceMemberRow): string {
  const source = displayName(member);
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? parts[1]![0]! : '';
  return `${first}${second}`.toUpperCase();
}

export function WorkspaceDetail({
  workspace,
  members,
  billing,
  plans,
  credits,
  invoices,
  payments,
  activity,
  mollieBilling,
  appAccess,
  appUsage,
  outbound,
  canWrite,
}: Readonly<{
  workspace: WorkspaceRow;
  members: WorkspaceMemberRow[];
  billing: WorkspaceBilling;
  plans: PlanOption[];
  credits: CreditsSummary;
  invoices: InvoiceRow[];
  payments: PaymentRow[];
  activity: AuditEventRow[];
  /** Plan billing on Mollie (ADR BILL-014); null when the workspace never checked out. */
  mollieBilling: MollieBillingAccount | null;
  /** The apps that are on request only, with this workspace's access to each. */
  appAccess: WorkspaceAppAccessEntry[];
  /** WeldReach usage by app code, for the apps that have any. */
  appUsage: Partial<Record<string, ReachUsage>>;
  /** The outbound mail guard's state for the workspace, for the link to its screen. */
  outbound: { state: OutboundState; riskScore: number; openCases: number };
  canWrite: boolean;
}>) {
  const t = adminCopy();
  const w = t.workspaces;
  const active = members.filter((m) => m.status === 'ACTIVE');
  const pending = members.filter((m) => m.status === 'PENDING');
  const admins = active.filter((m) => m.role === 'org:admin');
  const awaitingReview = appAccess.filter((entry) => entry.access?.status === 'requested').length;

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2 mb-2 text-muted-foreground">
            <Link href="/workspaces">
              <ArrowLeft className="h-4 w-4" />
              {w.allWorkspaces}
            </Link>
          </Button>

          <PageHeading
            title={workspace.name}
            description={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-xs">{workspace.slug}</span>
                <span aria-hidden>·</span>
                <span className="text-xs">{workspace.planName ?? w.noPlan}</span>
                <span aria-hidden>·</span>
                <span className="text-xs">{fill(w.created, { date: formatDate(workspace.createdAt, false) })}</span>
                <span aria-hidden>·</span>
                <OutboundLink workspaceId={workspace.id} outbound={outbound} />
              </span>
            }
            actions={<StatusBadge workspace={workspace} />}
          />
        </div>

        {/*
          Billing (Mollie) is changed from the CLI, except the seat price on
          the Mollie card, and opens first only for a workspace that pays there.
        */}
        <Tabs defaultValue={mollieBilling ? 'billing' : 'members'} className="gap-4">
          <TabsList>
            <TabsTrigger value="billing">{t.tabs.billing}</TabsTrigger>
            <TabsTrigger value="members">
              {t.tabs.members}
              <span className="ml-1 text-muted-foreground tabular-nums">{members.length}</span>
            </TabsTrigger>
            <TabsTrigger value="activity">{t.tabs.activity}</TabsTrigger>
            {appAccess.length > 0 && (
              <TabsTrigger value="app-access">
                {w.appAccessTab}
                {awaitingReview > 0 && (
                  <span className="ml-1 rounded-full bg-amber-500/15 px-1.5 text-[11px] tabular-nums text-amber-600 dark:text-amber-400">
                    {awaitingReview}
                  </span>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="billing" className="space-y-4">
            <SubscriptionCard
              workspace={{
                workspaceId: workspace.id,
                name: workspace.name,
                billing,
                account: mollieBilling,
                inUse: active.length,
              }}
              plans={plans}
              canWrite={canWrite}
            />
            {mollieBilling && (
              <MollieBillingCard
                workspaceId={workspace.id}
                account={mollieBilling}
                billing={billing}
                plans={plans}
                canWrite={canWrite}
              />
            )}
            <CreditsCard credits={credits} />
            <HistoryCard invoices={invoices} payments={payments} />
          </TabsContent>

          {appAccess.length > 0 && (
            <TabsContent value="app-access" className="space-y-4">
              <p className="text-sm text-muted-foreground">{w.appAccessNote}</p>
              {appAccess.map((entry) => (
                <AppAccessCard
                  key={entry.appCode}
                  workspaceId={workspace.id}
                  appCode={entry.appCode}
                  appName={entry.appName}
                  access={entry.access}
                  usage={appUsage[entry.appCode]}
                  canWrite={canWrite}
                />
              ))}
            </TabsContent>
          )}

          <TabsContent value="activity" className="space-y-3">
            <p className="text-sm text-muted-foreground">{t.activity.workspaceDescription}</p>
            <ActivityTable events={activity} />
          </TabsContent>

          <TabsContent value="members" className="space-y-6">
            <div className="grid grid-cols-3 gap-3">
              <StatCard label={w.memberStats.active} value={active.length} />
              <StatCard label={w.memberStats.admins} value={admins.length} />
              <StatCard label={w.memberStats.pending} value={pending.length} />
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-sm font-medium">
                  {w.members}
                  <span className="ml-1.5 text-muted-foreground tabular-nums">({members.length})</span>
                </h2>
              </div>

              <div className="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader className="[&_tr]:border-border/70">
                    <TableRow>
                      <TableHead className="text-[13.5px]">{w.memberColumns.member}</TableHead>
                      <TableHead className="w-40 text-[13.5px]">{w.memberColumns.role}</TableHead>
                      <TableHead className="w-32 text-[13.5px]">{w.memberColumns.status}</TableHead>
                      <TableHead className="w-36 text-[13.5px]">{w.memberColumns.joined}</TableHead>
                      <TableHead className="w-36 text-[13.5px]">{w.memberColumns.invited}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="[&_tr]:border-border/70">
                    {members.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="py-16 text-center text-sm text-muted-foreground"
                        >
                          <Search className="mx-auto mb-2 h-5 w-5 opacity-50" />
                          {w.noMembers}
                        </TableCell>
                      </TableRow>
                    )}
                    {members.map((member) => (
                      <TableRow key={member.id} className="h-12 hover:bg-muted/50">
                        <TableCell className="py-2">
                          <div className="flex items-center gap-2.5">
                            <Avatar className="h-7 w-7">
                              <AvatarImage src={member.imageUrl ?? undefined} alt={displayName(member)} />
                              <AvatarFallback className="text-[11px]">
                                {initials(member)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium">
                                  {displayName(member)}
                                </span>
                                {!member.userIsActive && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {w.deactivated}
                                  </Badge>
                                )}
                              </div>
                              <div className="truncate text-xs text-muted-foreground">
                                {member.email}
                                {member.jobTitle ? ` · ${member.jobTitle}` : ''}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="py-2">
                          <span className="inline-flex items-center gap-1.5 text-sm">
                            {member.role === 'org:admin' && (
                              <Crown className="h-3.5 w-3.5 text-amber-500" />
                            )}
                            {roleLabel(member.role)}
                          </span>
                        </TableCell>
                        <TableCell className="py-2">
                          <Badge variant={member.status === 'ACTIVE' ? 'success' : 'warning'}>
                            {member.status === 'ACTIVE' ? w.memberStatuses.active : w.memberStatuses.pending}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">
                          {member.joinedAt ? formatDate(member.joinedAt, false) : '—'}
                        </TableCell>
                        <TableCell className="py-2 text-xs tabular-nums text-muted-foreground">
                          {member.invitedAt ? formatDate(member.invitedAt, false) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <p className="text-xs text-muted-foreground">{w.clerkNote}</p>
            </div>
          </TabsContent>
        </Tabs>
      </PageBody>
    </PageContent>
  );
}

/** Link to the workspace's Outbound mail screen, with its state when it is not plain active. */
function OutboundLink({
  workspaceId,
  outbound,
}: Readonly<{
  workspaceId: string;
  outbound: { state: OutboundState; riskScore: number; openCases: number };
}>) {
  const copy = adminCopy();
  const t = copy.workspaces;
  const notes: string[] = [];
  if (outbound.state !== 'active') notes.push(stateLabels()[outbound.state].toLowerCase());
  if (outbound.openCases > 0) notes.push(pluralText(outbound.openCases, t.openCases));
  return (
    <Link
      href={`/outbound-mail/${workspaceId}`}
      className={cn(
        'inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline',
        notes.length > 0 && 'font-medium text-amber-600 dark:text-amber-400',
      )}
    >
      <MailWarning className="h-3.5 w-3.5" />
      {notes.length > 0 ? fill(t.outboundWithNotes, { notes: notes.join(copy.shared.listSeparator) }) : t.outbound}
    </Link>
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
