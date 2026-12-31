import { useCallback, useMemo, useState } from 'react';
import { Folder } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { CreateFolderDialog } from '@/app/welddrive/components/create-folder-dialog';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useAllDriveFolders } from '@/hooks/queries/use-drive-queries';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { folderTrail, topFolders } from './folders';
import type { OfficeAppKey } from './office-app';
import { folderIdOf, folderPath, homePath } from './paths';

const APPS: readonly OfficeAppKey[] = ['welddocs', 'weldsheets', 'weldboard'];

/**
 * Adds WeldDrive's folders to the static menu of WeldDocs, WeldSheets and
 * WeldBoard, the outermost ones; a folder's own folders are on its page, and
 * mark the outermost one here. In another module nothing is loaded and the
 * menu is left alone.
 */
export function useOfficeSidebarItems(moduleKey: string | null) {
  const { t } = useI18n();
  const pathname = usePathname();
  const app = APPS.find((key) => key === moduleKey) ?? null;
  // Files of the preview are kept in the browser, which has no folders.
  const preview = !!usePreviewMode();
  const canRead = useCan('folders:read');
  const canCreate = useCan('folders:create');
  const { data } = useAllDriveFolders(!!app && canRead && !preview);
  const [creating, setCreating] = useState(false);

  const openId = app && folderIdOf(app, pathname);
  const top = useMemo(() => topFolders(data?.data ?? []), [data]);
  const openTopId = useMemo(() => folderTrail(data?.data ?? [], openId)[0]?.id, [data, openId]);

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!app) return groups;
      const menu = openId
        ? // The home item is the list and every file, not the folders under its path.
          groups.map((group) => ({ ...group, items: group.items.map((item) => (item.href === homePath(app) ? { ...item, isActive: false } : item)) }))
        : groups;
      if (!data || (!top.length && !canCreate)) return menu;
      const folders: MenuGroupProps = {
        group: t.navigation.moduleSidebar.office.folders,
        items: top.map(({ id, name }) => ({ title: name, href: folderPath(app, id), icon: Folder, isActive: id === openTopId })),
        onAdd: canCreate ? () => setCreating(true) : undefined,
        addLabel: t.welddrive.createFolder.title,
        keepWhenEmpty: true,
      };
      return [...menu, folders];
    },
    [app, data, top, openId, openTopId, canCreate, t],
  );

  return { adjust, dialogs: app && canCreate ? <CreateFolderDialog open={creating} onOpenChange={setCreating} parentId={null} /> : null };
}
