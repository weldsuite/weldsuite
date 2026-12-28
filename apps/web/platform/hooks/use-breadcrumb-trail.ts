import { useMemo } from 'react';
import { useMatches } from '@tanstack/react-router';
import { useFallbackLabelRegistry } from '@/components/layout/app-header-fallback-registry';
import { useBreadcrumbDefaults, useCurrentBreadcrumbsMaybe, type BreadcrumbSegment } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import type { BreadcrumbDescriptor, BreadcrumbLabelKey } from '@/lib/breadcrumbs/types';

interface TrailMatch {
  pathname: string;
  staticData?: { breadcrumb?: BreadcrumbDescriptor };
  loaderData?: unknown;
}

/** The page's path as the menus write it: no trailing slash, no `/preview` of the help docs' copies. */
function menuPath(path: string): string {
  const own = path.startsWith('/preview/') ? path.slice('/preview'.length) : path;
  return own.length > 1 && own.endsWith('/') ? own.slice(0, -1) : own;
}

/**
 * The pages below a module's own crumb, named by their route or by their
 * sidebar entry. A page with neither (a record, a path nobody named) is left
 * out: its slug is no name.
 */
export function pageSegments(
  matches: readonly TrailMatch[],
  sidebarLabels: ReadonlyMap<string, string>,
  resolveLabelKey: (key: BreadcrumbLabelKey) => string | undefined,
  moduleLabel: string | undefined,
): BreadcrumbSegment[] {
  const segments: BreadcrumbSegment[] = [];
  matches.forEach((match, index) => {
    const path = menuPath(match.pathname);
    const isPage = index === matches.length - 1;
    // The module's layout: its crumb is there already. Its index page is a page.
    if (!isPage && path.split('/').filter(Boolean).length <= 1) return;
    const descriptor = match.staticData?.breadcrumb;
    if (descriptor?.hidden) return;
    const loaded = (match.loaderData as { breadcrumbLabel?: string } | undefined)?.breadcrumbLabel?.trim();
    const label =
      loaded ||
      (descriptor?.labelKey && resolveLabelKey(descriptor.labelKey)) ||
      descriptor?.label ||
      sidebarLabels.get(path);
    if (!label || label === (segments.at(-1)?.label ?? moduleLabel)) return;
    segments.push({ label, href: descriptor?.href ?? match.pathname });
  });
  return segments;
}

/**
 * The header's trail: what the page set with `useBreadcrumbs`, else the
 * module's own crumb followed by the page the route names. Null without a
 * `BreadcrumbProvider`.
 */
export function useBreadcrumbTrail(): BreadcrumbSegment[] | null {
  const matches = useMatches();
  const { t } = useI18n();
  const sidebarLabels = useFallbackLabelRegistry();
  const current = useCurrentBreadcrumbsMaybe();
  const defaults = useBreadcrumbDefaults();

  return useMemo(() => {
    if (!current || !defaults || defaults.length === 0) return current;
    const setByPage =
      current.length !== defaults.length ||
      current.some((crumb, i) => crumb.label !== defaults[i].label || crumb.href !== defaults[i].href);
    if (setByPage) return current;
    return [
      ...defaults,
      ...pageSegments(matches, sidebarLabels, (key) => t.navigation.breadcrumbs[key], defaults.at(-1)?.label),
    ];
  }, [current, defaults, matches, sidebarLabels, t]);
}
