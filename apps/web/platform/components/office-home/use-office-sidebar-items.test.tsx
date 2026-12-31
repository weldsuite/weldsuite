import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { FileText, Users } from 'lucide-react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';

const state = vi.hoisted(() => ({ pathname: '/welddocs', preview: null as unknown, denied: [] as string[], folders: undefined as unknown, asked: [] as boolean[] }));
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => state.preview }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !state.denied.includes(permission) }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useAllDriveFolders: (enabled: boolean) => {
    state.asked.push(enabled);
    return { data: enabled && state.folders ? { data: state.folders } : undefined };
  },
}));
vi.mock('@/app/welddrive/components/create-folder-dialog', () => ({ CreateFolderDialog: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});

import { useOfficeSidebarItems } from './use-office-sidebar-items';

const MENU: MenuGroupProps[] = [
  { group: 'General', items: [{ title: 'Documents', href: '/welddocs', icon: FileText }, { title: 'Shared with me', href: '/welddocs/shared', icon: Users }] },
];
const menu = (moduleKey = 'welddocs') => renderHook(() => useOfficeSidebarItems(moduleKey)).result.current.adjust(MENU);

beforeEach(() => {
  Object.assign(state, { pathname: '/welddocs', preview: null, denied: [], asked: [], folders: [{ id: 'f_b', name: 'Team', parentId: null }, { id: 'f_a', name: 'Clients', parentId: null }, { id: 'f_c', name: 'Acme', parentId: 'f_a' }] });
});

describe('useOfficeSidebarItems', () => {
  it('lists the outermost WeldDrive folders after the menu, with a way to add one', () => {
    const groups = menu();
    expect(groups).toHaveLength(2);
    expect(groups[1]!.group).toBe('Folders');
    expect(groups[1]!.items.map((i) => [i.title, i.href])).toEqual([['Clients', '/welddocs/folders/f_a'], ['Team', '/welddocs/folders/f_b']]);
    expect(groups[1]!.onAdd).toBeTypeOf('function');
  });

  it('marks the outermost folder in a folder inside it, not Documents', () => {
    state.pathname = '/welddocs/folders/f_c';
    const groups = menu();
    expect(groups[1]!.items.map((i) => i.isActive)).toEqual([true, false]);
    expect(groups[0]!.items[0]!.isActive).toBe(false);
  });

  it.each(['weldsheets', 'weldboard'])('has them in %s too, under its own path', (app) => {
    expect(menu(app)[1]!.items.map((i) => i.href)).toEqual([`/${app}/folders/f_a`, `/${app}/folders/f_b`]);
  });

  it('leaves the group out with nothing to show or add', () => {
    state.folders = [];
    expect(menu()).toHaveLength(2);
    state.denied = ['folders:create'];
    expect(menu()).toHaveLength(1);
  });

  it('asks WeldDrive nothing outside the office apps, in the preview, or without the right to', () => {
    expect(menu('weldcrm')).toBe(MENU);
    state.preview = { basePath: '/preview' };
    expect(menu()).toHaveLength(1);
    state.preview = null;
    state.denied = ['folders:read'];
    expect(menu()).toHaveLength(1);
    expect(state.asked).not.toContain(true);
  });
});
