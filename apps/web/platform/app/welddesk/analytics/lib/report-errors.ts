import { isApiError } from '@weldsuite/api-client';

/** What to tell someone whose change to a report failed: that their role does not allow it, or `failed`. */
export function reportErrorMessage(error: unknown, failed: string, notAllowed: string): string {
  return isApiError(error) && error.status === 403 ? notAllowed : failed;
}
