import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldPhotos' screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The albums: two columns on a phone, as many as fit from there. */
export const ALBUM_GRID_CLASS = 'grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]';

/** Widths of photos, as shares of their height. */
const RATIOS = [1.5, 0.75, 1.33, 1.33, 1.78, 0.75, 1.5, 1.33, 1, 1.5, 0.75, 1.78, 1.33, 1.5];

/** Rows of photos, as `PhotoGrid` lays them out. */
export function PhotoRowsSkeleton() {
  return (
    <div className="flex flex-wrap gap-1 [--photo-row:7rem] sm:[--photo-row:12rem]">
      {RATIOS.map((ratio, i) => (
        <Skeleton
          key={i}
          className="h-(--photo-row) rounded-sm"
          style={{ flexGrow: ratio, flexBasis: `calc(var(--photo-row) * ${ratio})` }}
        />
      ))}
    </div>
  );
}

function BarSkeleton() {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 px-4">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="ml-auto h-8 w-40 max-sm:w-8" />
      <Skeleton className="h-8 w-24" />
    </div>
  );
}

/** The photos, favourites, the trash and one album: the bar, a month, then rows of photos. */
export function WeldPhotosSkeleton() {
  return (
    <ScreenSkeleton>
      <BarSkeleton />
      <div className="p-4 pt-2">
        <Skeleton className="mb-3 h-5 w-32" />
        <PhotoRowsSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

export function AlbumCardsSkeleton() {
  return (
    <div className={ALBUM_GRID_CLASS}>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="aspect-square rounded-xl" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}

/** The albums: the bar, then square covers with their name and number of photos. */
export function WeldPhotosAlbumsSkeleton() {
  return (
    <ScreenSkeleton>
      <BarSkeleton />
      <div className="p-4 pt-2">
        <AlbumCardsSkeleton />
      </div>
    </ScreenSkeleton>
  );
}
