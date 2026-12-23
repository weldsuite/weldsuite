import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  postForm: vi.fn(),
  del: vi.fn(),
  encrypt: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({
      get: mocks.get,
      post: mocks.post,
      patch: mocks.patch,
      postForm: mocks.postForm,
      delete: mocks.del,
    }),
  }),
}));
vi.mock('@/lib/telephony/encrypt-document', () => ({ encryptFileForDidww: mocks.encrypt }));

import {
  isNumberTaken,
  parseInsufficientTokens,
  parseRegistrationIncomplete,
  useBuyNumber,
  useCheckRegistration,
  useCoverageCities,
  useCreateRegistrationAddress,
  useCreateRegistrationIdentity,
  useDeleteRegistrationDocument,
  useNumberSearch,
  useRegisterEmergency,
  useRegistrationAddresses,
  useRegistrationDocuments,
  useRegistrationIdentities,
  useRegistrationIdentity,
  useRegistrationRequirement,
  useReserveNumber,
  useResubmitVerification,
  useUpdateRegistrationIdentity,
  useUploadRegistrationDocument,
} from './use-phone-number-registration-queries';

const baseRequirement = {
  id: 'req_1',
  numberType: 'local',
  identityType: 'any',
  addressAreaLevel: 'country',
  personalMandatoryFields: [],
  businessMandatoryFields: [],
  personalProofQty: 0,
  businessProofQty: 0,
  addressProofQty: 0,
  personalProofTypes: [],
  businessProofTypes: [],
  addressProofTypes: [],
  personalSupportingDocument: null,
  businessSupportingDocument: null,
  personalOnetimeDocument: null,
  businessOnetimeDocument: null,
  serviceDescriptionRequired: false,
  restrictionMessage: null,
  countryCode: 'NL',
};
const identity = {
  id: 'ident_1',
  identityType: 'personal',
  firstName: 'Ann',
  lastName: 'Lee',
  companyName: null,
  countryCode: 'NL',
  createdAt: '2026-01-01T00:00:00Z',
};
const address = {
  id: 'addr_1',
  identityId: 'ident_1',
  countryCode: 'NL',
  address: 'Main 1',
  cityName: 'Amsterdam',
  postalCode: '1000AA',
  createdAt: '2026-01-01T00:00:00Z',
};
const document = {
  id: 'doc_1',
  kind: 'proof',
  identityId: 'ident_1',
  addressId: null,
  documentTypeId: 'pt_1',
  documentTypeName: 'Passport',
  fileName: 'passport.pdf',
  expiresAt: null,
  createdAt: '2026-01-01T00:00:00Z',
};
const booked = { id: 'pn_1', status: 'pending' };

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, wrapper };
}

function apiError(status: number, body: unknown) {
  return new ApiError('failed', status, body);
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe('parseInsufficientTokens', () => {
  it('reads what the wallet lacks from a 402', () => {
    const error = apiError(402, {
      error: { code: 'INSUFFICIENT_CREDITS', details: { currentBalance: 10, required: 50, shortfall: 40 } },
    });
    expect(parseInsufficientTokens(error)).toEqual({ currentBalance: 10, required: 50, shortfall: 40 });
  });

  it('returns an empty object for a 402 without usable details', () => {
    expect(parseInsufficientTokens(apiError(402, undefined))).toEqual({});
    expect(parseInsufficientTokens(apiError(402, { error: { details: { required: 'many' } } }))).toEqual({});
  });

  it('returns null for another status or a value that is no API error', () => {
    expect(parseInsufficientTokens(apiError(500, {}))).toBeNull();
    expect(parseInsufficientTokens(new Error('boom'))).toBeNull();
    expect(parseInsufficientTokens(null)).toBeNull();
  });
});

describe('parseRegistrationIncomplete', () => {
  it('returns the problems of an incomplete registration', () => {
    const problems = [{ field: 'firstName', message: 'Required' }];
    const error = apiError(422, { error: { code: 'REGISTRATION_INCOMPLETE', details: { problems } } });
    expect(parseRegistrationIncomplete(error)).toEqual(problems);
  });

  it('also reads the problems of a registration the carrier refused', () => {
    const problems = [{ field: null, message: 'Refused' }];
    const error = apiError(422, { error: { code: 'REGISTRATION_INVALID', details: { problems } } });
    expect(parseRegistrationIncomplete(error)).toEqual(problems);
  });

  it('returns no problems when the details are missing or malformed', () => {
    expect(parseRegistrationIncomplete(apiError(422, { error: { code: 'REGISTRATION_INCOMPLETE' } }))).toEqual([]);
    expect(
      parseRegistrationIncomplete(
        apiError(422, { error: { code: 'REGISTRATION_INVALID', details: { problems: 'nope' } } }),
      ),
    ).toEqual([]);
  });

  it('returns null for other error codes and for non API errors', () => {
    expect(parseRegistrationIncomplete(apiError(422, { error: { code: 'OTHER' } }))).toBeNull();
    expect(parseRegistrationIncomplete(new Error('boom'))).toBeNull();
  });
});

describe('isNumberTaken', () => {
  it('is true only for a 409 API error', () => {
    expect(isNumberTaken(apiError(409, {}))).toBe(true);
    expect(isNumberTaken(apiError(402, {}))).toBe(false);
    expect(isNumberTaken(new Error('conflict'))).toBe(false);
  });
});

describe('queries', () => {
  it('searches cities by trimmed prefix and returns the cities', async () => {
    mocks.get.mockResolvedValue({ data: { cities: [{ id: 'c1', name: 'Amsterdam', areaName: null }] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useCoverageCities('NL', ' Am ', true), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([{ id: 'c1', name: 'Amsterdam', areaName: null }]));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/coverage/cities?country=NL&q=Am');
  });

  it('does not search cities for a short query or when disabled', () => {
    const { wrapper } = setup();
    renderHook(() => useCoverageCities('NL', 'A', true), { wrapper });
    renderHook(() => useCoverageCities('NL', 'Amsterdam', false), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('loads a requirement by its encoded id', async () => {
    mocks.get.mockResolvedValue({ data: { requirement: { ...baseRequirement, id: 'req/1' } } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationRequirement('req/1'), { wrapper });

    await waitFor(() => expect(result.current.data?.id).toBe('req/1'));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/requirements/req%2F1');
  });

  it('does not load a requirement without an id', () => {
    const { wrapper } = setup();
    renderHook(() => useRegistrationRequirement(null), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('lists identities, unless disabled', async () => {
    mocks.get.mockResolvedValue({ data: { identities: [identity] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationIdentities(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([identity]));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/identities');

    mocks.get.mockClear();
    renderHook(() => useRegistrationIdentities(false), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('loads one identity in detail by its encoded id', async () => {
    mocks.get.mockResolvedValue({ data: { identity: { ...identity, phoneNumber: '+31200000000' } } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationIdentity('ident 1'), { wrapper });

    await waitFor(() => expect(result.current.data?.phoneNumber).toBe('+31200000000'));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/identities/ident%201');
  });

  it('does not load an identity without an id', () => {
    const { wrapper } = setup();
    renderHook(() => useRegistrationIdentity(null), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('lists the addresses of an identity', async () => {
    mocks.get.mockResolvedValue({ data: { addresses: [address] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationAddresses('ident_1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([address]));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/addresses?identityId=ident_1');
  });

  it('does not list addresses without an identity', () => {
    const { wrapper } = setup();
    renderHook(() => useRegistrationAddresses(null), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('lists documents of an identity and an address with both filters', async () => {
    mocks.get.mockResolvedValue({ data: { documents: [document] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationDocuments('ident_1', 'addr_1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([document]));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/documents?identityId=ident_1&addressId=addr_1');
  });

  it('lists documents of an address alone, and of nothing not at all', async () => {
    mocks.get.mockResolvedValue({ data: { documents: [] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationDocuments(null, 'addr_1'), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(mocks.get).toHaveBeenCalledWith('/telephony/documents?addressId=addr_1');

    mocks.get.mockClear();
    renderHook(() => useRegistrationDocuments(null, null), { wrapper });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('surfaces an answer that does not match its schema as an error', async () => {
    mocks.get.mockResolvedValue({ data: { identities: [{ id: 1 }] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegistrationIdentities(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe('searching and reserving', () => {
  it('searches numbers for the filters, and again when one changes', async () => {
    const found = { groups: [], numbers: [], canPickNumber: false };
    mocks.post.mockResolvedValue({ data: found });
    const { wrapper } = setup();
    const { result, rerender } = renderHook(
      ({ cityId }: { cityId?: string }) => useNumberSearch({ country: 'NL', numberType: 'local', cityId }, true),
      { wrapper, initialProps: {} },
    );
    await waitFor(() => expect(result.current.data).toEqual(found));
    // Every city: the server is not sent one.
    expect(mocks.post).toHaveBeenLastCalledWith('/telephony/phone-numbers/search', {
      country: 'NL',
      numberType: 'local',
    });

    rerender({ cityId: 'c1' });
    await waitFor(() =>
      expect(mocks.post).toHaveBeenLastCalledWith('/telephony/phone-numbers/search', {
        country: 'NL',
        numberType: 'local',
        cityId: 'c1',
      }),
    );
  });

  it.each([
    ['searches again on coming back while the plan can’t pay yet', 'plan_required', 2],
    ['leaves the results alone on coming back otherwise', 'plan', 1],
  ])('%s', async (_name, payer, searches) => {
    const billing = { payer, hasPaymentMethod: true, pastDue: false, renewsAt: null };
    mocks.post.mockReset();
    mocks.post.mockResolvedValue({ data: { groups: [], numbers: [], canPickNumber: false, billing } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useNumberSearch({ country: 'NL', numberType: 'mobile' }, true), { wrapper });
    await waitFor(() => expect(result.current.data?.billing?.payer).toBe(payer));

    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    focusManager.setFocused(undefined);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(searches));
  });

  it('does not search while it is off', () => {
    mocks.post.mockClear();
    const { wrapper } = setup();
    renderHook(() => useNumberSearch({ country: 'NL', numberType: 'mobile' }, false), { wrapper });
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('reserves a picked number', async () => {
    const reservation = { reservationId: 'res_1', expiresAt: '2026-01-01T00:10:00Z' };
    mocks.post.mockResolvedValue({ data: reservation });
    const { wrapper } = setup();
    const { result } = renderHook(() => useReserveNumber(), { wrapper });

    await expect(result.current.mutateAsync('avail_1')).resolves.toEqual(reservation);
    expect(mocks.post).toHaveBeenCalledWith('/telephony/phone-numbers/reserve', { availableNumberId: 'avail_1' });
  });
});

describe('identity and address mutations', () => {
  it('creates an identity and refreshes the identity list', async () => {
    mocks.post.mockResolvedValue({ data: { identity } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useCreateRegistrationIdentity(), { wrapper });

    const input = { identityType: 'personal' as const, firstName: 'Ann', lastName: 'Lee', phoneNumber: '+31200000000' };
    await expect(result.current.mutateAsync(input)).resolves.toEqual(identity);
    expect(mocks.post).toHaveBeenCalledWith('/telephony/identities', input);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers', 'registration', 'identities'] }),
    );
  });

  it('updates an identity and refreshes the list and that identity', async () => {
    mocks.patch.mockResolvedValue({ data: { identity } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useUpdateRegistrationIdentity(), { wrapper });

    await result.current.mutateAsync({ id: 'ident/1', input: { firstName: 'Anna' } });
    expect(mocks.patch).toHaveBeenCalledWith('/telephony/identities/ident%2F1', { firstName: 'Anna' });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers', 'registration', 'identities'] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers', 'registration', 'identity', 'ident/1'] });
    });
  });

  it('creates an address and refreshes the addresses of its identity', async () => {
    mocks.post.mockResolvedValue({ data: { address } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useCreateRegistrationAddress(), { wrapper });

    const input = {
      identityId: 'ident_1',
      countryCode: 'NL',
      address: 'Main 1',
      cityName: 'Amsterdam',
      postalCode: '1000AA',
    };
    await expect(result.current.mutateAsync(input)).resolves.toEqual(address);
    expect(mocks.post).toHaveBeenCalledWith('/telephony/addresses', input);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ['phone-numbers', 'registration', 'addresses', 'ident_1'],
      }),
    );
  });
});

describe('documents', () => {
  const keysAnswer = {
    data: {
      keys: [
        { id: 'k1', key: 'PEM1' },
        { id: 'k2', key: 'PEM2' },
      ],
      fingerprint: 'fp',
    },
  };

  it('encrypts the file with every key, uploads the .enc file with its fields and refreshes the documents', async () => {
    const encrypted = new Blob(['cipher']);
    mocks.get.mockResolvedValue(keysAnswer);
    mocks.encrypt.mockResolvedValue(encrypted);
    mocks.postForm.mockResolvedValue({ data: { document } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useUploadRegistrationDocument(), { wrapper });

    const file = new File(['clear'], 'passport.pdf', { type: 'application/pdf' });
    await expect(
      result.current.mutateAsync({
        file,
        kind: 'supporting_document',
        documentTypeId: 'tpl_1',
        documentTypeName: 'Form',
        onetime: true,
        identityId: 'ident_1',
        addressId: 'addr_1',
      }),
    ).resolves.toEqual(document);

    expect(mocks.get).toHaveBeenCalledWith('/telephony/encryption-keys');
    expect(mocks.encrypt).toHaveBeenCalledWith(file, ['PEM1', 'PEM2']);
    const [path, form] = mocks.postForm.mock.calls[0] as [string, FormData];
    expect(path).toBe('/telephony/documents');
    expect((form.get('file') as File).name).toBe('passport.pdf.enc');
    expect(form.get('fileName')).toBe('passport.pdf');
    expect(form.get('kind')).toBe('supporting_document');
    expect(form.get('documentTypeId')).toBe('tpl_1');
    expect(form.get('documentTypeName')).toBe('Form');
    expect(form.get('onetime')).toBe('true');
    expect(form.get('identityId')).toBe('ident_1');
    expect(form.get('addressId')).toBe('addr_1');
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ['phone-numbers', 'registration', 'documents', 'ident_1', 'addr_1'],
      }),
    );
  });

  it('leaves out the optional fields and caches the encryption keys between uploads', async () => {
    mocks.get.mockResolvedValue(keysAnswer);
    mocks.encrypt.mockResolvedValue(new Blob(['cipher']));
    mocks.postForm.mockResolvedValue({ data: { document } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useUploadRegistrationDocument(), { wrapper });

    const file = new File(['clear'], 'bill.pdf');
    await result.current.mutateAsync({ file, kind: 'proof', documentTypeId: 'pt_1', addressId: 'addr_1' });
    await result.current.mutateAsync({ file, kind: 'proof', documentTypeId: 'pt_1', addressId: 'addr_1' });

    const [, form] = mocks.postForm.mock.calls[0] as [string, FormData];
    expect(form.has('documentTypeName')).toBe(false);
    expect(form.has('onetime')).toBe(false);
    expect(form.has('identityId')).toBe(false);
    expect(form.get('addressId')).toBe('addr_1');
    expect(mocks.get).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ['phone-numbers', 'registration', 'documents', null, 'addr_1'],
      }),
    );
  });

  it('fails the upload when the file cannot be encrypted, without sending anything', async () => {
    mocks.get.mockResolvedValue(keysAnswer);
    mocks.encrypt.mockRejectedValue(new Error('bad key'));
    const { wrapper } = setup();
    const { result } = renderHook(() => useUploadRegistrationDocument(), { wrapper });

    await expect(
      result.current.mutateAsync({ file: new File(['x'], 'a.pdf'), kind: 'proof', documentTypeId: 'pt_1' }),
    ).rejects.toThrow('bad key');
    expect(mocks.postForm).not.toHaveBeenCalled();
  });

  it('deletes a document and refreshes every document list', async () => {
    mocks.del.mockResolvedValue(undefined);
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useDeleteRegistrationDocument(), { wrapper });

    await result.current.mutateAsync('doc/1');
    expect(mocks.del).toHaveBeenCalledWith('/telephony/documents/doc%2F1');
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers', 'registration', 'documents'] }),
    );
  });
});

describe('check, buy, resubmit and emergency', () => {
  const buyInput = { groupId: 'g1', skuId: 's1', countryCode: 'NL', numberType: 'local' as const };

  it('runs the dry-run check and returns its verdict', async () => {
    mocks.post.mockResolvedValue({ data: { ok: false, problems: [{ field: 'vatId', message: 'Missing' }] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useCheckRegistration(), { wrapper });

    const input = { requirementId: 'req_1', identityId: 'ident_1', addressId: 'addr_1' };
    await expect(result.current.mutateAsync(input)).resolves.toEqual({
      ok: false,
      problems: [{ field: 'vatId', message: 'Missing' }],
    });
    expect(mocks.post).toHaveBeenCalledWith('/telephony/registration/check', input);
  });

  it('buys a number and refreshes the phone numbers', async () => {
    mocks.post.mockResolvedValue({ data: { number: booked } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useBuyNumber(), { wrapper });

    await expect(result.current.mutateAsync(buyInput)).resolves.toEqual(booked);
    expect(mocks.post).toHaveBeenCalledWith('/telephony/phone-numbers/buy', buyInput);
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers'] }));
  });

  it('refuses to send a purchase that does not match its schema', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useBuyNumber(), { wrapper });

    await expect(result.current.mutateAsync({ groupId: 'g1' } as unknown as typeof buyInput)).rejects.toThrow();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('passes a purchase error on, for the caller to read', async () => {
    const error = apiError(409, {});
    mocks.post.mockRejectedValue(error);
    const { wrapper } = setup();
    const { result } = renderHook(() => useBuyNumber(), { wrapper });

    await expect(result.current.mutateAsync(buyInput)).rejects.toBe(error);
  });

  it('resubmits a rejected verification', async () => {
    mocks.post.mockResolvedValue({ data: { number: booked } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useResubmitVerification(), { wrapper });

    await expect(result.current.mutateAsync({ id: 'pn/1', input: { identityId: 'ident_1' } })).resolves.toEqual(booked);
    expect(mocks.post).toHaveBeenCalledWith('/telephony/phone-numbers/pn%2F1/verification', { identityId: 'ident_1' });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers'] }));
  });

  it('registers a number for emergency calls with the given identity and address', async () => {
    mocks.post.mockResolvedValue({ data: { number: booked } });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useRegisterEmergency(), { wrapper });

    await result.current.mutateAsync({ id: 'pn_1', input: { identityId: 'ident_1', addressId: 'addr_1' } });
    expect(mocks.post).toHaveBeenCalledWith('/telephony/phone-numbers/pn_1/emergency', {
      identityId: 'ident_1',
      addressId: 'addr_1',
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['phone-numbers'] }));
  });

  it('registers for emergency calls with an empty body when no input is given', async () => {
    mocks.post.mockResolvedValue({ data: { number: booked } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRegisterEmergency(), { wrapper });

    await result.current.mutateAsync({ id: 'pn_1' });
    expect(mocks.post).toHaveBeenCalledWith('/telephony/phone-numbers/pn_1/emergency', {});
  });
});
