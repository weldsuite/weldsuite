import { z } from 'zod';
import { Workflow as WorkflowIcon } from 'lucide-react';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useWorkflows } from '@/hooks/queries/use-automation-queries';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { WorkflowsCard, LoadFailedCard, type WorkflowRow, type WorkflowStatus, type TriggerType } from '@/components/home/app-cards';
import type { Workflow } from '@/lib/api/domains/weldconnect';
import type { Translations } from '@weldsuite/i18n/locales';
import { getTriggerLabel } from '@/app/weldconnect/trigger-labels';
import { SEQUENCE_WORKFLOW_TAG } from '@/app/weldconnect/mvp';
import { retryFailed } from '../common';
import type { HomeWidgetDefinition } from '../types';

const weldconnectWorkflowsSchema = z.object({
  maxCount: z.number().refine((n) => [5, 10, 20].includes(n)).default(10),
});
export type WeldconnectWorkflowsSettings = z.infer<typeof weldconnectWorkflowsSchema>;

function mapStatus(s: Workflow['status']): WorkflowStatus {
  if (s === 'active') return 'active';
  if (s === 'paused') return 'paused';
  return 'draft';
}

/**
 * The trigger a row shows: WeldConnect's own name for it (the label the
 * workflows list uses), and the icon kind. A workflow with no trigger yet is
 * "No trigger configured", not a webhook; an entity event keeps its own name.
 */
export function mapTrigger(
  triggers: Workflow['triggers'],
  t: Translations,
): { trigger: TriggerType; triggerLabel: string } {
  const first = Array.isArray(triggers) ? triggers[0] : undefined;
  const type = (first?.type ?? first?.kind ?? '').toLowerCase();
  if (!type) return { trigger: 'manual', triggerLabel: t.weldconnect.workflowsClient.noTrigger };
  const triggerLabel = getTriggerLabel(t, type);
  if (type.includes('schedule') || type.includes('cron')) return { trigger: 'schedule', triggerLabel };
  if (type.includes('manual')) return { trigger: 'manual', triggerLabel };
  return { trigger: 'webhook', triggerLabel };
}

export function mapWorkflow(api: Workflow, t: Translations): WorkflowRow {
  const executions = api.executionCount ?? 0;
  const success = api.successCount ?? 0;
  const successRate = executions > 0 ? Math.round((success / executions) * 100) : 0;
  return {
    id: api.id,
    name: api.name,
    description: api.description ?? '',
    ...mapTrigger(api.triggers, t),
    steps: Array.isArray(api.steps) ? api.steps.length : 0,
    executions,
    successRate,
    status: mapStatus(api.status),
  };
}

function Render({ settings }: Readonly<{ settings: WeldconnectWorkflowsSettings }>) {
  const router = useRouter();
  const { t } = useI18n();
  // The same list as WeldConnect's Workflows page: CRM sequences share the table and stay out.
  const res = useWorkflows({
    category: 'workflow',
    excludeTags: SEQUENCE_WORKFLOW_TAG,
    limit: settings.maxCount,
  });
  const apiRows = ((res.data as { data?: Workflow[] } | undefined)?.data ?? []) as Workflow[];
  const rows = apiRows.map((workflow) => mapWorkflow(workflow, t)).slice(0, settings.maxCount);
  const retry = retryFailed(res);
  if (retry) return <LoadFailedCard onRetry={retry} />;
  return (
    <WorkflowsCard
      rows={rows}
      isLoading={res.isLoading}
      onRowClick={(row) => {
        if (row.id) router.push(`/weldconnect/workflows/${row.id}/edit`);
      }}
    />
  );
}

function SettingsForm({ value, onChange }: Readonly<{ value: WeldconnectWorkflowsSettings; onChange: (next: WeldconnectWorkflowsSettings) => void }>) {
  const { t } = useI18n();
  const f = t.weldsuiteHome.fields;
  return (
    <div>
      <Label className="mb-2 block">{f.maxRows}</Label>
      <Select value={String(value.maxCount)} onValueChange={(v) => onChange({ ...value, maxCount: Number(v) })}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>{[5, 10, 20].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export const weldconnectWorkflowsWidget: HomeWidgetDefinition<WeldconnectWorkflowsSettings> = {
  id: 'weldconnect-workflows',
  module: 'weldconnect',
  icon: WorkflowIcon,
  schema: weldconnectWorkflowsSchema,
  defaultSettings: weldconnectWorkflowsSchema.parse({}),
  HomeRender: Render,
  SettingsForm,
};
