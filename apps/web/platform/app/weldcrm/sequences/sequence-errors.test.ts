import { describe, it, expect } from 'vitest';
import {
  classifyEnrollmentError,
  enrollmentErrorStepName,
  serverMessage,
  suppressedAddresses,
} from './sequence-errors';

describe('classifyEnrollmentError', () => {
  it.each([
    ['Step "Send Email" failed: No recipients defined for send_email action', 'noRecipient'],
    ['Step "Send Email" failed: send_email refused: every recipient is suppressed (a@b.c)', 'suppressed'],
    ['Step "X" failed: Step type "y" is not available on this server', 'stepUnavailable'],
    ['Step "X" failed: timeout', 'other'],
    ['', 'other'],
    [null, 'other'],
    [undefined, 'other'],
  ] as const)('%s -> %s', (message, kind) => {
    expect(classifyEnrollmentError(message)).toBe(kind);
  });

  it('ignores case', () => {
    expect(classifyEnrollmentError('NO RECIPIENTS DEFINED')).toBe('noRecipient');
  });
});

describe('enrollmentErrorStepName', () => {
  it('reads the step name', () => {
    expect(enrollmentErrorStepName('Step "Send Email" failed: boom')).toBe('Send Email');
  });
  it('is null for other messages', () => {
    expect(enrollmentErrorStepName('boom')).toBeNull();
    expect(enrollmentErrorStepName(undefined)).toBeNull();
  });
});

describe('suppressedAddresses', () => {
  it('reads the listed addresses', () => {
    expect(suppressedAddresses('send_email refused: every recipient is suppressed (a@b.c, d@e.f)')).toBe('a@b.c, d@e.f');
  });
  it('is null without a list', () => {
    expect(suppressedAddresses('every recipient is suppressed')).toBeNull();
    expect(suppressedAddresses('every recipient is suppressed ()')).toBeNull();
  });
});

describe('serverMessage', () => {
  it('uses the error message', () => {
    expect(serverMessage(new Error('Resume the sequence before resuming a person'), 'fallback')).toBe(
      'Resume the sequence before resuming a person',
    );
  });
  it('falls back for blank or non-error values', () => {
    expect(serverMessage(new Error('  '), 'fallback')).toBe('fallback');
    expect(serverMessage('nope', 'fallback')).toBe('fallback');
  });
});
