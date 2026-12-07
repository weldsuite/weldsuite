/**
 * Turn a people-search query into the fields a create-person form can edit.
 *
 * A typed email fills the email (and a guess at the name from the local part).
 * A typed name fills first and last name. "Jane Doe <jane@acme.com>" fills both.
 * Nothing is invented — a name-only query leaves email empty so the person can
 * be completed in the form.
 */

// The query is typed by the person but can be pasted text of any length, so it
// is split with plain string scans rather than a backtracking regex.

/** `local@domain.tld`: no whitespace, one `@`, and a dot inside the domain (not its first or last character). */
function isEmailAddress(value: string): boolean {
  if (/\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || value.includes('@', at + 1)) return false;
  return value.slice(at + 2, -1).includes('.');
}

/**
 * `Name <address>`: the text ends with `>` and the last `<` opens it. The name
 * is everything before that `<`, which must be a single line.
 */
function splitAngled(value: string): { name: string; address: string } | null {
  if (!value.endsWith('>')) return null;
  const open = value.lastIndexOf('<');
  if (open < 0) return null;
  const address = value.slice(open + 1, -1);
  if (!address || address.includes('>')) return null;
  const name = value.slice(0, open).trimEnd();
  if (/[\n\r\p{Zl}\p{Zp}]/u.test(name)) return null;
  return { name, address: address.trim() };
}

export interface PersonSeed {
  firstName: string;
  lastName: string;
  email: string;
}

function titleCaseToken(token: string): string {
  if (!token) return '';
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function seedFromName(name: string): PersonSeed {
  const [first = '', ...rest] = name.trim().split(/\s+/).filter(Boolean);
  return { firstName: first, lastName: rest.join(' '), email: '' };
}

function seedFromEmail(email: string): PersonSeed {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._-]+/).filter(Boolean).map(titleCaseToken);
  return {
    firstName: parts[0] ?? '',
    lastName: parts.slice(1).join(' '),
    email,
  };
}

export function personSeedFromQuery(query: string): PersonSeed {
  const trimmed = query.trim();
  if (!trimmed) return { firstName: '', lastName: '', email: '' };

  const angled = splitAngled(trimmed);
  if (angled && isEmailAddress(angled.address)) {
    const fromName = seedFromName(angled.name);
    return {
      firstName: fromName.firstName,
      lastName: fromName.lastName,
      email: angled.address,
    };
  }

  if (isEmailAddress(trimmed)) return seedFromEmail(trimmed);
  return seedFromName(trimmed);
}
