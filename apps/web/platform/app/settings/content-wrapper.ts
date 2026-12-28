/*
 * The content column of the settings layout, by path. Plain strings only, no
 * imports: the settings skeletons (route-tree code) read it too, so the
 * skeleton's column is the page's column.
 */

// `flex-1 min-h-0` rather than `h-full`: the same height, less the save bar's
// dock when a page shows one, so a full-height page scrolls above the bar.
const FULL_WIDTH_CLASS = 'flex-1 min-h-0';
const PAGE_PADDING_CLASS = 'px-4 md:px-6 pt-4 md:pt-[72px] pb-8';

// WeldDesk's settings (app/settings/apps/welddesk/layout.tsx): its column of
// pages in the left margin, the page itself in the standard settings column.
// The side tracks share what is left, so the page sits where every other
// settings page does; the left one keeps 240px for the column when space is
// tight. The page track is the standard column's 715px, its padding included.
// Below `xl` (a tablet, where the Settings menu is beside the page too) there is
// no room for the column: the page stands alone, under a picker.
export const DESK_SETTINGS_GRID_CLASS = 'xl:grid xl:grid-cols-[minmax(240px,1fr)_minmax(0,715px)_minmax(0,1fr)]';
export const DESK_SETTINGS_PAGE_CLASS = `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-[715px] mx-auto`;

// Pick the content wrapper classes for the current settings page.
export function getContentWrapperClassName(pathname: string): string {
  // Member detail, a role (its own App Store-style frame: apps column + the
  // role), integrations listing + detail, new number page, an entity's
  // invoice templates + their designer, WeldDesk's settings (their layout
  // draws the standard column itself, with a column of pages beside it): full width
  if (
    /^\/settings\/team\/[^/]+$/.test(pathname) ||
    /^\/settings\/roles\/[^/]+$/.test(pathname) ||
    pathname === '/settings/integrations' ||
    /^\/settings\/integrations\/[^/]+$/.test(pathname) ||
    pathname === '/settings/apps/phone-numbers/new-number' ||
    /^\/settings\/apps\/welddesk(\/.*)?$/.test(pathname) ||
    /^\/settings\/entities\/[^/]+\/invoice-templates(\/[^/]+)?$/.test(pathname)
  ) {
    return FULL_WIDTH_CLASS;
  }
  // Plans page - allow internal width control
  if (pathname === '/settings/plans') return PAGE_PADDING_CLASS;
  // WeldMerge: a wider column, its repository table has a team and an issue
  // sync picker on every row.
  if (pathname === '/settings/apps/weldmerge') return `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-5xl mx-auto`;
  // The activity log: wider still, so its six columns (the description on one
  // line) fit without scrolling sideways.
  if (pathname === '/settings/activity') return `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-6xl mx-auto`;
  // Every other settings page: one fixed column width. `w-full` matters, the
  // wrapper is a flex item and would otherwise shrink to its content;
  // `min-w-0` keeps a wide child (table, chart, preview) from pushing it past
  // the column, so the page clips or scrolls inside its own boxes instead.
  return `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-[715px] mx-auto`;
}
