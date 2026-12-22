import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { ProjectTemplatesSection } from './project-templates-section';
import { TaskSchedulingSwitch } from '@/app/settings/apps/task-scheduling-switch';

export default function WeldFlowSettingsPage() {
  const ts = getTranslations('settings');
  const canManageTemplates = usePermissionsMaybe()?.can('project_templates:manage') ?? false;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.weldflow.title}</h1>
        <p className="text-muted-foreground">{ts.weldflow.description}</p>
      </div>
      <TaskSchedulingSwitch preference="autoScheduleFlowTasks" />
      {canManageTemplates ? <ProjectTemplatesSection /> : null}
    </div>
  );
}
