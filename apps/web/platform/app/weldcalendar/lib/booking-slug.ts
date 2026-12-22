import { isApiError } from '@weldsuite/api-client';

/** The server refused the booking link because another active page uses it. */
export const isSlugTakenError = (error: unknown): boolean => isApiError(error) && error.code === 'SLUG_TAKEN';
