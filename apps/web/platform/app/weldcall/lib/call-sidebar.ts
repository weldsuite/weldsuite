import type { MenuGroupProps } from '@/components/app-sidebar-layout';

/** The pages under `/weldcall/` that are not a call. */
const PAGES: ReadonlySet<string> = new Set(['new', 'history', 'people', 'contacts', 'analytics']);

/** Marks History, where calls are opened from, as the current page while a call is open. */
export function markCallHistory(groups: MenuGroupProps[], pathname: string): MenuGroupProps[] {
  const page = /^\/weldcall\/([^/]+)/.exec(pathname)?.[1];
  if (!page || PAGES.has(page)) return groups;
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => ({ ...item, isActive: item.href === '/weldcall/history' })),
  }));
}
