/** The tabs of an area: which a person sees, with what counts, and a record screen under them. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const env = vi.hoisted(() => ({ denied: new Set<string>(), missing: new Set<string>() }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission) }) }));
vi.mock('@/lib/edition', async (original) => ({ ...(await original<object>()), isFeatureAvailable: (feature: string) => !env.missing.has(feature) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import { stashMenuSection } from '../assistant/sections';
import { STASH_TABS, StashTabs, inStashSection } from './section-tabs';

const tabs = () => screen.getAllByRole('link').map((link) => link.textContent);

beforeEach(() => {
  env.denied = new Set();
  env.missing = new Set();
});

describe('StashTabs', () => {
  it('shows only what the person and the deployment have', () => {
    env.denied = new Set(['suppliers:read']);
    env.missing = new Set(['stash-replenishment']);
    renderWithProviders(<StashTabs group="buying" active="toOrder" counts={{ toOrder: 4 }} actions={<button type="button">New</button>} />);
    expect(tabs()).toEqual(['To order4', 'On its way']);
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
  });

  it('has the sent parcels only where there are carriers', () => {
    env.missing = new Set(['stash-shipping']);
    renderWithProviders(<StashTabs group="shipping" active="toPick" />);
    expect(tabs()).toEqual(['To pick', 'To pack', 'Pick lists']);
  });

  it('puts a record screen under its area', () => {
    const Page = inStashSection(() => <p>the products</p>, 'stock', 'products');
    renderWithProviders(<Page />);
    expect(screen.getByText('the products')).toBeInTheDocument();
    expect(tabs()).toEqual(['Needs you first', 'All', 'Counts', 'Products', 'Per location']);
  });
});

describe('stashMenuSection', () => {
  it('highlights the area each tab belongs to', () => {
    for (const [group, list] of Object.entries(STASH_TABS)) {
      expect(list.map((tab) => stashMenuSection(tab.href))).toEqual(list.map(() => group));
    }
  });

  it('knows the screens without tabs, and what is not WeldStash', () => {
    expect(stashMenuSection('/weldstash')).toBe('today');
    expect(stashMenuSection('/en/weldstash/rounds/rnd_1')).toBe('shipping');
    expect(stashMenuSection('/weldstash/receive?order=po_1')).toBe('buying');
    expect(stashMenuSection('/weldstash/unheard-of')).toBeNull();
    expect(stashMenuSection('/weldcrm')).toBeNull();
  });
});
