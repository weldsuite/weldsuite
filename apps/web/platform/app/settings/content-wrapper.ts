/*
 * The content column of the settings layout, by path. Plain strings only, no
 * imports: the settings skeletons (route-tree code) read it too, so the
 * skeleton's column is the page's column.
 */

// `flex-1 min-h-0` rather than `h-full`: the same height, less the save bar's
// dock when a page shows one, so a full-height page scrolls above the bar.
const FULL_WIDTH_CLASS = 'flex-1 min-h-0';
const PAGE_PADDING_CLASS = 'px-4 md:px-6 pt-4 md:pt-[72px] pb-8';

// Pick the content wrapper classes for the current settings page.
export function getContentWrapperClassName(pathname: string): string {
  // Member detail, a role (its own App Store-style frame: apps column + the
  // role), integrations listing + detail, new number page, an entity's
  // invoice templates + their designer, WeldDesk's settings pages (built as
  // full-height app screens, the chat widget editor among them): full width
  if (
    /^\/settings\/team\/[^/]+$/.test(pathname) ||
    /^\/settings\/roles\/[^/]+$/.test(pathname) ||
    pathname === '/settings/integrations' ||
    /^\/settings\/integrations\/[^/]+$/.test(pathname) ||
    pathname === '/settings/apps/phone-numbers/new-number' ||
    // …except Email, a plain settings page in the standard column.
    (/^\/settings\/apps\/welddesk\/.+$/.test(pathname) && pathname !== '/settings/apps/welddesk/email') ||
    /^\/settings\/entities\/[^/]+\/invoice-templates(\/[^/]+)?$/.test(pathname)
  ) {
    return FULL_WIDTH_CLASS;
  }
  // Plans page - allow internal width control
  if (pathname === '/settings/plans') return PAGE_PADDING_CLASS;
  // WeldMerge: a wider column, its repository table has a team and an issue
  // sync picker on every row.
  if (pathname === '/settings/apps/weldmerge') return `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-5xl mx-auto`;
  // Every other settings page: one fixed column width. `w-full` matters, the
  // wrapper is a flex item and would otherwise shrink to its content;
  // `min-w-0` keeps a wide child (table, chart, preview) from pushing it past
  // the column, so the page clips or scrolls inside its own boxes instead.
  return `${PAGE_PADDING_CLASS} w-full min-w-0 max-w-[715px] mx-auto`;
}
