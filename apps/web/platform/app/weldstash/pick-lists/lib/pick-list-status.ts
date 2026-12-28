import { getTranslations } from '@/lib/i18n';

/** A pick list's status in the UI language; one this build doesn't know shows as it is. */
export function pickListStatusLabel(status: string): string {
  const labels: Record<string, string> = getTranslations('weldstash').pickListStatus;
  return labels[status] ?? status.replaceAll('_', ' ');
}

/** A pick list line's status in the UI language; a line without one is still to be picked. */
export function pickLineStatusLabel(lineStatus: string | null | undefined): string {
  const status = lineStatus ?? 'pending';
  const labels: Record<string, string> = getTranslations('weldstash').picking.lineStatus;
  return labels[status] ?? status.replaceAll('_', ' ');
}
