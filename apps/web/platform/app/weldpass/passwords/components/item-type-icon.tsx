import { CreditCard, Globe, StickyNote } from 'lucide-react';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import type { WeldPassItemType } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { cn } from '@/lib/utils';

const ICONS = {
  login: Globe,
  note: StickyNote,
  card: CreditCard,
} satisfies Record<WeldPassItemType, typeof Globe>;

export function ItemTypeIcon({
  type,
  className,
}: Readonly<{ type: WeldPassItemType; className?: string }>) {
  const Icon = ICONS[type];
  return <Icon className={cn('h-4 w-4', className)} aria-hidden />;
}

/**
 * An item's or a template's icon: the template's lucide icon when it has one
 * (`icon`), else the base type's. An icon name this build doesn't know shows
 * the type's icon too.
 */
export function ItemIcon({
  type,
  icon,
  className,
}: Readonly<{ type: WeldPassItemType; icon?: string | null; className?: string }>) {
  const typeIcon = <ItemTypeIcon type={type} className={className} />;
  if (!icon) return typeIcon;
  return (
    <span aria-hidden className="inline-flex shrink-0">
      <LucideDynamicIcon name={icon} className={cn('h-4 w-4', className)} fallback={typeIcon} />
    </span>
  );
}
