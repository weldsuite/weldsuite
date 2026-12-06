import { describe, expect, it } from 'vitest';
import { getMissingRequiredFields } from '@weldsuite/ui/components/workflow-canvas';
import { withActionDefaults } from './action-defaults';

describe('withActionDefaults', () => {
  it('stores the method the HTTP form displays by default', () => {
    expect(withActionDefaults('http_request')).toEqual({ method: 'GET' });
  });

  it('keeps values that are already set', () => {
    expect(withActionDefaults('http_request', { method: 'POST', url: 'https://x.test' })).toEqual({
      method: 'POST',
      url: 'https://x.test',
    });
  });

  it('fills blank values but leaves unrelated keys alone', () => {
    expect(withActionDefaults('create_task', { priority: '', title: 'T' })).toEqual({ priority: 'medium', title: 'T' });
  });

  it('returns the config untouched for actions without displayed defaults', () => {
    const config = { to: 'a@example.com' };
    expect(withActionDefaults('send_email', config)).toBe(config);
    expect(withActionDefaults('toString', config)).toBe(config);
  });
});

describe('http_request required fields', () => {
  it('only asks for the URL: the method defaults to GET', () => {
    expect(getMissingRequiredFields('http_request', {})).toEqual([{ labelKey: 'url' }]);
    expect(getMissingRequiredFields('http_request', { url: 'https://x.test' })).toEqual([]);
    expect(getMissingRequiredFields('http_request', { url: 'https://x.test', method: 'GET' })).toEqual([]);
  });
});

describe('WeldMerge actions', () => {
  it('stores the status and priority the create form displays', () => {
    expect(withActionDefaults('merge.create_issue', { teamId: 'mtm_1' })).toEqual({ teamId: 'mtm_1', status: 'backlog', priority: 0 });
    expect(withActionDefaults('merge.create_issue', { priority: 2 })).toEqual({ status: 'backlog', priority: 2 });
    expect(withActionDefaults('merge.update_finding', { findingId: 'mfd_1' })).toEqual({ findingId: 'mfd_1', status: 'dismissed' });
    expect(withActionDefaults('merge.update_finding', { status: 'open' })).toEqual({ status: 'open' });
  });

  it('asks for the team and title to create, the issue to update, the issue and text to comment', () => {
    expect(getMissingRequiredFields('merge.create_issue', {})).toEqual([{ labelKey: 'mergeTeam' }, { labelKey: 'title' }]);
    expect(getMissingRequiredFields('merge.create_issue', { teamId: 'mtm_1', title: 'Fix' })).toEqual([]);
    expect(getMissingRequiredFields('merge.update_issue', {})).toEqual([{ labelKey: 'mergeIssue' }]);
    expect(getMissingRequiredFields('merge.update_issue', { issue: 'PLAT-1' })).toEqual([]);
    expect(getMissingRequiredFields('merge.comment_on_issue', { issue: 'PLAT-1' })).toEqual([{ labelKey: 'mergeComment' }]);
    expect(getMissingRequiredFields('merge.update_finding', {})).toEqual([{ labelKey: 'mergeFinding' }, { labelKey: 'mergeFindingAction' }]);
    expect(getMissingRequiredFields('merge.update_finding', { findingId: 'mfd_1', status: 'dismissed' })).toEqual([{ labelKey: 'mergeFindingReason' }]);
    expect(getMissingRequiredFields('merge.update_finding', { findingId: 'mfd_1', status: 'dismissed', resolution: 'false_positive' })).toEqual([]);
    expect(getMissingRequiredFields('merge.update_finding', { findingId: '{{trigger.record.id}}', status: 'open' })).toEqual([]);
    expect(getMissingRequiredFields('merge.comment_on_issue', { issue: 'PLAT-1', body: 'Done' })).toEqual([]);
  });
});

describe('WeldBound actions', () => {
  it('stores the double opt-in the subscribe form displays as on', () => {
    expect(withActionDefaults('bound.subscribe', { email: 'a@b.eu' })).toEqual({ email: 'a@b.eu', doubleOptIn: true });
    expect(withActionDefaults('bound.subscribe', { doubleOptIn: false })).toEqual({ doubleOptIn: false });
  });

  it('asks for the address and the consent note to subscribe, the address to unsubscribe', () => {
    expect(getMissingRequiredFields('bound.subscribe', {})).toEqual([{ labelKey: 'boundEmail' }, { labelKey: 'boundConsentNote' }]);
    expect(getMissingRequiredFields('bound.subscribe', { email: 'a@b.eu', consentNote: 'Trade fair' })).toEqual([]);
    expect(getMissingRequiredFields('bound.unsubscribe', {})).toEqual([{ labelKey: 'boundEmail' }]);
    expect(getMissingRequiredFields('bound.unsubscribe', { email: 'a@b.eu' })).toEqual([]);
  });
});
