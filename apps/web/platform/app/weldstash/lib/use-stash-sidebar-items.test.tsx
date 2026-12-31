/** The number next to Questions in the menu. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelpCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';

const env = vi.hoisted(() => ({ canRead: true, questions: vi.fn() }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canRead }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: { questions: env.questions } }) }));

import { I18nProvider } from '@/lib/i18n/provider';
import { useStashSidebarItems } from './use-stash-sidebar-items';

const groups: MenuGroupProps[] = [
  { group: 'WeldAgent', items: [{ title: 'Questions', href: '/weldstash/questions', icon: HelpCircle }, { title: 'Done', href: '/weldstash/done', icon: HelpCircle }] },
];

function sidebar(enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider>{children}</I18nProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useStashSidebarItems(enabled), { wrapper });
  return () => result.current.adjust(groups)[0]?.items.map((item) => [item.badge, item.badgeLabel]);
}
const waiting = (mine: number, others = 0) => ({ data: [...Array.from({ length: mine }, () => ({ mine: true })), ...Array.from({ length: others }, () => ({ mine: false }))] });

beforeEach(() => {
  env.canRead = true;
  env.questions.mockReset();
});

describe('useStashSidebarItems', () => {
  it('counts only the questions meant for this person', async () => {
    env.questions.mockResolvedValue(waiting(1, 4));
    const items = sidebar();
    await waitFor(() => expect(items()).toEqual([['1', '1 question waits for you'], [undefined, undefined]]));
  });

  it('stops counting at 99', async () => {
    env.questions.mockResolvedValue(waiting(100));
    const items = sidebar();
    await waitFor(() => expect(items()?.[0]).toEqual(['99+', '100 questions wait for you']));
  });

  it('leaves the menu as it is when nothing waits', async () => {
    env.questions.mockResolvedValue(waiting(0, 2));
    const items = sidebar();
    await waitFor(() => expect(env.questions).toHaveBeenCalled());
    expect(items()?.[0]).toEqual([undefined, undefined]);
  });

  it('asks nothing outside WeldStash or without the permission', () => {
    sidebar(false);
    env.canRead = false;
    sidebar();
    expect(env.questions).not.toHaveBeenCalled();
  });
});
