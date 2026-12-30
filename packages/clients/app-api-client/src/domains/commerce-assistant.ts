/** App-API WeldCommerce assistant client: `/api/commerce-assistant/*` (Rust only). */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type { AskAssistantInput, AssistantDonePage, ReadAnswerInput } from '../schemas/app-assistant';
import type {
  AnswerNewProductInput,
  AnswerOrderQuestionInput,
  ChangeOrderIdeaInput,
  CommerceAnswer,
  CommerceAssistantSettings,
  CommerceDoneWhat,
  CommerceDoneWhy,
  CommerceToday,
  CustomerMessage,
  ListOrdersNowQuery,
  ListProductsHelpQuery,
  NewProduct,
  NewProductBatch,
  OfferIdea,
  OfferIdeaRow,
  OrderAnswerResult,
  OrderIdea,
  OrderIdeaChange,
  OrderIdeaInput,
  OrderNowCounts,
  OrderNowRow,
  OrderQuestion,
  OrderReading,
  ProductHelpSummary,
  ProductIdeaInput,
  ProductRow,
  RewriteProductInput,
  StartOfferInput,
  StoreIdea,
  StoreIdeaInput,
  UpdateCommerceAssistantSettingsInput,
  WriteTextInput,
  WrittenText,
} from '../schemas/commerce-assistant';

const base = '/commerce-assistant';
const qs = (params: object) => buildQueryString(params as Record<string, unknown>);

export function createCommerceAssistantApi(api: ClientApi) {
  const get = <T>(path: string) => api.get<DataResponse<T>>(`${base}${path}`);
  const post = <T>(path: string, body: object = {}) => api.post<DataResponse<T>>(`${base}${path}`, body);
  return {
    today: () => get<CommerceToday>('/today'),
    settings: () => get<CommerceAssistantSettings>('/settings'),
    updateSettings: (data: UpdateCommerceAssistantSettingsInput) =>
      api.patch<DataResponse<CommerceAssistantSettings>>(`${base}/settings`, data),

    orders: (params: ListOrdersNowQuery = {}) => api.get<ListResponse<OrderNowRow>>(`${base}/orders${qs(params)}`),
    orderCounts: () => get<OrderNowCounts>('/orders/counts'),
    questions: () => get<OrderQuestion[]>('/questions'),
    answer: (id: string, data: AnswerOrderQuestionInput) =>
      post<OrderAnswerResult>(`/questions/${encodeURIComponent(id)}/answer`, data),
    /** What someone's own words mean (AI). */
    read: (id: string, data: ReadAnswerInput) => post<OrderReading>(`/questions/${encodeURIComponent(id)}/read`, data),
    /** A message to the customer about it, to send from the person's own mail (AI). */
    message: (id: string, data: { locale?: string } = {}) =>
      post<CustomerMessage>(`/questions/${encodeURIComponent(id)}/message`, data),

    done: (params: { before?: string; limit?: number } = {}) =>
      get<AssistantDonePage<CommerceDoneWhat, CommerceDoneWhy>>(`/done${qs(params)}`),
    undo: (id: string) => post<{ id: string }>(`/done/${id}/undo`),

    /** Reads an order from an email, PDF or photo (AI). Placing it is `POST /orders`. */
    orderIdea: (data: OrderIdeaInput) => post<OrderIdea>('/order-ideas', data),
    changeOrderIdea: (data: ChangeOrderIdeaInput) => post<OrderIdeaChange>('/order-ideas/change', data),

    /** Fills in draft products from a price list (AI). */
    newProducts: (data: ProductIdeaInput) => post<NewProductBatch>('/new-products', data),
    newProductBatches: () => get<Array<{ id: string; source: string; at: string; count: number }>>('/new-products'),
    newProductBatch: (id: string) => get<NewProductBatch>(`/new-products/${id}`),
    answerNewProduct: (batchId: string, productId: string, data: AnswerNewProductInput) =>
      post<{ productId: string }>(`/new-products/${batchId}/${productId}`, data),
    /** Changes a draft product by someone's words (AI). */
    rewriteProduct: (batchId: string, productId: string, data: RewriteProductInput) =>
      post<{ product: NewProduct; reply: string }>(`/new-products/${batchId}/${productId}/rewrite`, data),

    products: (params: ListProductsHelpQuery = {}) => api.get<ListResponse<ProductRow>>(`${base}/products${qs(params)}`),
    productSummary: () => get<ProductHelpSummary>('/products/summary'),
    writeText: (data: WriteTextInput) => post<WrittenText>('/products/write', data),

    offers: () => get<OfferIdeaRow[]>('/offers'),
    offer: (id: string) => get<OfferIdea>(`/offers/${encodeURIComponent(id)}`),
    startOffer: (id: string, data: StartOfferInput) => post<{ discountId: string }>(`/offers/${encodeURIComponent(id)}/start`, data),
    dismissOffer: (id: string) => post<{ id: string }>(`/offers/${encodeURIComponent(id)}/dismiss`),

    storeIdea: (siteId: string, data: StoreIdeaInput) => post<StoreIdea>(`/store/${siteId}/ideas`, data),

    ask: (data: AskAssistantInput) => post<CommerceAnswer>('/ask', data),
  };
}
