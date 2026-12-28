/**
 * Recipient lists as text: how the compose surfaces keep Cc, Bcc and a reply's
 * To, and what someone pastes from another mail program.
 */

/** "Bakker, Joris <joris@example.com>": a name and its address between brackets. */
const NAMED_ADDRESS = /^([^<]*)<([^<>]+)>$/;

interface Part {
  text: string;
  /** What ended the part: a comma may also stand inside a name, a semicolon never does. */
  end: string;
}

/** Cuts at commas and semicolons, except between quotes or angle brackets. */
function splitParts(value: string): Part[] {
  const parts: Part[] = [];
  let text = '';
  let quoted = false;
  let bracketed = false;
  // Only quotes that all close hold a name together.
  const quotesClose = value.split('"').length % 2 === 1;
  for (const char of value) {
    if (char === '"') quoted = quotesClose && !quoted;
    else if (char === '<') bracketed = true;
    else if (char === '>') bracketed = false;
    if ((char === ',' || char === ';') && !quoted && !bracketed) {
      parts.push({ text: text.trim(), end: char });
      text = '';
    } else {
      text += char;
    }
  }
  parts.push({ text: text.trim(), end: '' });
  return parts.filter((part) => part.text);
}

/** An address whose name holds a comma or quotes goes on alone: such a name can't be kept in a list. */
function withoutListedName(recipient: string): string {
  const named = NAMED_ADDRESS.exec(recipient);
  return named && /[",]/.test(named[1]) ? named[2].trim() : recipient;
}

/**
 * The recipients in a list. "Bakker, Joris" is one person when an address
 * between brackets follows the name, or when semicolons separate the people
 * (as Outlook writes them); otherwise a comma ends a recipient.
 */
export function parseRecipientList(value: string): string[] {
  const parts = splitParts(value);
  const semicolons = parts.some((part) => part.end === ';');
  const recipients: string[] = [];
  let surname = '';
  parts.forEach((part, index) => {
    const text = surname ? `${surname}, ${part.text}` : part.text;
    const next = parts.at(index + 1)?.text;
    const nameGoesOn =
      part.end === ',' &&
      next !== undefined &&
      !part.text.includes('@') &&
      (NAMED_ADDRESS.test(next) || (semicolons && !next.includes('@')));
    if (nameGoesOn) {
      surname = text;
      return;
    }
    surname = '';
    recipients.push(withoutListedName(text));
  });
  return recipients;
}

/** The text `parseRecipientList` reads back as the same recipients. */
export function joinRecipientList(recipients: readonly string[]): string {
  if (recipients.some((recipient) => recipient.includes(','))) return recipients.map((r) => `${r};`).join(' ');
  return recipients.join(', ');
}
