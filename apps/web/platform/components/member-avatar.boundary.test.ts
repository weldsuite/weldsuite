/**
 * Every avatar of a person goes through `MemberAvatar`, which shows the
 * picture the person set in profile settings and the same initials on every
 * screen. A raw `Avatar` from `@weldsuite/ui` with a picture copied onto the
 * row is how the same teammate ended up looking different in settings, the
 * WeldChat sidebar and the detail panels.
 *
 * The files below keep the raw `Avatar` because it shows something that is not
 * a workspace member: a company, a record, a CRM contact, a customer, an agent,
 * a Git account. Where a file shows both, its people already use
 * `MemberAvatar`. A new file that needs the raw `Avatar` for a person should
 * use `MemberAvatar` instead; one that shows something else goes on this list,
 * with the reason.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const PLATFORM = join(__dirname, '..');
const ROOTS = ['app', 'components', 'contexts', 'hooks', 'lib', 'providers', 'src'];
const RAW_AVATAR_IMPORT = /from\s*['"]@weldsuite\/ui\/components\/avatar['"]/;

/** Files that may import the raw avatar, and what it shows there. */
const NOT_A_MEMBER: Record<string, string> = {
  'components/member-avatar.tsx': 'MemberAvatar itself',

  // AI agents and bots
  'app/agents/components/agent-avatar.tsx': 'AI agent icon',
  'app/weldchat/components/mention-autocomplete.tsx': 'AI agent row in the mention list',
  'app/weldchat/components/message-item.tsx': "an agent's emoji in a quoted reply",
  'app/welddesk/settings/integrations/discord/discord-settings-client.tsx': 'Discord bot picture',
  'components/welddesk/chat-widget/exact-intercom-widget.tsx': 'WeldAgent bot',

  // Workspace, companies, partners and other logos
  'app/invite/invitation-landing.tsx': 'logo of the workspace an invitation is for',
  'app/settings/general/business-settings-form.tsx': 'business logo',
  'app/weldcalendar/scheduling/[id]/page.tsx': "booking page's initial",
  'components/layout/sidebar-scope-switcher.tsx': 'legal-entity and scope tiles',
  'components/partner/partner-contact.tsx': 'partner logo',
  'components/objects/company/company-panel.tsx': 'company logo',
  'components/weldcrm/pipeline/deal-details-modal.tsx': 'customer and company logos',
  'components/weldcrm/pipeline/edit-deal-modal.tsx': 'company logo',
  'components/weldflow/notes/note-editor-modal.tsx': 'linked company logo',
  'components/weldflow/notes/notes-view.tsx': 'linked company logo',

  // Records of any type
  'app/weldchat/records/page.tsx': 'record chat picture or icon',
  'app/weldcrm/page.tsx': 'linked record of a task',
  'app/weldcrm/task-dialog.tsx': 'company and linked record',
  'components/entity-grid/components/grid-cell.tsx': 'record cell of any type',
  'components/objects/_shared/linked-record-row.tsx': 'linked record of any type',
  'components/objects/_shared/record-picker-menu.tsx': 'record of any type',
  'components/objects/_shared/record-selection-modal.tsx': 'record of any type',
  'components/objects/_shared/simple-object-panel.tsx': "record title's initial",
  'components/objects/editable-entity-avatar.tsx': 'uploadable company or contact picture',
  'components/objects/opportunity/opportunity-panel.tsx': 'opportunity, company and contact chips',
  'components/task-detail/task-avatars.tsx': 'linked CRM company or person',
  'components/weldcrm/notes/note-editor-surface.tsx': 'linked record chip',
  'components/weldcrm/notes/notes-view.tsx': 'linked record',
  'components/shared/minimized-dock-button.tsx': 'dock badge for a mail recipient or a record',

  // CRM contacts, leads and helpdesk customers
  'app/weldcrm/lists/[listId]/add-member-picker.tsx': 'CRM list entries',
  'app/weldcrm/sequences/[id]/components/people-tab.tsx': 'CRM sequence enrollees',
  'app/welddesk/components/recent-tickets-table.tsx': 'helpdesk customers',
  'app/welddesk/inbox/customer-panel.tsx': 'helpdesk customer or visitor',
  'app/welddesk/reviews/reviews-client.tsx': 'reviewing customers',
  'app/welddesk/tickets/[ticketId]/ticket-detail-client.tsx': 'ticket sender and linked customers',
  'app/weldconnect/components/recent-workflows-table.tsx': 'workflow customer',
  'components/accounting/weldbooks-row-cells.tsx': 'WeldBooks contacts and companies',
  'components/customer-detail/contact-detail-view.tsx': "the contact's own picture",
  'components/customer-detail/customer-detail-header.tsx': 'contact header and record chip',
  'components/customer-detail/sections/contacts-section.tsx': 'CRM contacts',
  'components/objects/person/crm-person-select.tsx': 'CRM person',
  'components/objects/person/person-panel.tsx': 'CRM person',
  'components/objects/weldbooks-contact/weldbooks-contact-panel.tsx': 'WeldBooks contact',
  'components/objects/welddata-lead/welddata-lead-panel.tsx': 'WeldData lead',
  'components/welddesk/phone/desk-incoming-call-card.tsx': "caller's phone icon",

  // Analytics visitors
  'app/weldpanel/groups/page.tsx': 'WeldPanel groups (companies, teams)',
  'app/weldpanel/live/live-panel.tsx': 'anonymous visitors',
  'app/weldpanel/recordings/page.tsx': 'anonymous visitors',
  'app/weldpanel/users/page.tsx': 'analytics visitors',
  'components/objects/panel-group/panel-group-panel.tsx': 'WeldPanel group and visitors',
  'components/objects/panel-person/panel-person-panel.tsx': 'WeldPanel visitor',

  // Git provider accounts
  'app/weldmerge/components/issue-comments.tsx': 'external Git author',
  'app/weldmerge/components/primitives.tsx': 'Git provider login',
  'app/weldmerge/components/review/conversation.tsx': 'Git provider comment authors',
  'app/weldmerge/pull-requests/pull-request-panel.tsx': 'pull request icon and Git accounts',
  'app/weldmerge/settings/accounts-section.tsx': 'connected Git accounts',

  // Not a person
  'app/weldboard/board/peer-avatars.tsx': '"+N more" chip',
  'app/welddocs/doc/peer-avatars.tsx': '"+N more" chip',
  'app/weldsheets/sheet/peer-avatars.tsx': '"+N more" chip',
  'app/weldmail/components/compose-surface.tsx': 'mail account label',
  'app/weldmail/scheduled/scheduled-client.tsx': 'scheduled-send icon',
  'components/home/app-cards.tsx': 'demo content',
};

function sources(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') sources(path, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

const rawAvatarFiles = ROOTS.flatMap((root) => sources(join(PLATFORM, root)))
  .filter((file) => RAW_AVATAR_IMPORT.test(readFileSync(file, 'utf8')))
  .map((file) => relative(PLATFORM, file).split(sep).join('/'))
  .sort();

describe('people avatars', () => {
  it('render through MemberAvatar: the raw Avatar is only for what is not a member', () => {
    const unexpected = rawAvatarFiles.filter((file) => !(file in NOT_A_MEMBER));
    expect(unexpected).toEqual([]);
  });

  it('keeps the list current: every listed file still needs the raw Avatar', () => {
    const stale = Object.keys(NOT_A_MEMBER).filter((file) => !rawAvatarFiles.includes(file));
    expect(stale).toEqual([]);
  });
});
