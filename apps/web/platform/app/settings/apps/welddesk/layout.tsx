import { useAppAccess } from '@/hooks/use-app-access';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';
import { DeskSettingsNav, DeskSettingsPicker } from './settings-nav';
import { DESK_SETTINGS_PATH } from './settings-sections';
import { DESK_SETTINGS_GRID_CLASS, DESK_SETTINGS_PAGE_CLASS } from '../../content-wrapper';

// The chat widget editor (chat-widget/<id>) is a full-screen editor with its
// own header and preview: it gets the whole width, without the column.
const WIDGET_EDITOR_PATTERN = new RegExp(`^${DESK_SETTINGS_PATH}/chat-widget/[^/]+$`);

/**
 * Settings → Apps → WeldDesk. The WeldDesk settings pages live here, inside
 * workspace Settings, rather than in the WeldDesk app. Each page sits in the
 * standard settings column, with a column listing WeldDesk's settings pages
 * beside it (a picker on narrow screens). The bare `/settings/apps/welddesk`
 * opens the first page, Chat widget. Some pages still set WeldDesk
 * breadcrumbs; the provider keeps that working, while the settings header
 * builds its own trail from the path.
 */
export default function WeldDeskSettingsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const pathname = usePathname();
  const { isInstalled, isLoading } = useAppAccess('welddesk');

  if (!isLoading && !isInstalled) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        {t.helpdesk.helpdeskLayout.appNotInstalled}
      </div>
    );
  }

  const content = isLoading ? <MatchedScreenSkeleton /> : <BreadcrumbProvider>{children}</BreadcrumbProvider>;
  if (WIDGET_EDITOR_PATTERN.test(pathname)) return content;

  return (
    <div className={`min-h-full ${DESK_SETTINGS_GRID_CLASS}`}>
      <aside className="hidden xl:flex xl:justify-end">
        <div className="w-60 border-r border-border pl-8 pt-[72px]">
          <DeskSettingsNav className="sticky top-6" />
        </div>
      </aside>
      <div className={DESK_SETTINGS_PAGE_CLASS}>
        {/* The column is hidden on phones and tablets; the picker takes its place. */}
        <DeskSettingsPicker className="mb-6 xl:hidden" />
        {content}
      </div>
    </div>
  );
}
