/**
 * App-API client for selling a product on a marketplace (bol):
 * `/api/products/:id/marketplaces`.
 */

import type { ClientApi, DataResponse } from '../types';
import type {
  MarketplaceStatus,
  ProductMarketplace,
  ProductMarketplaces,
  PublishToMarketplaceInput,
} from '../schemas/product-marketplaces';

export function createProductMarketplacesApi(api: ClientApi) {
  const listingPath = (productId: string, connectionId: string) =>
    `/products/${productId}/marketplaces/${connectionId}`;

  return {
    list(productId: string): Promise<DataResponse<ProductMarketplaces>> {
      return api.get<DataResponse<ProductMarketplaces>>(`/products/${productId}/marketplaces`);
    },

    /** Publishes the product on the account, or changes its price. */
    publish(
      productId: string,
      connectionId: string,
      data: PublishToMarketplaceInput,
    ): Promise<DataResponse<ProductMarketplace>> {
      return api.put<DataResponse<ProductMarketplace>>(listingPath(productId, connectionId), data);
    },

    /** Takes the offer off the marketplace. */
    remove(productId: string, connectionId: string): Promise<void> {
      return api.delete<void>(listingPath(productId, connectionId));
    },

    /** Whether the offer is for sale per country, asked from the marketplace now. */
    status(productId: string, connectionId: string): Promise<DataResponse<MarketplaceStatus>> {
      return api.get<DataResponse<MarketplaceStatus>>(`${listingPath(productId, connectionId)}/status`);
    },
  };
}
