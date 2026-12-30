/** The views of Products: all, what could do better, drafts, and the categories. */
import { useCan } from '@weldsuite/permissions/react';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { useProductHelpSummary } from '@/hooks/queries/use-commerce-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';

export type ProductsTab = 'all' | 'better' | 'draft' | 'categories';

function tabHref(tab: ProductsTab): string {
  if (tab === 'categories') return '/weldcommerce/categories';
  return tab === 'all' ? '/weldcommerce/products' : `/weldcommerce/products?view=${tab}`;
}

export function ProductsTabs({ value }: Readonly<{ value: ProductsTab }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.products;
  const router = useRouter();
  const canCategories = useCan('categories:read');
  const summary = useProductHelpSummary();
  const tabs: ProductsTab[] = ['all', 'better', 'draft', ...(canCategories ? (['categories'] as const) : [])];
  return (
    <SegmentedControl
      ariaLabel={copy.viewsLabel}
      value={value}
      onChange={(next) => router.push(tabHref(next))}
      options={tabs.map((tab) => {
        const count = tab === 'categories' ? undefined : summary.data?.[tab];
        return { value: tab, label: count === undefined ? copy.tabs[tab] : `${copy.tabs[tab]} ${count}` };
      })}
    />
  );
}
