/**
 * Reads the page in a web tab for "Save to WeldSuite", the customer card and
 * WeldAgent. It runs in the page's isolated world, from its source text
 * (`toString()`), so it must be self-contained. Everything it returns was
 * written by the site: text to show or summarise, never instructions.
 */
export interface PageText {
  url: string;
  title: string;
  siteName: string;
  description: string;
  selection: string;
  text: string;
  /** The text didn't fit and was cut. */
  truncated: boolean;
  emails: string[];
  phones: string[];
  /** What the site says about the company behind it (schema.org). */
  organization: { name: string; phone: string; email: string; vatNumber: string; street: string; postalCode: string; city: string; country: string } | null;
}

export const MAX_PAGE_TEXT = 30_000;

export function readPageText(maxText: number): PageText {
  const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const meta = (selector: string) => clean(document.querySelector(selector)?.getAttribute('content'), 500);
  const linked = (scheme: string) => {
    const found = [...document.querySelectorAll<HTMLAnchorElement>(`a[href^="${scheme}:" i]`)].map((link) => {
      const target = (link.getAttribute('href') ?? '').slice(scheme.length + 1).split('?')[0] ?? '';
      try {
        return decodeURIComponent(target).trim().slice(0, 200);
      } catch {
        return '';
      }
    });
    return [...new Set(found.filter(Boolean))].slice(0, 10);
  };

  const kinds = /^(?:Organization|Corporation|LocalBusiness|Store|OnlineStore|ProfessionalService|Restaurant|Hotel)$/;
  const isNamedOrganization = (node: Record<string, unknown>) => {
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    return types.some((type) => typeof type === 'string' && kinds.test(type)) && clean(node.name, 200) !== '';
  };
  const describe = (node: Record<string, unknown>) => {
    const place = (Array.isArray(node.address) ? node.address[0] : node.address) as Record<string, unknown> | undefined;
    const country = place?.addressCountry as Record<string, unknown> | string | undefined;
    return {
      name: clean(node.name, 200),
      phone: clean(node.telephone, 50),
      email: clean(node.email, 200).replace(/^mailto:/i, ''),
      vatNumber: clean(node.vatID, 50),
      street: clean(place?.streetAddress, 200),
      postalCode: clean(place?.postalCode, 20),
      city: clean(place?.addressLocality, 100),
      country: clean(typeof country === 'object' ? country?.name : country, 60),
    };
  };
  const findOrganization = () => {
    const queue: unknown[] = [];
    for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
      try {
        queue.push(JSON.parse(script.textContent ?? ''));
      } catch {
        // Not JSON after all.
      }
    }
    for (let steps = 0; queue.length > 0 && steps < 500; steps++) {
      const item = queue.shift();
      if (Array.isArray(item)) queue.push(...item.slice(0, 100));
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const node = item as Record<string, unknown>;
      if (isNamedOrganization(node)) return describe(node);
      queue.push(node['@graph'], node.publisher, node.mainEntity);
    }
    return null;
  };

  const tidy = (value: string) => value.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // The article when the page marks one and it holds most of the reading.
  const main = document.querySelector<HTMLElement>('main, [role="main"], article');
  const whole = tidy(document.body?.innerText ?? '');
  const part = tidy(main?.innerText ?? '');
  const text = part.length > 400 ? part : whole;
  return {
    url: location.href,
    title: clean(document.title, 300),
    siteName: meta('meta[property="og:site_name" i]'),
    description: meta('meta[name="description" i]') || meta('meta[property="og:description" i]'),
    selection: tidy(String(getSelection() ?? '')).slice(0, 5_000),
    text: text.slice(0, maxText),
    truncated: text.length > maxText,
    emails: linked('mailto'),
    phones: linked('tel'),
    organization: findOrganization(),
  };
}

/** Draws a site's icon as a small PNG, inside the site's own sandboxed process. */
export async function drawIcon(base64: string, type: string): Promise<string | null> {
  try {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type }));
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    canvas.getContext('2d')?.drawImage(image, 0, 0, 32, 32);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
