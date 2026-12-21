/**
 * The page's address as a recording keeps it: the value of every parameter
 * that holds a secret or personal data replaced by `*` (the name stays), and
 * no user name or password before the host. Other parameters stay as they
 * were, encoding and order included.
 *
 * The parameters are the ones the collector leaves out of every event's
 * page and referrer (`is_secret_param` in rust/modules/panel/src/collector/url.rs):
 * the two lists must stay the same. Events are cleaned on the collector;
 * recordings are stored as sent, so the recorder cleans them in the browser.
 */

/** Words that mark a parameter as sensitive (`SECRET_WORDS` in the collector). */
export const SECRET_WORDS = [
  'token',
  'key',
  'secret',
  'password',
  'passwd',
  'pwd',
  'pass',
  'passcode',
  'auth',
  'authorization',
  'code',
  'email',
  'mail',
  'otp',
  'jwt',
  'sig',
  'signature',
  'sid',
  'session',
  'credential',
  'credentials',
  'phone',
  'telephone',
  'tel',
  'iban',
  'bsn',
  'ssn',
  'cvc',
  'cvv',
  'csc',
  'pin',
];
/** Run-together names (`accesstoken`, `apikey`, `cardnumber`) end in one of these (`SECRET_SUFFIXES`). */
export const SECRET_SUFFIXES = ['token', 'secret', 'password', 'apikey', 'cardnumber', 'ccnumber'];

/** A word that holds an address (`a@b.c`), as the collector counts it. */
function emailWord(word: string): boolean {
  const at = word.indexOf('@');
  const dot = at > 0 ? word.indexOf('.', at + 2) : -1;
  return dot !== -1 && dot < word.length - 1;
}

/** `isSecretParam(name, value)`: the collector's rule. */
export function isSecretParam(name: string, value: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  const squashed = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    words.some((w) => SECRET_WORDS.indexOf(w) >= 0) ||
    SECRET_SUFFIXES.some((s) => squashed.endsWith(s)) ||
    value.split(/\s+/).some(emailWord)
  );
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '));
  } catch {
    return part;
  }
}

/** `a=1&token=abc&b` with every sensitive value replaced by `*`. */
function scrubParams(params: string): string {
  return params
    .split('&')
    .map((part) => {
      const eq = part.indexOf('=');
      if (eq <= 0 || eq === part.length - 1) return part;
      const name = part.slice(0, eq);
      return isSecretParam(decode(name), decode(part.slice(eq + 1))) ? `${name}=*` : part;
    })
    .join('&');
}

/**
 * The address without sensitive parameter values or credentials, in the
 * query and in a hash that holds parameters (`#/route?otp=1`,
 * `#access_token=…`). An address without them comes back character for
 * character, and scrubbing a scrubbed address changes nothing.
 */
export function scrubUrl(url: string): string {
  // `https://user:pass@host/`: drop the user info.
  let out = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
  if (out.indexOf('=') < 0) return out;
  const hashAt = out.indexOf('#');
  let hash = hashAt < 0 ? '' : out.slice(hashAt);
  out = hashAt < 0 ? out : out.slice(0, hashAt);
  const q = out.indexOf('?');
  if (q >= 0) out = out.slice(0, q + 1) + scrubParams(out.slice(q + 1));
  if (hash) {
    const hq = hash.indexOf('?');
    if (hq >= 0) hash = hash.slice(0, hq + 1) + scrubParams(hash.slice(hq + 1));
    else if (hash.indexOf('=') >= 0) hash = `#${scrubParams(hash.slice(1))}`;
  }
  return out + hash;
}
