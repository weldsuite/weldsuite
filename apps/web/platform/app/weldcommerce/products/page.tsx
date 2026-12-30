import { Suspense } from 'react';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { useRouter, useSearchParams } from '@/lib/router';
import { ProductsHelp } from './components/products-help';
import ProductsTablePage from './components/products-table-page';

function ProductsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = searchParams.get('view');
  // A status filter is one the table has and the simple list has not.
  if (view === 'table' || searchParams.get('status')) return <ProductsTablePage />;

  const setSearch = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set('search', value);
    else params.delete('search');
    const query = params.toString();
    const suffix = query ? `?${query}` : '';
    router.replace(`/weldcommerce/products${suffix}`);
  };

  return (
    <ProductsHelp
      view={view === 'better' || view === 'draft' ? view : 'all'}
      search={searchParams.get('search') ?? ''}
      onSearch={setSearch}
    />
  );
}

export default function CommerceProductsPage() {
  return (
    <Suspense fallback={<CommerceListSkeleton />}>
      <ProductsPageContent />
    </Suspense>
  );
}
