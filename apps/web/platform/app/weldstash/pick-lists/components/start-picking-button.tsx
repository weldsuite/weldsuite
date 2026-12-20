import { ScanBarcode } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { getTranslations } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { isListPickable } from '../lib/picking';

/**
 * "Start picking" (or "Continue picking" once started): opens the picking
 * screen. Shown for a list that can still be picked, to people who may update
 * pick lists.
 */
export function StartPickingButton({
  pickListId,
  status,
  size = 'sm',
}: Readonly<{ pickListId: string; status: string; size?: 'sm' | 'default' }>) {
  const t = getTranslations('weldstash').picking;
  const { can } = usePermissions();
  if (!isListPickable(status) || !can('weldstash:picklists:update')) return null;
  return (
    <Button asChild size={size} onClick={(event) => event.stopPropagation()}>
      <Link href={`/weldstash/pick-lists/${pickListId}`}>
        <ScanBarcode aria-hidden="true" />
        {status === 'in_progress' ? t.continuePicking : t.startPicking}
      </Link>
    </Button>
  );
}
