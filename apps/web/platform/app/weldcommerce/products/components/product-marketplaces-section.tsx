import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type {
  MarketplaceBlocker,
  ProductMarketplace,
} from '@weldsuite/app-api-client/schemas/product-marketplaces';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { ProseBlock, SectionHeader } from '@/components/objects/_shared/simple-object-panel';
import {
  useProductMarketplaces,
  useProductMarketplaceStatus,
  usePublishToMarketplace,
  useRemoveFromMarketplace,
} from '@/hooks/queries/use-product-marketplaces-queries';
import { getLocale, getTranslations } from '@/lib/i18n';
import { stripWorkspacePrefix } from '@/lib/workspace-url';
import { buildMarketplacePriceSchema, prefillPrice } from '../../lib/marketplaces';
import { countryName } from '../../lib/channels';
import { errorMessage, fill } from '../../lib/text';
import { money } from '../../lib/orders';

function rememberSettingsReturn(): void {
  try {
    sessionStorage.setItem('settings-return-url', stripWorkspacePrefix(globalThis.location.pathname) || '/');
  } catch {
    // Storage blocked: the Settings back button falls back to its default.
  }
}

function dateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function PriceForm({
  productId,
  marketplace,
  initialPrice,
}: Readonly<{ productId: string; marketplace: ProductMarketplace; initialPrice: string }>) {
  const t = getTranslations('commerce').marketplaces;
  const publish = usePublishToMarketplace();
  const schema = useMemo(() => buildMarketplacePriceSchema(), []);
  const form = useForm<{ price: string }>({
    resolver: zodResolver(schema),
    defaultValues: { price: initialPrice },
  });
  const listed = marketplace.listing !== null;

  const submit = async ({ price }: { price: string }) => {
    form.clearErrors('root');
    try {
      await publish.mutateAsync({ productId, connectionId: marketplace.connectionId, price });
      form.reset({ price });
      toast.success(listed ? t.priceChanged : t.published);
    } catch (err) {
      // bol's own reason for refusing stays on screen, next to the price.
      form.setError('root', { message: errorMessage(err, t.publishFailed) });
    }
  };

  const rootError = form.formState.errors.root?.message;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-2">
        <FormField
          control={form.control}
          name="price"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t.price}</FormLabel>
              <div className="flex gap-2">
                <FormControl>
                  <Input {...field} required inputMode="decimal" autoComplete="off" className="min-w-0 flex-1" />
                </FormControl>
                <Button type="submit" size="sm" disabled={publish.isPending}>
                  {publish.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  {listed ? t.changePrice : t.publish}
                </Button>
              </div>
              <FormDescription>{t.priceHint}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        {rootError && <InlineError>{rootError}</InlineError>}
      </form>
    </Form>
  );
}

/** Whether the offer can be bought per country, with bol's reasons when it can't. */
function SaleStatus({ productId, connectionId }: Readonly<{ productId: string; connectionId: string }>) {
  const t = getTranslations('commerce').marketplaces;
  const status = useProductMarketplaceStatus(productId, connectionId, true);

  if (status.isLoading) return <InlineSpinner />;
  if (status.error) return <InlineError>{t.statusFailed}</InlineError>;

  const countries = status.data?.data.countries ?? [];
  if (countries.length === 0) return <p className="text-xs text-muted-foreground">{t.statusUnknown}</p>;

  return (
    <ul className="space-y-2" aria-label={t.saleStatus}>
      {countries.map((country) => (
        <li key={country.countryCode} className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>{countryName(country.countryCode)}</span>
            <SoftBadge tone={country.forSale ? 'success' : 'warning'}>
              {country.forSale ? t.forSale : t.notForSale}
            </SoftBadge>
          </div>
          {country.reasons.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
              {country.reasons.map((reason) => (
                <li key={`${reason.category}:${reason.code}`} className="break-words">
                  {reason.description || reason.code}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function AccountCard({
  productId,
  marketplace,
  defaultPrice,
  blocked,
  canEdit,
}: Readonly<{
  productId: string;
  marketplace: ProductMarketplace;
  defaultPrice: string;
  blocked: boolean;
  canEdit: boolean;
}>) {
  const t = getTranslations('commerce').marketplaces;
  const remove = useRemoveFromMarketplace();
  const [confirming, setConfirming] = useState(false);
  const { listing, accountName, connectionStatus, connectionId } = marketplace;
  const title = `bol · ${accountName}`;
  const connectionLabels: Record<string, string> = getTranslations('settings').integrations.connectors.status;

  const confirmRemove = async () => {
    try {
      await remove.mutateAsync({ productId, connectionId });
      toast.success(t.removed);
      setConfirming(false);
    } catch (err) {
      toast.error(errorMessage(err, t.removeFailed));
    }
  };

  return (
    <section aria-label={title} className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium">{title}</h3>
        {connectionStatus !== 'active' && (
          <SoftBadge tone="warning">{connectionLabels[connectionStatus] ?? connectionStatus}</SoftBadge>
        )}
      </div>

      {listing ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t.currentPrice}</dt>
          <dd className="text-right tabular-nums">{money(listing.price, 'EUR')}</dd>
          <dt className="text-muted-foreground">{t.stock}</dt>
          <dd className="text-right tabular-nums">{listing.stock ?? '—'}</dd>
          <dt className="text-muted-foreground">{t.lastSynced}</dt>
          <dd className="text-right tabular-nums">{listing.lastSyncedAt ? dateTime(listing.lastSyncedAt) : t.neverSynced}</dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t.notListed}</p>
      )}

      {canEdit && !blocked && (
        <PriceForm
          // A new price from the server replaces what the form started with.
          key={listing?.price ?? 'new'}
          productId={productId}
          marketplace={marketplace}
          initialPrice={listing?.price ?? defaultPrice}
        />
      )}

      {listing && (
        <>
          <SaleStatus productId={productId} connectionId={connectionId} />
          {canEdit && (
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
              {t.remove}
            </Button>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t.removeTitle}
        description={fill(t.removeDescription, { account: accountName })}
        confirmLabel={t.remove}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={() => void confirmRemove()}
      />
    </section>
  );
}

function blockerText(blocker: MarketplaceBlocker, ean: string | null): string {
  const t = getTranslations('commerce').marketplaces.blockers;
  if (blocker === 'INVALID_EAN') return fill(t.INVALID_EAN, { ean: ean ?? '' });
  return t[blocker];
}

/**
 * The Marketplaces tab of the product panel (WeldCommerce): the product's offer
 * on each connected bol account. Publishing, repricing and removing need
 * `products:update`.
 */
export function ProductMarketplacesSection({
  productId,
  productPrice,
  currency,
  canEdit,
}: Readonly<{
  productId: string;
  productPrice: string | number | null | undefined;
  currency: string | null | undefined;
  canEdit: boolean;
}>) {
  const t = getTranslations('commerce').marketplaces;
  const query = useProductMarketplaces(productId);

  if (query.isLoading) return <InlineSpinner />;
  if (query.error || !query.data) return <InlineError className="mx-4 my-3">{t.loadFailed}</InlineError>;

  const { ean, blocker, marketplaces } = query.data.data;

  if (marketplaces.length === 0) {
    return (
      <div className="space-y-2 pb-3">
        <SectionHeader>{t.tab}</SectionHeader>
        <ProseBlock>
          {t.noAccount}{' '}
          <Link
            to="/settings/integrations/$id"
            params={{ id: 'bol' }}
            onClick={rememberSettingsReturn}
            className="font-medium text-primary underline underline-offset-2"
          >
            {t.connectLink}
          </Link>
        </ProseBlock>
      </div>
    );
  }

  return (
    <div className="space-y-3 px-4 pb-3">
      <SectionHeader>{t.tab}</SectionHeader>
      {blocker && <InfoBanner variant="warning">{blockerText(blocker, ean)}</InfoBanner>}
      {marketplaces.map((marketplace) => (
        <AccountCard
          key={marketplace.connectionId}
          productId={productId}
          marketplace={marketplace}
          defaultPrice={prefillPrice(productPrice, currency)}
          blocked={blocker !== null}
          canEdit={canEdit}
        />
      ))}
    </div>
  );
}
