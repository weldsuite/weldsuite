import { isRouteOffered } from '@/lib/edition-routes';
import { getTranslations } from '@/lib/i18n';

export const DESK_SETTINGS_PATH = '/settings/apps/welddesk';

export interface DeskSettingsLink {
  id: string;
  href: string;
  title: string;
}

export interface DeskSettingsSection {
  id: string;
  title: string;
  links: DeskSettingsLink[];
}

// Each WeldDesk settings page lives under this one: /settings/apps/welddesk/<id>.
function deskLink(id: string, title: string): DeskSettingsLink {
  return { id, href: `${DESK_SETTINGS_PATH}/${id}`, title };
}

/**
 * WeldDesk's settings pages, grouped, as the column beside each of them lists
 * them. `/settings/apps/welddesk` opens the first, Chat widget. A page this
 * edition doesn't serve (the hosted help center on Kubernetes, the BI connector
 * without a public API) is left out rather than linked to its "not available" page.
 */
export function deskSettingsSections(): DeskSettingsSection[] {
  const td = getTranslations('settings').welddesk;
  const th = getTranslations('helpdesk');
  const tb = getTranslations('deskBi');

  const sections: DeskSettingsSection[] = [
    {
      id: 'channels',
      title: td.sections.channels,
      links: [
        deskLink('chat-widget', td.chatWidgetTitle),
        deskLink('email', td.emailTitle),
        deskLink('phone', td.phoneTitle),
        deskLink('help-center', td.helpCenterTitle),
      ],
    },
    {
      id: 'ai',
      title: td.sections.ai,
      links: [deskLink('voice-agents', td.voiceAgentsTitle)],
    },
    {
      id: 'tickets',
      title: td.sections.ticketsRouting,
      links: [
        deskLink('ticket-types', td.ticketTypesTitle),
        deskLink('teams', th.teamsSettings.title),
        deskLink('routing', th.routing.title),
        deskLink('assignment', td.assignmentTitle),
        deskLink('sla-policies', td.slaPoliciesTitle),
        deskLink('business-hours', td.businessHoursTitle),
        deskLink('priority-matrix', td.priorityMatrixTitle),
        deskLink('service-catalogue', td.serviceCatalogueTitle),
        deskLink('asset-register', th.assets.settingsTitle),
      ],
    },
    {
      id: 'reports',
      title: td.sections.reports,
      links: [deskLink('bi-connector', tb.title)],
    },
  ];

  return sections
    .map((section) => ({ ...section, links: section.links.filter((link) => isRouteOffered(link.href)) }))
    .filter((section) => section.links.length > 0);
}

/** The settings page `pathname` is on, or one of whose own pages it is on (a widget under Chat widget). */
export function currentDeskSettingsLink(sections: DeskSettingsSection[], pathname: string): DeskSettingsLink | undefined {
  return sections
    .flatMap((section) => section.links)
    .find((link) => pathname === link.href || pathname.startsWith(`${link.href}/`));
}
