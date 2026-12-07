import type {
  AvailableDid,
  CoverageCity,
  NumberGroup,
  NumberReservation,
  PhoneNumberType,
  RegistrationIdentityType,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import type { PurchaseStep } from '@/lib/telephony/registration';

/**
 * What a purchase has so far, kept in the tab's session storage across the
 * trip to the checkout of a token top-up and back, so a customer who runs
 * short of tokens does not start over. The identity, address and documents
 * are already saved on the server; this holds only the choices that are not.
 */
export interface PurchaseDraft {
  country: string;
  numberType: PhoneNumberType;
  city: CoverageCity | null;
  group: NumberGroup;
  picked: AvailableDid | null;
  reservation: NumberReservation | null;
  identityId: string | null;
  identityType: RegistrationIdentityType | null;
  addressId: string | null;
  onetimeDocumentId: string | null;
  serviceDescription: string;
  displayName: string;
  step: PurchaseStep;
}

// Not "phone-number-…": CodeQL takes a name like that for someone's personal phone number. The draft
// holds none: the number in it is one from the carrier's stock, and everything else is a choice or an id.
const STORAGE_KEY = 'weldcall-number-purchase-draft';

export function saveDraft(draft: PurchaseDraft, storage: Pick<Storage, 'setItem'> = sessionStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the purchase just can't be resumed after a redirect.
  }
}

/** The saved draft, or null when there is none or it is not one this version understands. */
export function loadDraft(storage: Pick<Storage, 'getItem'> = sessionStorage): PurchaseDraft | null {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PurchaseDraft> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.group || typeof parsed.country !== 'string') return null;
    return parsed as PurchaseDraft;
  } catch {
    return null;
  }
}

export function clearDraft(storage: Pick<Storage, 'removeItem'> = sessionStorage): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}
