/**
 * Reads route matches and renders the breadcrumb trail.
 * Kept separate from <AppHeader/> so re-renders are scoped to navigation,
 * not to drawer toggles or palette state.
 *
 * Prefer `BreadcrumbProvider` segments when a module layout supplies them,
 * completed with the page's name (`useBreadcrumbTrail`); otherwise derive from
 * TanStack route matches.
 */

import { Fragment, useEffect, useMemo } from 'react';
import { useMatches, Link } from '@tanstack/react-router';
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@weldsuite/ui/components/breadcrumb';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import {
  buildBreadcrumbSegments,
  collapseLongTrail,
  type BreadcrumbSegment,
  type MatchLike,
} from '@/lib/breadcrumbs/build-segments';
import { useFallbackLabelRegistry } from './app-header-fallback-registry';
import { useBreadcrumbTrail } from '@/hooks/use-breadcrumb-trail';
import { useI18n } from '@/lib/i18n/provider';
import { usePageTitle } from '@/hooks/use-page-title';

/**
 * Crumb sizing. The trail never wraps: when the header is narrow every crumb
 * truncates with an ellipsis on its own line. The parents give way first, down
 * to a few readable letters (`parentWidth`); then the current page (the last
 * crumb) does too.
 */
const CRUMB_PARENT = 'max-w-[200px] shrink-[999]';
const CRUMB_CURRENT = 'min-w-0 max-w-[320px] shrink';

/** The least room a parent crumb keeps: about four letters and the ellipsis, or all of a shorter label. */
const parentWidth = (seg: BreadcrumbSegment) => ({ minWidth: `${Math.min(6, (seg.label?.length ?? 0) * 0.75)}ch` });

interface AppHeaderTrailHandle {
  hideAll: boolean;
}

interface AppHeaderTrailProps {
  onResolved?: (handle: AppHeaderTrailHandle) => void;
}

export function AppHeaderTrail({ onResolved }: Readonly<AppHeaderTrailProps>) {
  const matches = useMatches();
  const { t } = useI18n();
  const registry = useFallbackLabelRegistry();
  const providerCrumbs = useBreadcrumbTrail();

  const { segments, hideAll } = useMemo(() => {
    if (providerCrumbs && providerCrumbs.length > 0) {
      const fromProvider: BreadcrumbSegment[] = providerCrumbs.map((seg) => ({
        label: seg.label,
        href: seg.href ?? '#',
        pending: false,
        source: 'static' as const,
      }));
      return { segments: fromProvider, hideAll: false };
    }

    const matchLike: MatchLike[] = matches.map((m) => ({
      pathname: m.pathname,
      status: m.status as MatchLike['status'],
      staticData: m.staticData as MatchLike['staticData'],
      loaderData: m.loaderData as MatchLike['loaderData'],
    }));
    return buildBreadcrumbSegments(matchLike, registry, (key) => t.navigation.breadcrumbs[key]);
  }, [matches, registry, providerCrumbs, t]);

  useEffect(() => {
    onResolved?.({ hideAll });
  }, [onResolved, hideAll]);

  // The tab title follows the trail ("Documents · WeldDocs · WeldSuite"), as under
  // `BreadcrumbHeader`; a title the page sets itself (an open document's name) wins.
  usePageTitle(hideAll ? [] : segments.map((segment) => segment.label));

  if (hideAll || segments.length === 0) return null;

  const { visible, ellipsis } = collapseLongTrail(segments, 4);

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {ellipsis ? (
          <>
            {visible[0] && (
              <Fragment key={`first-${visible[0].href}`}>
                <BreadcrumbItem className={CRUMB_PARENT} style={parentWidth(visible[0])}>
                  <SegmentLink seg={visible[0]} />
                </BreadcrumbItem>
                <BreadcrumbSeparator className="shrink-0" />
              </Fragment>
            )}
            <BreadcrumbItem className="shrink-0">
              <BreadcrumbEllipsis />
            </BreadcrumbItem>
            <BreadcrumbSeparator className="shrink-0" />
            {visible.slice(1).map((seg, i, arr) => {
              const isLast = i === arr.length - 1;
              return (
                <Fragment key={`mid-${seg.href}-${seg.label}`}>
                  <BreadcrumbItem className={isLast ? CRUMB_CURRENT : CRUMB_PARENT} style={isLast ? undefined : parentWidth(seg)}>
                    {isLast ? <SegmentPage seg={seg} /> : <SegmentLink seg={seg} />}
                  </BreadcrumbItem>
                  {!isLast && <BreadcrumbSeparator className="shrink-0" />}
                </Fragment>
              );
            })}
          </>
        ) : (
          visible.map((seg, i) => {
            const isLast = i === visible.length - 1;
            return (
              <Fragment key={`seg-${seg.href}-${seg.label}`}>
                <BreadcrumbItem className={isLast ? CRUMB_CURRENT : CRUMB_PARENT} style={isLast ? undefined : parentWidth(seg)}>
                  {isLast ? <SegmentPage seg={seg} /> : <SegmentLink seg={seg} />}
                </BreadcrumbItem>
                {!isLast && <BreadcrumbSeparator className="shrink-0" />}
              </Fragment>
            );
          })
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function SegmentLink({ seg }: Readonly<{ seg: ReturnType<typeof collapseLongTrail>['visible'][number] }>) {
  if (seg.pending) {
    return (
      <span
        data-testid="breadcrumb-skeleton"
        className="inline-block w-20 h-4 rounded bg-muted animate-pulse"
        aria-busy="true"
      />
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <BreadcrumbLink asChild>
          <Link to={seg.href} className="truncate">
            {seg.icon ? <seg.icon className="h-4 w-4 mr-1 inline-block align-text-bottom" /> : null}
            {seg.label}
          </Link>
        </BreadcrumbLink>
      </TooltipTrigger>
      <TooltipContent>{seg.label}</TooltipContent>
    </Tooltip>
  );
}

function SegmentPage({ seg }: Readonly<{ seg: ReturnType<typeof collapseLongTrail>['visible'][number] }>) {
  if (seg.pending) {
    return (
      <span
        data-testid="breadcrumb-skeleton"
        className="inline-block w-20 h-4 rounded bg-muted animate-pulse"
        aria-busy="true"
      />
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <BreadcrumbPage className="truncate font-medium">
          {seg.icon ? <seg.icon className="h-4 w-4 mr-1 inline-block align-text-bottom" /> : null}
          {seg.label}
        </BreadcrumbPage>
      </TooltipTrigger>
      <TooltipContent>{seg.label}</TooltipContent>
    </Tooltip>
  );
}
