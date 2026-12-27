import { UserCheck } from 'lucide-react';
import type { TaskHrSource } from '@weldsuite/app-api-client/domains/tasks';
import { usePermissions } from '@weldsuite/permissions/react';
import { hrEmployeePanelHref } from '@/components/objects/hr-employee/hr-employee-tabs';
import { getTranslations } from '@/lib/i18n';
import { Link } from '@/lib/router';

/**
 * "Onboarding of {name}" on a task that belongs to a WeldHR checklist: to the
 * viewer's own tasks when it is about them, else to the employee. Someone who
 * may not open the employee (a colleague who hands out the laptop) reads the
 * name without a link.
 */
export function TaskSourceHr({ source }: Readonly<{ source: TaskHrSource }>) {
  const t = getTranslations('projects').fromHr;
  const { can } = usePermissions();
  const leaving = source.checklistKind === 'offboarding';
  let label: string;
  let href: string | undefined;
  if (source.own) {
    label = leaving ? t.ownOffboarding : t.ownOnboarding;
    href = '/weldhr/me/tasks';
  } else {
    label = (leaving ? t.offboarding : t.onboarding).replace('{name}', () => source.employeeName);
    href = can('employees:read') ? hrEmployeePanelHref(source.employeeId) : undefined;
  }

  return (
    <div className="flex items-start gap-3" data-testid="task-source-hr">
      <div className="flex h-8 items-center gap-2 w-32 flex-shrink-0">
        <UserCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
        <span className="text-sm text-muted-foreground">{t.label}</span>
      </div>
      <div className="flex-1 min-w-0 min-h-8 text-sm rounded-md px-2 -mx-2 py-1.5 break-words">
        {href ? (
          <Link href={href} className="font-medium text-foreground hover:text-primary transition-colors">
            {label}
          </Link>
        ) : (
          <span className="font-medium">{label}</span>
        )}
      </div>
    </div>
  );
}
