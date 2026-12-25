import { useCallback, useMemo, useState } from 'react';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';

export interface PhotoSelection {
  /** The chosen photos that are on the screen. */
  photos: Photo[];
  has: (id: string) => boolean;
  /** Chooses a photo or lets it go; with `range`, everything from the one chosen last. */
  toggle: (id: string, range?: boolean) => void;
  clear: () => void;
}

/** Which of `photos` are chosen. One that leaves the list is no longer chosen. */
export function usePhotoSelection(photos: readonly Photo[]): PhotoSelection {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState<string | null>(null);

  const toggle = useCallback(
    (id: string, range = false) => {
      const from = range ? photos.findIndex((photo) => photo.id === last) : -1;
      const to = photos.findIndex((photo) => photo.id === id);
      setIds((current) => {
        const next = new Set(current);
        if (from >= 0) {
          for (const photo of photos.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(photo.id);
        } else if (!next.delete(id)) next.add(id);
        return next;
      });
      setLast(id);
    },
    [photos, last],
  );

  const clear = useCallback(() => {
    setIds(new Set());
    setLast(null);
  }, []);

  return useMemo(
    () => ({ photos: photos.filter((photo) => ids.has(photo.id)), has: (id: string) => ids.has(id), toggle, clear }),
    [photos, ids, toggle, clear],
  );
}
