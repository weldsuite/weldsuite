import { BreadcrumbHeader } from "@/components/breadcrumb-header";
import { useBreadcrumbTrail } from "@/hooks/use-breadcrumb-trail";

interface WeldMeetHeaderProps {
  onWeldAgentToggle?: (isOpen: boolean) => void;
  onCalendarToggle?: (isOpen: boolean) => void;
  onNotificationsToggle?: (isOpen: boolean) => void;
}

export function WeldMeetHeader({
  onWeldAgentToggle,
  onCalendarToggle,
  onNotificationsToggle,
}: Readonly<WeldMeetHeaderProps>) {
  const breadcrumbs = useBreadcrumbTrail() ?? [];

  return (
    <BreadcrumbHeader
      segments={breadcrumbs}
      showBackButton={false}
      onWeldAgentToggle={onWeldAgentToggle}
      onCalendarToggle={onCalendarToggle}
      onNotificationsToggle={onNotificationsToggle}
      moduleKey="weldmeet"
    />
  );
}
