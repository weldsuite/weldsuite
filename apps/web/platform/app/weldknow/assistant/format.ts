/** How the assistant's screens write dates, counts and people. */
import { useMemo } from 'react';
import { useAskableMembers } from '@/components/accounting/questions/ask-question-dialog';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';

/** A moment as `8 January`, with the year when it is not this one. */
export function formatDay(value: string, locale: string = getLocale(), now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year }).format(date);
}

export function useKnowFormat() {
  const locale = getLocale();
  return {
    locale,
    day: (value: string) => formatDay(value, locale),
    plural: (count: number, forms: { one: string; other: string }) => plural(count, forms, locale),
  };
}

export type KnowFormat = ReturnType<typeof useKnowFormat>;

/** Colleagues, and a name for an id. */
export function useColleagues() {
  const { t } = useI18n();
  const members = useAskableMembers(true);
  const someone = t.weldknowAssistant.common.someone;
  return useMemo(() => {
    const names = new Map(members.map((member) => [member.userId, member.name]));
    return {
      members,
      name: (id: string | null | undefined) => (id ? names.get(id) : undefined) ?? someone,
      knows: (id: string | null | undefined) => !!id && names.has(id),
    };
  }, [members, someone]);
}

/** "Good morning" by the clock of the person. */
export function greetingFor(hour: number, copy: { morning: string; afternoon: string; evening: string }): string {
  if (hour < 12) return copy.morning;
  return hour < 18 ? copy.afternoon : copy.evening;
}
