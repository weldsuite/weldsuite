/**
 * Selling a product on a marketplace (bol): `/products/:id/marketplaces`.
 * The for-sale status comes live from the marketplace, so it is only asked
 * for a product that has a listing.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createProductMarketplacesApi } from '@weldsuite/app-api-client/domains/product-marketplaces';
import { useAppApiClient } from '@/lib/api/use-app-api';

export const productMarketplaceKeys = {
  product: (productId: string) => ['commerce', 'product-marketplaces', productId] as const,
  list: (productId: string) => [...productMarketplaceKeys.product(productId), 'list'] as const,
  status: (productId: string, connectionId: string) =>
    [...productMarketplaceKeys.product(productId), 'status', connectionId] as const,
};

export function useProductMarketplaces(productId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: productMarketplaceKeys.list(productId),
    queryFn: async () => createProductMarketplacesApi(await getClient()).list(productId),
    enabled: !!productId,
  });
}

export function useProductMarketplaceStatus(productId: string, connectionId: string, enabled: boolean) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: productMarketplaceKeys.status(productId, connectionId),
    queryFn: async () => createProductMarketplacesApi(await getClient()).status(productId, connectionId),
    enabled: enabled && !!productId,
  });
}

/** Publishes the product on a connected account, or changes its price there. */
export function usePublishToMarketplace() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, connectionId, price }: { productId: string; connectionId: string; price: string }) =>
      createProductMarketplacesApi(await getClient()).publish(productId, connectionId, { price }),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: productMarketplaceKeys.product(vars.productId) });
    },
  });
}

export function useRemoveFromMarketplace() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, connectionId }: { productId: string; connectionId: string }) =>
      createProductMarketplacesApi(await getClient()).remove(productId, connectionId),
    onSuccess: (_, vars) => {
      // The removed offer has no status any more: drop it instead of asking for it again.
      qc.removeQueries({ queryKey: productMarketplaceKeys.status(vars.productId, vars.connectionId) });
      return qc.invalidateQueries({ queryKey: productMarketplaceKeys.list(vars.productId) });
    },
  });
}
