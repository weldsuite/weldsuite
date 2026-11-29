/** A person the "From" filter offers: shown by name (or email), avatar by user id. */
export interface FilterMember {
  label: string;
  userId?: string;
  avatar?: string;
}

interface RawMember {
  userId?: string;
  name?: string;
  email?: string;
  picture?: string;
}

/**
 * The workspace members the "From" filter offers, one per label (the filter
 * matches on the author's name), in alphabetical order.
 */
export function filterMembers(raw: readonly RawMember[] | undefined): FilterMember[] {
  const seen = new Set<string>();
  const list: FilterMember[] = [];
  for (const member of raw ?? []) {
    const label = member.name || member.email;
    if (!label || seen.has(label)) continue;
    seen.add(label);
    list.push({ label, userId: member.userId, avatar: member.picture });
  }
  return list.sort((a, b) => a.label.localeCompare(b.label));
}
