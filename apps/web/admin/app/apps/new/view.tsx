import Link from '@/components/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import type { NewAppPageData } from './data';
import { NewAppForm } from './new-app-form';
import { adminCopy } from '@/lib/i18n';

export function NewAppPage(_props: Readonly<NewAppPageData>) {
  const t = adminCopy().appCatalog;
  return (
    <PageContent>
      <PageBody width="narrow" className="space-y-4">
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link href="/apps">
            <ArrowLeft className="h-4 w-4" />
            {t.backToCatalog}
          </Link>
        </Button>

        <PageHeading title={t.create.title} description={t.create.description} />

        <NewAppForm />
      </PageBody>
    </PageContent>
  );
}
