
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useSearchParams } from '@/lib/router';
import { DomainsClient } from './domains-client';
import { useDomains } from '@/hooks/queries/use-host-queries';
import type { HostDomain } from '@/lib/api/domains/weldhost';

export default function DomainsPage() {
  const searchParams = useSearchParams();
  const currentPage = searchParams.get('page') ? Number.parseInt(searchParams.get('page')!) : 1;
  const status = searchParams.get('status') || undefined;
  const search = searchParams.get('search') || undefined;

  const { data, isPending, isError, refetch } = useDomains({
    page: currentPage,
    pageSize: 10,
    search,
    status,
  });

  // An empty list would say that there is nothing; say that loading failed instead.
  if (isError && !data) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  return <DomainsClient domains={(data?.domains ?? []) as unknown as HostDomain[]} isLoading={isPending} />;
}
