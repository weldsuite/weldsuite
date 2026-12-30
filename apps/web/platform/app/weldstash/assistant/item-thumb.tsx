import { Package } from 'lucide-react';
import { cn } from '@/lib/utils';

/** A product's picture, or a parcel where it has none. Decorative: the name stands beside it. */
export function ItemThumb({ url, className }: Readonly<{ url: string | null | undefined; className?: string }>) {
  return (
    <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted', className)}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover" /> : <Package className="size-1/2 text-muted-foreground" />}
    </span>
  );
}
