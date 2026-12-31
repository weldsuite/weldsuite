/** App-API WeldKnow assistant client: `/api/knowledge/assistant/*` (Rust only). */

import type { ClientApi, DataResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  AnswerKnowQuestionInput,
  AskColleagueInput,
  AskKnowInput,
  KnowAnswer,
  KnowAnswerResponse,
  KnowAssistantSettings,
  KnowDonePage,
  KnowLook,
  KnowPageSource,
  KnowQuestion,
  KnowReadIn,
  KnowToday,
  ReadInInput,
  TellKnowInput,
  UpdateKnowAssistantSettingsInput,
} from '../schemas/know-assistant';

const base = '/knowledge/assistant';
const id = encodeURIComponent;

export function createKnowAssistantApi(api: ClientApi) {
  const get = <T>(path: string) => api.get<DataResponse<T>>(`${base}${path}`);
  const post = <T>(path: string, body: object = {}) => api.post<DataResponse<T>>(`${base}${path}`, body);
  return {
    today: () => get<KnowToday>('/today'),
    /** Looks for what is new since the last time (at most once every few hours). */
    look: (locale: string) => post<KnowLook>('/look', { locale }),
    /** The first day: reads what they choose and writes down what it learns. */
    readIn: (data: ReadInInput) => post<KnowReadIn>('/read-in', data),

    settings: () => get<KnowAssistantSettings>('/settings'),
    updateSettings: (data: UpdateKnowAssistantSettingsInput) =>
      api.patch<DataResponse<KnowAssistantSettings>>(`${base}/settings`, data),

    questions: () => get<KnowQuestion[]>('/questions'),
    question: (questionId: string) => get<KnowQuestion>(`/questions/${id(questionId)}`),
    /** Asks a colleague, or keeps the question for the caller to answer. */
    askColleague: (data: AskColleagueInput) => post<KnowQuestion>('/questions', data),
    answer: (questionId: string, data: AnswerKnowQuestionInput) =>
      post<KnowAnswerResponse>(`/questions/${id(questionId)}/answer`, data),

    /** What somebody says, as the changes it makes. */
    tell: (data: TellKnowInput) => post<KnowQuestion>('/tell', data),
    ask: (data: AskKnowInput) => post<KnowAnswer>('/ask', data),
    search: (q: string) => get<KnowPageSource[]>(`/search${buildQueryString({ q })}`),

    done: (params: { before?: string; limit?: number } = {}) => get<KnowDonePage>(`/done${buildQueryString(params)}`),
    undo: (doneId: string) => post<{ id: string }>(`/done/${id(doneId)}/undo`),

    /** The page is still right; asked again in half a year. */
    check: (pageId: string) => post<{ pageId: string; until: string }>(`/pages/${id(pageId)}/check`),
    uncheck: (pageId: string) => api.delete<DataResponse<{ pageId: string }>>(`${base}/pages/${id(pageId)}/check`),
  };
}

export type KnowAssistantApi = ReturnType<typeof createKnowAssistantApi>;
