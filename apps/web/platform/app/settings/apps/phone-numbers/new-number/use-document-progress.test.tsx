import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type {
  RegistrationDocument,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';

const mocks = vi.hoisted(() => ({ useRegistrationDocuments: vi.fn() }));

vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegistrationDocuments: mocks.useRegistrationDocuments,
}));

import { useDocumentProgress } from './use-document-progress';

const requirement: RegistrationRequirement = {
  id: 'req_1',
  numberType: 'local',
  identityType: 'any',
  addressAreaLevel: 'country',
  personalMandatoryFields: [],
  businessMandatoryFields: [],
  personalProofQty: 1,
  businessProofQty: 0,
  addressProofQty: 1,
  personalProofTypes: [{ id: 'pt_1', name: 'Passport' }],
  businessProofTypes: [],
  addressProofTypes: [{ id: 'pt_2', name: 'Bill' }],
  personalSupportingDocument: null,
  businessSupportingDocument: null,
  personalOnetimeDocument: null,
  businessOnetimeDocument: null,
  serviceDescriptionRequired: false,
  restrictionMessage: null,
  countryCode: 'NL',
};

function proof(id: string, identityId: string | null, addressId: string | null): RegistrationDocument {
  return {
    id,
    kind: 'proof',
    identityId,
    addressId,
    documentTypeId: 'pt_1',
    documentTypeName: 'Proof',
    fileName: `${id}.pdf`,
    expiresAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

interface Answer {
  data?: RegistrationDocument[];
  isLoading?: boolean;
}

/** The hook asks once for the identity's documents and once for the address'. */
function documentsAre(identity: Answer, addr: Answer) {
  mocks.useRegistrationDocuments.mockImplementation((identityId: string | null) => {
    const answer = identityId ? identity : addr;
    return { data: answer.data, isLoading: answer.isLoading ?? false };
  });
}

describe('useDocumentProgress', () => {
  beforeEach(() => {
    mocks.useRegistrationDocuments.mockReset();
  });

  it('asks for the documents of the identity and of the address separately', () => {
    documentsAre({ data: [] }, { data: [] });
    renderHook(() => useDocumentProgress(requirement, 'personal', 'ident_1', 'addr_1'));

    expect(mocks.useRegistrationDocuments).toHaveBeenCalledWith('ident_1', null);
    expect(mocks.useRegistrationDocuments).toHaveBeenCalledWith(null, 'addr_1');
  });

  it('has no progress and needs nothing before a requirement and an identity type are known', () => {
    documentsAre({ data: undefined }, { data: undefined });
    const { result } = renderHook(() => useDocumentProgress(null, null, null, null));

    expect(result.current.needed).toBe(false);
    expect(result.current.progress).toBeNull();
    expect(result.current.complete).toBe(true);
    expect(result.current.identityDocuments).toEqual([]);
    expect(result.current.addressDocuments).toEqual([]);
  });

  it('is complete when the requirement asks for no documents', () => {
    documentsAre({ data: [] }, { data: [] });
    const none: RegistrationRequirement = { ...requirement, personalProofQty: 0, addressProofQty: 0 };
    const { result } = renderHook(() => useDocumentProgress(none, 'personal', 'ident_1', 'addr_1'));

    expect(result.current.needed).toBe(false);
    expect(result.current.complete).toBe(true);
    expect(result.current.progress?.complete).toBe(true);
  });

  it('is incomplete while proofs are missing', () => {
    documentsAre({ data: [proof('d1', 'ident_1', null)] }, { data: [] });
    const { result } = renderHook(() => useDocumentProgress(requirement, 'personal', 'ident_1', 'addr_1'));

    expect(result.current.needed).toBe(true);
    expect(result.current.progress?.identityProofs).toEqual({ have: 1, need: 1 });
    expect(result.current.progress?.addressProofs).toEqual({ have: 0, need: 1 });
    expect(result.current.complete).toBe(false);
    expect(result.current.identityDocuments).toHaveLength(1);
  });

  it('is complete once every proof is uploaded', () => {
    documentsAre({ data: [proof('d1', 'ident_1', null)] }, { data: [proof('d2', null, 'addr_1')] });
    const { result } = renderHook(() => useDocumentProgress(requirement, 'personal', 'ident_1', 'addr_1'));

    expect(result.current.complete).toBe(true);
    expect(result.current.addressDocuments).toHaveLength(1);
  });

  it('reports loading while either list of documents loads', () => {
    documentsAre({ data: undefined, isLoading: false }, { data: undefined, isLoading: true });
    const { result } = renderHook(() => useDocumentProgress(requirement, 'personal', 'ident_1', 'addr_1'));

    expect(result.current.isLoading).toBe(true);
    expect(result.current.complete).toBe(false);
  });
});
