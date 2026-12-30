import { describe, expect, it } from 'vitest';
import { groupAdResults, totalAdResults, type AdWorkspace } from './ad-results';

const workspaces: AdWorkspace[] = [
  { workspaceId: 'ws_1', adSource: { source: 'google', campaign: 'crm-nl', term: 'crm systeem' }, trialStarted: true, paidCents: 9600 },
  { workspaceId: 'ws_2', adSource: { source: 'google', campaign: 'crm-nl', term: 'crm software' }, trialStarted: false, paidCents: 0 },
  { workspaceId: 'ws_3', adSource: { source: 'google', campaign: 'suite-nl' }, trialStarted: true, paidCents: 0 },
  { workspaceId: 'ws_4', adSource: null, trialStarted: true, paidCents: 50000 },
];

describe('the ad results', () => {
  it('counts trials, paying customers and revenue per campaign, without an ad last', () => {
    const rows = groupAdResults(workspaces, 'campaign');
    expect(rows.map(({ campaign, checkouts, trials, customers, paidCents }) => [campaign, checkouts, trials, customers, paidCents])).toEqual([
      ['crm-nl', 2, 1, 1, 9600],
      ['suite-nl', 1, 1, 0, 0],
      [null, 1, 1, 1, 50000],
    ]);
  });

  it('splits a campaign per keyword', () => {
    expect(groupAdResults(workspaces, 'term').map((row) => [row.campaign, row.detail])).toEqual([
      ['crm-nl', 'crm systeem'],
      ['suite-nl', null],
      ['crm-nl', 'crm software'],
      [null, null],
    ]);
  });

  it('totals only what came from ads', () => {
    expect(totalAdResults(groupAdResults(workspaces, 'campaign'))).toEqual({ checkouts: 3, trials: 2, customers: 1, paidCents: 9600 });
  });
});
