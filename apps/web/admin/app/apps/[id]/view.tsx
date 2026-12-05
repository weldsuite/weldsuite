import Link from '@/components/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { PageBody, PageContent } from '@/components/shell/admin-shell';
import type { EditAppPageData } from './data';
import { EditAppPanel } from './edit-app-panel';
import { adminCopy } from '@/lib/i18n';

export function EditAppPage({ app }: Readonly<EditAppPageData>) {
  return (
    <PageContent>
      <PageBody width="narrow" className="space-y-4">
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link href="/apps">
            <ArrowLeft className="h-4 w-4" />
            {adminCopy().appCatalog.backToCatalog}
          </Link>
        </Button>

        <EditAppPanel app={app} />
      </PageBody>
    </PageContent>
  );
}
