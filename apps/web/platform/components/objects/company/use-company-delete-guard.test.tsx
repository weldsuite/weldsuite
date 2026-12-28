import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => {
  const getClient = () => Promise.resolve({ get });
  return { useAppApiClient: () => ({ getClient }) };
});
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: object) => `${key.split('.').at(-1)} ${JSON.stringify(params)}`,
}));

import { useCompanyDeleteGuard } from './use-company-delete-guard';

const describeDelete = (ids: string[]) =>
  renderHook(() => useCompanyDeleteGuard()).result.current.describeBulkDelete(ids, (id) => `Company ${id}`);

beforeEach(() => get.mockReset());

describe('describeBulkDelete', () => {
  it('names the companies with open deals and counts all their deals', async () => {
    get.mockResolvedValue({ data: [{ customerId: 'a' }, { customerId: 'a' }, { customerId: 'c' }], pagination: { totalCount: 3 } });
    const text = await describeDelete(['a', 'b', 'c']);
    expect(text).toContain('"deals":3');
    expect(text).toContain('"names":"Company a, Company c"');
  });

  it('names five and counts the rest', async () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    get.mockResolvedValue({ data: ids.map((customerId) => ({ customerId })) });
    const text = await describeDelete(ids);
    expect(text).toContain('Company 5');
    expect(text).not.toContain('Company 6');
    expect(text).toContain('namesAndMore');
  });

  it('says nothing without open deals, or when they cannot be looked up', async () => {
    get.mockResolvedValueOnce({ data: [], pagination: { totalCount: 0 } });
    expect(await describeDelete(['a'])).toBeNull();
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    get.mockRejectedValueOnce(new Error('offline'));
    expect(await describeDelete(['a'])).toBeNull();
  });
});

describe('confirmDelete', () => {
  function Delete({ onAnswer }: Readonly<{ onAnswer: (ok: boolean) => void }>) {
    const { confirmDelete, dialog } = useCompanyDeleteGuard();
    return (
      <>
        <button type="button" onClick={() => void confirmDelete('a').then(onAnswer)}>start</button>
        {dialog}
      </>
    );
  }

  it.each([
    ['1 deal', { data: [{ customerId: 'a' }] }, /companyDeleteOpenDealsOne/],
    ['more deals', { data: [], pagination: { totalCount: 4 } }, /companyDeleteOpenDealsOther.*4/],
    ['a failed lookup', null, /companyDeleteDescription/],
  ])('always asks, also with %s', async (_name, answer, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    if (answer) get.mockResolvedValueOnce(answer);
    else get.mockRejectedValueOnce(new Error('offline'));
    const onAnswer = vi.fn();
    render(<Delete onAnswer={onAnswer} />);
    act(() => screen.getByText('start').click());
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();

    act(() => screen.getByRole('button', { name: /^delete / }).click());
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
  });
});
