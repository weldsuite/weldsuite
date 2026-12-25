import { ApiError } from '@weldsuite/api-client';
import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import {
  createGroupFormSchema,
  describeGroupError,
  groupFormDefaults,
  groupFormToInput,
  joinAddress,
  memberCountLabel,
  splitAddress,
  type GroupFormValues,
} from './group-form';

const labels = en.settings.weldmail.groups;
const schema = createGroupFormSchema(labels.validation);

const valid: GroupFormValues = {
  name: 'Info',
  localPart: 'info',
  domain: 'weldsuite.eu',
  description: '',
  memberAccountIds: ['mail_1'],
  allowSendAs: true,
  isActive: true,
};

function firstMessage(values: Partial<GroupFormValues>, path: string): string | undefined {
  const result = schema.safeParse({ ...valid, ...values });
  if (result.success) return undefined;
  return result.error.issues.find((i) => i.path[0] === path)?.message;
}

describe('group form validation', () => {
  it('accepts a complete form', () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it('asks for a name, an address and a domain', () => {
    expect(firstMessage({ name: '  ' }, 'name')).toBe(labels.validation.nameRequired);
    expect(firstMessage({ localPart: '' }, 'localPart')).toBe(labels.validation.addressRequired);
    expect(firstMessage({ domain: '' }, 'domain')).toBe(labels.validation.domainRequired);
  });

  it('refuses characters an address name cannot hold', () => {
    expect(firstMessage({ localPart: 'in fo' }, 'localPart')).toBe(labels.validation.addressInvalid);
    expect(firstMessage({ localPart: 'info@x' }, 'localPart')).toBe(labels.validation.addressInvalid);
    expect(schema.safeParse({ ...valid, localPart: 'sales.team-1_a' }).success).toBe(true);
  });

  it('needs at least one member and at most a hundred', () => {
    expect(firstMessage({ memberAccountIds: [] }, 'memberAccountIds')).toBe(labels.validation.membersRequired);
    const many = Array.from({ length: 101 }, (_, i) => 'mail_' + i);
    expect(firstMessage({ memberAccountIds: many }, 'memberAccountIds')).toBe(labels.validation.membersTooMany);
  });

  it('limits the description', () => {
    expect(firstMessage({ description: 'x'.repeat(1001) }, 'description')).toBe(labels.validation.descriptionTooLong);
  });

  it('has the same keys in Dutch', () => {
    const dutch = nl.settings.weldmail.groups;
    expect(Object.keys(dutch.validation).sort()).toEqual(Object.keys(labels.validation).sort());
    expect(Object.keys(dutch.errors).sort()).toEqual(Object.keys(labels.errors).sort());
    expect(Object.keys(dutch.dialog).sort()).toEqual(Object.keys(labels.dialog).sort());
    expect(Object.keys(dutch.messages).sort()).toEqual(Object.keys(labels.messages).sort());
  });
});

describe('address helpers', () => {
  it('splits and joins an address', () => {
    expect(splitAddress('info@weldsuite.eu')).toEqual({ localPart: 'info', domain: 'weldsuite.eu' });
    expect(splitAddress('a@b@c.eu')).toEqual({ localPart: 'a@b', domain: 'c.eu' });
    expect(splitAddress('info')).toEqual({ localPart: 'info', domain: '' });
    expect(joinAddress(' Info ', ' WeldSuite.eu ')).toBe('info@weldsuite.eu');
  });
});

describe('group form values', () => {
  const group: MailGroupRow = {
    id: 'mgrp_1',
    name: 'Sales',
    email: 'sales@acme.com',
    description: null,
    memberAccountIds: ['mail_1', 'mail_2'],
    allowSendAs: false,
    isActive: false,
    createdBy: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
  };

  it('starts a new group active, with send-as on, on the first domain', () => {
    expect(groupFormDefaults(null, 'acme.com')).toMatchObject({
      domain: 'acme.com',
      allowSendAs: true,
      isActive: true,
      memberAccountIds: [],
    });
  });

  it('starts an edit from the group', () => {
    expect(groupFormDefaults(group, 'other.com')).toEqual({
      name: 'Sales',
      localPart: 'sales',
      domain: 'acme.com',
      description: '',
      memberAccountIds: ['mail_1', 'mail_2'],
      allowSendAs: false,
      isActive: false,
    });
  });

  it('builds the request: lower-cased address, empty description as null', () => {
    expect(groupFormToInput({ ...valid, name: ' Info ', localPart: 'Info', description: '  ' })).toEqual({
      name: 'Info',
      email: 'info@weldsuite.eu',
      description: null,
      memberAccountIds: ['mail_1'],
      allowSendAs: true,
      isActive: true,
    });
  });
});

describe('describeGroupError', () => {
  const errors = labels.errors;

  it('says an address is taken on a 409', () => {
    expect(describeGroupError({ status: 409, body: { error: { code: 'CONFLICT', message: 'x' } } }, errors)).toBe(
      errors.addressTaken,
    );
  });

  it('shows the API reason on a 400', () => {
    const body = { error: { code: 'VALIDATION_ERROR', message: 'The domain is not available for this workspace' } };
    expect(describeGroupError({ status: 400, body }, errors)).toBe('The domain is not available for this workspace');
    expect(describeGroupError({ status: 400 }, errors)).toBe(errors.generic);
  });

  it('says when the plan has no room for another address', () => {
    const body = { error: { code: 'PLAN_LIMIT_REACHED', message: "Your plan's limit is 3." } };
    expect(describeGroupError(new ApiError('failed', 403, body), errors)).toBe("Your plan's limit is 3.");
  });

  it('is generic for anything else', () => {
    expect(describeGroupError(new Error('boom'), errors)).toBe(errors.generic);
    expect(describeGroupError({ status: 500 }, errors)).toBe(errors.generic);
    expect(describeGroupError(undefined, errors)).toBe(errors.generic);
  });
});

describe('memberCountLabel', () => {
  it('uses the singular for one member', () => {
    expect(memberCountLabel(1, labels)).toBe('1 member');
    expect(memberCountLabel(3, labels)).toBe('3 members');
  });
});
