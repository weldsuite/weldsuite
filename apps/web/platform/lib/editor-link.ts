import { safeLinkHref } from './safe-url';

const LINK_CLASS = 'text-primary underline hover:text-primary/80';

/**
 * Inserts the link a rich-text editor's "Insert link" dialog asks for at the
 * selection: drops the slash command typed before the caret (`/link`), puts an
 * `<a>` there that opens in a new tab and shows `text` (or the URL as typed when
 * there is none), and moves the caret after it.
 *
 * The link opens the URL `safeLinkHref` makes of `url`. When it makes none (a
 * `javascript:` URL, a relative path), nothing changes and the result is false.
 */
export function insertLinkAtSelection(selection: Selection, url: string, text: string): boolean {
  const href = safeLinkHref(url);
  if (!href) return false;

  const range = selection.getRangeAt(0);

  // Delete the slash command text if present
  const textNode = range.startContainer;
  if (textNode.nodeType === Node.TEXT_NODE && textNode.textContent) {
    const slashIndex = textNode.textContent.lastIndexOf('/', range.startOffset);
    if (slashIndex >= 0) {
      const slashRange = document.createRange();
      slashRange.setStart(textNode, slashIndex);
      slashRange.setEnd(textNode, range.startOffset);
      slashRange.deleteContents();
    }
  }

  const link = document.createElement('a');
  link.href = href;
  link.textContent = text || url;
  link.setAttribute('dir', 'ltr');
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noopener noreferrer');
  link.className = LINK_CLASS;

  range.deleteContents();
  range.insertNode(link);

  // Move the caret after the link
  const caret = document.createRange();
  caret.setStartAfter(link);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  return true;
}
