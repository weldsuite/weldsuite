/**
 * Buying a DIDWW number: search, the carrier's regulatory verification
 * (identity, address, documents, check), the order, resubmitting a rejected
 * verification and registering for emergency calls. All `/api/telephony/*`
 * (contract: ADR CALL-012); every answer is read through its shared Zod schema
 * in `@weldsuite/app-api-client/schemas/phone-number-registration`.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { isApiError } from '@weldsuite/api-client';
import {
  bookedNumberResponseSchema,
  buyNumberInputSchema,
  coverageCitiesSchema,
  encryptionKeysSchema,
  insufficientTokensDetailsSchema,
  numberReservationSchema,
  numberSearchSchema,
  registrationAddressesSchema,
  registrationAddressResponseSchema,
  registrationCheckSchema,
  registrationDocumentResponseSchema,
  registrationDocumentsSchema,
  registrationIdentitiesSchema,
  registrationIdentityDetailResponseSchema,
  registrationIdentityResponseSchema,
  registrationRequirementResponseSchema,
  type BuyNumberInput,
  type InsufficientTokensDetails,
  type PhoneNumberType,
  type RegistrationAddressInput,
  type RegistrationDocumentKind,
  type RegistrationIdentityInput,
  type ResubmitVerificationInput,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { encryptFileForDidww } from '@/lib/telephony/encrypt-document';
import { billingProblem } from '@/lib/telephony/number-billing';
import { phoneNumberKeys } from '@/hooks/use-phone-numbers';

/** app-api's single envelope. */
interface Envelope<T> {
  data: T;
}

function read<S extends z.ZodType>(schema: S, envelope: Envelope<unknown>): z.output<S> {
  return schema.parse(envelope.data);
}

const registrationKeys = {
  all: [...phoneNumberKeys.all, 'registration'] as const,
  cities: (country: string, query: string) => [...phoneNumberKeys.all, 'cities', country, query] as const,
  search: (country: string, numberType: PhoneNumberType, cityId: string | null) =>
    [...phoneNumberKeys.all, 'search', country, numberType, cityId] as const,
  requirement: (id: string) => [...registrationKeys.all, 'requirement', id] as const,
  identities: () => [...registrationKeys.all, 'identities'] as const,
  identity: (id: string) => [...registrationKeys.all, 'identity', id] as const,
  addresses: (identityId: string) => [...registrationKeys.all, 'addresses', identityId] as const,
  documents: (identityId: string | null, addressId: string | null) =>
    [...registrationKeys.all, 'documents', identityId, addressId] as const,
  encryptionKeys: () => [...registrationKeys.all, 'encryption-keys'] as const,
};

/** The 402 `INSUFFICIENT_CREDITS` of a purchase: what the wallet lacks, or null for any other error. */
export function parseInsufficientTokens(error: unknown): InsufficientTokensDetails | null {
  if (!isApiError(error) || error.status !== 402) return null;
  const body = error.body as { error?: { details?: unknown } } | undefined;
  const details = insufficientTokensDetailsSchema.safeParse(body?.error?.details);
  return details.success ? details.data : {};
}

/**
 * The problems of a 422 `REGISTRATION_INCOMPLETE` (the server's own check
 * found something missing) or `REGISTRATION_INVALID` (DIDWW refused the
 * details), for the steps they belong to.
 */
export function parseRegistrationIncomplete(error: unknown) {
  if (!isApiError(error) || (error.code !== 'REGISTRATION_INCOMPLETE' && error.code !== 'REGISTRATION_INVALID')) {
    return null;
  }
  const body = error.body as { error?: { details?: { problems?: unknown } } } | undefined;
  const parsed = registrationCheckSchema.safeParse({ ok: false, problems: body?.error?.details?.problems ?? [] });
  return parsed.success && !parsed.data.ok ? parsed.data.problems : [];
}

/** A 409 of a purchase: the picked number was taken meanwhile, or is already in use. */
export function isNumberTaken(error: unknown): boolean {
  return isApiError(error) && error.status === 409;
}

/**
 * A 503 of a purchase: the carrier refused for a reason of WeldSuite's own
 * account there, so no number can be ordered for now. Nothing was charged.
 */
export function isOrderingUnavailable(error: unknown): boolean {
  return isApiError(error) && error.status === 503;
}

// =============================================================================
// Search
// =============================================================================

/** Cities of a country by name prefix, for a local number. */
export function useCoverageCities(country: string, query: string, enabled: boolean) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.cities(country, query),
    enabled: enabled && query.trim().length >= 2,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const client = await getClient();
      const params = new URLSearchParams({ country, q: query.trim() });
      const result = await client.get<Envelope<unknown>>(`/telephony/coverage/cities?${params.toString()}`);
      return read(coverageCitiesSchema, result).cities;
    },
  });
}

/**
 * The numbers for sale for a country and type, in one city or (without
 * `cityId`) in all of them. Every combination is its own query, so changing a
 * filter searches again and a slow answer to the previous one is never shown.
 */
export function useNumberSearch(
  { country, numberType, cityId = null }: { country: string; numberType: PhoneNumberType; cityId?: string | null },
  enabled: boolean,
) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.search(country, numberType, cityId),
    enabled,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    retry: 1,
    // The billing problem it reports is sorted out in another tab: look again on coming back.
    refetchOnWindowFocus: (query) =>
      query.state.data?.billing && billingProblem(query.state.data.billing) ? 'always' : false,
    // What is for sale and its price change: never shown from an earlier visit.
    meta: { persist: false },
    queryFn: async () => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>('/telephony/phone-numbers/search', {
        country,
        numberType,
        ...(cityId ? { cityId } : {}),
      });
      return read(numberSearchSchema, result);
    },
  });
}

/** Holds a picked number at DIDWW until the order. */
export function useReserveNumber() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (availableNumberId: string) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>('/telephony/phone-numbers/reserve', { availableNumberId });
      return read(numberReservationSchema, result);
    },
  });
}

// =============================================================================
// Requirement, identities, addresses
// =============================================================================

export function useRegistrationRequirement(requirementId: string | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.requirement(requirementId ?? ''),
    enabled: Boolean(requirementId),
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<Envelope<unknown>>(
        `/telephony/requirements/${encodeURIComponent(requirementId ?? '')}`,
      );
      return read(registrationRequirementResponseSchema, result).requirement;
    },
  });
}

export function useRegistrationIdentities(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.identities(),
    enabled,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<Envelope<unknown>>('/telephony/identities');
      return read(registrationIdentitiesSchema, result).identities;
    },
  });
}

/** One identity with the fields DIDWW holds, to edit it. */
export function useRegistrationIdentity(identityId: string | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.identity(identityId ?? ''),
    enabled: Boolean(identityId),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<Envelope<unknown>>(`/telephony/identities/${encodeURIComponent(identityId ?? '')}`);
      return read(registrationIdentityDetailResponseSchema, result).identity;
    },
  });
}

export function useCreateRegistrationIdentity() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: RegistrationIdentityInput) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>('/telephony/identities', input);
      return read(registrationIdentityResponseSchema, result).identity;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: registrationKeys.identities() }),
  });
}

export function useUpdateRegistrationIdentity() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: Partial<RegistrationIdentityInput> }) => {
      const client = await getClient();
      const result = await client.patch<Envelope<unknown>>(`/telephony/identities/${encodeURIComponent(id)}`, input);
      return read(registrationIdentityResponseSchema, result).identity;
    },
    onSuccess: (_identity, { id }) => {
      void qc.invalidateQueries({ queryKey: registrationKeys.identities() });
      void qc.invalidateQueries({ queryKey: registrationKeys.identity(id) });
    },
  });
}

/** The addresses of an identity. */
export function useRegistrationAddresses(identityId: string | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.addresses(identityId ?? ''),
    enabled: Boolean(identityId),
    queryFn: async () => {
      const client = await getClient();
      const params = new URLSearchParams({ identityId: identityId ?? '' });
      const result = await client.get<Envelope<unknown>>(`/telephony/addresses?${params.toString()}`);
      return read(registrationAddressesSchema, result).addresses;
    },
  });
}

export function useCreateRegistrationAddress() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: RegistrationAddressInput) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>('/telephony/addresses', input);
      return read(registrationAddressResponseSchema, result).address;
    },
    onSuccess: (_address, input) =>
      void qc.invalidateQueries({ queryKey: registrationKeys.addresses(input.identityId) }),
  });
}

// =============================================================================
// Documents: encrypted in the browser, so the server never sees the clear file
// =============================================================================

/** The documents kept for an identity or an address. */
export function useRegistrationDocuments(identityId: string | null, addressId: string | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: registrationKeys.documents(identityId, addressId),
    enabled: Boolean(identityId) || Boolean(addressId),
    queryFn: async () => {
      const client = await getClient();
      const params = new URLSearchParams();
      if (identityId) params.set('identityId', identityId);
      if (addressId) params.set('addressId', addressId);
      const result = await client.get<Envelope<unknown>>(`/telephony/documents?${params.toString()}`);
      return read(registrationDocumentsSchema, result).documents;
    },
  });
}

export interface UploadRegistrationDocumentInput {
  file: File;
  kind: RegistrationDocumentKind;
  /** The proof type's id, or the supporting document template's id. */
  documentTypeId: string;
  /** The proof type's or the template's name, shown next to the file. */
  documentTypeName?: string;
  /** A form signed for one order: DIDWW keeps only its file, for a day. */
  onetime?: boolean;
  /** Exactly one of the two; a supporting document always goes with an identity. */
  identityId?: string;
  addressId?: string;
}

/** Encrypts the file for DIDWW with its public keys, then uploads the `.enc` file with the original name. */
export function useUploadRegistrationDocument() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: UploadRegistrationDocumentInput) => {
      const client = await getClient();
      const keys = await qc.fetchQuery({
        queryKey: registrationKeys.encryptionKeys(),
        staleTime: 60 * 60_000,
        queryFn: async () => {
          const result = await client.get<Envelope<unknown>>('/telephony/encryption-keys');
          return read(encryptionKeysSchema, result);
        },
      });
      const encrypted = await encryptFileForDidww(
        input.file,
        keys.keys.map((k) => k.key),
      );

      const form = new FormData();
      form.append('file', encrypted, `${input.file.name}.enc`);
      form.append('fileName', input.file.name);
      form.append('kind', input.kind);
      form.append('documentTypeId', input.documentTypeId);
      if (input.documentTypeName) form.append('documentTypeName', input.documentTypeName);
      if (input.onetime) form.append('onetime', 'true');
      if (input.identityId) form.append('identityId', input.identityId);
      if (input.addressId) form.append('addressId', input.addressId);

      const result = await client.postForm<Envelope<unknown>>('/telephony/documents', form);
      return read(registrationDocumentResponseSchema, result).document;
    },
    onSuccess: (_document, { identityId, addressId }) =>
      void qc.invalidateQueries({ queryKey: registrationKeys.documents(identityId ?? null, addressId ?? null) }),
  });
}

export function useDeleteRegistrationDocument() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      await client.delete(`/telephony/documents/${encodeURIComponent(id)}`);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: [...registrationKeys.all, 'documents'] }),
  });
}

// =============================================================================
// Check, buy, resubmit, emergency
// =============================================================================

/** DIDWW's dry run of the identity, address and documents against the requirement. */
export function useCheckRegistration() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (input: { requirementId: string; identityId: string; addressId: string }) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>('/telephony/registration/check', input);
      return read(registrationCheckSchema, result);
    },
  });
}

/**
 * Buys the number: charges the tokens, then orders it at DIDWW. Throws an
 * `ApiError`: 402 `INSUFFICIENT_CREDITS` (see `parseInsufficientTokens`) or 422
 * `REGISTRATION_INCOMPLETE` (see `parseRegistrationIncomplete`).
 */
export function useBuyNumber() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: BuyNumberInput) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>(
        '/telephony/phone-numbers/buy',
        buyNumberInputSchema.parse(input),
      );
      return read(bookedNumberResponseSchema, result).number;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: phoneNumberKeys.all }),
  });
}

/** Resubmits a rejected verification with the same or corrected identity, address and documents. */
export function useResubmitVerification() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: ResubmitVerificationInput }) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>(
        `/telephony/phone-numbers/${encodeURIComponent(id)}/verification`,
        input,
      );
      return read(bookedNumberResponseSchema, result).number;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: phoneNumberKeys.all }),
  });
}

/** Registers an active number for emergency calls (112); `{}` uses the registration's own identity and address. */
export function useRegisterEmergency() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input?: { identityId?: string; addressId?: string } }) => {
      const client = await getClient();
      const result = await client.post<Envelope<unknown>>(
        `/telephony/phone-numbers/${encodeURIComponent(id)}/emergency`,
        input ?? {},
      );
      return read(bookedNumberResponseSchema, result).number;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: phoneNumberKeys.all }),
  });
}
