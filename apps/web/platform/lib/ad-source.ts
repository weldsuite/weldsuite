/**
 * The ad that brought someone, on its way from the website's sign-up link to
 * the new workspace. It travels in the address only (`utm_*`): the browser
 * stores nothing for it, so it needs no consent. `/auth/register` puts it on
 * the page signing up returns to, the app shell takes it along to
 * `/onboarding`, and the wizard sends it with the workspace it creates. The
 * trial then keeps it (`adSource` in `rust/modules/core-onboarding`), so staff
 * can read which ads bring paying customers.
 */
const AD_PARAMS = {
  source: 'utm_source',
  medium: 'utm_medium',
  campaign: 'utm_campaign',
  content: 'utm_content',
  term: 'utm_term',
} as const;

export type AdSource = Partial<Record<keyof typeof AD_PARAMS, string>>;

/** The ad an address names, or `undefined` when it names none. */
export function adSourceFrom(search: string): AdSource | undefined {
  const params = new URLSearchParams(search);
  const source: AdSource = {};
  for (const [part, param] of Object.entries(AD_PARAMS)) {
    const value = params.get(param)?.trim();
    if (value) source[part as keyof AdSource] = value;
  }
  return Object.keys(source).length > 0 ? source : undefined;
}

/** `path`, a plain path without a query, with the ad that `search` names. */
export function withAdSource(path: string, search: string): string {
  const source = adSourceFrom(search);
  if (!source) return path;
  const params = new URLSearchParams(
    Object.entries(source).map(([part, value]) => [AD_PARAMS[part as keyof AdSource], value]),
  );
  return `${path}?${params}`;
}
