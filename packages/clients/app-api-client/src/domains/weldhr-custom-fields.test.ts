import { describe, expect, it, vi } from 'vitest';
import type { ClientApi } from '../types';
import { createWeldHrApi } from './weldhr';

function api() {
  const get = vi.fn().mockResolvedValue({ data: [] });
  const unused = () => Promise.reject(new Error('not used by this test'));
  const client = { get, getRaw: unused, post: unused, put: unused, patch: unused, delete: unused, postForm: unused } as ClientApi;
  return { get, hr: createWeldHrApi(client) };
}

describe('the employee list query', () => {
  it('repeats customFilter once per filter, and escapes the value', async () => {
    const { get, hr } = api();
    await hr.listEmployees({ status: 'active', customFilter: ['shirt_size:xl', 'team:R&D: labs'] });
    const query = new URL(String(get.mock.calls[0]?.[0]), 'http://x').searchParams;
    expect(query.get('status')).toBe('active');
    expect(query.getAll('customFilter')).toEqual(['shirt_size:xl', 'team:R&D: labs']);
  });

  it('leaves the query out when nothing is asked', async () => {
    const { get, hr } = api();
    await hr.listEmployees({});
    expect(get.mock.calls[0]?.[0]).toBe('/weldhr/employees');
  });
});
