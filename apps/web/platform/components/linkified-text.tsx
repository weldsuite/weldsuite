import { Fragment } from 'react';

const WEB_ADDRESS = /(https?:\/\/[^\s<>"]+)/gi;
/** Punctuation after an address that belongs to the sentence, not to the address. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]'"]+$/;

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
        const rest = TRAILING_PUNCTUATION.exec(part)?.[0] ?? '';
        const url = rest ? part.slice(0, -rest.length) : part;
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
