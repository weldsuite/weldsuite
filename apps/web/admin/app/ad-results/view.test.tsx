import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdResultsPage } from './view';

describe('AdResultsPage', () => {
  it('shows what each campaign brought, the total from ads, and who came without one', () => {
    const html = renderToStaticMarkup(
      <AdResultsPage
        workspaces={[
          { workspaceId: 'ws_1', adSource: { source: 'google', campaign: 'crm-nl' }, trialStarted: true, paidCents: 9600 },
          { workspaceId: 'ws_2', adSource: { source: 'google' }, trialStarted: false, paidCents: 0 },
          { workspaceId: 'ws_3', adSource: null, trialStarted: true, paidCents: 4000 },
        ]}
      />,
    );
    const text = html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
    expect(text).toContain('|crm-nl|google|1|1|1|€96.00|');
    expect(text).toContain('|Not named|google|1|0|0|€0.00|');
    expect(text).toContain('|No ad|—|1|1|1|€40.00|');
    expect(text).toContain('|Total from ads|2|1|1|€96.00|');
  });

  it('says so when no workspace has chosen a trial', () => {
    const html = renderToStaticMarkup(<AdResultsPage workspaces={[]} />);
    expect(html).toContain('No workspace has chosen a trial yet.');
    expect(html).not.toContain('Total from ads');
  });
});
