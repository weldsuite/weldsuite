import type { ReactNode } from 'react';

/** The bar at the top of a WeldPhotos page: its title, then its controls. */
export function PageBar({ title, children }: Readonly<{ title: ReactNode; children?: ReactNode }>) {
  return (
    <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 px-4 py-2">
      <h1 className="min-w-0 flex-1 basis-32 truncate text-lg font-semibold">{title}</h1>
      {children}
    </div>
  );
}
