'use client';

import { useState } from 'react';
import { CalendarClock, FlaskConical, Plus, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Switch } from '@weldsuite/ui/components/switch';
import { Badge } from '@weldsuite/ui/components/badge';
import { isFeatureAvailable } from '@/lib/edition';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { getLocale, getTranslations } from '@/lib/i18n';
import type { AgentWithRuns } from '@/hooks/queries/use-agent-queries';
import {
  useAgentRoutines,
  useCreateAgentRoutine,
  useDeleteAgentRoutine,
  useTestAgentRoutine,
  useUpdateAgentRoutine,
  type AgentRoutine,
} from '@/hooks/queries/use-agent-parity-queries';
import { errorMessage } from '../chat/labels';
import { SettingsSection } from './general-tab';
import { EMPTY_ROUTINE, type RoutineDraft, type SchedulePreset, type SettingsDrafts } from './settings-drafts';
import { browserTimezone, describeCron, formatNextRun } from '../routine-schedule';
import { describeEvent } from '../event-labels';

const SCHEDULE_PRESETS: SchedulePreset[] = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'];

const SCHEDULE_CRON: Record<Exclude<SchedulePreset, 'custom'>, string> = {
  hourly: '0 * * * *',
  daily: '0 8 * * *',
  weekdays: '0 8 * * 1-5',
  weekly: '0 8 * * 1',
};

function scheduleLabel(routine: AgentRoutine): string {
  const detail = getTranslations('common').agents.detail;
  if (routine.scheduleKind === 'event' && routine.eventKey) return describeEvent(routine.eventKey, detail.events);
  const labels = detail.routineNotice.schedule;
  const words = describeCron(routine.cronExpr, labels, getLocale()) || routine.scheduleKind;
  return routine.timezone ? `${words} · ${routine.timezone}` : words;
}

function RoutineCard({ agentId, routine }: Readonly<{ agentId: string; routine: AgentRoutine }>) {
  const t = getTranslations('common').agents.detail.parity;
  const update = useUpdateAgentRoutine(agentId);
  const remove = useDeleteAgentRoutine(agentId);
  const test = useTestAgentRoutine(agentId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const onError = (err: unknown) => toast.error(errorMessage(err, t.actionFailed));

  return (
    <div className="rounded-xl border p-3.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{routine.name}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarClock className="h-3.5 w-3.5" />
            {scheduleLabel(routine)}
            {routine.enabled && routine.nextRunAt && (
              <span>· {t.routines.next.replace('{time}', formatNextRun(routine.nextRunAt, routine.timezone, getLocale()))}</span>
            )}
          </p>
        </div>
        <Switch
          checked={routine.enabled}
          disabled={update.isPending}
          aria-label={routine.enabled ? t.routines.pause : t.routines.resume}
          onCheckedChange={(enabled) => update.mutate({ id: routine.id, data: { enabled } }, { onError })}
        />
      </div>
      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{routine.instructions}</p>
      <div className="mt-2.5 flex items-center gap-1">
        {routine.requireApproval && <Badge variant="outline" className="mr-auto text-[10px]">{t.routines.approvalBadge}</Badge>}
        {isFeatureAvailable('agent-ai') && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 gap-1.5 px-2 text-xs"
            disabled={test.isPending}
            onClick={() =>
              test.mutate(routine.id, {
                onSuccess: () => toast.success(t.routines.testStarted),
                onError: (err) => toast.error(t.routines.testFailed.replace('{error}', errorMessage(err, ''))),
              })
            }
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {test.isPending ? t.routines.testing : t.routines.test}
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          aria-label={t.routines.delete}
          disabled={remove.isPending}
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        variant="destructive"
        title={t.routines.deleteTitle.replace('{name}', routine.name)}
        description={t.routines.deleteDescription}
        confirmLabel={t.routines.delete}
        onConfirm={async () => {
          try {
            await remove.mutateAsync(routine.id);
            setConfirmDelete(false);
          } catch (err) {
            onError(err);
          }
        }}
      />
    </div>
  );
}

function NewRoutine({
  agentId,
  draft,
  onChange,
}: Readonly<{ agentId: string; draft: RoutineDraft; onChange: (draft: RoutineDraft | null) => void }>) {
  const t = getTranslations('common').agents.detail.parity;
  const create = useCreateAgentRoutine(agentId);
  const { name, instructions, preset, customCron, requireApproval } = draft;
  const change = (patch: Partial<RoutineDraft>) => onChange({ ...draft, ...patch });

  const cronExpr = preset === 'custom' ? customCron.trim() : SCHEDULE_CRON[preset];
  const valid =
    name.trim().length >= 2 &&
    instructions.trim().length >= 10 &&
    cronExpr.split(/\s+/).filter(Boolean).length === 5;

  const submit = async () => {
    try {
      await create.mutateAsync({
        name: name.trim(),
        instructions: instructions.trim(),
        scheduleKind: 'cron',
        cronExpr,
        timezone: browserTimezone(),
        requireApproval,
      });
      toast.success(t.routines.created);
      onChange(null);
    } catch (err) {
      toast.error(errorMessage(err, t.actionFailed));
    }
  };

  return (
    <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
      <Input placeholder={t.routines.namePlaceholder} value={name} onChange={(e) => change({ name: e.target.value })} autoFocus />
      <Textarea
        placeholder={t.routines.instructionsPlaceholder}
        value={instructions}
        onChange={(e) => change({ instructions: e.target.value })}
        rows={3}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={preset} onValueChange={(v) => change({ preset: v as SchedulePreset })}>
          <SelectTrigger className="h-9 w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SCHEDULE_PRESETS.map((key) => (
              <SelectItem key={key} value={key}>
                {t.routines.schedules[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {preset === 'custom' && (
          <Input
            className="h-9 w-44 font-mono text-xs"
            placeholder={t.routines.cronPlaceholder}
            value={customCron}
            onChange={(e) => change({ customCron: e.target.value })}
          />
        )}
      </div>
      <label className="flex items-start gap-2.5 text-sm">
        <Switch checked={requireApproval} onCheckedChange={(checked) => change({ requireApproval: checked })} className="mt-0.5" />
        <span className="text-xs leading-relaxed text-muted-foreground">{t.routines.requireApproval}</span>
      </label>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          {getTranslations('common').agents.actions.cancel}
        </Button>
        <Button size="sm" disabled={!valid || create.isPending} onClick={() => void submit()}>
          {t.routines.create}
        </Button>
      </div>
    </div>
  );
}

export function RoutinesTab({ agent, drafts }: Readonly<{ agent: AgentWithRuns; drafts: SettingsDrafts }>) {
  const t = getTranslations('common').agents.detail;
  const routines = useAgentRoutines(agent.id);
  const list = routines.data ?? [];

  return (
    <div className="space-y-8">
      <SettingsSection title={t.parity.routines.title} description={t.parity.routines.hint}>
        {routines.isError && <p className="text-xs text-destructive">{t.parity.loadFailed}</p>}
        {!routines.isLoading && list.length === 0 && !drafts.routine && (
          <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
            {t.parity.routines.empty}
          </p>
        )}
        <div className="space-y-2">
          {list.map((routine) => (
            <RoutineCard key={routine.id} agentId={agent.id} routine={routine} />
          ))}
        </div>
        {drafts.routine ? (
          <NewRoutine agentId={agent.id} draft={drafts.routine} onChange={drafts.setRoutine} />
        ) : (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => drafts.setRoutine(EMPTY_ROUTINE)}>
            <Plus className="h-3.5 w-3.5" />
            {t.parity.routines.add}
          </Button>
        )}
      </SettingsSection>

      <SettingsSection title={t.sections.listening.label} description={t.settings.listeningHint}>
        {agent.eventSubscriptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.sections.listening.empty}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {agent.eventSubscriptions.map((ev) => (
              <Badge key={ev} variant="secondary" className="gap-1 text-[11px] font-normal" title={ev}>
                <Zap className="h-3 w-3" />
                {describeEvent(ev, t.events)}
              </Badge>
            ))}
          </div>
        )}
      </SettingsSection>
    </div>
  );
}
