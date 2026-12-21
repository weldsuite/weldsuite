'use client';

import Link from '@/components/link';
import { useRouter } from '@/lib/navigation';
import { useId, useMemo, useState } from 'react';
import { Search, UserRound } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { adminCopy, fill, pluralText } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  membershipRoleLabel,
  USER_LIST_LIMIT,
  userDisplayName,
  userHref,
  userInitials,
  userListStats,
  type UserRow,
  type UserWorkspaceChip,
} from '@/lib/users';
import { formatDate } from '../workspaces/workspace-presentation';

/** Workspace chips shown per user before "+N more". */
const VISIBLE_WORKSPACES = 3;

export function UsersList({
  users,
  initialSearch,
}: Readonly<{
  users: UserRow[];
  initialSearch: string;
}>) {
  const t = adminCopy().users;
  const router = useRouter();
  const searchId = useId();
  const [search, setSearch] = useState(initialSearch);
  const stats = useMemo(() => userListStats(users), [users]);

  function applySearch(next: string) {
    const params = new URLSearchParams();
    if (next.trim()) params.set('search', next.trim());
    const qs = params.toString();
    void router.push(qs ? `/users?${qs}` : '/users');
  }

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <UserRound className="h-6 w-6 text-primary" aria-hidden />
              {t.title}
            </span>
          }
          description={t.description}
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label={t.stats.shown} value={stats.shown} />
          <StatCard label={t.stats.withWorkspace} value={stats.withWorkspace} />
          <StatCard label={t.stats.withoutWorkspace} value={stats.withoutWorkspace} />
          <StatCard label={t.stats.deactivated} value={stats.deactivated} muted />
        </div>

        <div className="space-y-3">
          {/* A plain GET form, so the search also works before the page hydrates. */}
          <search>
            <form
              method="get"
              action="/users"
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                applySearch(search);
              }}
            >
              <Label htmlFor={searchId} className="sr-only">
                {t.searchLabel}
              </Label>
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id={searchId}
                  type="search"
                  name="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  maxLength={255}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  className="h-8 pl-9"
                />
              </div>
              <Button type="submit" variant="outline" size="sm" className="h-8">
                {t.search}
              </Button>
            </form>
          </search>

          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableCaption className="sr-only">{t.caption}</TableCaption>
              <TableHeader className="[&_tr]:border-border/70">
                <TableRow>
                  <TableHead scope="col" className="text-[13.5px]">
                    {t.columns.user}
                  </TableHead>
                  <TableHead scope="col" className="w-32 text-[13.5px]">
                    {t.columns.status}
                  </TableHead>
                  <TableHead scope="col" className="text-[13.5px]">
                    {t.columns.workspaces}
                  </TableHead>
                  <TableHead scope="col" className="w-32 text-[13.5px]">
                    {t.columns.created}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_tr]:border-border/70">
                {users.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="py-16 text-center text-sm text-muted-foreground">
                      {initialSearch ? fill(t.emptySearch, { search: initialSearch }) : t.empty}
                    </TableCell>
                  </TableRow>
                )}
                {users.map((user) => {
                  const name = userDisplayName(user);
                  return (
                    <TableRow key={user.id} className="align-top hover:bg-muted/50">
                      {/* The row header: screen readers name each cell's row by the user. */}
                      <TableHead scope="row" className="h-auto py-2.5 font-normal">
                        {/* The width cap sits on a block inside the cell: table cells ignore max-width. */}
                        <div className="flex max-w-80 items-center gap-2.5">
                          <Avatar className="h-7 w-7 shrink-0">
                            <AvatarImage src={user.imageUrl ?? undefined} alt="" />
                            <AvatarFallback className="text-[11px]">{userInitials(user)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <Link
                              href={userHref(user.id)}
                              className="block truncate text-sm font-medium hover:underline"
                            >
                              {name}
                            </Link>
                            {name !== user.email && (
                              <div className="truncate text-xs text-muted-foreground">{user.email}</div>
                            )}
                          </div>
                        </div>
                      </TableHead>
                      <TableCell className="py-2.5">
                        <Badge variant={user.isActive ? 'success' : 'secondary'}>
                          {user.isActive ? t.states.active : t.states.deactivated}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-normal py-2.5">
                        <WorkspaceChips user={user} />
                      </TableCell>
                      <TableCell className="py-2.5 text-xs tabular-nums text-muted-foreground">
                        {formatDate(user.createdAt, false)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {users.length >= USER_LIST_LIMIT && (
            <p className="text-xs text-muted-foreground">{pluralText(USER_LIST_LIMIT, t.limitNote)}</p>
          )}
        </div>
      </PageBody>
    </PageContent>
  );
}

/** The user's first few workspaces, then a link to the rest on the user page. */
function WorkspaceChips({ user }: Readonly<{ user: UserRow }>) {
  const t = adminCopy().users;
  if (user.workspaces.length === 0) {
    return <span className="text-xs text-muted-foreground">{t.noWorkspaces}</span>;
  }
  const shown = user.workspaces.slice(0, VISIBLE_WORKSPACES);
  const hidden = user.workspaces.length - shown.length;
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {shown.map((workspace) => (
        <li key={workspace.membershipId} className="min-w-0">
          <WorkspaceChip workspace={workspace} />
        </li>
      ))}
      {hidden > 0 && (
        <li>
          <Link href={userHref(user.id)} className="text-xs text-muted-foreground hover:underline">
            {pluralText(hidden, t.moreWorkspaces)}
          </Link>
        </li>
      )}
    </ul>
  );
}

/** Workspace name, the user's role and the plan; pending invites and deleted workspaces say so in words. */
function WorkspaceChip({ workspace: w }: Readonly<{ workspace: UserWorkspaceChip }>) {
  const t = adminCopy().users;
  const deleted = w.deletionState === 'deleted';
  return (
    <Link
      href={`/workspaces/${w.workspaceId}`}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-xs hover:bg-muted',
        deleted && 'border-dashed text-muted-foreground',
      )}
    >
      <span className={cn('truncate font-medium', deleted && 'line-through')}>{w.workspaceName}</span>
      <span aria-hidden className="text-muted-foreground">
        ·
      </span>
      <span className="shrink-0 text-muted-foreground">{membershipRoleLabel(w.role, t.roles)}</span>
      <span aria-hidden className="text-muted-foreground">
        ·
      </span>
      <span className="shrink-0 text-muted-foreground">{w.planName ?? t.noPlan}</span>
      {w.status === 'PENDING' && (
        <span className="shrink-0 font-medium text-amber-600 dark:text-amber-400">{t.invited}</span>
      )}
      {deleted && <span className="shrink-0 font-medium">{t.deleted}</span>}
    </Link>
  );
}

function StatCard({ label, value, muted }: Readonly<{ label: string; value: number; muted?: boolean }>) {
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <div className={cn('text-xs uppercase tracking-wide text-muted-foreground', muted && 'opacity-80')}>
          {label}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}
