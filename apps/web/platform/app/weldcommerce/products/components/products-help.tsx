/**
 * WeldCommerce → Products: what you keep, what is free, what sold, and what
 * would help each product. The catalogue is WeldStash's (`/products`), so
 * create, edit and delete are the same as there.
 */
import { useMemo, useState } from 'react';
import { Camera, MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { ListProductsHelpQuery, ProductRow, ShopItem } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { ProductThumbnail } from '@/components/objects/product/product-thumbnail';
import { ProductDialog } from '@/app/weldstash/products/components/product-dialog';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { isCommerceAiAvailable, useProductHelpSummary, useProductsHelp } from '@/hooks/queries/use-commerce-assistant-queries';
import { useDeleteWeldstashProduct, useWeldstashProduct } from '@/hooks/queries/use-weldstash-queries';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { amount, number } from '../../lib/assistant-format';
import type { AssistantCopy } from '../../lib/assistant-text';
import { errorMessage, fill } from '../../lib/text';
import { useConfirmDelete } from '../../lib/use-confirm-delete';
import { HelpBanner } from './help-banner';
import { ProductsTabs } from './products-tabs';
import { WriteTextDialog } from './write-text-dialog';

type View = NonNullable<ListProductsHelpQuery['view']>;

/** The product form needs the whole record, which the list does not carry. */
function EditProduct({ id, onClose }: Readonly<{ id: string; onClose: () => void }>) {
  const product = useWeldstashProduct(id);
  if (!product.data) return null;
  return <ProductDialog open onOpenChange={(open) => !open && onClose()} product={product.data.data} showVatCategory />;
}

/** What would help the product; a link when pressing it does something about it. */
function HelpCell({ row, action }: Readonly<{ row: ProductRow; action: (() => void) | null }>) {
  const label = useI18n().t.weldcommerceAssistant.products.help[row.help];
  if (row.help === 'none') return <span className="text-muted-foreground">{label}</span>;
  if (!action) return <span>{label}</span>;
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto whitespace-normal p-0 text-left text-agent-ink"
      onClick={(event) => {
        event.stopPropagation();
        action();
      }}
    >
      {label}
    </Button>
  );
}

/** The menu of a row; an action left out is one the person may not do. */
function RowActions({ name, onEdit, onWrite, onDelete }: Readonly<{ name: string; onEdit?: () => void; onWrite?: () => void; onDelete?: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.products;
  if (!onEdit && !onDelete) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label={fill(copy.edit, { name })} onClick={(event) => event.stopPropagation()}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {onEdit ? <DropdownMenuItem onSelect={onEdit}>{t.common.actions.edit}</DropdownMenuItem> : null}
        {onWrite ? <DropdownMenuItem onSelect={onWrite}>{copy.help.no_text}</DropdownMenuItem> : null}
        {onDelete ? (
          <DropdownMenuItem className="text-destructive" onSelect={onDelete}>
            {t.common.actions.delete}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The ways to add products: from a list, which AI reads, or one by hand. */
function AddProducts({ ai, onCreate }: Readonly<{ ai: boolean; onCreate: () => void }>) {
  const copy = useI18n().t.weldcommerceAssistant.products;
  return (
    <>
      {ai ? (
        <Button asChild variant="outline" size="sm">
          <Link href="/weldcommerce/products/new-from-list">
            <Camera aria-hidden="true" />
            {copy.fromList}
          </Link>
        </Button>
      ) : null}
      <Button size="sm" onClick={onCreate}>
        <Plus aria-hidden="true" />
        {copy.newProduct}
      </Button>
    </>
  );
}

function emptyText(view: View, copy: AssistantCopy['products']): string {
  if (view === 'better') return copy.emptyBetter;
  return view === 'draft' ? copy.emptyDrafts : copy.empty;
}

export function ProductsHelp({ view, search, onSearch }: Readonly<{ view: View; search: string; onSearch: (value: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.products;
  const router = useRouter();
  const canCreate = useCan('products:create');
  const canUpdate = useCan('products:update');
  const canDelete = useCan('products:delete');
  const ai = isCommerceAiAvailable();
  const debounced = useDebounce(search, 300);
  const params = useMemo<ListProductsHelpQuery>(() => ({ view, limit: 50, ...(debounced ? { search: debounced } : {}) }), [view, debounced]);
  const query = useProductsHelp(params);
  const summary = useProductHelpSummary();
  const { open: openPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldcommerce/products');
  const remove = useDeleteWeldstashProduct();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [writing, setWriting] = useState<ShopItem | null>(null);
  useCreateIntent(() => {
    if (canCreate) setCreating(true);
  });
  const confirmDelete = useConfirmDelete<ProductRow>({
    title: t.commerce.products.confirmDelete,
    name: (row) => row.item.name,
    onDelete: async (row) => {
      try {
        await remove.mutateAsync(row.item.productId);
        toast.success(copy.deleted);
        void query.refetch();
      } catch (error) {
        toast.error(errorMessage(error, t.commerce.common.deleteFailed));
      }
    },
  });

  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);

  const canWrite = canUpdate && ai;
  const helpAction = (row: ProductRow): (() => void) | null => {
    if (canWrite && (row.help === 'no_text' || row.help === 'short_text')) return () => setWriting(row.item);
    if (row.help === 'offer') return () => router.push('/weldcommerce/discounts');
    if (row.help === 'ready_draft') return () => router.push('/weldcommerce/products/new-from-list');
    return null;
  };

  const columns: ListTableColumn<ProductRow>[] = [
    {
      id: 'product',
      header: copy.columns.product,
      width: 'flex-1 min-w-0',
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <ProductThumbnail url={row.item.imageUrl} />
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{row.item.name}</span>
              {row.status === 'draft' ? <SoftBadge tone="warning">{copy.draft}</SoftBadge> : null}
            </span>
            <span className="truncate text-xs text-muted-foreground">{row.categoryName}</span>
            <span className="text-xs @3xl/products:hidden"><HelpCell row={row} action={helpAction(row)} /></span>
          </span>
        </span>
      ),
    },
    { id: 'price', header: copy.columns.price, width: 'w-[88px] shrink-0', align: 'right', cell: (row) => <span className="tabular-nums">{amount(row.price, row.currency)}</span> },
    {
      id: 'keep',
      header: copy.columns.keep,
      width: 'hidden @3xl/products:block w-[76px] shrink-0',
      align: 'right',
      cell: (row) => <span className="tabular-nums">{row.margin === null ? '—' : `${Math.round(row.margin)}%`}</span>,
    },
    {
      id: 'free',
      header: copy.columns.free,
      width: 'hidden @4xl/products:block w-[84px] shrink-0',
      align: 'right',
      cell: (row) => <span className="tabular-nums">{row.free === null ? copy.notTracked : number(row.free)}</span>,
    },
    {
      id: 'sold',
      header: copy.columns.sold,
      width: 'hidden @4xl/products:block w-[104px] shrink-0',
      align: 'right',
      cell: (row) => <span className="tabular-nums">{number(row.sold30)}</span>,
    },
    {
      id: 'channels',
      header: copy.columns.channels,
      width: 'hidden @5xl/products:block w-[150px] shrink-0',
      cell: (row) => <span className="block truncate">{row.channels.length > 0 ? row.channels.join(', ') : copy.nowhere}</span>,
    },
    { id: 'help', header: copy.columns.help, width: 'hidden @3xl/products:block w-[22%] min-w-0', cell: (row) => <HelpCell row={row} action={helpAction(row)} /> },
    {
      id: 'actions',
      header: '',
      width: 'w-9 shrink-0',
      cell: (row) => (
        <RowActions
          name={row.item.name}
          onEdit={canUpdate ? () => setEditing(row.item.productId) : undefined}
          onWrite={canWrite ? () => setWriting(row.item) : undefined}
          onDelete={canDelete ? () => confirmDelete.request(row) : undefined}
        />
      ),
    },
  ];

  const empty = debounced ? copy.noResults : emptyText(view, copy);

  let body;
  if (query.isError && rows.length === 0) {
    body = (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  } else if (query.isPending) {
    body = <CommerceListSkeleton />;
  } else {
    body = (
      <>
        <ListTable
          columns={columns}
          data={rows}
          rowKey={(row) => `${row.item.productId}:${row.item.variantId ?? ''}`}
          rowLabel={(row) => row.item.name}
          onRowClick={(row) => openPanel({ type: 'product', id: row.item.productId })}
          emptyMessage={empty}
          headerWhenEmpty
        />
        {query.hasNextPage ? (
          <div className="flex justify-center p-3">
            <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {copy.loadMore}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-[57px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <ProductsTabs value={view} />
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={(event) => onSearch(event.target.value)} placeholder={copy.search} aria-label={copy.search} className="w-44" />
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/weldcommerce/products?view=table">{t.weldcommerceAssistant.orders.table}</Link>
          </Button>
          {canCreate ? <AddProducts ai={ai} onCreate={() => setCreating(true)} /> : null}
        </div>
      </header>
      <div className="@container/products min-h-0 flex-1 overflow-y-auto">
        {summary.data && view === 'all' ? <HelpBanner summary={summary.data} /> : null}
        {body}
      </div>
      {confirmDelete.dialog}
      {creating ? <ProductDialog open={creating} onOpenChange={setCreating} showVatCategory /> : null}
      {editing ? <EditProduct id={editing} onClose={() => setEditing(null)} /> : null}
      {writing ? <WriteTextDialog item={writing} onClose={() => setWriting(null)} /> : null}
    </div>
  );
}
