import { useCallback } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { PhotoSearch } from './photo-search';

/** Reads and changes the address of a page of photos. */
export function usePhotoSearch() {
  const search = useSearch({ strict: false }) as PhotoSearch;
  const navigate = useNavigate();
  const set = useCallback(
    (change: PhotoSearch, replace = true) => void navigate({ to: '.', search: (previous: Record<string, unknown>) => ({ ...previous, ...change }), replace }),
    [navigate],
  );
  return { search, set };
}
