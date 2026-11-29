import { isApiError } from '@weldsuite/api-client';

/** 503 from `POST /query`: this install has no analytics store (no panel bucket). */
export function isAnalyticsUnavailable(error: unknown): boolean {
  return isApiError(error) && error.status === 503;
}

export function isForbidden(error: unknown): boolean {
  return isApiError(error) && error.status === 403;
}
