import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ResellerRow } from './data';

vi.mock('@/actions/resellers', () => ({}));
vi.mock('@/lib/navigation', () => ({ useRouter: () => ({ refresh: async () => undefined }) }));

const { ResellersPage } = await import('./view');

const row: ResellerRow = {
  id: 'ptr_1',
  name: 'Brightdesk IT',
  country: 'NL',
  status: 'active',
  owner: 'sanne@one.test',
  collecting: 'asked',
  mayCollect: false,
  shareBps: 7000,
  customers: 3,
};

describe('ResellersPage', () => {
  it('shows what each reseller keeps, and what staff can do', () => {
    const html = renderToStaticMarkup(<ResellersPage resellers={[row]} canWrite />);
    for (const text of ['Brightdesk IT', 'sanne@one.test · NL', '30%', 'Asked to collect', 'Approve collecting', 'Change share', 'Add reseller']) {
      expect(html).toContain(text);
    }
  });

  it('only shows them to a viewer', () => {
    const html = renderToStaticMarkup(<ResellersPage resellers={[row]} canWrite={false} />);
    expect(html).toContain('30%');
    expect(html).not.toContain('Change share');
    expect(renderToStaticMarkup(<ResellersPage resellers={[]} canWrite={false} />)).toContain('No resellers yet.');
  });
});
