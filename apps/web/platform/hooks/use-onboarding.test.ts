import { describe, expect, it } from 'vitest';
import { databaseStatusInterval } from './use-onboarding';

describe('databaseStatusInterval', () => {
  it('asks often while the workspace is being set up, and stops once it is ready', () => {
    expect(databaseStatusInterval(undefined)).toBe(500);
    expect(databaseStatusInterval({ provisioned: false, migrated: false, status: 'provisioning' })).toBe(500);
    expect(databaseStatusInterval({ provisioned: true, migrated: true, status: 'ready' })).toBe(false);
  });

  it('keeps asking after a failure, for the retry', () => {
    expect(databaseStatusInterval({ provisioned: false, migrated: false, failed: true })).toBe(2000);
  });
});
