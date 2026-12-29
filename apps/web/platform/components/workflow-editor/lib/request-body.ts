/** What the request body field shows for a stored body. */
export function formatRequestBody(body: unknown): string {
  if (body === undefined || body === null) return '';
  return typeof body === 'string' ? body : JSON.stringify(body, null, 2);
}

/**
 * A body that is a JSON object or list is stored as one, so a variable inside
 * it is escaped when the step runs. Anything else goes out as typed.
 */
export function parseRequestBody(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : text;
  } catch {
    return text;
  }
}
