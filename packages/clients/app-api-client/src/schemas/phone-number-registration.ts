import { z } from 'zod';

// ============================================================================
// Buying a DIDWW number (phase 3 of the telephony move, ADR CALL-012): search,
// the carrier's regulatory verification, order. The shapes of
// `/api/telephony/*` as the platform reads them. Zod 4.
// ============================================================================

const timestamp = z.string();

export const phoneNumberTypeSchema = z.enum(['local', 'national', 'mobile', 'toll_free']);
export type PhoneNumberType = z.infer<typeof phoneNumberTypeSchema>;

/** What a group needs before anything is bought. */
export const registrationLevelSchema = z.enum(['none', 'details', 'documents']);
export type RegistrationLevel = z.infer<typeof registrationLevelSchema>;

// ---- Search ----------------------------------------------------------------

/** `GET /api/telephony/coverage/cities`. */
export const coverageCitySchema = z.object({
  id: z.string(),
  name: z.string(),
  areaId: z.string().nullable().optional(),
  areaName: z.string().nullable().optional(),
});
export const coverageCitiesSchema = z.object({ cities: z.array(coverageCitySchema) });
export type CoverageCity = z.infer<typeof coverageCitySchema>;

/** One number group (DIDWW `did_group` with its price) of a search. */
export const numberGroupSchema = z.object({
  id: z.string(),
  skuId: z.string(),
  numberType: phoneNumberTypeSchema,
  areaName: z.string().nullable().optional(),
  prefix: z.string().nullable().optional(),
  features: z.array(z.string()),
  /** A month of it, in cents before VAT (a credit is a cent). */
  monthlyPriceTokens: z.number().int(),
  /** The charge now, in cents before VAT: the rest of the month that pays it, pro rata, plus a setup fee. */
  firstChargeTokens: z.number().int(),
  registration: registrationLevelSchema,
  requirementId: z.string().nullable(),
  restrictionMessage: z.string().nullable(),
});
export type NumberGroup = z.infer<typeof numberGroupSchema>;

export const availableNumberSchema = z.object({
  id: z.string(),
  number: z.string(),
  groupId: z.string(),
});
export type AvailableDid = z.infer<typeof availableNumberSchema>;

/**
 * What pays for the workspace's numbers (ADR CALL-014): the plan's Mollie
 * charge, bought credits (a workspace that charge doesn't bill), or nothing
 * until it has a paid plan. The prices are cents either way.
 */
export const numberBillingSchema = z.object({
  payer: z.enum(['plan', 'credits', 'plan_required']),
  /** The plan has a payment method to charge. */
  hasPaymentMethod: z.boolean(),
  /** A payment for the plan is outstanding: no number is sold until it is paid. */
  pastDue: z.boolean(),
  /** When the plan charges the next whole month (ISO). */
  renewsAt: z.string().nullable(),
});
export type NumberBilling = z.infer<typeof numberBillingSchema>;

/** `POST /api/telephony/phone-numbers/search`. */
export const numberSearchSchema = z.object({
  groups: z.array(numberGroupSchema),
  numbers: z.array(availableNumberSchema),
  canPickNumber: z.boolean(),
  /** Left out by a server from before numbers were on the plan's charge: credits pay. */
  billing: numberBillingSchema.optional(),
});
export type NumberSearchResult = z.infer<typeof numberSearchSchema>;

/** `POST /api/telephony/phone-numbers/reserve`. */
export const numberReservationSchema = z.object({
  reservationId: z.string(),
  expiresAt: timestamp,
});
export type NumberReservation = z.infer<typeof numberReservationSchema>;

// ---- Requirement -----------------------------------------------------------

export const identityTypeRuleSchema = z.enum(['any', 'personal', 'business']);
export const addressAreaLevelSchema = z.enum(['world_wide', 'country', 'area', 'city']);
export type AddressAreaLevel = z.infer<typeof addressAreaLevelSchema>;

export const proofTypeSchema = z.object({ id: z.string(), name: z.string() });
export type ProofType = z.infer<typeof proofTypeSchema>;

/** A supporting document on DIDWW's template: download it, fill it in, upload it. */
export const supportingDocumentTemplateSchema = z.object({
  templateId: z.string(),
  name: z.string(),
  url: z.string().nullable().optional(),
});
export type SupportingDocumentTemplate = z.infer<typeof supportingDocumentTemplateSchema>;

/** What DIDWW asks to register a number of a group (`address_requirement`). */
export const registrationRequirementSchema = z.object({
  id: z.string(),
  numberType: z.string(),
  identityType: identityTypeRuleSchema,
  personalAreaLevel: z.string().nullable().optional(),
  businessAreaLevel: z.string().nullable().optional(),
  addressAreaLevel: addressAreaLevelSchema,
  /** DIDWW's field names; `tax_id` means `vatId`. */
  personalMandatoryFields: z.array(z.string()),
  businessMandatoryFields: z.array(z.string()),
  personalProofQty: z.number().int(),
  businessProofQty: z.number().int(),
  addressProofQty: z.number().int(),
  personalProofTypes: z.array(proofTypeSchema),
  businessProofTypes: z.array(proofTypeSchema),
  addressProofTypes: z.array(proofTypeSchema),
  personalSupportingDocument: supportingDocumentTemplateSchema.nullable(),
  businessSupportingDocument: supportingDocumentTemplateSchema.nullable(),
  personalOnetimeDocument: supportingDocumentTemplateSchema.nullable(),
  businessOnetimeDocument: supportingDocumentTemplateSchema.nullable(),
  serviceDescriptionRequired: z.boolean(),
  restrictionMessage: z.string().nullable(),
  countryCode: z.string(),
});
export type RegistrationRequirement = z.infer<typeof registrationRequirementSchema>;

/** `GET /api/telephony/requirements/:requirementId`. */
export const registrationRequirementResponseSchema = z.object({ requirement: registrationRequirementSchema });

// ---- Identities and addresses ---------------------------------------------

export const registrationIdentityTypeSchema = z.enum(['personal', 'business']);
export type RegistrationIdentityType = z.infer<typeof registrationIdentityTypeSchema>;

export const registrationIdentitySchema = z.object({
  id: z.string(),
  identityType: registrationIdentityTypeSchema,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  companyName: z.string().nullable(),
  countryCode: z.string().nullable(),
  createdAt: timestamp,
});
export type RegistrationIdentity = z.infer<typeof registrationIdentitySchema>;

/** The writable fields of an identity; the rest of it stays at DIDWW. */
export const registrationIdentityInputSchema = z.object({
  identityType: registrationIdentityTypeSchema,
  firstName: z.string(),
  lastName: z.string(),
  phoneNumber: z.string(),
  contactEmail: z.string().optional(),
  companyName: z.string().optional(),
  companyWebsite: z.string().optional(),
  companyRegNumber: z.string().optional(),
  vatId: z.string().optional(),
  idNumber: z.string().optional(),
  personalTaxId: z.string().optional(),
  /** YYYY-MM-DD. */
  birthDate: z.string().optional(),
  countryCode: z.string().optional(),
  description: z.string().optional(),
});
export type RegistrationIdentityInput = z.infer<typeof registrationIdentityInputSchema>;

/**
 * The identity with its fields as DIDWW holds them. The backend sends every
 * field, as `null` when it is not set.
 */
export const registrationIdentityDetailSchema = registrationIdentitySchema.extend({
  phoneNumber: z.string().nullish(),
  contactEmail: z.string().nullish(),
  companyWebsite: z.string().nullish(),
  companyRegNumber: z.string().nullish(),
  vatId: z.string().nullish(),
  idNumber: z.string().nullish(),
  personalTaxId: z.string().nullish(),
  /** YYYY-MM-DD. */
  birthDate: z.string().nullish(),
  description: z.string().nullish(),
});
export type RegistrationIdentityDetail = z.infer<typeof registrationIdentityDetailSchema>;

export const registrationIdentitiesSchema = z.object({ identities: z.array(registrationIdentitySchema) });
export const registrationIdentityResponseSchema = z.object({ identity: registrationIdentitySchema });
export const registrationIdentityDetailResponseSchema = z.object({ identity: registrationIdentityDetailSchema });

export const registrationAddressSchema = z.object({
  id: z.string(),
  identityId: z.string(),
  countryCode: z.string(),
  address: z.string(),
  cityName: z.string(),
  postalCode: z.string(),
  cityId: z.string().nullable().optional(),
  areaId: z.string().nullable().optional(),
  createdAt: timestamp,
});
export type RegistrationAddress = z.infer<typeof registrationAddressSchema>;

export const registrationAddressInputSchema = z.object({
  identityId: z.string(),
  countryCode: z.string(),
  address: z.string(),
  cityName: z.string(),
  postalCode: z.string(),
  cityId: z.string().optional(),
  areaId: z.string().optional(),
});
export type RegistrationAddressInput = z.infer<typeof registrationAddressInputSchema>;

export const registrationAddressesSchema = z.object({ addresses: z.array(registrationAddressSchema) });
export const registrationAddressResponseSchema = z.object({ address: registrationAddressSchema });

// ---- Documents -------------------------------------------------------------

export const registrationDocumentKindSchema = z.enum(['proof', 'supporting_document']);
export type RegistrationDocumentKind = z.infer<typeof registrationDocumentKindSchema>;

export const registrationDocumentSchema = z.object({
  id: z.string(),
  kind: registrationDocumentKindSchema,
  identityId: z.string().nullable(),
  addressId: z.string().nullable(),
  documentTypeId: z.string(),
  documentTypeName: z.string().nullable(),
  fileName: z.string(),
  expiresAt: timestamp.nullable(),
  createdAt: timestamp,
});
export type RegistrationDocument = z.infer<typeof registrationDocumentSchema>;

export const registrationDocumentsSchema = z.object({ documents: z.array(registrationDocumentSchema) });
export const registrationDocumentResponseSchema = z.object({ document: registrationDocumentSchema });

/** `GET /api/telephony/encryption-keys`: DIDWW's public keys (PEM, SPKI), in its order. */
export const encryptionKeysSchema = z.object({
  keys: z.array(z.object({ id: z.string(), key: z.string() })),
  fingerprint: z.string(),
});
export type EncryptionKeys = z.infer<typeof encryptionKeysSchema>;

// ---- Check -----------------------------------------------------------------

export const registrationProblemSchema = z.object({
  field: z.string().nullable(),
  message: z.string(),
});
export type RegistrationProblem = z.infer<typeof registrationProblemSchema>;

/** `POST /api/telephony/registration/check`. */
export const registrationCheckSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), problems: z.array(registrationProblemSchema) }),
]);
export type RegistrationCheck = z.infer<typeof registrationCheckSchema>;

// ---- Buying ----------------------------------------------------------------

export const buyNumberInputSchema = z.object({
  groupId: z.string(),
  skuId: z.string(),
  countryCode: z.string(),
  numberType: phoneNumberTypeSchema,
  reservationId: z.string().optional(),
  availableNumberId: z.string().optional(),
  /** The picked number's digits. */
  number: z.string().optional(),
  identityId: z.string().optional(),
  addressId: z.string().optional(),
  serviceDescription: z.string().optional(),
  onetimeDocumentId: z.string().optional(),
  displayName: z.string().optional(),
});
export type BuyNumberInput = z.infer<typeof buyNumberInputSchema>;

export const resubmitVerificationInputSchema = z.object({
  identityId: z.string().optional(),
  addressId: z.string().optional(),
  serviceDescription: z.string().optional(),
  onetimeDocumentId: z.string().optional(),
});
export type ResubmitVerificationInput = z.infer<typeof resubmitVerificationInputSchema>;

export const verificationStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export type VerificationStatus = z.infer<typeof verificationStatusSchema>;

/** The registration part of a number of the list (`GET /api/call-intelligence/phone-numbers`). */
export const phoneNumberRegistrationFieldsSchema = z.object({
  providerOrderId: z.string().nullable().optional(),
  providerRequirementId: z.string().nullable().optional(),
  registrationIdentityId: z.string().nullable().optional(),
  registrationAddressId: z.string().nullable().optional(),
  verificationStatus: verificationStatusSchema.nullable().optional(),
  verificationRejectReasons: z.array(z.string()).nullable().optional(),
  verificationRejectComment: z.string().nullable().optional(),
  verificationSubmittedAt: timestamp.nullable().optional(),
  emergencyStatus: verificationStatusSchema.nullable().optional(),
  monthlyPriceTokens: z.number().int().nullable().optional(),
  paidUntil: timestamp.nullable().optional(),
  pausedAt: timestamp.nullable().optional(),
});
export type PhoneNumberRegistrationFields = z.infer<typeof phoneNumberRegistrationFieldsSchema>;

/** `POST .../buy`, `.../verification`, `.../emergency`: the number, whose status is `ordering`, `pending` or `active`. */
export const bookedNumberSchema = z.looseObject({
  id: z.string(),
  status: z.string(),
  ...phoneNumberRegistrationFieldsSchema.shape,
});
export const bookedNumberResponseSchema = z.object({ number: bookedNumberSchema });
export type BookedNumber = z.infer<typeof bookedNumberSchema>;

/** The 402 `INSUFFICIENT_CREDITS` details of a buy. */
export const insufficientTokensDetailsSchema = z
  .object({
    currentBalance: z.number().optional(),
    required: z.number().optional(),
    shortfall: z.number().optional(),
  })
  .partial();
export type InsufficientTokensDetails = z.infer<typeof insufficientTokensDetailsSchema>;
