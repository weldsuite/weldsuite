/** What the address says of a page of photos. */
export interface PhotoSearch {
  /** The photo that is open. */
  photo?: string;
  /** `YYYY-MM`: the timeline starts at this month. */
  month?: string;
  kind?: 'photo' | 'video';
  q?: string;
}

export function readPhotoSearch(search: Record<string, unknown>): PhotoSearch {
  const text = (key: string) => (typeof search[key] === 'string' || typeof search[key] === 'number' ? String(search[key]) || undefined : undefined);
  const month = text('month');
  const kind = text('kind');
  return {
    photo: text('photo'),
    month: month && /^\d{4}-\d{2}$/.test(month) ? month : undefined,
    kind: kind === 'photo' || kind === 'video' ? kind : undefined,
    q: text('q'),
  };
}
