import { useMemo } from 'react';
import type {
  RegistrationIdentityType,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { useRegistrationDocuments } from '@/hooks/queries/use-phone-number-registration-queries';
import { documentNeeds, documentProgress, needsDocuments } from '@/lib/telephony/registration';

/** What is uploaded for the identity and the address against what the requirement asks. */
export function useDocumentProgress(
  requirement: RegistrationRequirement | null,
  identityType: RegistrationIdentityType | null,
  identityId: string | null,
  addressId: string | null,
) {
  const identityDocs = useRegistrationDocuments(identityId, null);
  const addressDocs = useRegistrationDocuments(null, addressId);
  const needed = Boolean(requirement && identityType && needsDocuments(requirement, identityType));

  const progress = useMemo(() => {
    if (!requirement || !identityType) return null;
    return documentProgress(documentNeeds(requirement, identityType), identityDocs.data ?? [], addressDocs.data ?? []);
  }, [requirement, identityType, identityDocs.data, addressDocs.data]);

  return {
    needed,
    progress,
    identityDocuments: identityDocs.data ?? [],
    addressDocuments: addressDocs.data ?? [],
    isLoading: identityDocs.isLoading || addressDocs.isLoading,
    /** Nothing is asked, or what is asked is uploaded. */
    complete: !needed || (progress?.complete ?? false),
  };
}
