import { Fragment } from 'react';

const WEB_ADDRESS = /(https?:\/\/[^\s<>"]+)/gi;
/** Punctuation that, after an address, belongs to the sentence and not to the address. */
const SENTENCE_PUNCTUATION = '.,;:!?)]\'"';

/** The address without the punctuation of the sentence behind it. */
function trimAddress(address: string): string {
  let end = address.length;
  while (end > 0 && SENTENCE_PUNCTUATION.includes(address.charAt(end - 1))) end -= 1;
  return address.slice(0, end);
}

/** Plain text in which web addresses are links. Line breaks are the caller's (`whitespace-pre-line`). */
export function LinkifiedText({ text }: Readonly<{ text: string }>) {
  // Splitting on a captured group puts the addresses at the odd positions.
  let offset = 0;
  return (
    <>
      {text.split(WEB_ADDRESS).map((part, index) => {
        const key = offset;
        offset += part.length;
        if (index % 2 === 0) return <Fragment key={key}>{part}</Fragment>;
        const url = trimAddress(part);
        const rest = part.slice(url.length);
        return (
          <Fragment key={key}>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:underline dark:text-blue-400 [overflow-wrap:anywhere]"
            >
              {url}
            </a>
            {rest}
          </Fragment>
        );
      })}
    </>
  );
}
