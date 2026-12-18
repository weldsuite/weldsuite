/**
 * Downloads for chat visuals: the data as CSV, made in the browser from the
 * spec; nothing is sent anywhere.
 */

import {
  visualFileName,
  visualToCsv,
  type ChatVisual,
  type VisualCsvHeaders,
} from '@weldsuite/app-api-client/schemas/chat-visuals';

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the download a moment to start before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The visual's data as a CSV file (with a BOM so Excel reads the accents). */
export function downloadVisualCsv(visual: ChatVisual, headers: Partial<VisualCsvHeaders>): void {
  const csv = visualToCsv(visual, headers);
  saveBlob(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), visualFileName(visual, 'csv'));
}
