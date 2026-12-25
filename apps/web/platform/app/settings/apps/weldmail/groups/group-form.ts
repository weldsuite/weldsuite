/**
 * The mail group form: its validation, the address split into name and domain,
 * and the text for a failed save. Pure and i18n-free (the caller passes the
 * labels), so the rules are easy to test.
 */

import { z } from 'zod';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@weldsuite/i18n/plural';
import type { CreateMailGroupInput } from '@weldsuite/app-api-client';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { planLimitMessage } from '@/lib/api/plan-limit';

/** `t.settings.weldmail.groups.validation`. */
export interface GroupValidationLabels {
  nameRequired: string;
  nameTooLong: string;
  addressRequired: string;
  addressInvalid: string;
  domainRequired: string;
  membersRequired: string;
  membersTooMany: string;
  descriptionTooLong: string;
}

/** `t.settings.weldmail.groups.errors`. */
export interface GroupErrorLabels {
  addressTaken: string;
  generic: string;
}

/** The most members a group holds (the API's limit). */
export const MAX_GROUP_MEMBERS = 100;

// What the address field accepts; the API checks the whole address again.
const LOCAL_PART = /^[a-z0-9._-]+$/;

export function createGroupFormSchema(labels: GroupValidationLabels) {
  return z.object({
    name: z.string().trim().min(1, labels.nameRequired).max(255, labels.nameTooLong),
    localPart: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, labels.addressRequired)
      .max(64, labels.addressInvalid)
      .regex(LOCAL_PART, labels.addressInvalid),
    domain: z.string().trim().min(1, labels.domainRequired),
    description: z.string().max(1000, labels.descriptionTooLong),
    memberAccountIds: z
      .array(z.string())
      .min(1, labels.membersRequired)
      .max(MAX_GROUP_MEMBERS, labels.membersTooMany),
    allowSendAs: z.boolean(),
    isActive: z.boolean(),
  });
}

export type GroupFormValues = z.infer<ReturnType<typeof createGroupFormSchema>>;

/** "info@acme.com" into its name and domain; a value without "@" is all name. */
export function splitAddress(email: string): { localPart: string; domain: string } {
  const at = email.lastIndexOf('@');
  if (at < 0) return { localPart: email, domain: '' };
  return { localPart: email.slice(0, at), domain: email.slice(at + 1) };
}

export function joinAddress(localPart: string, domain: string): string {
  return `${localPart.trim().toLowerCase()}@${domain.trim().toLowerCase()}`;
}

export function groupFormDefaults(group: MailGroupRow | null, defaultDomain: string): GroupFormValues {
  if (!group) {
    return {
      name: '',
      localPart: '',
      domain: defaultDomain,
      description: '',
      memberAccountIds: [],
      allowSendAs: true,
      isActive: true,
    };
  }
  const { localPart, domain } = splitAddress(group.email);
  return {
    name: group.name,
    localPart,
    domain,
    description: group.description ?? '',
    memberAccountIds: group.memberAccountIds,
    allowSendAs: group.allowSendAs,
    isActive: group.isActive,
  };
}

/** The request body for a validated form. */
export function groupFormToInput(values: GroupFormValues): CreateMailGroupInput {
  const description = values.description.trim();
  return {
    name: values.name.trim(),
    email: joinAddress(values.localPart, values.domain),
    description: description || null,
    memberAccountIds: values.memberAccountIds,
    allowSendAs: values.allowSendAs,
    isActive: values.isActive,
  };
}

interface ApiFailure {
  status?: number;
  body?: unknown;
}

function serverMessage(failure: ApiFailure): string | undefined {
  const error = failure.body && typeof failure.body === 'object' ? (failure.body as { error?: unknown }).error : undefined;
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined;
  return typeof message === 'string' && message.trim() ? message.trim() : undefined;
}

/**
 * Why a save failed, in words for the dialog: 409 is an address that is taken;
 * a 400 carries the API's own reason (a domain this workspace may not use, a
 * mailbox that is gone), and so does a plan with no room for another address;
 * anything else is the generic text.
 */
export function describeGroupError(err: unknown, labels: GroupErrorLabels): string {
  const failure: ApiFailure =
    typeof err === 'object' && err !== null ? (err as ApiFailure) : {};
  if (failure.status === 409) return labels.addressTaken;
  if (failure.status === 400) return serverMessage(failure) ?? labels.generic;
  return planLimitMessage(err) ?? labels.generic;
}

/** "{count} members", with the singular for one. */
export function memberCountLabel(count: number, labels: { membersCount: string; membersCountOne: string }): string {
  return plural(count, { one: labels.membersCountOne, other: labels.membersCount }, getLocale());
}
