/**
 * One block of "Your overview": the library's `ChartSection` (bare on the
 * page, the title in the figures' regular weight, explained in a tooltip on
 * hover), its title linking to the full report or list. A user's own chart
 * has no link when it has no description, and carries its menu (`actions`)
 * on the title row.
 */

import type { ReactNode } from 'react';
import { Link, type LinkProps } from '@tanstack/react-router';
import { ChartSection } from '@weldsuite/ui/components/chart-section';

export function OverviewCard({
  title,
  info,
  to,
  actions,
  children,
}: Readonly<{ title: string; info?: string; to?: LinkProps['to']; actions?: ReactNode; children: ReactNode }>) {
  const heading = to ? (
    <Link to={to} className="hover:underline">
      {title}
    </Link>
  ) : (
    <span>{title}</span>
  );

  return (
    <ChartSection title={heading} info={info} actions={actions}>
      {children}
    </ChartSection>
  );
}
