/** App-API WeldStash assistant client: `/api/stash-assistant/*` (Rust only). */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type { AskAssistantInput, AssistantDonePage, ReadAnswerInput } from '../schemas/app-assistant';
import type {
  AnswerMoveInput,
  AnswerStashQuestionInput,
  ChooseSupplierInput,
  CountIdeas,
  CountLineInput,
  CountLineResult,
  CountRound,
  KeepSupplierInput,
  ListStockQuery,
  MessageDraft,
  MessageDraftInput,
  PackingAdvice,
  PackingQueueItem,
  ReadSlip,
  ReadSlipInput,
  RoundWalk,
  StartCountInput,
  StartRoundInput,
  StashAnswer,
  StashAnswerResult,
  StashAssistantSettings,
  StashBuying,
  StashDoneWhat,
  StashDoneWhy,
  StashQuestion,
  StashReading,
  StashRounds,
  StashToday,
  StockAhead,
  StockRow,
  UpdateStashAssistantSettingsInput,
  WarehouseMap,
} from '../schemas/stash-assistant';

const base = '/stash-assistant';
const qs = (params: object) => buildQueryString(params as Record<string, unknown>);

export function createStashAssistantApi(api: ClientApi) {
  const get = <T>(path: string) => api.get<DataResponse<T>>(`${base}${path}`);
  const post = <T>(path: string, body: object = {}) => api.post<DataResponse<T>>(`${base}${path}`, body);
  return {
    today: () => get<StashToday>('/today'),
    settings: () => get<StashAssistantSettings>('/settings'),
    updateSettings: (data: UpdateStashAssistantSettingsInput) =>
      api.patch<DataResponse<StashAssistantSettings>>(`${base}/settings`, data),

    questions: () => get<StashQuestion[]>('/questions'),
    answer: (id: string, data: AnswerStashQuestionInput) =>
      post<StashAnswerResult>(`/questions/${encodeURIComponent(id)}/answer`, data),
    /** What someone's own words mean (AI). */
    read: (id: string, data: ReadAnswerInput) => post<StashReading>(`/questions/${encodeURIComponent(id)}/read`, data),
    /** A message about it, to send from the person's own mail (AI). */
    message: (id: string, data: MessageDraftInput) =>
      post<MessageDraft>(`/questions/${encodeURIComponent(id)}/message`, data),

    done: (params: { before?: string; limit?: number } = {}) =>
      get<AssistantDonePage<StashDoneWhat, StashDoneWhy>>(`/done${qs(params)}`),
    undo: (id: string) => post<{ id: string }>(`/done/${id}/undo`),

    buying: () => get<StashBuying>('/buying'),
    chooseSupplier: (data: ChooseSupplierInput) => post<StashBuying>('/buying/choose-supplier', data),
    keepSupplier: (data: KeepSupplierInput) => post<StashBuying>('/buying/keep-supplier', data),

    stock: (params: ListStockQuery = {}) => api.get<ListResponse<StockRow>>(`${base}/stock${qs(params)}`),
    stockAhead: (productId: string, variantId?: string | null) =>
      get<StockAhead>(`/stock/${productId}${qs({ variantId: variantId ?? undefined })}`),

    rounds: (warehouseId?: string) => get<StashRounds>(`/rounds${qs({ warehouseId })}`),
    startRound: (data: StartRoundInput) => post<RoundWalk>('/rounds', data),
    round: (id: string) => get<RoundWalk>(`/rounds/${id}`),
    /** Puts back what was set aside and frees the orders; only before anything was picked. */
    cancelRound: (id: string) => post<{ id: string }>(`/rounds/${id}/cancel`),
    finishRound: (id: string) => post<{ id: string; pickListIds: string[] }>(`/rounds/${id}/finish`),

    packingQueue: () => get<PackingQueueItem[]>('/packing'),
    packing: (pickListId: string) => get<PackingAdvice>(`/packing/${pickListId}`),

    warehouse: (warehouseId?: string) => get<WarehouseMap>(`/warehouse${qs({ warehouseId })}`),
    answerMove: (id: string, data: AnswerMoveInput) => post<{ id: string }>(`/warehouse/moves/${encodeURIComponent(id)}`, data),

    countIdeas: (warehouseId?: string) => get<CountIdeas>(`/counts${qs({ warehouseId })}`),
    startCount: (data: StartCountInput) => post<CountRound>('/counts', data),
    count: (id: string) => get<CountRound>(`/counts/${id}`),
    countLine: (id: string, lineId: string, data: CountLineInput) =>
      post<CountLineResult>(`/counts/${id}/lines/${lineId}`, data),

    /** Reads a photo or PDF of a packing slip (AI). Receiving is `POST /purchase-orders/:id/receive`. */
    readSlip: (data: ReadSlipInput) => post<ReadSlip>('/receiving/read', data),

    ask: (data: AskAssistantInput) => post<StashAnswer>('/ask', data),
  };
}
