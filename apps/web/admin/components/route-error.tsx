import { Link, type ErrorComponentProps } from '@tanstack/react-router';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { PageBody, PageContent } from '@/components/shell/admin-shell';
import { adminCopy } from '@/lib/i18n';

/** What a page shows when its loader failed (Next showed its error overlay or a 500). */
export function RouteError({ error, reset }: Readonly<ErrorComponentProps>) {
  return (
    <PageContent>
      <PageBody width="narrow">
        <ErrorState message={error instanceof Error ? error.message : undefined} onRetry={reset} />
      </PageBody>
    </PageContent>
  );
}

/** A record that doesn't exist, or a path no route serves. */
export function NotFound() {
  const t = adminCopy().shell.notFound;
  return (
    <PageContent>
      <PageBody width="narrow">
        <EmptyState
          title={t.title}
          description={t.description}
          action={
            <Link to="/" className="text-sm underline underline-offset-2">
              {t.back}
            </Link>
          }
        />
      </PageBody>
    </PageContent>
  );
}
