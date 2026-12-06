/**
 * The campaign wizard's form state and how it maps to the API: what a new
 * campaign starts with, what is sent on create and on update (a paused
 * campaign may not change subject, preheader or content), and the comparison
 * that tells whether there is anything to save.
 */

import type {
  BoundCampaign,
  BoundCampaignStatus,
  BoundDocument,
  BoundSettings,
  BoundUtm,
  CreateBoundCampaignInput,
  UpdateBoundCampaignInput,
} from '@weldsuite/app-api-client/schemas/bound';
import { canonicalJson } from '../../editor/canonical';

export interface CampaignForm {
  name: string;
  topicId: string | null;
  listIds: string[];
  excludeListIds: string[];
  subject: string;
  preheader: string;
  templateId: string | null;
  document: BoundDocument | null;
  fromName: string;
  /** The whole address; the settings step edits its two halves. */
  fromEmail: string;
  replyTo: string;
  trackOpens: boolean;
  trackClicks: boolean;
  utm: Required<BoundUtm>;
}

export const EMPTY_UTM: Required<BoundUtm> = { source: '', medium: '', campaign: '', term: '', content: '' };

/** A new campaign starts from the workspace's sender and tracking defaults. */
export function defaultForm(settings: BoundSettings | undefined, topicId: string | null = null): CampaignForm {
  return {
    name: '',
    topicId,
    listIds: [],
    excludeListIds: [],
    subject: '',
    preheader: '',
    templateId: null,
    document: null,
    fromName: settings?.fromName ?? '',
    fromEmail: settings?.fromEmail ?? '',
    replyTo: settings?.replyTo ?? '',
    trackOpens: settings?.trackOpens ?? true,
    trackClicks: settings?.trackClicks ?? true,
    utm: { ...EMPTY_UTM },
  };
}

export function formFromCampaign(campaign: BoundCampaign): CampaignForm {
  return {
    name: campaign.name,
    topicId: campaign.topicId,
    listIds: campaign.audience.listIds,
    excludeListIds: campaign.audience.excludeListIds,
    subject: campaign.subject,
    preheader: campaign.preheader ?? '',
    templateId: campaign.templateId,
    document: campaign.document,
    fromName: campaign.fromName ?? '',
    fromEmail: campaign.fromEmail ?? '',
    replyTo: campaign.replyTo ?? '',
    trackOpens: campaign.trackOpens,
    trackClicks: campaign.trackClicks,
    utm: { ...EMPTY_UTM, ...campaign.utm },
  };
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

function utmOrNull(utm: Required<BoundUtm>): BoundUtm | null {
  const entries = Object.entries(utm).filter(([, value]) => value.trim() !== '');
  return entries.length === 0 ? null : (Object.fromEntries(entries.map(([key, value]) => [key, value.trim()])) as BoundUtm);
}

export function toCreateInput(form: CampaignForm): CreateBoundCampaignInput {
  return {
    name: form.name.trim(),
    topicId: form.topicId,
    audience: { listIds: form.listIds, excludeListIds: form.excludeListIds },
    subject: form.subject,
    preheader: orNull(form.preheader),
    fromName: orNull(form.fromName),
    fromEmail: orNull(form.fromEmail),
    replyTo: orNull(form.replyTo),
    templateId: form.templateId,
    document: form.document,
    trackOpens: form.trackOpens,
    trackClicks: form.trackClicks,
    utm: utmOrNull(form.utm),
  };
}

/** The PATCH body: in `paused` the subject, preheader, template and content stay out. */
export function toUpdateInput(form: CampaignForm, status: BoundCampaignStatus): UpdateBoundCampaignInput {
  const input: UpdateBoundCampaignInput = toCreateInput(form);
  if (status === 'paused') {
    delete input.subject;
    delete input.preheader;
    delete input.templateId;
    delete input.document;
  }
  return input;
}

export function formsEqual(a: CampaignForm, b: CampaignForm): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Splits an address into the part before `@` and the domain ("" for either when missing). */
export function splitEmail(address: string): { local: string; domain: string } {
  const at = address.lastIndexOf('@');
  if (at < 0) return { local: address, domain: '' };
  return { local: address.slice(0, at), domain: address.slice(at + 1).toLowerCase() };
}

export function joinEmail(local: string, domain: string): string {
  const trimmed = local.trim();
  if (!trimmed && !domain) return '';
  return `${trimmed}@${domain}`;
}

/** `Spring Sale 2026!` becomes `spring-sale-2026`, for a suggested utm_campaign. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .split('-')
    .filter(Boolean)
    .join('-')
    .slice(0, 60);
}

/** Which wizard step shows a failing check's problem, or `null` when it is fixed elsewhere (settings page). */
export type WizardStep = 'audience' | 'content' | 'settings' | 'review';

export function stepForCheck(key: string): WizardStep | null {
  switch (key) {
    case 'topic':
    case 'audience':
      return 'audience';
    case 'subject':
    case 'content':
    case 'mergeTags':
    case 'size':
      return 'content';
    case 'sender':
      return 'settings';
    default:
      return null;
  }
}
