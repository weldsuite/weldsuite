import { describe, expect, it } from 'vitest';
import { panelPage, readableTemplate, type RouteTemplateOf } from './page';

const ORIGIN = 'https://app.example.eu';

/** A few of the platform's routes, as the router's `fullPath`s. */
const ROUTES: Record<string, string> = {
  '/weldcrm': '/weldcrm/',
  '/weldcrm/companies/cmp_123': '/weldcrm/companies/$companyId',
  '/s/tok_secret': '/s/$token',
  '/settings/integrations/callback': '/settings/integrations/callback',
};
const routeTemplateOf: RouteTemplateOf = (pathname) => ROUTES[pathname] ?? null;

describe('readableTemplate', () => {
  it('writes parameters as :name, a splat as *, and drops the index slash', () => {
    expect(readableTemplate('/weldcrm/companies/$companyId')).toBe('/weldcrm/companies/:companyId');
    expect(readableTemplate('/weldcrm/')).toBe('/weldcrm');
    expect(readableTemplate('/docs/$')).toBe('/docs/*');
    expect(readableTemplate('/')).toBe('/');
  });
});

describe('panelPage', () => {
  it('is the route template, without the workspace, the query or the hash', () => {
    expect(panelPage(`${ORIGIN}/w/acme/weldcrm/companies/cmp_123?tab=notes&q=acme#top`, routeTemplateOf, ORIGIN)).toEqual({
      url: `${ORIGIN}/weldcrm/companies/:companyId`,
      title: '/weldcrm/companies/:companyId',
    });
  });

  it('keeps tokens out of the address', () => {
    expect(panelPage(`${ORIGIN}/s/tok_secret`, routeTemplateOf, ORIGIN).url).toBe(`${ORIGIN}/s/:token`);
    expect(panelPage(`${ORIGIN}/settings/integrations/callback?code=abc&state=xyz`, routeTemplateOf, ORIGIN).url).toBe(
      `${ORIGIN}/settings/integrations/callback`,
    );
  });

  it('is /* where no route matches, or the matching fails', () => {
    expect(panelPage(`${ORIGIN}/w/acme/unknown/cmp_1`, routeTemplateOf, ORIGIN)).toEqual({ url: `${ORIGIN}/*`, title: '/*' });
    const failing: RouteTemplateOf = () => {
      throw new Error('no router');
    };
    expect(panelPage(`${ORIGIN}/weldcrm`, failing, ORIGIN).url).toBe(`${ORIGIN}/*`);
  });

  it('keeps only the origin of another site (a referrer)', () => {
    expect(panelPage('https://auth.example.eu/ui/login?authRequest=123', routeTemplateOf, ORIGIN)).toEqual({
      url: 'https://auth.example.eu/',
      title: '',
    });
  });
});
