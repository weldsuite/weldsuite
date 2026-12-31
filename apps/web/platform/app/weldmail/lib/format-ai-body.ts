import { escapeHtml } from './link-url';

/**
 * AI-written email text as editor HTML. Greeting, body paragraphs, and closing
 * each get their own <p> tag, with a trailing empty line. The models are asked
 * for plain text (and may quote the mail they answer), so nothing in it is
 * markup.
 */
export function formatAiBody(body: string): string {
  const paragraphs = escapeHtml(body)
    .split(/\n\s*\n/)
    .map((para) => `<p>${para.replace(/\n/g, '<br>')}</p>`)
    .join('');
  // Always add an empty line at the end
  return `${paragraphs}<p><br></p>`;
}
