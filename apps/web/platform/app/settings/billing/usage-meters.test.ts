import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import {
  formatMeterUsed,
  formatResetDate,
  formatThenTokens,
  formatUsagePeriod,
  meterHint,
  meterLabel,
  meterModeNote,
  meterPercent,
  meterTone,
} from './usage-meters';

const t = en.settings.billing.usageMeters;

describe('meter words', () => {
  it('names the meters and falls back to the key', () => {
    expect(meterLabel(t, 'workflow_runs')).toBe('Workflow runs');
    expect(meterLabel(t, 'sign_requests')).toBe('Signature requests');
    expect(meterLabel(t, 'emails')).toBe('Emails sent');
    expect(meterLabel(t, 'campaign_emails')).toBe('Campaign emails');
    expect(meterLabel(t, 'form_responses')).toBe('Form responses');
    expect(meterLabel(t, 'call_minutes')).toBe('Call minutes');
    expect(meterLabel(t, 'hosted_app_requests')).toBe('hosted_app_requests');
  });

  it('has a hint for some meters only', () => {
    expect(meterHint(t, 'workflow_runs')).toBe('including CRM sequences');
    expect(meterHint(t, 'emails')).toBeNull();
  });
});

describe('formatMeterUsed', () => {
  it('writes used of allowance, or unlimited', () => {
    expect(formatMeterUsed(t, { meter: 'emails', used: 1234, allowance: 3000 }, 'en-US')).toBe('1,234 of 3,000');
    expect(formatMeterUsed(t, { meter: 'emails', used: 1234, allowance: null }, 'en-US')).toBe('1,234 · Unlimited');
  });
});

describe('meterPercent and meterTone', () => {
  it('rounds, caps at 100 and has no bar for unlimited', () => {
    expect(meterPercent({ used: 1, allowance: 3 })).toBe(33);
    expect(meterPercent({ used: 4000, allowance: 3000 })).toBe(100);
    expect(meterPercent({ used: 5, allowance: null })).toBeNull();
    expect(meterPercent({ used: 0, allowance: 0 })).toBe(0);
    expect(meterPercent({ used: 1, allowance: 0 })).toBe(100);
  });

  it('warns from 80 and is full at 100', () => {
    expect(meterTone(79)).toBe('normal');
    expect(meterTone(80)).toBe('warn');
    expect(meterTone(99)).toBe('warn');
    expect(meterTone(100)).toBe('full');
    expect(meterTone(null)).toBe('normal');
  });
});

describe('formatThenTokens', () => {
  const allowances = {
    pastAllowance: 'spend' as const,
    meters: [{ meter: 'emails' as const, perSeat: 1000, perWorkspace: null, allowance: 3000, block: 1000, tokensPerBlock: 5 }],
  };

  it('says what a block costs on a plan that spends', () => {
    expect(formatThenTokens(t, 'emails', allowances, 'en-US')).toBe('Then 5 credits per 1,000');
  });

  it('says nothing on a plan that stops, or for a meter the plan does not limit', () => {
    expect(formatThenTokens(t, 'emails', { ...allowances, pastAllowance: 'stop' }, 'en-US')).toBeNull();
    expect(formatThenTokens(t, 'form_responses', allowances, 'en-US')).toBeNull();
    expect(formatThenTokens(t, 'emails', undefined, 'en-US')).toBeNull();
  });
});

describe('meters with their own price per minute', () => {
  const allowances = {
    pastAllowance: 'spend' as const,
    meters: [{ meter: 'call_minutes' as const, perSeat: 100, perWorkspace: null, allowance: 300, block: 1, tokensPerBlock: 3 }],
  };

  it('says they are paid as before while only counted', () => {
    expect(meterModeNote(t, { meter: 'call_minutes', mode: 'shadow' })).toBe(t.pricedNote);
    expect(meterModeNote(t, { meter: 'emails', mode: 'shadow' })).toBe(t.shadowNote);
    expect(meterModeNote(t, { meter: 'call_minutes', mode: 'enforce' })).toBeNull();
  });

  it('are not unlimited without an allowance', () => {
    expect(formatMeterUsed(t, { meter: 'call_minutes', used: 1234, allowance: null }, 'en-US')).toBe('1,234');
  });

  it('names no block price for them', () => {
    expect(formatThenTokens(t, 'call_minutes', allowances, 'en-US')).toBeNull();
  });
});

describe('dates', () => {
  it('writes the month and the reset date in UTC', () => {
    expect(formatUsagePeriod('2026-12-01T00:00:00Z', 'en-US')).toBe('December 2026');
    expect(formatResetDate('2027-01-01T00:00:00Z', 'en-US')).toBe('January 1, 2027');
  });
});
