/**
 * Shared API client interface — framework-agnostic.
 */

import type { StepUpHandler } from './step-up.js';
import type { UsageLimitHandler } from './usage-limit.js';

export interface ClientApiOptions {
  getToken: () => Promise<string | null>;
  /**
   * API origin. Either a fixed origin, or a function called on every request
   * with the full path (`/api/tickets/123`), for a client built before its
   * origin is known (the platform reads it from `/config.json` at boot, the
   * mobile apps from the chosen server).
   */
  baseUrl: string | ((path: string) => string);
  apiPrefix?: string;
  /**
   * Extra headers merged into every request after auth. Used by WeldBooks to
   * send `X-Accounting-Entity-Id` when the user has switched administration.
   */
  getExtraHeaders?: () => Record<string, string> | Promise<Record<string, string>>;
  /**
   * Asks the user to confirm their identity when the API refuses a sensitive
   * action with `MFA_REQUIRED` / `REVERIFICATION_REQUIRED` (`step-up.ts`).
   * Resolving `true` sends the request once more, with a fresh token from
   * `getToken`; without it, or on `false`, the refusal is thrown as usual.
   */
  onStepUp?: StepUpHandler;
  /**
   * Told when the API refuses a metered action with 402
   * `USAGE_LIMIT_REACHED` (`usage-limit.ts`); gets the error's `details`,
   * unparsed. The request still rejects as usual.
   */
  onUsageLimit?: UsageLimitHandler;
  /**
   * The UI language (`nl`, `en`, …) sent as `Accept-Language`, so the API
   * answers its error messages in it. Defaults to the `locale` cookie the
   * web apps keep (`@weldsuite/i18n`); without either, the browser's own
   * `Accept-Language` goes out. An explicit `Accept-Language` in
   * `getExtraHeaders` wins.
   */
  getLanguage?: () => string | null | undefined;
}

export interface ClientApi {
  get<T>(path: string): Promise<T>;
  getRaw(path: string): Promise<Response>;
  post<T>(path: string, data?: unknown): Promise<T>;
  put<T>(path: string, data?: unknown): Promise<T>;
  patch<T>(path: string, data?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
  postForm<T>(path: string, form: FormData): Promise<T>;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasMore: boolean;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: PaginationMeta;
}

export interface SingleResponse<T> {
  success: boolean;
  data: T;
}
