import { Package } from 'lucide-react';

/** A product's picture in a list row, or a product icon when it has none. Decorative: the name stands next to it. */
export function ProductThumbnail({ url }: Readonly<{ url: string | null | undefined }>) {
  if (!url) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-muted" aria-hidden="true">
        <Package className="h-4 w-4 text-muted-foreground" />
      </span>
    );
  }
  // Lists run to dozens of rows: load the pictures as they scroll into view.
  return (
    <img src={url} alt="" width={32} height={32} loading="lazy" className="h-8 w-8 shrink-0 rounded bg-muted object-cover" />
  );
}
