/**
 * Where picking another project takes the page that is open. A page that shows
 * "the current project" just reloads its data, but some pages name one record
 * in their address, which would otherwise stay on the old project.
 */

const PROJECT_PAGE = /^\/weldpanel\/projects\/[^/]+\/?$/;
/** Records that belong to one project: another project has no page at the same address. */
const RECORD_PAGE = /^(\/weldpanel\/(?:dashboards|heatmaps|metric-trees|recordings))\/[^/]+\/?$/;

/** The path to open after switching to `projectId`, or null to stay on this page. */
export function pathAfterProjectSwitch(pathname: string, projectId: string): string | null {
  if (PROJECT_PAGE.test(pathname)) return `/weldpanel/projects/${encodeURIComponent(projectId)}`;
  return RECORD_PAGE.exec(pathname)?.[1] ?? null;
}
