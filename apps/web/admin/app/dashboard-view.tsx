import Link from '@/components/link';
import { ArrowRight, Building2, Package } from 'lucide-react';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';
import type { DashboardPageData } from './dashboard-data';

export function DashboardPage({ greetingName, appStats }: Readonly<DashboardPageData>) {
  const t = adminCopy().dashboard;
  const cards: { href: string; icon: typeof Package; title: string; description: string; stat: string | null }[] = [
    {
      href: '/apps',
      icon: Package,
      title: t.appsTitle,
      description: t.appsDescription,
      stat: fill(t.appsStat, { published: formatNumber(appStats.published), total: formatNumber(appStats.total) }),
    },
    {
      href: '/workspaces',
      icon: Building2,
      title: t.workspacesTitle,
      description: t.workspacesDescription,
      stat: null,
    },
  ];

  return (
    <PageContent>
      <PageBody className="space-y-8">
        <PageHeading
          title={fill(t.welcome, { name: greetingName })}
          description={t.description}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <Link key={card.href} href={card.href} className="group">
              <Card className="h-full py-6 transition-all hover:border-primary/50 hover:shadow-sm">
                <CardContent className="px-6">
                  <div className="flex items-start justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                      <card.icon className="h-5 w-5 text-primary" />
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  <h3 className="mt-4 text-sm font-medium">{card.title}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">{card.description}</p>
                  {card.stat && (
                    <p className="mt-3 text-xs font-medium tabular-nums text-foreground/80">
                      {card.stat}
                    </p>
                  )}
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </PageBody>
    </PageContent>
  );
}
