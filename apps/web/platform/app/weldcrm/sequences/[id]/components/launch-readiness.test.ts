import { describe, it, expect } from 'vitest';
import { getLaunchReadiness, stepNeedsSetup } from './launch-readiness';

const email = (config: Record<string, unknown>, name = 'Send Email') => ({
  id: 's1',
  type: 'send_email',
  name,
  config,
});
const fullEmail = { to: '{{contact.email}}', subject: 'Hi', body: '<p>Hello</p>' };

describe('stepNeedsSetup', () => {
  it('flags an email step without To, subject or body', () => {
    expect(stepNeedsSetup(email({}))).toBe(true);
    expect(stepNeedsSetup(email({ to: 'a@b.co', subject: 'Hi' }))).toBe(true);
  });

  it('accepts a complete email step', () => {
    expect(stepNeedsSetup(email(fullEmail))).toBe(false);
  });

  it('flags a literal To the action will reject', () => {
    expect(stepNeedsSetup(email({ ...fullEmail, to: 'not-an-email' }))).toBe(true);
  });

  it('flags a delay without a duration and a condition without a field', () => {
    expect(stepNeedsSetup({ type: 'delay', config: {} })).toBe(true);
    expect(stepNeedsSetup({ type: 'delay', config: { minutes: 2 } })).toBe(false);
    expect(stepNeedsSetup({ type: 'condition', config: { operator: 'eq', value: 'x' } })).toBe(true);
  });

  it('flags something that is not a step', () => {
    expect(stepNeedsSetup(null)).toBe(true);
  });
});

describe('getLaunchReadiness', () => {
  it('is not ready without steps', () => {
    expect(getLaunchReadiness([], 3)).toMatchObject({ hasSteps: false, isReady: false });
    expect(getLaunchReadiness(undefined, 3).hasSteps).toBe(false);
  });

  it('is not ready while a step needs setup, and names it', () => {
    const result = getLaunchReadiness([email({}, 'Intro mail')], 2);
    expect(result).toMatchObject({
      hasSteps: true,
      allStepsSetUp: false,
      firstIncompleteStepName: 'Intro mail',
      hasPeople: true,
      isReady: false,
    });
  });

  it('is not ready without people', () => {
    expect(getLaunchReadiness([email(fullEmail)], 0)).toMatchObject({ allStepsSetUp: true, hasPeople: false, isReady: false });
  });

  it('is ready with set-up steps and people', () => {
    expect(getLaunchReadiness([email(fullEmail), { type: 'delay', config: { hours: 1 } }], 1)).toMatchObject({
      allStepsSetUp: true,
      firstIncompleteStepName: null,
      isReady: true,
    });
  });
});
