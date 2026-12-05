'use client';

import Link from '@/components/link';
import { useRouter } from '@/lib/navigation';
import { useMemo, useState, useTransition } from 'react';
import { Building2, CalendarClock, RotateCcw, Search, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Trans } from '@weldsuite/i18n/trans';
import { cn } from '@/lib/utils';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import type { WorkspaceRow } from '@/lib/workspaces-data';
import { cancelWorkspaceDeletion, scheduleWorkspaceDeletion } from '@/actions/workspaces';
import { adminCopy, fill, pluralText } from '@/lib/i18n';
import { StatusBadge, formatDate } from './workspace-presentation';

const PRESETS = [7, 30, 60, 90] as const;
const DEFAULT_PRESET = 30;

export function WorkspacesList({
  workspaces,
  initialSearch,
}: Readonly<{
  workspaces: WorkspaceRow[];
  initialSearch: string;
}>) {
  const copy = adminCopy();
  const t = copy.workspaces;
  const router = useRouter();
  const [search, setSearch] = useState(initialSearch);
  const [scheduleTarget, setScheduleTarget] = useState<WorkspaceRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<WorkspaceRow | null>(null);
  const [isMutating, startMutation] = useTransition();

  function applySearch(next: string) {
    const params = new URLSearchParams();
    if (next.trim()) params.set('search', next.trim());
    const qs = params.toString();
    router.push(qs ? `/workspaces?${qs}` : '/workspaces');
  }

  function performCancel() {
    if (!cancelTarget) return;
    const target = cancelTarget;
    startMutation(async () => {
      const result = await cancelWorkspaceDeletion(target.id);
      if (result.ok) {
        toast.success(fill(t.restored, { name: target.name }));
        setCancelTarget(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  const counts = useMemo(() => {
    let active = 0;
    let scheduled = 0;
    let deleted = 0;
    for (const w of workspaces) {
      if (w.deletionState === 'deleted') deleted++;
      else if (w.deletionState === 'scheduled') scheduled++;
      else active++;
    }
    return { active, scheduled, deleted };
  }, [workspaces]);

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <Building2 className="h-6 w-6 text-primary" />
              {t.title}
            </span>
          }
          description={t.description}
        />

        <div className="grid grid-cols-3 gap-3">
          <StatCard label={t.stats.active} value={counts.active} />
          <StatCard label={t.stats.scheduled} value={counts.scheduled} />
          <StatCard label={t.stats.deleted} value={counts.deleted} muted />
        </div>

        <div className="space-y-3">
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              applySearch(search);
            }}
          >
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t.searchLabel}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="h-8 pl-9"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="h-8">
              {t.search}
            </Button>
          </form>

          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader className="[&_tr]:border-border/70">
                <TableRow>
                  <TableHead className="text-[13.5px]">{t.columns.workspace}</TableHead>
                  <TableHead className="w-28 text-[13.5px]">{t.columns.plan}</TableHead>
                  <TableHead className="w-24 text-right text-[13.5px]">{t.columns.members}</TableHead>
                  <TableHead className="w-72 text-[13.5px]">{t.columns.status}</TableHead>
                  <TableHead className="w-32 text-[13.5px]">{t.columns.created}</TableHead>
                  <TableHead className="w-44 text-right text-[13.5px]">{t.columns.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_tr]:border-border/70">
                {workspaces.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-16 text-center text-sm text-muted-foreground"
                    >
                      {t.empty}
                    </TableCell>
                  </TableRow>
                )}
                {workspaces.map((w) => (
                  <TableRow
                    key={w.id}
                    className="group cursor-pointer align-top hover:bg-muted/50"
                    onClick={() => router.push(`/workspaces/${w.id}`)}
                  >
                    <TableCell className="min-w-0 py-2.5">
                      {/* The row's onClick is a convenience, not the only path —
                          this Link is the focusable, screen-reader-reachable
                          target. stopPropagation keeps the row handler from
                          firing a second navigation on top of the Link's. */}
                      <Link
                        href={`/workspaces/${w.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="block truncate text-sm font-medium hover:underline"
                      >
                        {w.name}
                      </Link>
                      <div className="truncate font-mono text-xs text-muted-foreground">
                        {w.slug}
                      </div>
                    </TableCell>
                    <TableCell className="py-2.5 text-xs">{w.planName ?? '—'}</TableCell>
                    <TableCell className="py-2.5 text-right">
                      <span className="inline-flex items-center gap-1.5 text-sm tabular-nums">
                        <Users className="h-3.5 w-3.5 text-muted-foreground" />
                        {w.memberCount}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal py-2.5">
                      <StatusBadge workspace={w} />
                    </TableCell>
                    <TableCell className="py-2.5 text-xs tabular-nums text-muted-foreground">
                      {formatDate(w.createdAt, false)}
                    </TableCell>
                    <TableCell className="py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {w.deletionState === 'active' && (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              setScheduleTarget(w);
                            }}
                            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t.scheduleDeletion}
                          </Button>
                        )}
                        {w.deletionState === 'scheduled' && (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCancelTarget(w);
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {t.cancelDeletion}
                          </Button>
                        )}
                        {w.deletionState === 'deleted' && (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </PageBody>

      {scheduleTarget && (
        <ScheduleDialog
          workspace={scheduleTarget}
          isMutating={isMutating}
          onClose={() => setScheduleTarget(null)}
          onConfirm={(deleteAtIso, reason) => {
            const target = scheduleTarget;
            startMutation(async () => {
              const result = await scheduleWorkspaceDeletion(target.id, deleteAtIso, reason);
              if (result.ok) {
                toast.success(fill(t.scheduled, { name: target.name }));
                setScheduleTarget(null);
                router.refresh();
              } else {
                toast.error(result.error);
              }
            });
          }}
        />
      )}

      <Dialog open={cancelTarget !== null} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{fill(t.cancelDialog.title, { name: cancelTarget?.name ?? '' })}</DialogTitle>
            <DialogDescription>
              {cancelTarget?.scheduledDeletionAt
                ? fill(t.cancelDialog.descriptionWithDate, {
                    date: formatDate(cancelTarget.scheduledDeletionAt, true),
                  })
                : t.cancelDialog.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={isMutating} onClick={() => setCancelTarget(null)}>
              {t.cancelDialog.keep}
            </Button>
            <Button disabled={isMutating} onClick={performCancel}>
              {isMutating ? t.cancelDialog.restoring : t.cancelDeletion}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContent>
  );
}

function ScheduleDialog({
  workspace,
  isMutating,
  onClose,
  onConfirm,
}: Readonly<{
  workspace: WorkspaceRow;
  isMutating: boolean;
  onClose: () => void;
  onConfirm: (deleteAtIso: string, reason: string) => void;
}>) {
  const copy = adminCopy();
  const t = copy.workspaces.scheduleDialog;
  const [mode, setMode] = useState<'preset' | 'custom'>('preset');
  const [presetDays, setPresetDays] = useState<number>(DEFAULT_PRESET);
  const [customValue, setCustomValue] = useState<string>('');
  const [reason, setReason] = useState('');

  const deleteAt = useMemo(() => {
    if (mode === 'preset') {
      const d = new Date();
      d.setDate(d.getDate() + presetDays);
      return d;
    }
    if (!customValue) return null;
    const d = new Date(customValue);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [mode, presetDays, customValue]);

  const isValid = deleteAt !== null && deleteAt.getTime() > Date.now() + 5 * 60_000;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-destructive" />
            {t.title}
          </DialogTitle>
          <DialogDescription>
            <Trans
              template={t.description}
              values={{
                name: <span className="font-medium text-foreground">{workspace.name}</span>,
                suspended: <strong>{t.suspended}</strong>,
              }}
            />
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wide text-muted-foreground">
            {t.deleteAfter}
          </Label>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((days) => (
              <Button
                key={days}
                type="button"
                size="sm"
                variant={mode === 'preset' && presetDays === days ? 'default' : 'outline'}
                onClick={() => {
                  setMode('preset');
                  setPresetDays(days);
                }}
              >
                {pluralText(days, t.days)}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant={mode === 'custom' ? 'default' : 'outline'}
              onClick={() => setMode('custom')}
            >
              {t.customDate}
            </Button>
          </div>

          {mode === 'custom' && (
            <Input
              type="datetime-local"
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
            />
          )}
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs uppercase tracking-wide text-muted-foreground">
            {t.reason}
          </Label>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            placeholder={t.reasonPlaceholder}
            className="resize-none"
          />
        </div>

        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          {isValid && deleteAt ? (
            <Trans template={t.summary} values={{ date: <strong>{formatDate(deleteAt.toISOString(), true)}</strong> }} />
          ) : (
            <span className="text-destructive">{t.tooSoon}</span>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" disabled={isMutating} onClick={onClose}>
            {copy.shared.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={isMutating || !isValid}
            onClick={() => deleteAt && onConfirm(deleteAt.toISOString(), reason)}
          >
            {isMutating ? t.scheduling : t.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatCard({ label, value, muted }: Readonly<{ label: string; value: number; muted?: boolean }>) {
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <div
          className={cn(
            'text-xs uppercase tracking-wide text-muted-foreground',
            muted && 'opacity-80',
          )}
        >
          {label}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}
