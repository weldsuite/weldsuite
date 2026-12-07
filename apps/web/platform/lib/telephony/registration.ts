/**
 * What buying a DIDWW number asks of the customer, worked out from the
 * group's requirement (`address_requirement`): which identity types, which
 * fields, where the address must be, which documents, and in which order the
 * steps come. Nothing here is hard-coded per country: DIDWW says what each
 * group needs (ADR CALL-012).
 */

import { z } from 'zod';
import type {
  AddressAreaLevel,
  NumberGroup,
  PhoneNumberType,
  ProofType,
  RegistrationDocument,
  RegistrationIdentityInput,
  RegistrationIdentityType,
  RegistrationProblem,
  RegistrationRequirement,
  SupportingDocumentTemplate,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';

// ---- Number types -----------------------------------------------------------

export const ALL_NUMBER_TYPES: readonly PhoneNumberType[] = ['local', 'national', 'mobile', 'toll_free'];

/** Countries whose toll-free numbers need an allocation from the regulator: the backend doesn't return them either. */
const COUNTRIES_WITHOUT_TOLL_FREE = new Set(['NL', 'DE']);

/** The number types a customer can buy in a country. */
export function numberTypesForCountry(countryCode: string): PhoneNumberType[] {
  const code = countryCode.trim().toUpperCase();
  return ALL_NUMBER_TYPES.filter((type) => type !== 'toll_free' || !COUNTRIES_WITHOUT_TOLL_FREE.has(code));
}

/** A city narrows a local number; the other types have none. */
export function needsCity(numberType: PhoneNumberType): boolean {
  return numberType === 'local';
}

// ---- Identity ---------------------------------------------------------------

/** Every field of the identity form: the keys of `IdentityInput` the form can ask for. */
export type IdentityFieldKey =
  | 'firstName'
  | 'lastName'
  | 'phoneNumber'
  | 'companyName'
  | 'contactEmail'
  | 'companyRegNumber'
  | 'vatId'
  | 'idNumber'
  | 'personalTaxId'
  | 'birthDate'
  | 'countryCode';

export type IdentityFieldKind = 'text' | 'email' | 'tel' | 'date' | 'country';

export interface IdentityField {
  key: IdentityFieldKey;
  kind: IdentityFieldKind;
  /** Always true: the form asks only for what the requirement makes mandatory. */
  required: true;
}

/** DIDWW's mandatory-field names as the identity input's keys; `tax_id` is the VAT number. */
const DIDWW_FIELD_TO_KEY: Record<string, IdentityFieldKey> = {
  birth_date: 'birthDate',
  id_number: 'idNumber',
  personal_tax_id: 'personalTaxId',
  contact_email: 'contactEmail',
  tax_id: 'vatId',
  company_reg_number: 'companyRegNumber',
  country: 'countryCode',
};

const FIELD_KIND: Record<IdentityFieldKey, IdentityFieldKind> = {
  firstName: 'text',
  lastName: 'text',
  phoneNumber: 'tel',
  companyName: 'text',
  contactEmail: 'email',
  companyRegNumber: 'text',
  vatId: 'text',
  idNumber: 'text',
  personalTaxId: 'text',
  birthDate: 'date',
  countryCode: 'country',
};

/** The identity types the requirement accepts, personal first. */
export function allowedIdentityTypes(requirement: RegistrationRequirement): RegistrationIdentityType[] {
  const personalAccepted = requirement.personalAreaLevel !== null || requirement.identityType === 'personal';
  const businessAccepted = requirement.businessAreaLevel !== null || requirement.identityType === 'business';
  const types: RegistrationIdentityType[] = [];
  if (requirement.identityType !== 'business' && personalAccepted) types.push('personal');
  if (requirement.identityType !== 'personal' && businessAccepted) types.push('business');
  // A requirement that rules everything out still has to offer the type it names.
  if (types.length === 0) types.push(requirement.identityType === 'business' ? 'business' : 'personal');
  return types;
}

/** The identity's country must be the number's when the area level is `country`. */
export function identityCountryIsFixed(requirement: RegistrationRequirement, type: RegistrationIdentityType): boolean {
  return (type === 'personal' ? requirement.personalAreaLevel : requirement.businessAreaLevel) === 'country';
}

/**
 * The fields to ask for, in order: name and contact phone always, the company
 * name for a business, then exactly the requirement's mandatory fields. A VAT
 * number is validated against the identity's country, so asking for one asks
 * for the country too.
 */
export function identityFields(
  requirement: RegistrationRequirement,
  type: RegistrationIdentityType,
): IdentityField[] {
  const keys: IdentityFieldKey[] = ['firstName', 'lastName', 'phoneNumber'];
  if (type === 'business') keys.push('companyName');

  const mandatory = type === 'personal' ? requirement.personalMandatoryFields : requirement.businessMandatoryFields;
  for (const name of mandatory) {
    const key = DIDWW_FIELD_TO_KEY[name];
    if (key && !keys.includes(key)) keys.push(key);
  }
  if (keys.includes('vatId') && !keys.includes('countryCode')) keys.push('countryCode');

  return keys.map((key) => ({ key, kind: FIELD_KIND[key], required: true }));
}

/** DIDWW mandatory fields the form has no input for (`birth_country`): shown so they aren't a surprise at the check. */
export function unsupportedIdentityFields(
  requirement: RegistrationRequirement,
  type: RegistrationIdentityType,
): string[] {
  const mandatory = type === 'personal' ? requirement.personalMandatoryFields : requirement.businessMandatoryFields;
  return mandatory.filter((name) => !(name in DIDWW_FIELD_TO_KEY));
}

/** Contact numbers go to DIDWW as digits only. */
export function normalizePhoneNumber(value: string): string {
  return value.replace(/\D/g, '');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The Zod schema (for `zodResolver`) of an identity form with exactly these fields. Messages are the form's own. */
export function buildIdentitySchema(
  fields: readonly IdentityField[],
  messages: { required: string; phone: string; email: string; date: string; country: string },
) {
  const shape: Record<string, z.ZodType<string>> = {};
  for (const field of fields) {
    const text = z.string().trim().min(1, messages.required);
    switch (field.kind) {
      case 'tel':
        shape[field.key] = text.refine((v) => /^\d{6,15}$/.test(normalizePhoneNumber(v)), messages.phone);
        break;
      case 'email':
        shape[field.key] = text.pipe(z.email(messages.email));
        break;
      case 'date':
        shape[field.key] = text.refine((v) => ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)), messages.date);
        break;
      case 'country':
        shape[field.key] = text.refine((v) => /^[A-Za-z]{2}$/.test(v), messages.country);
        break;
      default:
        shape[field.key] = text;
    }
  }
  return z.object(shape);
}

/** The form's values as the identity input: trimmed, the phone as digits, the country upper-cased. */
export function toIdentityInput(
  type: RegistrationIdentityType,
  values: Partial<Record<IdentityFieldKey, string>>,
  fixedCountry: string | null,
): RegistrationIdentityInput {
  const clean = (key: IdentityFieldKey): string | undefined => {
    // An empty field is left out, like a missing one.
    return values[key]?.trim() || undefined;
  };
  const country = clean('countryCode')?.toUpperCase() ?? fixedCountry ?? undefined;
  return {
    identityType: type,
    firstName: clean('firstName') ?? '',
    lastName: clean('lastName') ?? '',
    phoneNumber: normalizePhoneNumber(values.phoneNumber ?? ''),
    contactEmail: clean('contactEmail'),
    companyName: type === 'business' ? clean('companyName') : undefined,
    // Sent whenever the requirement asked for them, whatever the identity type.
    companyRegNumber: clean('companyRegNumber'),
    vatId: clean('vatId'),
    idNumber: clean('idNumber'),
    personalTaxId: clean('personalTaxId'),
    birthDate: clean('birthDate'),
    countryCode: country,
  };
}

// ---- Address ----------------------------------------------------------------

export type AddressScope = 'anywhere' | 'country' | 'area' | 'city';

/** Where the address must be, for the hint: DIDWW's `address_area_level`. */
export function addressScope(level: AddressAreaLevel): AddressScope {
  switch (level) {
    case 'country':
      return 'country';
    case 'area':
      return 'area';
    case 'city':
      return 'city';
    default:
      return 'anywhere';
  }
}

// ---- Documents --------------------------------------------------------------

export interface DocumentNeeds {
  identityProofs: { qty: number; types: ProofType[] };
  addressProofs: { qty: number; types: ProofType[] };
  /** A permanent supporting document on DIDWW's template, kept with the identity. */
  supporting: SupportingDocumentTemplate | null;
  /** A document for this one order. */
  onetime: SupportingDocumentTemplate | null;
}

export function documentNeeds(
  requirement: RegistrationRequirement,
  type: RegistrationIdentityType,
): DocumentNeeds {
  const personal = type === 'personal';
  return {
    identityProofs: {
      qty: personal ? requirement.personalProofQty : requirement.businessProofQty,
      types: personal ? requirement.personalProofTypes : requirement.businessProofTypes,
    },
    addressProofs: { qty: requirement.addressProofQty, types: requirement.addressProofTypes },
    supporting: personal ? requirement.personalSupportingDocument : requirement.businessSupportingDocument,
    onetime: personal ? requirement.personalOnetimeDocument : requirement.businessOnetimeDocument,
  };
}

/** The requirement asks for proofs or supporting documents for this identity type. */
export function needsDocuments(requirement: RegistrationRequirement, type: RegistrationIdentityType): boolean {
  const needs = documentNeeds(requirement, type);
  return (
    needs.identityProofs.qty > 0 || needs.addressProofs.qty > 0 || needs.supporting !== null || needs.onetime !== null
  );
}

export interface DocumentProgress {
  identityProofs: { have: number; need: number };
  addressProofs: { have: number; need: number };
  /** The uploaded supporting document, or null when none is asked for or it is missing. */
  supporting: RegistrationDocument | null;
  /** The uploaded one-time document, the one the order is placed with. */
  onetime: RegistrationDocument | null;
  complete: boolean;
}

/**
 * A document that still counts: one past its `expiresAt` does not. A one-time
 * form expires a day after the upload, when DIDWW deletes its file.
 */
export function isDocumentCurrent(document: RegistrationDocument, now: number = Date.now()): boolean {
  return document.expiresAt === null || new Date(document.expiresAt).getTime() > now;
}

/** What is uploaded against what the requirement asks, for the identity's and the address' documents. */
export function documentProgress(
  needs: DocumentNeeds,
  identityDocuments: readonly RegistrationDocument[],
  addressDocuments: readonly RegistrationDocument[],
  now: number = Date.now(),
): DocumentProgress {
  const current = (docs: readonly RegistrationDocument[]) => docs.filter((d) => isDocumentCurrent(d, now));
  const proofs = (docs: readonly RegistrationDocument[]) => current(docs).filter((d) => d.kind === 'proof').length;
  const template = (t: SupportingDocumentTemplate | null) =>
    t
      ? (current(identityDocuments).find(
          (d) => d.kind === 'supporting_document' && d.documentTypeId === t.templateId,
        ) ?? null)
      : null;

  const identityProofs = { have: proofs(identityDocuments), need: needs.identityProofs.qty };
  const addressProofs = { have: proofs(addressDocuments), need: needs.addressProofs.qty };
  const supporting = template(needs.supporting);
  const onetime = template(needs.onetime);

  return {
    identityProofs,
    addressProofs,
    supporting,
    onetime,
    complete:
      identityProofs.have >= identityProofs.need &&
      addressProofs.have >= addressProofs.need &&
      (needs.supporting === null || supporting !== null) &&
      (needs.onetime === null || onetime !== null),
  };
}

// ---- Steps ------------------------------------------------------------------

export type PurchaseStep = 'number' | 'identity' | 'address' | 'documents' | 'check' | 'confirm';

/**
 * The steps of a purchase, in order. Without a requirement nothing is verified
 * and the number goes straight to payment. The documents step is there only
 * when the requirement asks for proofs or supporting documents. Until the
 * requirement and the identity type are known, the group's own level decides.
 */
export function buildSteps(
  group: Pick<NumberGroup, 'registration'> | null,
  requirement: RegistrationRequirement | null,
  identityType: RegistrationIdentityType | null,
): PurchaseStep[] {
  if (!group || group.registration === 'none') return ['number', 'confirm'];
  return stepsNeedDocuments(group, requirement, identityType)
    ? ['number', 'identity', 'address', 'documents', 'check', 'confirm']
    : ['number', 'identity', 'address', 'check', 'confirm'];
}

/** Whether the purchase has a documents step: the identity type's needs, else any allowed type's, else the group's level. */
function stepsNeedDocuments(
  group: Pick<NumberGroup, 'registration'>,
  requirement: RegistrationRequirement | null,
  identityType: RegistrationIdentityType | null,
): boolean {
  if (!requirement) return group.registration === 'documents';
  if (identityType) return needsDocuments(requirement, identityType);
  return allowedIdentityTypes(requirement).some((t) => needsDocuments(requirement, t));
}

/** The step after `step` (or `step` itself at the end). */
export function nextStep(steps: readonly PurchaseStep[], step: PurchaseStep): PurchaseStep {
  const index = steps.indexOf(step);
  return steps[Math.min(index + 1, steps.length - 1)] ?? step;
}

export function previousStep(steps: readonly PurchaseStep[], step: PurchaseStep): PurchaseStep {
  const index = steps.indexOf(step);
  return steps[Math.max(index - 1, 0)] ?? step;
}

// ---- Check ------------------------------------------------------------------

/**
 * The step a problem of the check belongs to, from DIDWW's field name or its
 * message ("1 Identity Proof(s) required", "Following mandatory fields are not
 * filled in (Contact Email)", "Following Supporting Document(s) required").
 */
export function problemStep(problem: RegistrationProblem): Exclude<PurchaseStep, 'number' | 'confirm'> {
  const text = `${problem.field ?? ''} ${problem.message}`.toLowerCase();
  if (/supporting|document|proof|certificate|template/.test(text)) {
    // An address proof belongs with the address' documents, which share the documents step.
    return 'documents';
  }
  if (/address|city|postal|area|street/.test(text)) return 'address';
  if (
    /identity|first_name|last_name|phone|company|vat|tax|birth|id_number|email|mandatory|country/.test(text)
  ) {
    return 'identity';
  }
  return 'check';
}

/** The problems of the check, by the step they belong to. */
export function problemsByStep(
  problems: readonly RegistrationProblem[],
): Partial<Record<PurchaseStep, RegistrationProblem[]>> {
  const grouped: Partial<Record<PurchaseStep, RegistrationProblem[]>> = {};
  for (const problem of problems) {
    const step = problemStep(problem);
    const list = grouped[step] ?? [];
    list.push(problem);
    grouped[step] = list;
  }
  return grouped;
}

// ---- Money and numbers ------------------------------------------------------

/** Tokens, as the person reads them (1 token = 1 cent). */
export function formatTokens(tokens: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(tokens);
}

/** DIDWW's digits as an E.164 number. */
export function toE164(digits: string): string {
  return digits.startsWith('+') ? digits : `+${digits}`;
}

/** `pending:<row id>` is the placeholder of "any number of the group": no number to show yet. */
export function isPlaceholderNumber(phoneNumber: string): boolean {
  return phoneNumber.startsWith('pending:');
}
