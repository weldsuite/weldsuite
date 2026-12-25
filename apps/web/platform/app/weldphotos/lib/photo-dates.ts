/** Dates in WeldPhotos: a photo's `takenAt` is a wall clock written as UTC, so it is read and shown in UTC. */

import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';

const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(getIntlLocale(getLocale()), { ...options, timeZone: 'UTC' }).format(new Date(iso));

/** `YYYY-MM` of a photo. */
export const monthOf = (photo: Pick<Photo, 'takenAt'>) => photo.takenAt.slice(0, 7);

/** "December 2026" */
export function monthLabel(month: string): string {
  const label = format(`${month}-01T00:00:00Z`, { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "24 December 2026 at 20:15" */
export const takenLabel = (iso: string) => format(iso, { dateStyle: 'long', timeStyle: 'short' });

/** `1:05`, `1:02:09` */
export function durationLabel(ms: number): string {
  const total = Math.round(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const start = hours > 0 ? `${hours}:${two(minutes)}` : String(minutes);
  return `${start}:${two(total % 60)}`;
}

export interface PhotoGroup {
  month: string;
  photos: Photo[];
}

/** Photos, newest first, by the month they were taken in. */
export function groupByMonth(photos: readonly Photo[]): PhotoGroup[] {
  const groups: PhotoGroup[] = [];
  for (const photo of photos) {
    const month = monthOf(photo);
    const group = groups.at(-1);
    if (group?.month === month) group.photos.push(photo);
    else groups.push({ month, photos: [photo] });
  }
  return groups;
}
