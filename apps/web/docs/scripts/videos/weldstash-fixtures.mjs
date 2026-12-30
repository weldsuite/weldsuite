/** The product catalogue WeldStash and WeldCommerce share, for the videos that add a product to it. */
import { legalEntitiesHandler, list } from '../screenshots/shot.mjs'

/** `/api/products` and a product's stock, starting from `seed`. A new product goes to the top of the list. */
export function productRoutes(seed) {
  const products = [...seed]
  const byPath = (url) => products.find((p) => p.id === url.pathname.split('/')[3])

  return [
    ['GET /api/products', () => list(products)],
    [
      'POST /api/products',
      ({ json }) => {
        const now = new Date().toISOString()
        const created = {
          barcode: null, costPrice: null, brand: null, vendor: null, description: null, images: [], featuredImageUrl: null,
          hasVariants: false, variantCount: 0, options: [], trackInventory: true, inventoryQuantity: 0,
          ...json,
          id: `prod_${products.length + 1}`,
          createdAt: now,
          updatedAt: now,
        }
        products.unshift(created)
        return { data: { id: created.id } }
      },
    ],
    [/^GET \/api\/products\/[^/]+$/, ({ url }) => ({ data: byPath(url) })],
    ['GET /api/inventory', () => list([])],
    ['GET /api/inventory-movements', () => list([])],
    legalEntitiesHandler,
  ]
}
