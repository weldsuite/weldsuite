import { describe, expect, it } from 'vitest';
import {
  bookedNumberResponseSchema,
  numberSearchSchema,
  registrationCheckSchema,
  registrationIdentityDetailResponseSchema,
  registrationRequirementResponseSchema,
} from './phone-number-registration';

describe('phone number registration schemas', () => {
  it('reads a search answer', () => {
    const parsed = numberSearchSchema.parse({
      groups: [
        {
          id: 'g1',
          skuId: 's1',
          numberType: 'local',
          areaName: 'Amsterdam',
          prefix: '20',
          features: ['voice', 'emergency'],
          monthlyPriceTokens: 250,
          firstChargeTokens: 120,
          registration: 'details',
          requirementId: 'r1',
          restrictionMessage: null,
        },
      ],
      numbers: [{ id: 'n1', number: '31201234567', groupId: 'g1' }],
      canPickNumber: true,
    });
    expect(parsed.groups[0]?.registration).toBe('details');
  });

  it('reads who pays for a number, and an answer that does not say', () => {
    const answer = { groups: [], numbers: [], canPickNumber: false };
    const billing = {
      payer: 'plan',
      hasPaymentMethod: true,
      pastDue: false,
      renewsAt: '2027-01-14T10:00:00.000Z',
    };
    expect(numberSearchSchema.parse({ ...answer, billing }).billing).toEqual(billing);
    expect(numberSearchSchema.parse(answer).billing).toBeUndefined();
    expect(numberSearchSchema.safeParse({ ...answer, billing: { ...billing, payer: 'card' } }).success).toBe(false);
  });

  it('refuses an unknown number type', () => {
    const result = numberSearchSchema.safeParse({
      groups: [{ id: 'g', numberType: 'shared_cost' }],
      numbers: [],
      canPickNumber: false,
    });
    expect(result.success).toBe(false);
  });

  it('reads both answers of a check', () => {
    expect(registrationCheckSchema.parse({ ok: true })).toEqual({ ok: true });
    const failed = registrationCheckSchema.parse({ ok: false, problems: [{ field: null, message: 'Missing' }] });
    expect(failed.ok).toBe(false);
  });

  it('reads a requirement', () => {
    const parsed = registrationRequirementResponseSchema.parse({
      requirement: {
        id: 'r1',
        numberType: 'local',
        identityType: 'any',
        addressAreaLevel: 'area',
        personalMandatoryFields: [],
        businessMandatoryFields: ['tax_id'],
        personalProofQty: 0,
        businessProofQty: 1,
        addressProofQty: 0,
        personalProofTypes: [],
        businessProofTypes: [{ id: 'p', name: 'Certificate' }],
        addressProofTypes: [],
        personalSupportingDocument: null,
        businessSupportingDocument: { templateId: 't', name: 'Form', url: 'https://example.com/f.pdf' },
        personalOnetimeDocument: null,
        businessOnetimeDocument: null,
        serviceDescriptionRequired: false,
        restrictionMessage: null,
        countryCode: 'DE',
      },
    });
    expect(parsed.requirement.businessMandatoryFields).toEqual(['tax_id']);
  });

  it('keeps unknown fields of a booked number', () => {
    const parsed = bookedNumberResponseSchema.parse({
      number: { id: 'vpn_1', status: 'pending', verificationStatus: 'pending', phoneNumber: '+31201234567' },
    });
    expect((parsed.number as Record<string, unknown>).phoneNumber).toBe('+31201234567');
  });

  it('reads an identity whose unset fields come back as null', () => {
    const parsed = registrationIdentityDetailResponseSchema.parse({
      identity: {
        id: 'vrid_1',
        identityType: 'personal',
        firstName: 'Anna',
        lastName: 'de Vries',
        companyName: null,
        countryCode: 'NL',
        phoneNumber: '+31612345678',
        contactEmail: null,
        companyWebsite: null,
        companyRegNumber: null,
        vatId: null,
        idNumber: null,
        personalTaxId: null,
        birthDate: '1990-04-01',
        description: null,
        createdAt: '2026-12-06T10:00:00Z',
      },
    });
    expect(parsed.identity.firstName).toBe('Anna');
    expect(parsed.identity.vatId).toBeNull();
    expect(parsed.identity.birthDate).toBe('1990-04-01');
  });
});
