/** Moving fields from a document to the one that takes its place. */

import type { SignDocumentDto, SignFieldDto } from '@weldsuite/app-api-client/schemas/weldsign';

/** The server's own slack for a field on the edge of its page, in points. */
const SLACK = 0.5;

/**
 * The fields with those of document `from` on `to` instead, at the same place.
 * A field whose page is gone, or no longer that large, stays behind (and goes
 * with its document).
 */
export function carryFields(fields: SignFieldDto[], from: string, to: Pick<SignDocumentDto, 'id' | 'pageSizes'>): SignFieldDto[] {
  return fields.map((field) => {
    if (field.documentId !== from) return field;
    const page = to.pageSizes[field.page];
    const fits = page && field.x + field.width <= page.width + SLACK && field.y + field.height <= page.height + SLACK;
    return fits ? { ...field, documentId: to.id } : field;
  });
}
