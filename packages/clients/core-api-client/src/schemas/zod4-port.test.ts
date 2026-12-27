/**
 * The move to Zod 4 (GHSA-mrhx-c7xc-m3w5, ADR API-018): every schema module
 * the port touched still loads and exports Zod schemas, and the Zod 3
 * behaviour the port kept still holds.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as m_activities from './activities';
import * as m_audit_logs from './audit-logs';
import * as m_conversations from './conversations';
import * as m_desk_catalog from './desk-catalog';
import * as m_desk_conversations from './desk-conversations';
import * as m_desk_phone from './desk-phone';
import * as m_desk_problems from './desk-problems';
import * as m_desk_widget from './desk-widget';
import * as m_dns_records from './dns-records';
import * as m_dns_zones from './dns-zones';
import * as m_domain_forwards from './domain-forwards';
import * as m_domain_transfers from './domain-transfers';
import * as m_domains from './domains';
import * as m_drive from './drive';
import * as m_email_forwards from './email-forwards';
import * as m_enrichments from './enrichments';
import * as m_entity_channels from './entity-channels';
import * as m_files from './files';
import * as m_folders from './folders';
import * as m_github from './github';
import * as m_helpcenter_settings from './helpcenter-settings';
import * as m_helpdesk_analytics from './helpdesk-analytics';
import * as m_helpdesk_contacts from './helpdesk-contacts';
import * as m_helpdesk_email from './helpdesk-email';
import * as m_helpdesk_integrations from './helpdesk-integrations';
import * as m_helpdesk_settings from './helpdesk-settings';
import * as m_helpdesk_weldagent from './helpdesk-weldagent';
import * as m_helpdesk_workflows from './helpdesk-workflows';
import * as m_knowledge from './knowledge';
import * as m_leads from './leads';
import * as m_lists from './lists';
import * as m_member_profile from './member-profile';
import * as m_members from './members';
import * as m_notifications from './notifications';
import * as m_opportunities from './opportunities';
import * as m_parties from './parties';
import * as m_people from './people';
import * as m_person_companies from './person-companies';
import * as m_pipeline_stages from './pipeline-stages';
import * as m_pipelines_crm from './pipelines-crm';
import * as m_project_analytics from './project-analytics';
import * as m_project_documents from './project-documents';
import * as m_public_helpcenter from './public-helpcenter';
import * as m_search from './search';
import * as m_sequences from './sequences';
import * as m_storage from './storage';
import * as m_weldchat_activity from './weldchat-activity';
import * as m_weldconnect from './weldconnect';
import * as m_weldconnect_builder from './weldconnect-builder';
import * as m_weldflow from './weldflow';
import * as m_weldmail from './weldmail';
import * as m_weldmeet from './weldmeet';
import * as m_weldstash from './weldstash';
import { deskPhoneMenuChoiceSchema } from './desk-phone';
import { listMeetingsQuerySchema } from './weldmeet';

const modules: Record<string, Record<string, unknown>> = {
  'activities': m_activities,
  'audit-logs': m_audit_logs,
  'conversations': m_conversations,
  'desk-catalog': m_desk_catalog,
  'desk-conversations': m_desk_conversations,
  'desk-phone': m_desk_phone,
  'desk-problems': m_desk_problems,
  'desk-widget': m_desk_widget,
  'dns-records': m_dns_records,
  'dns-zones': m_dns_zones,
  'domain-forwards': m_domain_forwards,
  'domain-transfers': m_domain_transfers,
  'domains': m_domains,
  'drive': m_drive,
  'email-forwards': m_email_forwards,
  'enrichments': m_enrichments,
  'entity-channels': m_entity_channels,
  'files': m_files,
  'folders': m_folders,
  'github': m_github,
  'helpcenter-settings': m_helpcenter_settings,
  'helpdesk-analytics': m_helpdesk_analytics,
  'helpdesk-contacts': m_helpdesk_contacts,
  'helpdesk-email': m_helpdesk_email,
  'helpdesk-integrations': m_helpdesk_integrations,
  'helpdesk-settings': m_helpdesk_settings,
  'helpdesk-weldagent': m_helpdesk_weldagent,
  'helpdesk-workflows': m_helpdesk_workflows,
  'knowledge': m_knowledge,
  'leads': m_leads,
  'lists': m_lists,
  'member-profile': m_member_profile,
  'members': m_members,
  'notifications': m_notifications,
  'opportunities': m_opportunities,
  'parties': m_parties,
  'people': m_people,
  'person-companies': m_person_companies,
  'pipeline-stages': m_pipeline_stages,
  'pipelines-crm': m_pipelines_crm,
  'project-analytics': m_project_analytics,
  'project-documents': m_project_documents,
  'public-helpcenter': m_public_helpcenter,
  'search': m_search,
  'sequences': m_sequences,
  'storage': m_storage,
  'weldchat-activity': m_weldchat_activity,
  'weldconnect': m_weldconnect,
  'weldconnect-builder': m_weldconnect_builder,
  'weldflow': m_weldflow,
  'weldmail': m_weldmail,
  'weldmeet': m_weldmeet,
  'weldstash': m_weldstash,
};

describe('schema modules on Zod 4', () => {
  it.each(Object.entries(modules))('%s exports Zod schemas', (_name, mod) => {
    expect(Object.values(mod).some((value) => value instanceof z.ZodType)).toBe(true);
  });
});

describe('what the port kept from Zod 3', () => {
  it('coerces query-string numbers and fills in the defaults', () => {
    expect(listMeetingsQuerySchema.parse({ page: '2' })).toMatchObject({ page: 2, pageSize: 20 });
  });

  it('leaves out a menu choice field its action does not use', () => {
    const choice = deskPhoneMenuChoiceSchema.parse({ digit: '1', action: 'agents' });
    expect('voiceAgentId' in choice).toBe(false);
    const missing = deskPhoneMenuChoiceSchema.safeParse({ digit: '1', action: 'ai_agent' });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(['voiceAgentId']);
  });
});

describe('the installed Zod', () => {
  it('rejects an oversized bounded array before parsing its elements', () => {
    // GHSA-mrhx-c7xc-m3w5: before 4.6.6 this built one issue per element.
    const result = z.array(z.string()).max(3).safeParse(Array.from({ length: 100_000 }, () => 0));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.code).toBe('too_big');
  });
});
