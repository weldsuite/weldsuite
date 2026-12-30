/**
 * The document a PDF was written from, kept inside the PDF so it can be edited
 * again (WeldSign's written documents). It goes where PDF has room for an
 * application's own data: the catalog's page-piece dictionary, which viewers
 * neither show nor list as an attachment. The reader takes only files as the
 * writer left them: another program that saves the PDF may have changed its
 * pages, and then the document inside no longer matches them.
 */

import type { DocModel, DocSnapshot } from '../../model/document';
import { isWellFormedSnapshot } from '../../ops/snapshot-shape';
import { fromLatin1 } from './bytes';
import { literal, pdfDate, ref, type PdfWriter } from './pdf-writer';

/** The catalog is the writer's first object, so the entry is near the start of the file. */
const HEAD_BYTES = 4096;
const TAIL_BYTES = 64;
/** `0000000015 00000 n \n` */
const XREF_ENTRY = 20;
/** How far the document may expand when it is read. */
const MAX_SOURCE_BYTES = 128 * 1024 * 1024;
/** The date is `pdfDate`'s, of a fixed length, so that a crafted file can't make the search slow. */
const ENTRY = /\/PieceInfo << \/WeldDocs << \/LastModified \(D:\d{14}Z\) \/Private (\d{1,10}) 0 R >> >>/;

/** Writes the document and returns the catalog entry that points at it. Discussions are left out: they are not on the pages. */
export async function writePdfSource(pdf: PdfWriter, doc: DocModel, date: Date): Promise<string> {
  const snapshot = doc.toSnapshot();
  delete snapshot.comments;
  const n = await pdf.stream('', new TextEncoder().encode(JSON.stringify(snapshot)));
  return ` /PieceInfo << /WeldDocs << /LastModified ${literal(pdfDate(date))} /Private ${ref(n)} >> >>`;
}

/** Whether the PDF says it carries the document it was written from: a look at its first bytes. */
export function hasPdfSource(bytes: Uint8Array): boolean {
  return ENTRY.test(fromLatin1(bytes.subarray(0, HEAD_BYTES)));
}

/** The document a PDF was written from; null when it carries none, or not one that can be opened. */
export async function readPdfSource(bytes: Uint8Array): Promise<DocSnapshot | null> {
  const n = Number(ENTRY.exec(fromLatin1(bytes.subarray(0, HEAD_BYTES)))?.[1]);
  const data = n ? streamOf(bytes, n) : null;
  if (!data) return null;
  try {
    const text = await inflateText(data, MAX_SOURCE_BYTES);
    const snapshot: unknown = text === null ? null : JSON.parse(text);
    return isWellFormedSnapshot(snapshot) ? snapshot : null;
  } catch {
    // Damaged data.
    return null;
  }
}

/** The (compressed) bytes of a stream object, found through the cross-reference table the writer ends its files with. */
function streamOf(bytes: Uint8Array, n: number): Uint8Array | null {
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(fromLatin1(bytes.subarray(-TAIL_BYTES)))?.[1]);
  const header = xref ? /^xref\n0 \d+\n/.exec(fromLatin1(bytes.subarray(xref, xref + 32)))?.[0] : undefined;
  if (!header) return null;
  const at = xref + header.length + n * XREF_ENTRY;
  const offset = Number(/^\d{10}/.exec(fromLatin1(bytes.subarray(at, at + 10)))?.[0]);
  const head = offset ? /^(\d+) 0 obj\n<<[^>]*\/Length (\d+) >>\nstream\n/.exec(fromLatin1(bytes.subarray(offset, offset + 128))) : null;
  if (!head || Number(head[1]) !== n) return null;
  const start = offset + head[0].length;
  return bytes.subarray(start, start + Number(head[2]));
}

/** Inflates UTF-8 text; null when it expands past `limit`. */
async function inflateText(data: Uint8Array, limit: number): Promise<string | null> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
