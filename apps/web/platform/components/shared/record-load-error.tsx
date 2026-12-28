/**
 * What a record's page shows when the record didn't load. Only a 404 says it is
 * gone, with the way back to the list; anything else (a server error, no
 * connection) says that loading failed and offers another try.
 */

import type { ComponentType } from 'react';
import { isApiError } from '@weldsuite/api-client';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Link } from '@/lib/router';

interface RecordLoadErrorProps {
  /** The query's error; none means the server answered without a record. */
  error: unknown;
  icon?: ComponentType<{ className?: string }>;
  /** "This issue does not exist or was removed." */
  notFound: string;
  backHref: string;
  backLabel: string;
  onRetry: () => void;
}

export function RecordLoadError({ error, icon, notFound, backHref, backLabel, onRetry }: Readonly<RecordLoadErrorProps>) {
  const gone = !error || (isApiError(error) && error.status === 404);
  return (
    <div className="p-6">
      {gone ? (
        <EmptyState
          icon={icon}
          title={notFound}
          action={
            <Button asChild variant="outline">
              <Link href={backHref}>{backLabel}</Link>
            </Button>
          }
        />
      ) : (
        <ErrorState onRetry={onRetry} />
      )}
    </div>
  );
}
