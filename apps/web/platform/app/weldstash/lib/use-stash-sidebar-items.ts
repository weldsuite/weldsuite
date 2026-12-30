/** WeldStash's menu with how many questions wait for you, next to Questions. */
import { useCan } from '@weldsuite/permissions/react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useStashQuestions } from '@/hooks/queries/use-stash-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';

export function useStashSidebarItems(enabled: boolean) {
  const { t } = useI18n();
  const canRead = useCan('inventory:read');
  const questions = useStashQuestions({ enabled: enabled && canRead });
  const waiting = enabled ? (questions.data?.filter((question) => question.mine).length ?? 0) : 0;
  return {
    adjust: (groups: MenuGroupProps[]): MenuGroupProps[] =>
      waiting === 0
        ? groups
        : groups.map((group) => ({
            ...group,
            items: group.items.map((item) =>
              item.href === '/weldstash/questions'
                ? { ...item, badge: waiting > 99 ? '99+' : String(waiting), badgeLabel: plural(waiting, t.weldstashAssistant.menu.waiting, getLocale()) }
                : item,
            ),
          })),
  };
}
