import { describe, expect, it } from 'vitest';
import type { RegistrationDocument, RegistrationRequirement } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import {
  addressScope,
  allowedIdentityTypes,
  buildIdentitySchema,
  buildSteps,
  documentNeeds,
  documentProgress,
  isDocumentCurrent,
  identityFields,
  needsDocuments,
  nextStep,
  normalizePhoneNumber,
  numberTypesForCountry,
  previousStep,
  problemsByStep,
  problemStep,
  toIdentityInput,
  unsupportedIdentityFields,
} from './registration';

function requirement(overrides: Partial<RegistrationRequirement> = {}): RegistrationRequirement {
  return {
    id: 'req',
    numberType: 'local',
    identityType: 'any',
    personalAreaLevel: 'world_wide',
    businessAreaLevel: 'world_wide',
    addressAreaLevel: 'area',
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
    ...overrides,
  };
}

const template = { templateId: 't1', name: 'Registration form', url: 'https://example.com/form.pdf' };

describe('numberTypesForCountry', () => {
  it('offers all four types where the regulator does not hold toll-free back', () => {
    expect(numberTypesForCountry('BE')).toEqual(['local', 'national', 'mobile', 'toll_free']);
    expect(numberTypesForCountry('gb')).toContain('toll_free');
  });

  it('does not offer toll-free for NL or DE', () => {
    expect(numberTypesForCountry('NL')).toEqual(['local', 'national', 'mobile']);
    expect(numberTypesForCountry(' de ')).toEqual(['local', 'national', 'mobile']);
  });
});

describe('allowedIdentityTypes', () => {
  it('offers both for any, personal first', () => {
    expect(allowedIdentityTypes(requirement())).toEqual(['personal', 'business']);
  });

  it('follows an identity type that is fixed', () => {
    expect(allowedIdentityTypes(requirement({ identityType: 'business' }))).toEqual(['business']);
    expect(allowedIdentityTypes(requirement({ identityType: 'personal' }))).toEqual(['personal']);
  });

  it('drops a type whose area level is null', () => {
    expect(allowedIdentityTypes(requirement({ personalAreaLevel: null }))).toEqual(['business']);
  });
});

describe('identityFields', () => {
  const keys = (r: RegistrationRequirement, type: 'personal' | 'business') =>
    identityFields(r, type).map((f) => f.key);

  it('asks for name and phone, and a company name for a business', () => {
    expect(keys(requirement(), 'personal')).toEqual(['firstName', 'lastName', 'phoneNumber']);
    expect(keys(requirement(), 'business')).toEqual(['firstName', 'lastName', 'phoneNumber', 'companyName']);
  });

  it('maps DIDWW names to inputs, tax_id being the VAT number', () => {
    const r = requirement({
      businessMandatoryFields: ['tax_id', 'company_reg_number', 'contact_email'],
      personalMandatoryFields: ['birth_date', 'id_number', 'personal_tax_id'],
    });
    expect(keys(r, 'business')).toEqual([
      'firstName',
      'lastName',
      'phoneNumber',
      'companyName',
      'vatId',
      'companyRegNumber',
      'contactEmail',
      'countryCode',
    ]);
    expect(keys(r, 'personal')).toEqual([
      'firstName',
      'lastName',
      'phoneNumber',
      'birthDate',
      'idNumber',
      'personalTaxId',
    ]);
  });

  it('adds the country once, whether it is mandatory or a VAT number needs it', () => {
    const r = requirement({ businessMandatoryFields: ['tax_id', 'country'] });
    expect(keys(r, 'business').filter((k) => k === 'countryCode')).toHaveLength(1);
  });

  it('lists the mandatory fields it has no input for', () => {
    const r = requirement({ personalMandatoryFields: ['birth_country', 'id_number'] });
    expect(unsupportedIdentityFields(r, 'personal')).toEqual(['birth_country']);
    expect(keys(r, 'personal')).toContain('idNumber');
  });
});

describe('buildIdentitySchema and toIdentityInput', () => {
  const messages = {
    required: 'Required',
    phone: 'Phone',
    email: 'Email',
    date: 'Date',
    country: 'Country',
  };
  const fields = identityFields(
    requirement({ businessMandatoryFields: ['tax_id', 'contact_email'] }),
    'business',
  );
  const schema = buildIdentitySchema(fields, messages);
  const valid = {
    firstName: 'Jan',
    lastName: 'Jansen',
    phoneNumber: '+31 20 123 4567',
    companyName: 'Acme BV',
    vatId: 'NL123456789B01',
    contactEmail: 'jan@example.com',
    countryCode: 'nl',
  };

  it('accepts what it asked for', () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it('reports each missing or malformed field with the form message', () => {
    const result = schema.safeParse({ ...valid, firstName: ' ', phoneNumber: '12', contactEmail: 'nope' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const byPath = Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message]));
      expect(byPath).toMatchObject({ firstName: 'Required', phoneNumber: 'Phone', contactEmail: 'Email' });
    }
  });

  it('sends the phone as digits and the country upper-cased', () => {
    const input = toIdentityInput('business', valid, 'NL');
    expect(input.phoneNumber).toBe('31201234567');
    expect(input.countryCode).toBe('NL');
    expect(input.vatId).toBe('NL123456789B01');
  });

  it('falls back to the fixed country and leaves company fields off a personal identity', () => {
    const input = toIdentityInput('personal', { ...valid, companyName: 'Acme' }, 'BE');
    expect(input.countryCode).toBeDefined();
    const noCountry = toIdentityInput('personal', { firstName: 'A', lastName: 'B', phoneNumber: '123456' }, 'BE');
    expect(noCountry.countryCode).toBe('BE');
    expect(noCountry.companyName).toBeUndefined();
    expect(noCountry.vatId).toBeUndefined();
  });
});

describe('normalizePhoneNumber', () => {
  it('keeps digits only', () => {
    expect(normalizePhoneNumber('+31 (0)20-123 4567')).toBe('310201234567');
  });
});

describe('addressScope', () => {
  it('names where the address must be', () => {
    expect(addressScope('world_wide')).toBe('anywhere');
    expect(addressScope('country')).toBe('country');
    expect(addressScope('area')).toBe('area');
    expect(addressScope('city')).toBe('city');
  });
});

describe('documents', () => {
  it('reads the needs of the identity type', () => {
    const r = requirement({
      personalProofQty: 1,
      personalProofTypes: [{ id: 'p', name: 'Passport' }],
      businessProofQty: 2,
      addressProofQty: 1,
      addressProofTypes: [{ id: 'u', name: 'Utility bill' }],
      businessSupportingDocument: template,
    });
    const personal = documentNeeds(r, 'personal');
    expect(personal.identityProofs.qty).toBe(1);
    expect(personal.supporting).toBeNull();
    const business = documentNeeds(r, 'business');
    expect(business.identityProofs.qty).toBe(2);
    expect(business.supporting).toEqual(template);
    expect(business.addressProofs.types).toEqual([{ id: 'u', name: 'Utility bill' }]);
  });

  it('needs documents for a proof, a supporting or a one-time document', () => {
    expect(needsDocuments(requirement(), 'personal')).toBe(false);
    expect(needsDocuments(requirement({ addressProofQty: 1 }), 'personal')).toBe(true);
    expect(needsDocuments(requirement({ businessProofQty: 1 }), 'personal')).toBe(false);
    expect(needsDocuments(requirement({ businessProofQty: 1 }), 'business')).toBe(true);
    expect(needsDocuments(requirement({ personalOnetimeDocument: template }), 'personal')).toBe(true);
  });
});

describe('buildSteps', () => {
  it('goes straight to payment without a requirement', () => {
    expect(buildSteps({ registration: 'none' }, null, null)).toEqual(['number', 'confirm']);
    expect(buildSteps(null, null, null)).toEqual(['number', 'confirm']);
  });

  it('verifies identity and address before payment, with a check between', () => {
    expect(buildSteps({ registration: 'details' }, requirement(), 'personal')).toEqual([
      'number',
      'identity',
      'address',
      'check',
      'confirm',
    ]);
  });

  it('adds documents between the address and the check when the requirement asks', () => {
    const r = requirement({ addressProofQty: 1 });
    expect(buildSteps({ registration: 'documents' }, r, 'personal')).toEqual([
      'number',
      'identity',
      'address',
      'documents',
      'check',
      'confirm',
    ]);
  });

  it('follows the identity type when only one type needs documents', () => {
    const r = requirement({ businessProofQty: 1 });
    expect(buildSteps({ registration: 'documents' }, r, 'personal')).not.toContain('documents');
    expect(buildSteps({ registration: 'documents' }, r, 'business')).toContain('documents');
    // Before the type is chosen, the step is kept so the indicator doesn't jump.
    expect(buildSteps({ registration: 'documents' }, r, null)).toContain('documents');
  });

  it('uses the group level until the requirement has loaded', () => {
    expect(buildSteps({ registration: 'documents' }, null, null)).toContain('documents');
    expect(buildSteps({ registration: 'details' }, null, null)).not.toContain('documents');
  });

  it('puts payment last and the number first', () => {
    for (const registration of ['details', 'documents'] as const) {
      const steps = buildSteps({ registration }, requirement({ addressProofQty: 1 }), 'business');
      expect(steps[0]).toBe('number');
      expect(steps.at(-1)).toBe('confirm');
      expect(steps.indexOf('check')).toBe(steps.length - 2);
    }
  });
});

describe('nextStep and previousStep', () => {
  const steps = buildSteps({ registration: 'details' }, requirement(), 'personal');

  it('moves along the steps and stops at the ends', () => {
    expect(nextStep(steps, 'number')).toBe('identity');
    expect(nextStep(steps, 'check')).toBe('confirm');
    expect(nextStep(steps, 'confirm')).toBe('confirm');
    expect(previousStep(steps, 'confirm')).toBe('check');
    expect(previousStep(steps, 'number')).toBe('number');
  });
});

describe('problemStep', () => {
  it('sends a problem to the step it belongs to', () => {
    expect(problemStep({ field: null, message: '1 Identity Proof(s) (National ID, Passport) required' })).toBe(
      'documents',
    );
    expect(problemStep({ field: null, message: 'Following Supporting Document(s) required (Germany Form)' })).toBe(
      'documents',
    );
    expect(
      problemStep({ field: null, message: 'Following mandatory fields are not filled in (Contact Email)' }),
    ).toBe('identity');
    expect(problemStep({ field: 'address', message: 'Address is not in the area' })).toBe('address');
    expect(problemStep({ field: null, message: 'Something else' })).toBe('check');
  });

  it('groups problems by step', () => {
    const grouped = problemsByStep([
      { field: null, message: 'Following mandatory fields are not filled in (Contact Email)' },
      { field: 'address', message: 'Wrong area' },
      { field: null, message: 'Another identity problem: first_name' },
    ]);
    expect(grouped.identity).toHaveLength(2);
    expect(grouped.address).toHaveLength(1);
  });
});

describe('documentProgress', () => {
  const doc = (overrides: Partial<RegistrationDocument>): RegistrationDocument => ({
    id: 'd',
    kind: 'proof',
    identityId: 'vrid_1',
    addressId: null,
    documentTypeId: 'p',
    documentTypeName: 'Passport',
    fileName: 'passport.pdf',
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides,
  });

  it('counts proofs of the identity and of the address against what is asked', () => {
    const r = requirement({ personalProofQty: 1, addressProofQty: 1 });
    const needs = documentNeeds(r, 'personal');
    const none = documentProgress(needs, [], []);
    expect(none.complete).toBe(false);
    expect(none.identityProofs).toEqual({ have: 0, need: 1 });

    const identityOnly = documentProgress(needs, [doc({})], []);
    expect(identityOnly.complete).toBe(false);

    const both = documentProgress(needs, [doc({})], [doc({ id: 'a', identityId: null, addressId: 'vrad_1' })]);
    expect(both.complete).toBe(true);
  });

  it('needs the supporting document on the template the requirement names', () => {
    const r = requirement({ businessSupportingDocument: template, businessOnetimeDocument: { ...template, templateId: 't2' } });
    const needs = documentNeeds(r, 'business');
    const wrong = documentProgress(needs, [doc({ kind: 'supporting_document', documentTypeId: 'other' })], []);
    expect(wrong.supporting).toBeNull();
    expect(wrong.complete).toBe(false);

    const supporting = doc({ id: 's', kind: 'supporting_document', documentTypeId: 't1' });
    const onetime = doc({ id: 'o', kind: 'supporting_document', documentTypeId: 't2' });
    const done = documentProgress(needs, [supporting, onetime], []);
    expect(done.supporting?.id).toBe('s');
    expect(done.onetime?.id).toBe('o');
    expect(done.complete).toBe(true);
  });

  it('is complete when nothing is asked', () => {
    expect(documentProgress(documentNeeds(requirement(), 'personal'), [], []).complete).toBe(true);
  });

  it('no longer counts a document past its expiry, such as a one-time form after a day', () => {
    const r = requirement({ personalOnetimeDocument: { ...template, templateId: 't2' } });
    const needs = documentNeeds(r, 'personal');
    const now = Date.parse('2026-12-06T12:00:00Z');
    const fresh = doc({ id: 'o', kind: 'supporting_document', documentTypeId: 't2', expiresAt: '2026-12-07T11:00:00Z' });
    const stale = { ...fresh, expiresAt: '2026-12-06T11:00:00Z' };
    expect(documentProgress(needs, [fresh], [], now).complete).toBe(true);
    const expired = documentProgress(needs, [stale], [], now);
    expect(expired.onetime).toBeNull();
    expect(expired.complete).toBe(false);
  });
});

describe('isDocumentCurrent', () => {
  it('keeps a document without an expiry and one that expires later', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    const base = {
      id: 'd',
      kind: 'proof' as const,
      identityId: 'vrid_1',
      addressId: null,
      documentTypeId: 'p',
      documentTypeName: null,
      fileName: 'a.pdf',
      createdAt: '2026-12-01T00:00:00Z',
    };
    expect(isDocumentCurrent({ ...base, expiresAt: null }, now)).toBe(true);
    expect(isDocumentCurrent({ ...base, expiresAt: '2026-12-06T12:00:01Z' }, now)).toBe(true);
    expect(isDocumentCurrent({ ...base, expiresAt: '2026-12-06T12:00:00Z' }, now)).toBe(false);
  });
});
