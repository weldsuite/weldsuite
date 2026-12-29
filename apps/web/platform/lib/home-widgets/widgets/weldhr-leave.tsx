import { CalendarOff, Plane } from 'lucide-react';
import { useCan, useCanAny } from '@weldsuite/permissions/react';
import { HR_DASHBOARD_PERMISSIONS } from '@/app/weldhr/access';
import { useHrDashboard, useHrLeaveRequests } from '@/hooks/queries/use-weldhr-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate } from '../list-widget';

/** Pending leave requests, for someone who may approve them; a row opens the leave page. */
export const weldhrLeaveRequestsWidget = listWidget({
  id: 'weldhr-leave-requests',
  module: 'weldhr',
  icon: Plane,
  emptyKind: 'leave-requests',
  columns: (h) => ({ title: h.person, status: h.days, meta: h.from }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const canApprove = useCan('leave:approve');
    const query = useHrLeaveRequests({ status: 'pending' }, { enabled: canApprove });
    const rows = [...(query.data ?? [])]
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .slice(0, maxCount)
      .map((r) => ({
        id: r.id,
        title: r.employeeName || t.weldsuiteHome.cards.untitled,
        subtitle: r.leaveTypeName ?? undefined,
        status: {
          label: r.days === 1 ? t.weldsuiteHome.cards.daysOne : format(t.weldsuiteHome.cards.daysCount, { count: r.days }),
          tone: 'neutral' as const,
        },
        meta: shortDate(r.startDate),
        href: '/weldhr/leave',
      }));
    return { rows, isLoading: canApprove && query.isLoading, isError: canApprove && query.isError };
  },
});

/** Who is on leave today, and until when. */
export const weldhrOffTodayWidget = listWidget({
  id: 'weldhr-off-today',
  module: 'weldhr',
  icon: CalendarOff,
  emptyKind: 'off-today',
  columns: (h) => ({ title: h.person, meta: h.until }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    // The dashboard answers a member with one of these only (a self-service employee gets a 403).
    const canRead = useCanAny([...HR_DASHBOARD_PERMISSIONS]);
    const query = useHrDashboard({ enabled: canRead });
    const rows = (query.data?.today.onLeave ?? []).slice(0, maxCount).map((l) => ({
      id: l.employeeId,
      title: l.employeeName || t.weldsuiteHome.cards.untitled,
      subtitle: l.leaveTypeName ?? undefined,
      meta: shortDate(l.endDate),
      href: `/weldhr/employees/${l.employeeId}`,
    }));
    return { rows, isLoading: canRead && query.isLoading, isError: canRead && query.isError };
  },
});
