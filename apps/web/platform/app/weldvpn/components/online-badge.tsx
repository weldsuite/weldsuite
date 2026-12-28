import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { useI18n } from '@/lib/i18n/provider';

export function OnlineBadge({ online }: Readonly<{ online: boolean }>) {
  const { t } = useI18n();
  return <SoftBadge tone={online ? 'success' : 'neutral'}>{online ? t.weldvpn.online : t.weldvpn.offline}</SoftBadge>;
}
